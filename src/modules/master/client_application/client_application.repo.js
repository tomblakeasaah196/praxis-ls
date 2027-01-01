/** The Account Opening Form B2B (15620). All its SQL lives here. */
"use strict";
const { paperOf } = require("@praxis/shared/rules/same-paper");
const { insertOne, updateOne, jsonbFields } = require("../../../shared/db/query-helpers");
const { isSamePaper } = require("../party_document_type/party_document_type.twins");
const { acrossTheWall } = require("../../../shared/db/viewer");
const { sortable } = require("../../../shared/records/changed-at");
const { companyToday } = require("../../../services/documents/numbering.service");

const FORM_JSON = ["declaration_eu", "declaration_other", "payment_note", "layout"];
const APP_JSON = ["answers", "possible_matches", "form_snapshot"];

/* ── The form: one per corporate entity ───────────────────────────────────── */

const FORM_COLS = ["is_enabled", "declaration_eu", "declaration_other", "payment_note", "notify_emails", "sepa_creditor_id", "terms_doc_key", "updated_by", "link_token",
  "layout", "layout_version", "layout_updated_at", "layout_updated_by", "notify_user_ids"];

async function form(client, entityId) {
  const { rows } = await client.query("SELECT * FROM client_application_form WHERE entity_id = $1", [entityId]);
  return rows[0] || null;
}

/** The form a public link opens, with the company it speaks for. */
async function formByToken(client, token) {
  const { rows } = await client.query(
    `SELECT f.*, e.legal_name AS entity_name, e.trading_name AS entity_trading_name, e.country_code AS entity_country,
            e.default_language AS entity_language, e.is_active AS entity_active
       FROM client_application_form f
       JOIN corporate_entity e ON e.entity_id = f.entity_id
      WHERE f.link_token = $1`,
    [token],
  );
  return rows[0] || null;
}

const insertForm = (client, data) => insertOne(client, "client_application_form", jsonbFields(data, FORM_JSON), "*", ["entity_id", ...FORM_COLS]);

const updateForm = (client, entityId, patch) =>
  updateOne(client, "client_application_form", "entity_id", entityId, jsonbFields(patch, FORM_JSON), "*", FORM_COLS, { touch: "updated_at" });

/** Every company the form may speak for, with its form when it has one. */
async function companies(client) {
  const { rows } = await client.query(
    `SELECT e.entity_id, e.code, e.legal_name, e.trading_name, e.country_code, e.default_language, e.is_active,
            f.link_token, f.is_enabled, f.declaration_eu, f.declaration_other, f.payment_note,
            f.notify_emails, f.notify_user_ids, f.sepa_creditor_id, f.terms_doc_key, f.updated_at,
            f.layout_version, (f.layout IS NOT NULL AND f.layout <> '{}'::jsonb) AS customised
       FROM corporate_entity e
       LEFT JOIN client_application_form f ON f.entity_id = e.entity_id
      WHERE e.is_active IS NOT FALSE
        AND COALESCE(e.registration_status, 'ACTIVE') NOT IN ('DEACTIVATED', 'ARCHIVED')
      ORDER BY e.legal_name`,
  );
  return rows;
}

/* ── Applications ─────────────────────────────────────────────────────────── */

const APP_COLS = [
  "client_application_id", "ref", "entity_id", "status", "language", "answers", "company_name", "country_code", "signatory_name",
  "signatory_email", "supplier_name", "declaration_text", "payment_note_text", "follow_token_hash", "revision",
  "client_id", "possible_matches", "stamp_doc_id", "signed_at", "submitted_at", "returned_reason", "returned_at",
  "returned_by", "decided_at", "decided_note", "signed_copy_sent_at", "team_notified_at", "decision_mail_sent_at",
  "portal_invited_at", "mail_error", "form_snapshot", "unsigned_reminded_at", "unsigned_mail_sent_at", "undecided_alerted_at",
];

