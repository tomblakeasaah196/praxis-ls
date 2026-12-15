/**
 * Employee papers (15280): the queries. Every statement is parameterised and
 * every table name is a literal.
 */
"use strict";

/** The staff document registry, with what the settings and the rules read. */
async function employeeTypes(client) {
  const { rows } = await client.query(
    `SELECT document_type_id, code, name, is_active, is_required, employee_scope,
            requires_expiry, requires_issuing_authority
       FROM party_document_type
      WHERE applies_to = 'EMPLOYEE' AND is_active = true
      ORDER BY is_required DESC, name`,
  );
  return rows;
}

async function setTypeRequirement(client, { documentTypeId, isRequired, scope }) {
  const { rows } = await client.query(
    `UPDATE party_document_type SET is_required = $2, employee_scope = $3
      WHERE document_type_id = $1 AND applies_to = 'EMPLOYEE'
      RETURNING document_type_id, code, name, is_required, employee_scope`,
    [documentTypeId, isRequired, scope],
  );
  return rows[0] || null;
}

/** What the rules need to know about a person, the employer's country included. */
const PERSON_SQL = `SELECT e.employee_id, e.full_name, e.status, e.is_driver, e.nationality, e.entity_id,
            e.papers_state,
            NULLIF(btrim(COALESCE(e.email::text, e.personal_email::text, u.email::text, '')), '') AS email,
            u.user_id AS account_user_id,
            COALESCE(ce.payroll_country, ce.country_code) AS employer_country,
            ce.legal_name AS employer_name, ce.default_language
       FROM employee e
       LEFT JOIN corporate_entity ce ON ce.entity_id = e.entity_id
       LEFT JOIN LATERAL (
         SELECT au.user_id, au.email FROM app_user au
          WHERE au.employee_id = e.employee_id ORDER BY au.created_at ASC LIMIT 1
       ) u ON true`;

async function person(client, employeeId) {
  const { rows } = await client.query(`${PERSON_SQL} WHERE e.employee_id = $1`, [employeeId]);
  return rows[0] || null;
}

/** Everyone still on the books, for the morning recompute and a settings save. */
async function people(client) {
  const { rows } = await client.query(`${PERSON_SQL} WHERE e.status IS DISTINCT FROM 'TERMINATED'`);
  return rows;
}

const DOC_COLS = `d.document_id, d.employee_id, d.document_type_id, d.title, d.expires_on, d.issued_on,
            d.document_number, d.verification_status, d.source, d.is_active, d.created_at, d.vault_id`;

async function documents(client, employeeId) {
  const { rows } = await client.query(
    `SELECT ${DOC_COLS} FROM employee_document d WHERE d.employee_id = $1 AND d.is_active = true`,
    [employeeId],
  );
  return rows;
}

/**
 * What My HR lists for the person themself: every paper on their record, and
 * the ones they sent that HR sent back (off the file, but the reason is theirs
 * to read). Newest first; a staff file is a few dozen rows at most.
 */
async function ownDocuments(client, employeeId) {
  const { rows } = await client.query(
    `SELECT ${DOC_COLS}, d.rejection_reason, t.name AS document_type_name,
            (v.storage_path IS NOT NULL AND v.storage_path NOT LIKE 'pending://%') AS has_file, v.original_name
       FROM employee_document d
       LEFT JOIN party_document_type t ON t.document_type_id = d.document_type_id
       LEFT JOIN document_vault v ON v.doc_id = d.vault_id
      WHERE d.employee_id = $1
        AND (d.is_active = true OR (d.source = 'EMPLOYEE' AND d.verification_status = 'REJECTED'))
      ORDER BY d.created_at DESC
      LIMIT 200`,
    [employeeId],
  );
  return rows;
}

async function allDocuments(client) {
  const { rows } = await client.query(`SELECT ${DOC_COLS} FROM employee_document d WHERE d.is_active = true`);
  return rows;
}

