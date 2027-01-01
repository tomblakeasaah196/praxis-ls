/**
 * HR sanction repository (MOD-71). Disciplinary outcomes, optionally tied to the
 * query that triggered them. Standard CRUD + employee-name join + self-scoped
 * list + the approval decision and the "lift" state change (tracker I-07).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

const crud = makeRepo({ table: "hr_sanction", pk: "hr_sanction_id", activeColumn: null, orderBy: "effective_date DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: the filters list() below honours, named.
  filterable: ["employee_id", "status"],
});

function paged(rows, limit, offset) {
  const split = splitTotal(rows);
  Object.defineProperty(split.rows, "_total", { value: split.total, enumerable: false });
  Object.defineProperty(split.rows, "_page", { value: { limit, offset }, enumerable: false });
  return split.rows;
}

/**
 * `visibleToEmployee` keeps a sanction off the employee's own record until it
 * takes effect: one waiting for approval may never happen, and a declined one,
 * or a warning Praxis prepared and HR has not issued, did not.
 */
async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push("hs.employee_id = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("hs.status = $" + params.length); }
  if (q.visibleToEmployee) wh.push("hs.status IN ('ACTIVE','LIFTED','ENDED')");
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT hs.*, e.full_name AS employee_name, ${TOTAL_COL}
       FROM hr_sanction hs
       LEFT JOIN employee e ON e.employee_id = hs.employee_id
       ${where}
      ORDER BY hs.effective_date DESC, hs.created_at DESC
      LIMIT $1 OFFSET $2`,
    params,
  );
  return paged(rows, limit, offset);
}

/** One sanction as the case dialog reads it, with the query it followed. */
async function get(client, id) {
  const { rows } = await client.query(
    `SELECT hs.*, e.full_name AS employee_name, e.status = 'TERMINATED' AS employee_left,
            ui.full_name AS issued_by_name, ua.full_name AS approved_by_name,
            q.subject AS query_subject, q.body AS query_body, q.response AS query_response,
            q.responded_at AS query_responded_at, q.due_at AS query_due_at,
            q.created_at AS query_created_at
       FROM hr_sanction hs
       LEFT JOIN employee e ON e.employee_id = hs.employee_id
       LEFT JOIN app_user ui ON ui.user_id = hs.issued_by
       LEFT JOIN app_user ua ON ua.user_id = hs.approved_by
       LEFT JOIN hr_query q ON q.hr_query_id = hs.hr_query_id
      WHERE hs.hr_sanction_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** A sanction that is waiting or in effect already cites this query. */
async function liveForQuery(client, queryId) {
  const { rows } = await client.query(
    "SELECT hr_sanction_id, status FROM hr_sanction WHERE hr_query_id = $1 AND status IN ('PENDING_APPROVAL','ACTIVE','ENDED') LIMIT 1",
    [queryId],
  );
  return rows[0] || null;
}

/** Approve or decline one waiting sanction. Null when it is not waiting. */
async function decide(client, id, { approve, decidedBy = null, note = null }) {
  const { rows } = await client.query(
    `UPDATE hr_sanction
        SET status = $2, approved_by = $3, approved_at = now(), decision_note = $4
      WHERE hr_sanction_id = $1 AND status = 'PENDING_APPROVAL'
      RETURNING *`,
    [id, approve ? "ACTIVE" : "REJECTED", decidedBy, note],
  );
  return rows[0] || null;
}

/** One sanction, held for the decision taken on it in this transaction. */
async function lock(client, id) {
  const { rows } = await client.query("SELECT * FROM hr_sanction WHERE hr_sanction_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

/** A prepared warning becomes a sanction, as HR has decided it. */
async function issue(client, id, d) {
  const { rows } = await client.query(
    `UPDATE hr_sanction
        SET status = $2, type = $3, reason = $4, effective_date = $5, end_date = $6, early_reason = $7,
            query_unanswered = $8, issued_by = $9, approved_by = $10, approved_at = $11
      WHERE hr_sanction_id = $1 AND status = 'PROPOSED'
      RETURNING *`,
    [id, d.status, d.type, d.reason, d.effective_date, d.end_date, d.early_reason, d.query_unanswered,
      d.issued_by, d.approved_by || null, d.approved_at || null],
  );
  return rows[0] || null;
}

async function drop(client, id, { decidedBy = null, note }) {
  const { rows } = await client.query(
    `UPDATE hr_sanction
        SET status = 'DROPPED', approved_by = $2, approved_at = now(), decision_note = $3
      WHERE hr_sanction_id = $1 AND status = 'PROPOSED'
      RETURNING *`,
    [id, decidedBy, note],
  );
  return rows[0] || null;
}

/** End it today. An end date already past stays; one still to come is brought
 *  forward, or a suspension lifted early would go on covering its days. */
async function lift(client, id, today) {
  const { rows } = await client.query(
    "UPDATE hr_sanction SET status = 'LIFTED', end_date = LEAST(COALESCE(end_date, $2::date), $2::date) WHERE hr_sanction_id = $1 AND status = 'ACTIVE' RETURNING *",
    [id, today],
  );
  return rows[0] || null;
}

/** Suspensions whose last day is before `today`, ended. */
async function endSuspensions(client, today) {
  const { rows } = await client.query(
    `UPDATE hr_sanction SET status = 'ENDED'
      WHERE type = 'SUSPENSION' AND status = 'ACTIVE' AND end_date < $1::date
      RETURNING *`,
    [today],
  );
  return rows;
}

module.exports = { ...crud, list, get, liveForQuery, lock, issue, drop, decide, lift, endSuspensions };
