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
    `SELECT hq.*, e.full_name AS employee_name,
            ui.full_name AS issued_by_name, uc.full_name AS closed_by_name,
            COALESCE((
              SELECT json_agg(json_build_object(
                       'hr_sanction_id', s.hr_sanction_id, 'type', s.type, 'status', s.status,
                       'reason', s.reason, 'effective_date', s.effective_date, 'end_date', s.end_date,
                       'query_unanswered', s.query_unanswered, 'decision_note', s.decision_note,
                       'approved_at', s.approved_at, 'created_at', s.created_at)
                     ORDER BY (s.status = 'REJECTED'), s.created_at DESC)
                FROM hr_sanction s WHERE s.hr_query_id = hq.hr_query_id
            ), '[]'::json) AS sanctions
       FROM hr_query hq
       LEFT JOIN employee e ON e.employee_id = hq.employee_id
       LEFT JOIN app_user ui ON ui.user_id = hq.issued_by
       LEFT JOIN app_user uc ON uc.user_id = hq.closed_by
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

module.exports = { ...crud, list, get, lockForDecision, respond, close, reopen };