const insert = (client, data) => insertOne(client, "client_application", jsonbFields(data, APP_JSON), "*", APP_COLS);

const update = (client, id, patch) =>
  updateOne(client, "client_application", "client_application_id", id, jsonbFields(patch, APP_JSON), "*", APP_COLS, { touch: "updated_at" });

async function get(client, id) {
  const { rows } = await client.query(
    `SELECT a.*, e.legal_name AS entity_name, cm.name AS client_name, cm.registration_status AS client_status,
            cm.ref AS client_ref
       FROM client_application a
       JOIN corporate_entity e ON e.entity_id = a.entity_id
       LEFT JOIN client_master cm ON cm.client_id = a.client_id
      WHERE a.client_application_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** Locked for the rest of the transaction: a status move reads what it changes. */
async function lock(client, id) {
  const { rows } = await client.query("SELECT * FROM client_application WHERE client_application_id = $1 FOR UPDATE", [id]);
  return rows[0] || null;
}

async function byFollowHash(client, hash) {
  const { rows } = await client.query("SELECT * FROM client_application WHERE follow_token_hash = $1", [hash]);
  return rows[0] || null;
}

/** The day an application came: signed and sent, or begun while it waits for its signature. */
const SENT_ON = "COALESCE(a.submitted_at, a.created_at)";
const ORDER = sortable("client_application", "a", { submitted_at: SENT_ON });

/**
 * The list. `OPEN` is what still needs somebody: waiting for its signature,
 * waiting for the chain, or back with the applicant.
 */
async function list(client, { status = null, entityId = null, sort } = {}) {
  const where = [];
  const params = [];
  if (status === "OPEN") where.push("a.status IN ('SUBMITTED', 'RETURNED', 'AWAITING_SIGNATURE')");
  else if (status) {
    params.push(status);
    where.push(`a.status = $${params.length}`);
  }
  if (entityId) {
    params.push(entityId);
    where.push(`a.entity_id = $${params.length}`);
  }
  const { rows } = await client.query(
    `SELECT a.client_application_id, a.ref, a.status, a.language, a.company_name, a.country_code,
            a.signatory_name, a.signatory_email, a.entity_id, e.legal_name AS entity_name,
            a.client_id, a.revision, a.possible_matches, a.signed_at, a.submitted_at, a.returned_at,
            a.decided_at, a.created_at, a.updated_at, ${ORDER.changed}
       FROM client_application a
       JOIN corporate_entity e ON e.entity_id = a.entity_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY ${ORDER.by({ sort }, `${SENT_ON} DESC`)}, a.client_application_id
      LIMIT 500`,
    params,
  );
  return rows;
}

/**
 * The next reference, AO-<year>-<nnnn>. Taken under a transaction-scoped
 * advisory lock, so two applications signed in the same second cannot read
 * the same last number.
 */
async function nextRef(client) {
  const year = (await companyToday(client)).slice(0, 4);
  await client.query("SELECT pg_advisory_xact_lock(hashtext('client_application.ref'))");
  const prefix = `AO-${year}-`;
  const { rows } = await client.query(
    "SELECT max(substr(ref, length($1) + 1)::int) AS n FROM client_application WHERE ref LIKE $1 || '%' AND substr(ref, length($1) + 1) ~ '^[0-9]+$'",
    [prefix],
  );
  const n = (rows[0] && Number(rows[0].n)) || 0;
  return `${prefix}${String(n + 1).padStart(4, "0")}`;
}

/* ── Papers ───────────────────────────────────────────────────────────────── */

async function documents(client, applicationId) {
  const { rows } = await client.query(
    `SELECT d.application_document_id, d.kind, d.doc_id, d.original_name, d.content_type, d.byte_size, d.created_at,
            v.content_hash
       FROM client_application_document d
       LEFT JOIN document_vault v ON v.doc_id = d.doc_id
      WHERE d.client_application_id = $1 AND d.is_active
      ORDER BY d.kind, d.created_at`,
    [applicationId],
  );
  return rows;
}

/** A paper sent again replaces the earlier one of its kind; OTHER papers add up. */
async function addDocument(client, { applicationId, kind, docId, originalName, contentType, byteSize }) {
  if (kind !== "OTHER") {
    await client.query(
      "UPDATE client_application_document SET is_active = false WHERE client_application_id = $1 AND kind = $2 AND is_active",
      [applicationId, kind],
    );
  }
  const { rows } = await client.query(
    `INSERT INTO client_application_document (client_application_id, kind, doc_id, original_name, content_type, byte_size)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [applicationId, kind, docId, originalName || null, contentType || null, byteSize || null],
  );
  return rows[0];
}

