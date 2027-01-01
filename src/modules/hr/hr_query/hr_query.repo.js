/**
 * HR query repository (MOD-71). Disciplinary queries issued to an employee, which
 * the employee can respond to. Standard CRUD via the kit + an employee-name join
 * for the admin list, a self-scoped list, a guarded self-response update, and
 * the close / reopen a sanction decision drives (tracker I-07).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

const crud = makeRepo({ table: "hr_query", pk: "hr_query_id", activeColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: the filters list() below honours, named.
  filterable: ["employee_id", "status"],
});

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const wh = [];
  if (q.employee_id) { params.push(q.employee_id); wh.push("hq.employee_id = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("hq.status = $" + params.length); }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const { rows } = await client.query(
    `SELECT hq.*, e.full_name AS employee_name, ${TOTAL_COL}
       FROM hr_query hq
       LEFT JOIN employee e ON e.employee_id = hq.employee_id
       ${where}
      ORDER BY hq.created_at DESC
      LIMIT $1 OFFSET $2`,
    params,
  );
  return paged(rows, limit, offset);
}

/** The page plus its true total, on the same non-enumerable properties the
 *  shared kit's list uses, so makeController reports `meta.total`. */
function paged(rows, limit, offset) {
  const split = splitTotal(rows);
  Object.defineProperty(split.rows, "_total", { value: split.total, enumerable: false });
  Object.defineProperty(split.rows, "_page", { value: { limit, offset }, enumerable: false });
  return split.rows;
}

/**
 * One query as the case dialog reads it: the employee, who raised it, who
 * closed it, and every sanction that cites it: the live one first, then the
 * declined ones newest first, so the record shows a decline as well as what
 * replaced it. Status before time, because two decisions taken in one
 * transaction share a created_at.
 */
async function get(client, id) {
  const { rows } = await client.query(
    `SELECT hq.*, e.full_name AS employee_name, e.status = 'TERMINATED' AS employee_left,
            ui.full_name AS issued_by_name, uc.full_name AS closed_by_name,
            ur.full_name AS answer_recorded_by_name,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'hr_sanction_id', s.hr_sanction_id, 'type', s.type, 'status', s.status,
                       'reason', s.reason, 'effective_date', s.effective_date, 'end_date', s.end_date,
                       'query_unanswered', s.query_unanswered, 'decision_note', s.decision_note,
                       'approved_at', s.approved_at, 'created_at', s.created_at)
                     ORDER BY (s.status IN ('REJECTED','DROPPED')), s.created_at DESC)
                FROM hr_sanction s WHERE s.hr_query_id = hq.hr_query_id
            ), '[]'::json) AS sanctions
       FROM hr_query hq
       LEFT JOIN employee e ON e.employee_id = hq.employee_id
       LEFT JOIN app_user ui ON ui.user_id = hq.issued_by
       LEFT JOIN app_user uc ON uc.user_id = hq.closed_by
       LEFT JOIN app_user ur ON ur.user_id = hq.answer_recorded_by
      WHERE hq.hr_query_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** The query, locked for a decision taken on it in this transaction. */
async function lockForDecision(client, id) {
  const { rows } = await client.query("SELECT * FROM hr_query WHERE hr_query_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

/** The employee answers their own OPEN query. Guarded by employee_id so a user
 *  can never respond to someone else's. Returns null if not theirs/not OPEN.
 *  A late answer is still taken: the deadline lets HR act, it does not silence
 *  the employee. */
async function respond(client, id, employeeId, response) {
  const { rows } = await client.query(
    `UPDATE hr_query
        SET response = $3, status = 'RESPONDED', responded_at = now()
      WHERE hr_query_id = $1 AND employee_id = $2 AND status = 'OPEN'
      RETURNING *`,
    [id, employeeId, response],
  );
  return rows[0] || null;
}

/** HR writes down an answer given on paper. A day before today is stored at
 *  noon there, so no reader's time zone can move it to another date. */
async function recordAnswer(client, id, { response, recordedBy = null, answeredOn = null, timeZone = "UTC" }) {
  const { rows } = await client.query(
    `UPDATE hr_query
        SET response = $2, status = 'RESPONDED', answer_recorded_by = $3,
            responded_at = CASE WHEN $4::date IS NULL THEN now() ELSE ($4::date + time '12:00') AT TIME ZONE $5 END
      WHERE hr_query_id = $1 AND status = 'OPEN'
      RETURNING *`,
    [id, response, recordedBy, answeredOn, timeZone],
  );
  return rows[0] || null;
}

/**
 * The days an automatic query is about that still cost something: the one it
 * was raised for, or each late day of the week it lists.
 */
async function chargedDays(client, row) {
  if (!row || !row.source || row.source === "MANUAL") return [];
  const listed = row.details && Array.isArray(row.details.days) ? row.details.days.map((d) => d.work_date) : [];
  const { rows } = await client.query(
    `SELECT attendance_day_id, work_date, deduction_amount
       FROM attendance_day
      WHERE employee_id = $1 AND NOT justified AND deduction_amount > 0
        AND (hr_query_id = $2 OR work_date = ANY($3::date[]))
      ORDER BY work_date`,
    [row.employee_id, row.hr_query_id, listed],
  );
  return rows;
}

/** Close a query that is not closed yet. Returns null when it already was. */
async function close(client, id, { closedBy = null, note = null } = {}) {
  const { rows } = await client.query(
    `UPDATE hr_query
        SET status = 'CLOSED', closed_at = now(), closed_by = $2, close_note = $3
      WHERE hr_query_id = $1 AND status <> 'CLOSED'
      RETURNING *`,
    [id, closedBy, note],
  );
  return rows[0] || null;
}

/** Put a query back where it was before a decision that has been declined:
 *  answered if it has an answer, open otherwise. */
async function reopen(client, id) {
  const { rows } = await client.query(
    `UPDATE hr_query
        SET status = CASE WHEN response IS NOT NULL THEN 'RESPONDED' ELSE 'OPEN' END,
            closed_at = NULL, closed_by = NULL, close_note = NULL
      WHERE hr_query_id = $1 AND status = 'CLOSED'
      RETURNING *`,
    [id],
  );
  return rows[0] || null;
}

/** Close every query a warning answers for that is still open, with one note. */
async function closeMany(client, ids, { closedBy = null, note }) {
  const { rows } = await client.query(
    `UPDATE hr_query SET status = 'CLOSED', closed_at = now(), closed_by = $2, close_note = $3
      WHERE hr_query_id = ANY($1::uuid[]) AND status <> 'CLOSED'
      RETURNING hr_query_id`,
    [ids, closedBy, note],
  );
  return rows.map((r) => r.hr_query_id);
}

/** Undo closeMany: only the ones it closed, which its note names. */
async function reopenMany(client, ids, { note }) {
  await client.query(
    `UPDATE hr_query
        SET status = CASE WHEN response IS NOT NULL THEN 'RESPONDED' ELSE 'OPEN' END,
            closed_at = NULL, closed_by = NULL, close_note = NULL
      WHERE hr_query_id = ANY($1::uuid[]) AND status = 'CLOSED' AND close_note = $2`,
    [ids, note],
  );
}

module.exports = { ...crud, list, get, lockForDecision, respond, recordAnswer, chargedDays, close, closeMany, reopen, reopenMany };
