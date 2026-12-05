/** Salary advance requests (14810): the employee's own ask, before it is a deduction. */
"use strict";

const SELECT = `
  SELECT r.*,
         s.verify_code, s.signed_at AS signature_signed_at
    FROM salary_advance_request r
    LEFT JOIN LATERAL (
      SELECT ds.verify_code, ds.signed_at
        FROM document_signature ds
       WHERE ds.entity_ref = 'salary_advance_agreement:' || r.salary_advance_request_id::text
         AND ds.revoked_at IS NULL
       ORDER BY ds.signed_at DESC
       LIMIT 1
    ) s ON true`;

async function get(client, id) {
  const { rows } = await client.query(`${SELECT} WHERE r.salary_advance_request_id = $1`, [id]);
  return rows[0] || null;
}

/** HR's list, newest first; `status` narrows it to one state. */
async function list(client, { status = null, employeeId = null } = {}) {
  const params = [];
  const wh = [];
  // One state, or a comma list ("REQUESTED,AWAITING_SIGNATURE"): the decision
  // queue asks for exactly the open ones instead of filtering the newest 200.
  const statuses = String(status || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (statuses.length) { params.push(statuses); wh.push(`r.status = ANY($${params.length}::text[])`); }
  if (employeeId) { params.push(employeeId); wh.push(`r.employee_id = $${params.length}`); }
  const { rows } = await client.query(
    `${SELECT} ${wh.length ? `WHERE ${wh.join(" AND ")}` : ""} ORDER BY r.created_at DESC LIMIT 200`,
    params,
  );
  return rows;
}

/**
 * One page of one employee's requests with the true total (My HR). `status` is
 * a comma list, so the Overview can ask only for "AWAITING_SIGNATURE".
 */
async function pageFor(client, employeeId, q = {}) {
  const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");
  const { limit, offset } = page(q);
  const params = [employeeId, limit, offset];
  const wh = ["r.employee_id = $1"];
  const statuses = String(q.status || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (statuses.length) { params.push(statuses); wh.push(`r.status = ANY($${params.length}::text[])`); }
  const text = String(q.q || "").trim();
  if (text) {
    params.push(`%${text}%`);
    wh.push(`(r.status ILIKE $${params.length} OR r.first_period_code ILIKE $${params.length} OR coalesce(r.reason, '') ILIKE $${params.length})`);
  }
  const { rows } = await client.query(
    `${SELECT.replace("SELECT r.*,", `SELECT r.*, ${TOTAL_COL},`)}
      WHERE ${wh.join(" AND ")}
      ORDER BY r.created_at DESC
      LIMIT $2 OFFSET $3`,
    params,
  );
  return splitTotal(rows);
}

/** The request this employee already has in flight, if any. */
async function openFor(client, employeeId) {
  const { rows } = await client.query(
    `SELECT salary_advance_request_id, status FROM salary_advance_request
      WHERE employee_id = $1 AND status IN ('AWAITING_SIGNATURE', 'REQUESTED')
      LIMIT 1`,
    [employeeId],
  );
  return rows[0] || null;
}

/** Who the employee is, and who employs them, as the agreement will name them. */
async function employeeSnapshot(client, employeeId) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.full_name, e.staff_no, e.entity_id, ce.legal_name AS employer_name
       FROM employee e
       LEFT JOIN corporate_entity ce ON ce.entity_id = e.entity_id
      WHERE e.employee_id = $1`,
    [employeeId],
  );
  return rows[0] || null;
}

async function insert(client, row) {
  const { rows } = await client.query(
    `INSERT INTO salary_advance_request
       (doc_number, employee_id, entity_id, employee_name, staff_no, employer_name, currency,
        amount, instalments, instalment_amount, first_period_code, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING salary_advance_request_id`,
    [row.doc_number, row.employee_id, row.entity_id, row.employee_name, row.staff_no, row.employer_name,
      row.currency, row.amount, row.instalments, row.instalment_amount, row.first_period_code, row.created_by],
  );
  return rows[0].salary_advance_request_id;
}

/* The columns a transition may set. A fixed list: the keys are interpolated. */
const PATCHABLE = ["status", "signed_at", "signed_language", "salary_advance_id", "decided_by", "decided_at", "decline_reason"];

/**
 * Move a request from one of `from` to a new state. Returns null when it was no
 * longer in any of them (somebody else got there first), so a double click on
 * Approve cannot create two deductions.
 */
async function transition(client, id, { from, patch }) {
  const sets = [];
  const params = [id, from];
  for (const c of PATCHABLE) {
    if (patch[c] === undefined) continue;
    params.push(patch[c]);
    sets.push(`${c} = $${params.length}`);
  }
  const { rows } = await client.query(
    `UPDATE salary_advance_request SET ${sets.join(", ")}, updated_at = now()
      WHERE salary_advance_request_id = $1 AND status = ANY($2::text[])
      RETURNING salary_advance_request_id`,
    params,
  );
  return rows[0] ? rows[0].salary_advance_request_id : null;
}

module.exports = { get, list, pageFor, openFor, employeeSnapshot, insert, transition };