async function removeDocument(client, { applicationId, documentId }) {
  const { rowCount } = await client.query(
    "UPDATE client_application_document SET is_active = false WHERE client_application_id = $1 AND application_document_id = $2 AND is_active",
    [applicationId, documentId],
  );
  return rowCount > 0;
}

/**
 * The party document type a paper is filed under on the client (0511 seeds). A
 * company that switched the shipped entry off and keeps the same paper under a
 * name of its own has it filed there, where its clients are checked for it.
 */
async function documentTypeId(client, code) {
  const { rows } = await client.query("SELECT document_type_id FROM party_document_type WHERE code = $1 AND is_active LIMIT 1", [code]);
  if (rows[0]) return rows[0].document_type_id;
  const own = (await documentTypes(client)).find((t) => paperOf(t.name) === code);
  return own ? own.document_type_id : null;
}

/**
 * An entry of the company's document list, when it is still in use; else the
 * one in use that is the same paper. An application is filed on the form it was
 * filled on, and that form may name a line switched off since for its twin.
 */
async function activeTypeId(client, id) {
  if (!id) return null;
  const { rows } = await client.query("SELECT document_type_id, name, is_active FROM party_document_type WHERE document_type_id = $1", [id]);
  if (!rows[0]) return null;
  if (rows[0].is_active) return rows[0].document_type_id;
  const twin = (await documentTypes(client)).find((t) => isSamePaper(t, rows[0]));
  return twin ? twin.document_type_id : null;
}

/** The documents a client may be asked for, for the form's editor: the company's own list. */
async function documentTypes(client) {
  const { rows } = await client.query(
    `SELECT document_type_id, code, name, is_required, required_for_activation, applies_to_countries, exempt_outside_country
       FROM party_document_type
      WHERE is_active AND applies_to IN ('CLIENT', 'BOTH', 'ALL')
      ORDER BY required_for_activation DESC, name`,
  );
  return rows;
}

/** The types a client already has on file, whatever their check says except refused. */
async function typesOnFile(client, clientId) {
  const { rows } = await client.query(
    "SELECT DISTINCT document_type_id FROM client_document WHERE client_id = $1 AND document_type_id IS NOT NULL AND verification_status <> 'REJECTED'",
    [clientId],
  );
  return new Set(rows.map((r) => String(r.document_type_id)));
}

/** Papers of an application whose kind its form no longer asks for: taken off, their bytes kept in the vault. */
async function dropDocumentsNotIn(client, applicationId, kinds) {
  await client.query(
    "UPDATE client_application_document SET is_active = false WHERE client_application_id = $1 AND is_active AND NOT (kind = ANY($2::text[]))",
    [applicationId, kinds],
  );
}

/* ── What waits too long ──────────────────────────────────────────────────── */

/**
 * Claim the applications started and never signed: a day old, no more than a
 * week, once per round (sending one back to correct opens a new one). Not
 * claimed when the same person has another application with us that is newer or
 * signed: they have finished, on the other one.
 */
