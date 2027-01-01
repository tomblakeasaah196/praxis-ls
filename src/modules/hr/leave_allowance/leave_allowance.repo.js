/**
 * Leave/allowance repository (MOD-15). Factory base + a bespoke joined/filtered
 * list (employee name, filter by employee/status/kind), the leave-type and
 * holiday catalogues, and the entitlement ledger (0696).
 *
 * Nothing here computes a balance: `ledgerFor` returns the movements and
 * `leave.rules.balanceFrom` folds them, so the arithmetic is unit-testable
 * without a database and there is exactly one implementation of it.
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, splitTotal, listed, sameList } = require("../../../shared/db/query-helpers");
const { countByStatus } = require("../../../shared/records/status-counts");
const { FACTS } = require("./leave.calendar");
const { sortable } = require("../../../shared/records/changed-at");

const base = makeRepo({ table: "leave_request", pk: "leave_request_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

const STATUSES = ["REQUESTED", "APPROVED", "REJECTED", "CANCELLED"];
const ORDER = sortable("leave_allowance", "lr", { starts_on: "lr.starts_on" });

module.exports = {
  ...base,
  async list(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [];
    const wh = [];
    if (q.employee_id) { params.push(q.employee_id); wh.push("lr.employee_id = $" + params.length); }
    if (q.kind) { params.push(q.kind); wh.push("lr.kind = $" + params.length); }
    /*
     * `exclude_kind` exists because the Leave screen was showing salary
     * advances, which have had their own tab since 0698 — so an advance
     * appeared twice, in two places that decide it differently (leave shows a
     * date range and a day count; the advances tab shows the amount and the
     * recovery schedule). Filtering in the browser was not an option: `page()`
     * clamps this list to 50 rows, so hiding advances client-side would show
     * fewer than 50 leave requests and call it the whole set.
     */
    if (q.exclude_kind) { params.push(q.exclude_kind); wh.push("lr.kind <> $" + params.length); }
    if (q.leave_type_id) { params.push(q.leave_type_id); wh.push("lr.leave_type_id = $" + params.length); }
    // `q` finds the person, the type of leave, the state or the reason.
    const text = String(q.q || "").trim();
    if (text) {
      params.push(`%${text}%`);
      const n = params.length;
      wh.push(`(e.full_name ILIKE $${n} OR lt.name ILIKE $${n} OR lr.status ILIKE $${n}
                OR coalesce(lr.reason, '') ILIKE $${n})`);
    }
    const from = `leave_request lr
         LEFT JOIN employee e ON e.employee_id = lr.employee_id
         LEFT JOIN leave_type lt ON lt.leave_type_id = lr.leave_type_id`;
    // Counted before the status narrows it: the totals above the list.
    const figures = await countByStatus(client, { column: "lr.status", from, where: wh, params: [...params], statuses: STATUSES });
    // One state, or a comma list ("REQUESTED,APPROVED").
    const statuses = String(q.status || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (statuses.length) { params.push(statuses); wh.push("lr.status = ANY($" + params.length + "::text[])"); }
    params.push(limit, offset);
    const { rows } = await client.query(
      `SELECT lr.*, e.full_name AS employee_name,
              lt.code AS leave_type_code, lt.name AS leave_type_name, lt.is_paid AS leave_type_is_paid,
              ${ORDER.changed}, ${TOTAL_COL}
         FROM ${from}
         ${wh.length ? "WHERE " + wh.join(" AND ") : ""}
        ORDER BY ${ORDER.by(q, "lr.starts_on DESC NULLS LAST, lr.created_at DESC")}, lr.leave_request_id DESC
        LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    const requests = listed(rows, { limit, offset });
    return sameList(requests, requests, figures);
  },

  /**
   * One page of one employee's own requests, newest start first, with the true
   * total (My HR, Leave). `status` is a comma list; `year` is the year the leave
   * starts in; `q` matches the type, the status, the reason and the
   * cancellation note, so "plans changed" finds what it should.
   */
  async pageFor(client, employeeId, q = {}) {
    const { limit, offset } = page(q);
    const params = [employeeId, limit, offset];
    const wh = ["lr.employee_id = $1"];
    const statuses = String(q.status || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (statuses.length) { params.push(statuses); wh.push(`lr.status = ANY($${params.length}::text[])`); }
    if (/^\d{4}$/.test(String(q.year || ""))) {
      params.push(Number(q.year));
      wh.push(`EXTRACT(YEAR FROM lr.starts_on) = $${params.length}`);
    }
    const text = String(q.q || "").trim();
    if (text) {
      params.push(`%${text}%`);
      const n = params.length;
      wh.push(`(lt.name ILIKE $${n} OR lr.status ILIKE $${n} OR lr.kind ILIKE $${n}
                OR coalesce(lr.reason, '') ILIKE $${n} OR coalesce(lr.cancel_note, '') ILIKE $${n}
                OR coalesce(lr.decision_note, '') ILIKE $${n})`);
    }
    const { rows } = await client.query(
      `SELECT lr.*, lt.code AS leave_type_code, lt.name AS leave_type_name,
              lt.is_paid AS leave_type_is_paid, ${TOTAL_COL}
         FROM leave_request lr
         LEFT JOIN leave_type lt ON lt.leave_type_id = lr.leave_type_id
        WHERE ${wh.join(" AND ")}
        ORDER BY lr.starts_on DESC NULLS LAST, lr.created_at DESC
        LIMIT $2 OFFSET $3`,
      params,
    );
    return splitTotal(rows);
  },

  /**
   * Hold one request until the caller's transaction ends (TIM-36): two
   * decisions on it wait for each other instead of both reading it as waiting.
   * Read the row after this, never before.
   */
  async lockRequest(client, id) {
    await client.query("SELECT 1 FROM leave_request WHERE leave_request_id = $1 FOR UPDATE", [id]);
  },

  /** One request with every name the reader needs: who it is for, the type, who
   *  decided it and who cancelled it, and the document it carries. */
  async findDetail(client, id) {
    const { identityPrefix } = require("../../../shared/db/identity-schema");
    const idp = await identityPrefix(client);
    const { rows } = await client.query(
      `SELECT lr.*, e.full_name AS employee_name, e.job_title AS employee_job_title,
              lt.code AS leave_type_code, lt.name AS leave_type_name, lt.is_paid AS leave_type_is_paid,
              du.full_name AS decided_by_name, cu.full_name AS cancelled_by_name
         FROM leave_request lr
         LEFT JOIN employee e ON e.employee_id = lr.employee_id
         LEFT JOIN leave_type lt ON lt.leave_type_id = lr.leave_type_id
         LEFT JOIN ${idp}app_user du ON du.user_id = lr.decided_by
         LEFT JOIN ${idp}app_user cu ON cu.user_id = lr.cancelled_by
        WHERE lr.leave_request_id = $1`,
      [id],
    );
    return rows[0] || null;
  },

  /** The leave request one approval task is about, or null. */
  async leaveIdForTask(client, taskId) {
    const { rows } = await client.query(
      "SELECT entity_ref FROM approval_task WHERE approval_task_id = $1 AND entity_ref LIKE 'leave\\_allowance:%'",
      [taskId],
    );
    return rows[0] ? String(rows[0].entity_ref).split(":")[1] : null;
  },

  /** What the step that refused a request said, or "". */
  async refusalNote(client, entityRef) {
    const { rows } = await client.query(
      `SELECT note FROM approval_task
        WHERE entity_ref = $1 AND status = 'REJECTED' AND note IS NOT NULL
        ORDER BY acted_at DESC NULLS LAST LIMIT 1`,
      [entityRef],
    );
    return rows[0] ? String(rows[0].note).trim() : "";
  },

  /* ── Leave types ────────────────────────────────────────────────────────── */

  async listTypes(client, { includeInactive = false } = {}) {
    const { rows } = await client.query(
      `SELECT * FROM leave_type
        ${includeInactive ? "" : "WHERE is_active"}
        ORDER BY is_system DESC, name`,
    );
    return rows;
  },
  async findType(client, id) {
    const { rows } = await client.query("SELECT * FROM leave_type WHERE leave_type_id = $1", [id]);
    return rows[0] || null;
  },
  async findTypeByCode(client, code) {
    const { rows } = await client.query("SELECT * FROM leave_type WHERE code = $1", [code]);
    return rows[0] || null;
  },
  async insertType(client, data) {
    const { rows } = await client.query(
      `INSERT INTO leave_type (code, name, is_paid, accrual_days_per_month, max_days_per_year,
                               max_carryover_days, requires_document, counts_working_days,
                               allow_negative, is_active)
       VALUES ($1,$2,coalesce($3,true),$4,$5,coalesce($6,0),coalesce($7,false),
               coalesce($8,true),coalesce($9,false),coalesce($10,true))
       RETURNING *`,
      [data.code, data.name, data.is_paid, data.accrual_days_per_month ?? null, data.max_days_per_year ?? null,
        data.max_carryover_days, data.requires_document, data.counts_working_days, data.allow_negative, data.is_active],
    );
    return rows[0];
  },
  async updateType(client, id, patch) {
    // Named columns rather than a generic setter: `code` is what the ledger and
    // the accrual job resolve types by, and `is_system` marks the seeded set —
    // neither is patchable from an HTTP body.
    const cols = ["name", "is_paid", "accrual_days_per_month", "max_days_per_year",
      "max_carryover_days", "requires_document", "counts_working_days", "allow_negative", "is_active"];
    const sets = [];
    const params = [id];
    for (const c of cols) {
      if (patch[c] === undefined) continue;
      params.push(patch[c]);
      sets.push(`${c} = $${params.length}`);
    }
    if (!sets.length) return module.exports.findType(client, id);
    const { rows } = await client.query(
      `UPDATE leave_type SET ${sets.join(", ")} WHERE leave_type_id = $1 RETURNING *`, params);
    return rows[0] || null;
  },

  /* ── Public holidays ────────────────────────────────────────────────────── */

  async listHolidays(client, { includeInactive = false } = {}) {
    const { rows } = await client.query(
      `SELECT * FROM public_holiday
        ${includeInactive ? "" : "WHERE is_active"}
        ORDER BY is_recurring DESC, holiday_on`,
    );
    return rows;
  },
  async insertHoliday(client, data) {
    const { rows } = await client.query(
      `INSERT INTO public_holiday (holiday_on, name, is_recurring)
       VALUES ($1,$2,coalesce($3,false))
       ON CONFLICT (holiday_on) DO UPDATE SET name = EXCLUDED.name, is_recurring = EXCLUDED.is_recurring, is_active = true
       RETURNING *`,
      [data.holiday_on, data.name, data.is_recurring],
    );
    return rows[0];
  },
  async deactivateHoliday(client, id) {
    const { rows } = await client.query(
      "UPDATE public_holiday SET is_active = false WHERE public_holiday_id = $1 RETURNING *", [id]);
    return rows[0] || null;
  },

  /* ── The entitlement ledger ─────────────────────────────────────────────── */

  /** Every movement for one employee, optionally narrowed to a type/year. */
  async ledgerFor(client, { employeeId, leaveTypeId = null, year = null }) {
    const params = [employeeId];
    const wh = ["l.employee_id = $1"];
    if (leaveTypeId) { params.push(leaveTypeId); wh.push(`l.leave_type_id = $${params.length}`); }
    if (year) { params.push(year); wh.push(`l.period_year = $${params.length}`); }
    const { rows } = await client.query(
      `SELECT l.*, lt.code AS leave_type_code, lt.name AS leave_type_name
         FROM leave_ledger l
         JOIN leave_type lt ON lt.leave_type_id = l.leave_type_id
        WHERE ${wh.join(" AND ")}
        ORDER BY l.created_at`,
      params,
    );
    return rows;
  },

  async insertLedger(client, e) {
    const { rows } = await client.query(
      `INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, period_month, kind, days,
                                 leave_request_id, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [e.employee_id, e.leave_type_id, e.period_year, e.period_month ?? null, e.kind, e.days,
        e.leave_request_id ?? null, e.note ?? null, e.created_by ?? null],
    );
    return rows[0];
  },

  /** The accrual job's insert. `ON CONFLICT DO NOTHING` against
   *  `ux_leave_ledger_accrual` is what makes re-running a month free. */
  async insertAccrual(client, e) {
    const { rows } = await client.query(
      `INSERT INTO leave_ledger (employee_id, leave_type_id, period_year, period_month, kind, days, note)
       VALUES ($1,$2,$3,$4,'ACCRUAL',$5,$6)
       ON CONFLICT (employee_id, leave_type_id, period_year, period_month) WHERE kind = 'ACCRUAL'
       DO NOTHING
       RETURNING *`,
      [e.employee_id, e.leave_type_id, e.period_year, e.period_month, e.days, e.note ?? null],
    );
    return rows[0] || null;
  },

  /** Requests that could clash with a proposed one. Terminal states are
   *  excluded — a rejected or cancelled request occupies no calendar. */
  async overlappingRequests(client, { employeeId, exceptId = null }) {
    const params = [employeeId];
    let except = "";
    if (exceptId) { params.push(exceptId); except = `AND leave_request_id <> $${params.length}`; }
    const { rows } = await client.query(
      `SELECT leave_request_id, starts_on, ends_on, status
         FROM leave_request
        WHERE employee_id = $1
          AND status IN ('REQUESTED','APPROVED','TAKEN')
          AND starts_on IS NOT NULL AND ends_on IS NOT NULL
          ${except}`,
      params,
    );
    return rows;
  },

  /** Active employees for the accrual job, with the date service started and
   *  the gender that decides maternity and paternity allowances. */
  async accrualRoster(client) {
    const { rows } = await client.query(
      `SELECT employee_id, full_name, hired_on, gender
         FROM employee
        WHERE is_active
        ORDER BY employee_id`,
    );
    return rows;
  },

  /** What the leave rules need to know about one person, their working week
   *  included: leave is priced with it (leave.calendar). */
  async employeeFacts(client, employeeId) {
    const { rows } = await client.query(
      `SELECT ${FACTS} FROM employee WHERE employee_id = $1`,
      [employeeId],
    );
    return rows[0] || null;
  },

  /* ── Personal allowances (15450) ────────────────────────────────────────── */

  /** Every personal allowance, or one person's, with who and what it is for. */
  async listOverrides(client, { employeeId = null } = {}) {
    const params = [];
    let where = "";
    if (employeeId) { params.push(employeeId); where = "WHERE o.employee_id = $1"; }
    const { rows } = await client.query(
      `SELECT o.*, e.full_name AS employee_name, lt.code AS leave_type_code, lt.name AS leave_type_name,
              lt.accrual_days_per_month AS type_accrual_days_per_month,
              lt.max_days_per_year AS type_max_days_per_year,
              u.full_name AS updated_by_name
         FROM leave_entitlement_override o
         JOIN employee e ON e.employee_id = o.employee_id
         JOIN leave_type lt ON lt.leave_type_id = o.leave_type_id
         LEFT JOIN app_user u ON u.user_id = coalesce(o.updated_by, o.created_by)
         ${where}
        ORDER BY e.full_name, lt.name`,
      params,
    );
    return rows;
  },

  async findOverride(client, { employeeId, leaveTypeId }) {
    const { rows } = await client.query(
      "SELECT * FROM leave_entitlement_override WHERE employee_id = $1 AND leave_type_id = $2",
      [employeeId, leaveTypeId],
    );
    return rows[0] || null;
  },

  async findOverrideById(client, id) {
    const { rows } = await client.query("SELECT * FROM leave_entitlement_override WHERE override_id = $1", [id]);
    return rows[0] || null;
  },

  /** One allowance per person and type: setting it again replaces it. */
  async upsertOverride(client, o) {
    const { rows } = await client.query(
      `INSERT INTO leave_entitlement_override (employee_id, leave_type_id, days, effective_from, reason, created_by, updated_by)
       VALUES ($1,$2,$3,$4,$5,$6,$6)
       ON CONFLICT (employee_id, leave_type_id) DO UPDATE
          SET days = EXCLUDED.days, effective_from = EXCLUDED.effective_from, reason = EXCLUDED.reason,
              updated_by = EXCLUDED.updated_by, updated_at = now()
       RETURNING *`,
      [o.employee_id, o.leave_type_id, o.days, o.effective_from, o.reason, o.actor_id ?? null],
    );
    return rows[0];
  },

  async deleteOverride(client, id) {
    const { rows } = await client.query(
      "DELETE FROM leave_entitlement_override WHERE override_id = $1 RETURNING *", [id]);
    return rows[0] || null;
  },
};
