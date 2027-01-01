/**
 * Discipline cases (MOD-71, tracker I-07): ONE list over hr_query and
 * hr_sanction, which is what the merged Discipline tab reads.
 *
 * A case is a query, with the sanction that followed it if any, or a sanction
 * that stands alone. Nothing is stored for it: both tables stay as they are and
 * this reads them together, so there is no third copy to drift.
 *
 * Its stage is computed here in SQL, with the same rules as
 * @praxis/shared hrDiscipline.caseStage(), which the dialog and tests read.
 * The two are pinned together by tests/unit/hr-discipline.test.js.
 *
 * Volume. Attendance raises queries on its own, so this runs over thousands
 * of rows. One statement, one pass: the sanction per query is a LATERAL index
 * lookup on idx_hr_sanction_hr_query_id, the total is a window column, and the
 * page is LIMIT/OFFSET. No N+1, and no second count query to drift.
 */
"use strict";
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
const { hrDiscipline } = require("@praxis/shared");
const { ordered, changedAt } = require("../../../shared/records/changed-at");

const CASES = `
    SELECT 'QUERY'::text AS kind, q.hr_query_id AS case_id, q.hr_query_id, s.hr_sanction_id,
           q.employee_id, q.subject AS title, q.severity, q.source,
           q.status AS query_status, q.due_at, q.responded_at,
           s.type AS sanction_type, s.status AS sanction_status,
           q.created_at,
           CASE
             WHEN s.status = 'PROPOSED' THEN 'TO_DECIDE'
             WHEN s.status = 'PENDING_APPROVAL' THEN 'AWAITING_APPROVAL'
             WHEN s.status = 'LIFTED' THEN 'LIFTED'
             WHEN s.status IS NOT NULL THEN 'SANCTIONED'
             WHEN q.status = 'CLOSED' THEN 'CLOSED'
             WHEN q.status = 'RESPONDED' THEN 'TO_DECIDE'
             WHEN q.due_at IS NOT NULL AND q.due_at < now() THEN 'OVERDUE'
             ELSE 'AWAITING_ANSWER'
           END AS stage
      FROM hr_query q
      LEFT JOIN LATERAL (
        SELECT hr_sanction_id, type, status
          FROM hr_sanction
         WHERE hr_query_id = q.hr_query_id AND status NOT IN ('REJECTED','DROPPED')
         ORDER BY created_at DESC
         LIMIT 1
      ) s ON true
    UNION ALL
    SELECT 'SANCTION', s.hr_sanction_id, NULL, s.hr_sanction_id,
           s.employee_id, split_part(s.reason, E'\n', 1), NULL,
           CASE WHEN s.basis_query_ids IS NOT NULL THEN 'WEEKLY' END,
           NULL, NULL, NULL,
           s.type, s.status,
           s.created_at,
           CASE s.status
             WHEN 'PROPOSED' THEN 'TO_DECIDE'
             WHEN 'DROPPED' THEN 'CLOSED'
             WHEN 'PENDING_APPROVAL' THEN 'AWAITING_APPROVAL'
             WHEN 'LIFTED' THEN 'LIFTED'
             WHEN 'REJECTED' THEN 'REJECTED'
             ELSE 'SANCTIONED'
           END
      FROM hr_sanction s
     WHERE s.hr_query_id IS NULL`;

/** What needs HR first, then what waits on someone else. */
const STAGE_ORDER = `CASE c.stage
    WHEN 'TO_DECIDE' THEN 1 WHEN 'OVERDUE' THEN 2
    WHEN 'AWAITING_APPROVAL' THEN 3 WHEN 'AWAITING_ANSWER' THEN 4
    ELSE 5 END`;

const escapeLike = (s) => String(s).replace(/[\\%_]/g, (m) => `\\${m}`);

function filters(q, params) {
  const wh = [];
  const view = hrDiscipline.CASE_VIEWS.includes(q.view) ? q.view : "open";
  if (view !== "all") {
    params.push(hrDiscipline.OPEN_STAGES);
    wh.push(view === "open"
      ? `c.stage = ANY($${params.length}::text[])`
      : `c.stage <> ALL($${params.length}::text[])`);
  }
  if (q.stage && hrDiscipline.CASE_STAGES.includes(q.stage)) {
    params.push(q.stage);
    wh.push(`c.stage = $${params.length}`);
  }
  if (q.employee_id) {
    params.push(q.employee_id);
    wh.push(`c.employee_id = $${params.length}`);
  }
  if (q.q && String(q.q).trim()) {
    params.push(`%${escapeLike(String(q.q).trim())}%`);
    wh.push(`(e.full_name ILIKE $${params.length} OR c.title ILIKE $${params.length})`);
  }
  return { where: wh.length ? `WHERE ${wh.join(" AND ")}` : "", view };
}

/** A case is a query, the sanction that came of it, or both: changed when either was. */
const ORDER = ordered(
  changedAt("ANY(ARRAY['hr_query:' || c.hr_query_id, 'hr_sanction:' || c.hr_sanction_id])", "c.created_at"),
  { created_at: "c.created_at", due_at: "c.due_at" },
);

async function list(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  const { where, view } = filters(q, params);
  const { rows } = await client.query(
    `SELECT c.*, e.full_name AS employee_name, ${ORDER.changed}, ${TOTAL_COL}
       FROM (${CASES}) c
       LEFT JOIN employee e ON e.employee_id = c.employee_id
       ${where}
      ORDER BY ${ORDER.by(q, `${view === "open" ? `${STAGE_ORDER}, ` : ""}c.created_at DESC`)}, c.case_id
      LIMIT $1 OFFSET $2`,
    params,
  );
  const split = splitTotal(rows);
  Object.defineProperty(split.rows, "_total", { value: split.total, enumerable: false });
  Object.defineProperty(split.rows, "_page", { value: { limit, offset }, enumerable: false });
  return split.rows;
}

/** How many cases sit at each stage, of those the search finds: the totals above the list, in one pass. */
async function summary(client, { q } = {}) {
  const params = [];
  const { where } = filters({ view: "all", q }, params);
  const { rows } = await client.query(
    `SELECT c.stage, COUNT(*)::int AS n FROM (${CASES}) c LEFT JOIN employee e ON e.employee_id = c.employee_id ${where} GROUP BY c.stage`,
    params,
  );
  const out = Object.fromEntries(hrDiscipline.CASE_STAGES.map((s) => [s, 0]));
  for (const r of rows) out[r.stage] = r.n;
  return out;
}

module.exports = { list, summary };