async function claimUnsigned(client, { afterHours, maxDays, limit }) {
  const { rows } = await client.query(
    `UPDATE client_application t
        SET unsigned_reminded_at = now()
      WHERE t.client_application_id IN (
              SELECT a.client_application_id FROM client_application a
               WHERE a.status IN ('AWAITING_SIGNATURE', 'RETURNED') AND a.unsigned_reminded_at IS NULL
                 AND GREATEST(a.updated_at, COALESCE(a.returned_at, a.updated_at)) <= now() - make_interval(hours => $1)
                 AND COALESCE(a.returned_at, a.created_at) >= now() - make_interval(days => $2)
                 AND NOT EXISTS (
                       SELECT 1 FROM client_application b
                        WHERE b.entity_id = a.entity_id AND b.signatory_email = a.signatory_email
                          AND b.client_application_id <> a.client_application_id
                          AND (b.created_at > a.created_at OR b.status IN ('SUBMITTED', 'APPROVED')))
               ORDER BY a.created_at
               LIMIT $3
               FOR UPDATE SKIP LOCKED)
      RETURNING t.*`,
    [afterHours, maxDays, limit],
  );
  return rows;
}

/** Claim the signed applications nobody has decided, once per signature. */
async function claimUndecided(client, { afterHours, limit }) {
  const { rows } = await client.query(
    `UPDATE client_application t
        SET undecided_alerted_at = now()
      WHERE t.client_application_id IN (
              SELECT client_application_id FROM client_application
               WHERE status = 'SUBMITTED' AND undecided_alerted_at IS NULL
                 AND submitted_at <= now() - make_interval(hours => $1)
               ORDER BY submitted_at
               LIMIT $2
               FOR UPDATE SKIP LOCKED)
      RETURNING t.*`,
    [afterHours, limit],
  );
  return rows;
}

/** The pending approval of an application, if there is one. */
async function pendingTask(client, entityRef) {
  const { rows } = await client.query(
    "SELECT * FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' ORDER BY created_at DESC LIMIT 1",
    [entityRef],
  );
  return rows[0] || null;
}

/** The note the last rejection was given (the chain's reject handler is not handed it). */
async function lastRejectionNote(client, entityRef) {
  const { rows } = await client.query(
    "SELECT note FROM approval_task WHERE entity_ref = $1 AND status = 'REJECTED' ORDER BY acted_at DESC NULLS LAST LIMIT 1",
    [entityRef],
  );
  return rows[0] ? rows[0].note : null;
}

/** These people, as a settings screen shows them: their name, their job, and whether they can still be told. */
async function people(client, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean).map(String))];
  if (!ids.length) return [];
  const { identityPrefix } = require("../../../shared/db/identity-schema");
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT u.user_id, u.email, u.status, COALESCE(e.full_name, NULLIF(u.full_name, ''), u.email) AS name, e.job_title
       FROM ${id}app_user u LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
      WHERE u.user_id = ANY($1::uuid[])`,
    [ids],
  );
  const by = new Map(rows.map((r) => [String(r.user_id), r]));
  return ids.map((u) => by.get(u)).filter(Boolean).map((r) => ({
    user_id: r.user_id, name: r.name, job_title: r.job_title || null, email: r.email || null, reachable: r.status === "ACTIVE",
  }));
}

/** Who stands behind a signing request: whoever last set the form up, else a CEO. */
const senderFor = acrossTheWall(async (client, entityId) => {
  const { rows } = await client.query(
    `SELECT u.user_id
       FROM client_application_form f
       JOIN app_user u ON u.user_id = f.updated_by AND u.status = 'ACTIVE'
      WHERE f.entity_id = $1`,
    [entityId],
  );
  if (rows[0]) return rows[0].user_id;
  const [ceo] = await require("../../notification/notification.repo").roleCodeRecipients(client, ["CEO"]);
  return ceo || null;
});

module.exports = {
  form, formByToken, insertForm, updateForm, companies,
  insert, update, get, lock, byFollowHash, list, nextRef,
  documents, addDocument, removeDocument, dropDocumentsNotIn, documentTypeId, activeTypeId, documentTypes, typesOnFile,
  claimUnsigned, claimUndecided, people, pendingTask, lastRejectionNote, senderFor,
};
