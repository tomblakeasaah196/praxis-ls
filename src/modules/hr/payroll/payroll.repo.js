/**
 * Payroll repository (MOD-17). Runs (per entity+period) and their per-employee
 * items. All payroll SQL lives here.
 */
"use strict";
const { insertOne, getById, page, updateOne, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const createRun = (client, data) => insertOne(client, "payroll_run", data);
const findRun = (client, id) => getById(client, "payroll_run", "payroll_run_id", id);

/** The run, locked until the transaction ends: posting it happens once. */
async function findRunForUpdate(client, id) {
  const { rows } = await client.query("SELECT * FROM payroll_run WHERE payroll_run_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

/**
 * A validated entry already written for this run and never linked to it, if
 * any (its own entry, not a reversal). Posting the run again would book the
 * payroll twice; linking the one that exists is the repair.
 */
async function entryForRun(client, sourceDocRef) {
  const { rows } = await client.query(
    `SELECT entry_id FROM journal_entry
      WHERE source_doc_ref = $1 AND corrects_entry_id IS NULL AND status = 'validated'
        AND NOT EXISTS (SELECT 1 FROM journal_entry r WHERE r.corrects_entry_id = journal_entry.entry_id)
      ORDER BY created_at LIMIT 1`,
    [sourceDocRef],
  );
  return rows[0] ? rows[0].entry_id : null;
}

async function runByPeriod(client, entityId, periodCode) {
  const { rows } = await client.query(
    "SELECT * FROM payroll_run WHERE entity_id = $1 AND period_code = $2",
    [entityId, periodCode],
  );
  return rows[0] || null;
}

async function updateRun(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  if (!Object.keys(fields).length) return findRun(client, id);
  return updateOne(client, "payroll_run", "payroll_run_id", id, fields, "*", null, { touch: "updated_at" });
}

/**
 * "A month, the way a person types it": the code ("2026-08"), the English name
 * ("August 2026") and the French one ("août"). The French name becomes a month
 * number matched against the code, so no database locale is involved.
 * Pushes its own parameters and returns the SQL; `col` is the period column.
 */
function periodMatch(col, text, params) {
  params.push(`%${text}%`);
  const like = params.length;
  const fr = require("./period-search").frenchMonthSearch(text);
  let french = "";
  if (fr.months.length) {
    params.push(fr.months);
    french = ` OR (substr(${col}, 6, 2) = ANY($${params.length}::text[])`;
    if (fr.year) { params.push(fr.year); french += ` AND substr(${col}, 1, 4) = $${params.length}`; }
    french += ")";
  }
  return `(${col} ILIKE $${like}
            OR to_char(to_date(${col} || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY') ILIKE $${like}${french})`;
}

const ORDER = sortable("payroll_run", "r", { period_code: "r.period_code" });

/**
 * The runs the caller asked for. `withTotal` adds the count of ALL matches, for
 * a page; the whole-list read leaves it off and returns what it always did.
 * `q` finds a month (any of the three spellings) or an entity, and `status`
 * takes one state or a comma list.
 */
async function runRows(client, q, withTotal) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.entity_id) { params.push(q.entity_id); wh.push("r.entity_id = $" + params.length); }
  const statuses = String(q.status || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (statuses.length) { params.push(statuses); wh.push("r.status = ANY($" + params.length + "::text[])"); }
  const text = String(q.q || "").trim();
  if (text) {
    const month = periodMatch("r.period_code", text, params);
    params.push(`%${text}%`);
    wh.push(`(${month} OR ce.legal_name ILIKE $${params.length})`);
  }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  /* The totals ride on each run because Run History is a list of months and
   * the question it answers is "what did each month cost". They are SUMS of
   * the items, never stored: a recompute replaces the items and a stored total
   * would then describe a payroll that no longer exists. */
  const { rows } = await client.query(
    `SELECT r.*, ce.legal_name AS entity_name, ${ORDER.changed},${withTotal ? ` ${TOTAL_COL},` : ""}
            coalesce(t.headcount, 0)::int AS headcount,
            coalesce(t.gross_total, 0)::numeric(18,2) AS gross_total,
            coalesce(t.net_total, 0)::numeric(18,2) AS net_total,
            coalesce(t.employer_total, 0)::numeric(18,2) AS employer_total
       FROM payroll_run r
       LEFT JOIN corporate_entity ce ON ce.entity_id = r.entity_id
       LEFT JOIN LATERAL (
         SELECT count(*) AS headcount, sum(i.gross) AS gross_total, sum(i.net_pay) AS net_total,
                sum(coalesce((i.breakdown->>'total_employer_charges')::numeric, 0)) AS employer_total
           FROM payroll_run_item i WHERE i.payroll_run_id = r.payroll_run_id
       ) t ON true
      ${where}
      ORDER BY ${ORDER.by(q, "r.period_code DESC, r.created_at DESC")}, r.payroll_run_id DESC LIMIT $1 OFFSET $2`,
    params,
  );
  return rows;
}

const listRuns = (client, q = {}) => runRows(client, q, false);
/** One page of runs, newest month first, with the true count of matches. */
const listRunsPage = async (client, q = {}) => splitTotal(await runRows(client, q, true));

/** One run with the same totals the list carries. */
async function runWithTotals(client, id) {
  const { rows } = await client.query(
    `SELECT r.*, ce.legal_name AS entity_name,
            coalesce(t.headcount, 0)::int AS headcount,
            coalesce(t.gross_total, 0)::numeric(18,2) AS gross_total,
            coalesce(t.net_total, 0)::numeric(18,2) AS net_total
       FROM payroll_run r
       LEFT JOIN corporate_entity ce ON ce.entity_id = r.entity_id
       LEFT JOIN LATERAL (
         SELECT count(*) AS headcount, sum(i.gross) AS gross_total, sum(i.net_pay) AS net_total
           FROM payroll_run_item i WHERE i.payroll_run_id = r.payroll_run_id
       ) t ON true
      WHERE r.payroll_run_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/**
 * Who is paid for a month (14790).
 *
 * Not the active roster. Somebody who left on the 12th is inactive by the time
 * the run is computed and is owed twelve days, whether the run is computed that
 * month or in the next one (a November run on 5 December still pays whoever
 * left on the 3rd); somebody hired for next month is owed nothing yet. So:
 * employed for at least one day of the period, judged from `hired_on` and
 * `terminated_on`, with `is_active` deciding only when there is no departure to
 * go on.
 *
 * Suspended people are paid for the days before the suspension (15640,
 * PAY-02): on the run while the suspension under way began after the first day
 * of the period. `suspensions` carries every suspension that touches the
 * period, and `payroll.inputs` pays none of those days.
 *
 * The rule itself is ON_RUN, so the people left off a run (`leftOff`) are
 * exactly the ones this does not return.
 */
const ON_RUN = `(e.hired_on IS NULL OR e.hired_on <= $2::date)
        AND (e.terminated_on IS NULL OR e.terminated_on >= $1::date)
        AND (e.is_active
             OR (e.status = 'TERMINATED' AND e.terminated_on IS NOT NULL)
             OR (e.status = 'SUSPENDED' AND EXISTS (
                   SELECT 1 FROM employee_suspension s
                    WHERE s.employee_id = e.employee_id AND s.ends_on IS NULL AND s.starts_on > $1::date)))`;

async function payrollRoster(client, { entityId, from, to }) {
  const params = [from, to];
  let entity = "";
  if (entityId) { params.push(entityId); entity = `AND e.entity_id = $${params.length}`; }
  const { rows } = await client.query(
    `SELECT e.employee_id, e.entity_id, e.full_name, e.department, e.job_title,
            e.employment_type, e.cnps_number, e.base_salary, e.salary_currency, e.risk_class_rate,
            e.bank_block, e.hired_on, e.terminated_on, e.is_active, e.status,
            COALESCE((SELECT json_agg(json_build_object('from', s.starts_on, 'to', s.ends_on) ORDER BY s.starts_on)
                        FROM employee_suspension s
                       WHERE s.employee_id = e.employee_id AND s.starts_on <= $2::date
                         AND (s.ends_on IS NULL OR s.ends_on >= $1::date)), '[]'::json) AS suspensions
       FROM employee e
      WHERE ${ON_RUN}
        ${entity}
      ORDER BY e.full_name ASC`,
    params,
  );
  return rows;
}

/**
 * Who this run does NOT pay (PAY-02): nobody should find out from the payslip
 * that never came. The people the roster leaves out whom a reader could expect
 * on it: whoever the last run paid (`paidBefore`), and in this company whoever
 * is suspended the whole month, still pending with a start date in or before it
 * (or none), or left since the last run; and whoever works with no company on
 * their record, whom no payroll of any company pays. People who left long ago, or start
 * after the month, are not news. `payroll.summary.leftOff` says why each.
 */
async function leftOff(client, { entityId, from, to, paidBefore = [] }) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.entity_id, e.full_name, e.staff_no, e.status, e.hired_on, e.terminated_on,
            (SELECT min(s.starts_on) FROM employee_suspension s
              WHERE s.employee_id = e.employee_id AND s.ends_on IS NULL) AS suspended_on
       FROM employee e
      WHERE NOT (${ON_RUN} AND e.entity_id IS NOT DISTINCT FROM $3::uuid)
        AND (e.employee_id = ANY($4::uuid[])
             OR (e.entity_id IS NULL AND e.status = 'ACTIVE' AND ${ON_RUN})
             OR (e.entity_id = $3 AND (
                   e.status = 'SUSPENDED'
                   OR (e.status = 'PENDING' AND (e.hired_on IS NULL OR e.hired_on <= $2::date))
                   OR (e.status = 'TERMINATED' AND e.terminated_on >= ($1::date - interval '1 month')))))
      ORDER BY e.full_name ASC`,
    [from, to, entityId, paidBefore],
  );
  return rows;
}

/**
 * The standing pay lines (12765) in force on any day of the period, for many
 * employees at once. Bounded by the period on BOTH sides, so a line that ended
 * on the 10th is still paid for ten days.
 */
async function allowancesForPeriod(client, { employeeIds, from, to }) {
  if (!employeeIds.length) return {};
  const { rows } = await client.query(
    `SELECT * FROM employee_allowance
      WHERE employee_id = ANY($1::uuid[])
        AND (effective_on IS NULL OR effective_on <= $3::date)
        AND (ends_on IS NULL OR ends_on >= $2::date)
      ORDER BY kind ASC, label ASC`,
    [employeeIds, from, to],
  );
  const byEmployee = {};
  for (const r of rows) (byEmployee[r.employee_id] ||= []).push(r);
  return byEmployee;
}

/**
 * Year to date for a set of employees, BEFORE this period: the months already
 * paid this calendar year in runs that went through (VALIDATED or DISBURSED).
 * The payslip adds this month on top.
 */
async function yearToDate(client, { employeeIds, entityId, periodCode }) {
  if (!employeeIds.length) return {};
  const year = String(periodCode).slice(0, 4);
  const { rows } = await client.query(
    `SELECT i.employee_id,
            sum(i.gross)::numeric(18,2) AS gross,
            sum(i.net_pay)::numeric(18,2) AS net,
            sum(coalesce((i.breakdown->>'taxable_gross')::numeric, i.gross))::numeric(18,2) AS taxable,
            sum(coalesce((i.breakdown->'employee'->>'irpp')::numeric, 0)
              + coalesce((i.breakdown->'employee'->>'cac')::numeric, 0))::numeric(18,2) AS irpp,
            sum(coalesce((i.breakdown->'employee'->>'cnps_pension')::numeric, 0))::numeric(18,2) AS cnps
       FROM payroll_run_item i
       JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
      WHERE i.employee_id = ANY($1::uuid[])
        AND r.entity_id = $2
        AND r.status IN ('VALIDATED','DISBURSED')
        AND r.period_code LIKE $3 AND r.period_code < $4
      GROUP BY i.employee_id`,
    [employeeIds, entityId, `${year}-%`, periodCode],
  );
  const byEmployee = {};
  for (const r of rows) byEmployee[r.employee_id] = r;
  return byEmployee;
}

/** The same employee's item in the run for the period before, for "change vs last month". */
async function previousItems(client, { entityId, periodCode }) {
  const { rows } = await client.query(
    `SELECT i.employee_id, i.gross, i.net_pay, r.period_code, e.full_name AS employee_name
       FROM payroll_run_item i
       JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
       LEFT JOIN employee e ON e.employee_id = i.employee_id
      WHERE r.entity_id = $1
        AND r.period_code = (SELECT max(period_code) FROM payroll_run
                              WHERE entity_id = $1 AND period_code < $2 AND status <> 'REJECTED')`,
    [entityId, periodCode],
  );
  const byEmployee = {};
  for (const r of rows) byEmployee[r.employee_id] = r;
  return byEmployee;
}

const deleteItems = (client, runId) =>
  client.query("DELETE FROM payroll_run_item WHERE payroll_run_id = $1", [runId]);

/** Who a run pays, how, and into what. Bank details: read by the Pay List only. */
async function payListRows(client, runId) {
  const { rows } = await client.query(
    `SELECT i.employee_id, i.net_pay, e.full_name AS employee_name, e.staff_no, e.payment_method, e.bank_block
       FROM payroll_run_item i JOIN employee e ON e.employee_id = i.employee_id
      WHERE i.payroll_run_id = $1
      ORDER BY e.full_name`,
    [runId],
  );
  return rows;
}

const deleteRun = (client, runId) => client.query("DELETE FROM payroll_run WHERE payroll_run_id = $1", [runId]);

/** One payslip with its run and person, for a correction on the next one. */
async function paidItem(client, itemId) {
  const { rows } = await client.query(
    `SELECT i.payroll_run_item_id, i.payroll_run_id, i.employee_id, e.full_name AS employee_name,
            r.entity_id, r.period_code, r.status
       FROM payroll_run_item i
       JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
       LEFT JOIN employee e ON e.employee_id = i.employee_id
      WHERE i.payroll_run_item_id = $1`,
    [itemId],
  );
  return rows[0] || null;
}

/** Did this person leave before `date`? No payroll after that pays them. */
async function leftBefore(client, employeeId, date) {
  const { rows } = await client.query(
    "SELECT 1 FROM employee WHERE employee_id = $1 AND terminated_on IS NOT NULL AND terminated_on < $2::date",
    [employeeId, date],
  );
  return !!rows[0];
}

/**
 * Arrears recorded against this run's payslips, and the month that pays them.
 * An overpayment is a deduction like any other and shows with those.
 */
async function correctionsFor(client, runId) {
  const { rows } = await client.query(
    `SELECT i.payroll_run_item_id, i.employee_id, x.amount, x.period_code AS pay_month, x.status
       FROM payroll_run_item i
       JOIN employee_earning x ON x.source_ref = 'payslip_arrears:' || i.payroll_run_item_id::text
      WHERE i.payroll_run_id = $1 AND x.status <> 'CANCELLED'`,
    [runId],
  );
  return rows;
}

/** The companies with a deduction still running, for "what the next payroll takes". */
async function entitiesWithDeductions(client) {
  const { rows } = await client.query(
    `SELECT DISTINCT coalesce(a.entity_id, e.entity_id) AS entity_id
       FROM salary_advance a JOIN employee e ON e.employee_id = a.employee_id
      WHERE a.status = 'ACTIVE' AND coalesce(a.entity_id, e.entity_id) IS NOT NULL`,
  );
  return rows.map((r) => r.entity_id);
}

/** A user's name. Read from LIVE, where identity lives, whichever schema this is. */
async function userName(client, userId) {
  const { identityPrefix } = require("../../../shared/db/identity-schema");
  const { rows } = await client.query(`SELECT full_name FROM ${await identityPrefix(client)}app_user WHERE user_id = $1`, [userId]);
  return rows[0] ? rows[0].full_name : null;
}

const insertItem = (client, item) => insertOne(client, "payroll_run_item", item);

async function listItems(client, runId) {
  const { rows } = await client.query(
    `SELECT pri.*, e.full_name AS employee_name, e.cnps_number AS cnps_number,
            e.staff_no, e.job_title, e.department,
            -- 14820: whether the payslip email has somewhere to go, and whether
            -- the employee has confirmed receipt with their own signature.
            (NULLIF(btrim(e.email::text), '') IS NOT NULL) AS has_email,
            (SELECT max(ds.signed_at) FROM document_signature ds
              WHERE ds.entity_ref = 'payslip:' || pri.payroll_run_item_id::text
                AND ds.sign_reason = 'ACKNOWLEDGED' AND ds.revoked_at IS NULL) AS acknowledged_at
       FROM payroll_run_item pri
       LEFT JOIN employee e ON e.employee_id = pri.employee_id
      WHERE pri.payroll_run_id = $1
      ORDER BY e.full_name`,
    [runId],
  );
  return rows;
}

/** One run item, but only when it belongs to this employee (self-service
 *  payslip download — ownership enforced here, not in the handler). */
async function itemBelongsToEmployee(client, runItemId, employeeId) {
  const { rows } = await client.query(
    `SELECT pri.payroll_run_item_id, pri.gross, pri.net_pay,
            pr.period_code, pr.status
       FROM payroll_run_item pri
       JOIN payroll_run pr ON pr.payroll_run_id = pri.payroll_run_id
      WHERE pri.payroll_run_item_id = $1 AND pri.employee_id = $2
        AND pr.status IN ('VALIDATED','DISBURSED')`,
    [runItemId, employeeId],
  );
  return rows[0] || null;
}

/**
 * One employee's payslips across runs.
 *
 * Self-service (`mine`) shows a payslip once its run is VALIDATED (PAY-38): an
 * approved run can still be rejected and computed again, and the employee
 * would have read a figure that then changed. The manager's view on the profile 360 passes `includeAll` and sees
 * every stage, because "has this month's run been computed for this person"
 * is exactly the question a manager opens the 360 to answer.
 */
async function payslipsForEmployee(client, employeeId, { includeAll = false } = {}) {
  const statuses = includeAll
    ? "('COMPUTED','SUBMITTED','APPROVED','VALIDATED','DISBURSED')"
    : "('VALIDATED','DISBURSED')";
  const { rows } = await client.query(
    `SELECT pri.payroll_run_item_id, pri.gross, pri.net_pay,
            pr.period_code, pr.status, pr.entity_id,
            (SELECT max(ds.signed_at) FROM document_signature ds
              WHERE ds.entity_ref = 'payslip:' || pri.payroll_run_item_id::text
                AND ds.sign_reason = 'ACKNOWLEDGED' AND ds.revoked_at IS NULL) AS acknowledged_at
       FROM payroll_run_item pri
       JOIN payroll_run pr ON pr.payroll_run_id = pri.payroll_run_id
      WHERE pri.employee_id = $1 AND pr.status IN ${statuses}
      ORDER BY pr.period_code DESC`,
    [employeeId],
  );
  return rows;
}

/**
 * One page of the caller's own payslips, newest first, with the true total.
 *
 * `payslipsForEmployee` returns every payslip, which is right for a profile
 * 360 and wrong for a person with ten years of them. `q` matches the period the
 * way people say it ("2026-08", "August", "august 2026"); `year` is the
 * period's year. Same visibility rule as `mine`: validated runs only.
 */
async function payslipsPage(client, employeeId, q = {}) {
  const { limit, offset } = page(q);
  const params = [employeeId, limit, offset];
  const wh = ["pri.employee_id = $1", "pr.status IN ('VALIDATED','DISBURSED')"];
  if (/^\d{4}$/.test(String(q.year || ""))) {
    params.push(`${q.year}-%`);
    wh.push(`pr.period_code LIKE $${params.length}`);
  }
  const text = String(q.q || "").trim();
  // "août" and "août 2026" too: see periodMatch.
  if (text) wh.push(periodMatch("pr.period_code", text, params));
  const { rows } = await client.query(
    `SELECT pri.payroll_run_item_id, pri.gross, pri.net_pay,
            pr.period_code, pr.status, pr.entity_id,
            (SELECT max(ds.signed_at) FROM document_signature ds
              WHERE ds.entity_ref = 'payslip:' || pri.payroll_run_item_id::text
                AND ds.sign_reason = 'ACKNOWLEDGED' AND ds.revoked_at IS NULL) AS acknowledged_at,
            ${TOTAL_COL}
       FROM payroll_run_item pri
       JOIN payroll_run pr ON pr.payroll_run_id = pri.payroll_run_id
      WHERE ${wh.join(" AND ")}
      ORDER BY pr.period_code DESC
      LIMIT $2 OFFSET $3`,
    params,
  );
  return splitTotal(rows);
}

/**
 * What attendance charged each employee for the month (0697/0698).
 *
 * The amounts are the ones frozen when each day was settled: recomputing them
 * here from today's salary would price a January absence at a June salary.
 *
 * `justified` days are excluded from the deduction and from nothing else: a
 * waived lateness still happened, and the count is what a manager reviews.
 *
 * Unpaid leave is NOT here: payroll reads the approved requests (leave.pay),
 * because the settled days know nothing of leave still to come.
 *
 * The period is a month code ('2026-08'); the window is the calendar month,
 * which is what `payroll_run.period_code` has always meant.
 */
async function attendanceInputs(client, periodCode) {
  const { rows } = await client.query(
    `WITH period_window AS (
       SELECT (to_date($1, 'YYYY-MM'))::date AS from_date,
              (to_date($1, 'YYYY-MM') + interval '1 month - 1 day')::date AS to_date
     )
     SELECT d.employee_id,
            -- Off GROSS: time not worked and not earned.
            coalesce(sum(d.deduction_amount) FILTER (WHERE NOT d.justified), 0)::numeric(18,2) AS attendance_deduction,
            count(*) FILTER (WHERE d.status = 'LATE' AND NOT d.justified)::int AS late_days,
            count(*) FILTER (WHERE d.status = 'ABSENT' AND NOT d.justified)::int AS absent_days,
            count(*) FILTER (WHERE d.justified)::int AS waived_days
       FROM attendance_day d
       CROSS JOIN period_window w
      WHERE d.work_date BETWEEN w.from_date AND w.to_date
      GROUP BY d.employee_id`,
    [periodCode],
  );
  const byEmployee = {};
  for (const r of rows) byEmployee[r.employee_id] = r;
  return byEmployee;
}

/** The dates of [from, to] attendance has settled for anybody in this company. */
async function settledDates(client, { entityId, from, to }) {
  const { rows } = await client.query(
    `SELECT DISTINCT to_char(d.work_date, 'YYYY-MM-DD') AS date
       FROM attendance_day d JOIN employee e ON e.employee_id = d.employee_id
      WHERE d.work_date BETWEEN $1::date AND $2::date AND e.entity_id = $3`,
    [from, to, entityId],
  );
  return rows.map((r) => r.date);
}

/** These people's payslips in the runs already paid or validated for `periods`. */
async function paidMonths(client, { entityId, employeeIds, periods }) {
  if (!employeeIds.length || !periods.length) return [];
  const { rows } = await client.query(
    `SELECT i.employee_id, r.period_code, i.breakdown
       FROM payroll_run_item i JOIN payroll_run r ON r.payroll_run_id = i.payroll_run_id
      WHERE r.entity_id = $1 AND r.period_code = ANY($2::text[])
        AND r.status IN ('VALIDATED','DISBURSED')
        AND i.employee_id = ANY($3::uuid[])`,
    [entityId, periods, employeeIds],
  );
  return rows;
}

/** Where a company is, for the one country payroll knows. */
async function entityForPayroll(client, entityId) {
  const { rows } = await client.query(
    "SELECT entity_id, legal_name, country_code, payroll_country FROM corporate_entity WHERE entity_id = $1",
    [entityId],
  );
  return rows[0] || null;
}

/** What the working calendar reads about these people. `columns` is leave.calendar's own list. */
async function calendarFacts(client, employeeIds, columns) {
  const { rows } = await client.query(`SELECT ${columns} FROM employee WHERE employee_id = ANY($1::uuid[])`, [employeeIds]);
  return rows;
}

// ── G18: effective-dated payroll config ─────────────────────────────────────

/** The most recent config effective on or before `onOrBefore` for an entity. */
async function configForPeriod(client, entityId, onOrBefore) {
  const { rows } = await client.query(
    `SELECT * FROM payroll_config
      WHERE entity_id = $1 AND effective_date <= $2
      ORDER BY effective_date DESC LIMIT 1`,
    [entityId, onOrBefore],
  );
  return rows[0] || null;
}

/** Upsert a config row (one per entity + effective date). */
async function upsertConfig(client, { entityId, effectiveDate, config, actorUserId }) {
  const { rows } = await client.query(
    `INSERT INTO payroll_config (entity_id, effective_date, config, created_by)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (entity_id, effective_date)
       DO UPDATE SET config = EXCLUDED.config, created_by = EXCLUDED.created_by
     RETURNING *`,
    [entityId, effectiveDate, JSON.stringify(config), actorUserId || null],
  );
  return rows[0];
}

/** Full history for an entity, newest first. */
/** COMPUTED runs whose month ends on or after `from` (a rate change reaches them). */
async function computedRunsFrom(client, from) {
  const { rows } = await client.query(
    `SELECT payroll_run_id, period_code
       FROM payroll_run
      WHERE status = 'COMPUTED'
        AND (to_date(period_code, 'YYYY-MM') + interval '1 month' - interval '1 day')::date >= $1::date
      ORDER BY period_code`,
    [from],
  );
  return rows;
}

/** The active jurisdiction holding payroll codes (one per tenant in practice). */
async function payrollJurisdiction(client) {
  const { rows } = await client.query(
    `SELECT j.jurisdiction_id, j.name, j.country_code
       FROM tax_jurisdiction j
      WHERE j.is_active
      ORDER BY EXISTS (SELECT 1 FROM tax_code t WHERE t.jurisdiction_id = j.jurisdiction_id AND t.kind = 'PAYROLL') DESC,
               j.name
      LIMIT 1`,
  );
  return rows[0] || null;
}

/** Every version of every PAYROLL code of a jurisdiction, newest first per code. */
async function payrollCodes(client, jurisdictionId) {
  const { rows } = await client.query(
    `SELECT tax_code_id, code, kind, rate_percent, base_rule, applies_to, recoverable,
            posts_debit_account, posts_credit_account, brackets,
            to_char(effective_from, 'YYYY-MM-DD') AS effective_from,
            to_char(effective_to, 'YYYY-MM-DD') AS effective_to, legal_reference
       FROM tax_code
      WHERE jurisdiction_id = $1 AND kind = 'PAYROLL'
      ORDER BY code, effective_from DESC`,
    [jurisdictionId],
  );
  return rows;
}

/**
 * The CNPS work injury rates held on staff files, and how many people hold
 * each. A person's own rate wins over the code's (payroll.rules), so changing
 * the code changes nothing for them, and the Rates window has to say so.
 */
async function ownInjuryRates(client) {
  const { rows } = await client.query(
    `SELECT risk_class_rate::float AS rate, count(*)::int AS people
       FROM employee WHERE status <> 'TERMINATED' AND risk_class_rate > 0
      GROUP BY risk_class_rate ORDER BY risk_class_rate`,
  );
  return rows;
}

async function listConfig(client, entityId) {
  const { rows } = await client.query(
    "SELECT * FROM payroll_config WHERE entity_id = $1 ORDER BY effective_date DESC",
    [entityId],
  );
  return rows;
}

module.exports = {
  createRun, findRun, findRunForUpdate, computedRunsFrom, payrollJurisdiction, payrollCodes, ownInjuryRates, entryForRun, runByPeriod, updateRun, listRuns, listRunsPage, runWithTotals, deleteItems, deleteRun, insertItem, listItems,
  payListRows, paidItem, leftBefore, correctionsFor, entitiesWithDeductions, userName,
  payrollRoster, leftOff, allowancesForPeriod, yearToDate, previousItems,
  payslipsForEmployee, payslipsPage, itemBelongsToEmployee, attendanceInputs, settledDates, paidMonths, entityForPayroll, calendarFacts,
  configForPeriod, upsertConfig, listConfig,
};