const REQUEST_COLS = `r.request_id, r.employee_id, r.document_type_id, r.note, r.due_on, r.status,
            r.employee_document_id, r.review_note, r.reviewed_at, r.submitted_at, r.created_at,
            r.reminder_count, r.last_reminded_at, r.created_by,
            t.code AS document_type_code, t.name AS document_type_name, t.requires_expiry`;

async function requests(client, employeeId, { openOnly = false } = {}) {
  const { rows } = await client.query(
    `SELECT ${REQUEST_COLS}
       FROM employee_document_request r
       JOIN party_document_type t ON t.document_type_id = r.document_type_id
      WHERE r.employee_id = $1 ${openOnly ? "AND r.status IN ('OPEN','SUBMITTED','REJECTED')" : ""}
      ORDER BY r.created_at DESC
      LIMIT 100`,
    [employeeId],
  );
  return rows;
}

async function allOpenRequests(client) {
  const { rows } = await client.query(
    `SELECT ${REQUEST_COLS}
       FROM employee_document_request r
       JOIN party_document_type t ON t.document_type_id = r.document_type_id
      WHERE r.status IN ('OPEN','SUBMITTED','REJECTED')`,
  );
  return rows;
}

async function request(client, requestId) {
  const { rows } = await client.query(
    `SELECT ${REQUEST_COLS}
       FROM employee_document_request r
       JOIN party_document_type t ON t.document_type_id = r.document_type_id
      WHERE r.request_id = $1`,
    [requestId],
  );
  return rows[0] || null;
}

async function requestForDocument(client, documentId) {
  const { rows } = await client.query(
    `SELECT ${REQUEST_COLS}
       FROM employee_document_request r
       JOIN party_document_type t ON t.document_type_id = r.document_type_id
      WHERE r.employee_document_id = $1
      ORDER BY r.created_at DESC LIMIT 1`,
    [documentId],
  );
  return rows[0] || null;
}

async function insertRequest(client, { employeeId, documentTypeId, note, dueOn, createdBy }) {
  const { rows } = await client.query(
    `INSERT INTO employee_document_request (employee_id, document_type_id, note, due_on, created_by, last_reminded_at)
     VALUES ($1, $2, $3, $4, $5, now())
     RETURNING request_id`,
    [employeeId, documentTypeId, note, dueOn, createdBy],
  );
  return rows[0];
}

async function setRequest(client, requestId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return null;
  // Keys come from this module's own callers, never from a request body.
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const { rows } = await client.query(
    `UPDATE employee_document_request SET ${sets.join(", ")} WHERE request_id = $1 RETURNING request_id`,
    [requestId, ...keys.map((k) => fields[k])],
  );
  return rows[0] || null;
}

async function bumpReminder(client, requestId) {
  await client.query(
    "UPDATE employee_document_request SET reminder_count = reminder_count + 1, last_reminded_at = now() WHERE request_id = $1",
    [requestId],
  );
}

async function setPapersState(client, employeeId, state) {
  await client.query(
    "UPDATE employee SET papers_state = $2 WHERE employee_id = $1 AND papers_state IS DISTINCT FROM $2",
    [employeeId, state],
  );
}

/* ── the link ────────────────────────────────────────────────────────────── */

async function insertLink(client, { employeeId, tokenHash, expiresAt, createdBy }) {
  const { rows } = await client.query(
    `INSERT INTO employee_document_link (employee_id, token_hash, expires_at, created_by)
     VALUES ($1, $2, $3, $4) RETURNING link_id, expires_at`,
    [employeeId, tokenHash, expiresAt, createdBy],
  );
  return rows[0];
}

/** A live link by its hash, with the person it belongs to. */
async function linkByHash(client, tokenHash) {
  const { rows } = await client.query(
    `SELECT l.link_id, l.employee_id, l.expires_at
       FROM employee_document_link l
       JOIN employee e ON e.employee_id = l.employee_id
      WHERE l.token_hash = $1 AND l.revoked_at IS NULL AND l.expires_at > now()
        AND e.status IS DISTINCT FROM 'TERMINATED'`,
    [tokenHash],
  );
  return rows[0] || null;
}

async function latestLink(client, employeeId) {
  const { rows } = await client.query(
    `SELECT link_id, expires_at, created_at FROM employee_document_link
      WHERE employee_id = $1 AND revoked_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [employeeId],
  );
  return rows[0] || null;
}

/* ── the documents ───────────────────────────────────────────────────────── */

async function document(client, documentId) {
  const { rows } = await client.query(
    `SELECT d.*, t.code AS document_type_code, t.name AS document_type_name, t.requires_expiry
       FROM employee_document d
       LEFT JOIN party_document_type t ON t.document_type_id = d.document_type_id
      WHERE d.document_id = $1`,
    [documentId],
  );
  return rows[0] || null;
}

async function setDocument(client, documentId, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return null;
  const sets = keys.map((k, i) => `${k} = $${i + 2}`);
  const { rows } = await client.query(
    `UPDATE employee_document SET ${sets.join(", ")} WHERE document_id = $1 RETURNING *`,
    [documentId, ...keys.map((k) => fields[k])],
  );
  return rows[0] || null;
}

async function setVaultReview(client, { docId, status, verifiedBy }) {
  await client.query(
    "UPDATE document_vault SET status = $2, verified_by = $3 WHERE doc_id = $1",
    [docId, status, status === "VERIFIED" ? verifiedBy || null : null],
  );
}

/** How many people sit in each state, for the roster's chips. */
async function stateCounts(client) {
  const { rows } = await client.query(
    `SELECT papers_state AS state, count(*)::int AS n FROM employee
      WHERE papers_state IS NOT NULL AND status IS DISTINCT FROM 'TERMINATED'
      GROUP BY papers_state`,
  );
  return Object.fromEntries(rows.map((r) => [r.state, r.n]));
}

/* ── Staff flags on Compliance Flags (entity_ref employee:<id>) ─────────── */

const STAFF_RULES = "rule_key LIKE 'staff.%'";

/** Live waivers on staff flags: one person's, or everybody's (entityRef null). */
async function staffWaivers(client, entityRef = null) {
  const { rows } = await client.query(
    `SELECT entity_ref, rule_key, document_type_id FROM compliance_waiver
      WHERE revoked_at IS NULL AND ${STAFF_RULES} AND ($1::text IS NULL OR entity_ref = $1)`,
    [entityRef],
  );
  return rows;
}

/** Open staff flags: one person's, or everybody's (entityRef null). */
async function openStaffFlags(client, entityRef = null) {
  const { rows } = await client.query(
    `SELECT flag_id, entity_ref, rule_key, document_type_id, severity, message FROM compliance_flag
      WHERE resolved_at IS NULL AND ${STAFF_RULES} AND ($1::text IS NULL OR entity_ref = $1)`,
    [entityRef],
  );
  return rows;
}

async function insertStaffFlag(client, entityRef, f) {
  await client.query(
    "INSERT INTO compliance_flag (rule_key, entity_ref, severity, message, document_type_id) VALUES ($1, $2, $3, $4, $5)",
    [f.rule_key, entityRef, f.severity, f.message, f.document_type_id || null],
  );
}

/** The days-left sentence moves every morning; the flag keeps its created_at. */
async function updateStaffFlag(client, flagId, f) {
  await client.query("UPDATE compliance_flag SET severity = $2, message = $3 WHERE flag_id = $1", [flagId, f.severity, f.message]);
}

async function resolveFlags(client, flagIds) {
  if (!flagIds.length) return;
  await client.query("UPDATE compliance_flag SET resolved_at = now() WHERE flag_id = ANY($1::uuid[])", [flagIds]);
}

module.exports = {
  staffWaivers, openStaffFlags, insertStaffFlag, updateStaffFlag, resolveFlags,
  employeeTypes, setTypeRequirement, person, people, documents, ownDocuments, allDocuments,
  requests, allOpenRequests, request, requestForDocument, insertRequest, setRequest, bumpReminder,
  setPapersState, insertLink, linkByHash, latestLink, document, setDocument, setVaultReview, stateCounts,
};
