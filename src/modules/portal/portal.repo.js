/** Portal repository. portal_access grants + a couple of client-scoped reads. */
"use strict";
const { insertOne, page } = require("../../shared/db/query-helpers");

const insertAccess = (client, data) => insertOne(client, "portal_access", data);
async function listAccess(client, { portal = null, limit = 50, offset = 0 } = {}) {
  const params = [limit, offset]; const wh = ["is_active = true"];
  if (portal) { params.push(portal); wh.push("portal = $" + params.length); }
  // The client's name comes with each grant (audit P-03): the screen used to
  // look it up in the first 50 clients, so client 51's logins read "Client".
  return (await client.query(
    "SELECT pa.*, cm.name AS client_name FROM portal_access pa" +
    " LEFT JOIN client_master cm ON cm.client_id = pa.client_id WHERE " +
    wh.map((w) => "pa." + w).join(" AND ") + " ORDER BY pa.created_at DESC LIMIT $1 OFFSET $2",
    params,
  )).rows;
}
async function activeFor(client, email, portal) {
  const { rows } = await client.query(
    "SELECT * FROM portal_access WHERE subject_email = $1 AND portal = $2 AND is_active = true ORDER BY created_at DESC LIMIT 1",
    [email, portal],
  );
  return rows[0] || null;
}
/** How many live CLIENT grants a client already has — zero means the next is its first. */
async function countClientGrants(client, clientId) {
  const { rows } = await client.query(
    "SELECT count(*)::int AS n FROM portal_access WHERE portal = 'CLIENT' AND client_id = $1 AND is_active",
    [clientId],
  );
  return rows[0] ? rows[0].n : 0;
}
async function setTeamRole(client, id, { accessScope, isClientAdmin }) {
  const { rows } = await client.query(
    `UPDATE portal_access
        SET access_scope = COALESCE($2, access_scope),
            is_client_admin = COALESCE($3, is_client_admin)
      WHERE portal_access_id = $1 AND portal = 'CLIENT' AND is_active
      RETURNING *`,
    [id, accessScope || null, typeof isClientAdmin === "boolean" ? isClientAdmin : null],
  );
  return rows[0] || null;
}
async function revoke(client, id) {
  const { rows } = await client.query("UPDATE portal_access SET is_active = false WHERE portal_access_id = $1 AND is_active = true RETURNING *", [id]);
  return rows[0] || null;
}
// Client-portal scoped reads (a client only ever sees their own).
async function clientDossiers(client, clientId) {
  return (await client.query("SELECT dossier_id, ref, status, created_at FROM dossier_visible WHERE client_id = $1 ORDER BY created_at DESC LIMIT 100", [clientId])).rows;
}

// ── Client documents (PRD §11.1 "document vault — own docs") ────────────────
//
// A document is client-visible ONLY when its registry doc type carries
// `client_visible: true` (dictionary_ref.extra, seeded for BL/MAWB; a tenant
// adds more from the picker) AND the vault row is VERIFIED AND it belongs to
// this client — either filed against one of their dossiers or filed directly
// against the client (vault.client_id, 0669). Docs with a free-text doc_type
// and no registry reference are deliberately invisible: the registry decision
// is the thing that says "who a document is for", and nothing else is allowed
// to second-guess it.

//
// One more way in (tenant review 29 Sep 2026, PR 1, item 1.3): a file THIS
// CLIENT SENT through the portal and staff ACCEPTED — the RCCM they uploaded
// and we filed on their record. None of the KYC types (14150) carries
// `client_visible`, so an accepted upload vanished from the client's own
// Library. It is theirs, they sent it, and we accepted it; the rule admits that
// and nothing wider: `sent` only matches a vault row that is the ANSWER to one
// of this client's ACCEPTED requests, so a document staff filed themselves —
// an internal scan, a supplier's paper — stays exactly as invisible as before.
// VERIFIED and ownership still hold on every row, and the download route
// still goes through `clientDocument` below.

const CLIENT_DOCUMENT_SELECT = `
  SELECT v.doc_id, v.doc_type, v.original_name, v.status, v.created_at,
         v.dossier_id, d.ref AS dossier_ref,
         COALESCE(dr.name_en, sent.type_name) AS name_en,
         COALESCE(dr.name_fr, sent.type_name) AS name_fr,
         COALESCE(dr.code::text, sent.type_code) AS doc_type_code
    FROM document_vault v
    LEFT JOIN dossier_visible d ON d.dossier_id = v.dossier_id
    LEFT JOIN dictionary_ref dr ON dr.ref_id = v.doc_type_ref_id
    LEFT JOIN LATERAL (
      SELECT true AS accepted, pt.name AS type_name, pt.code::text AS type_code
        FROM client_request r
        LEFT JOIN party_document_type pt ON pt.document_type_id = r.party_document_type_id
       WHERE r.answer_doc_id = v.doc_id AND r.client_id = $1 AND r.status = 'ACCEPTED'
       LIMIT 1
    ) sent ON true
   WHERE v.status = 'VERIFIED'
     AND (dr.extra->>'client_visible' = 'true' OR sent.accepted IS TRUE)
     AND ( (v.dossier_id IS NOT NULL AND d.client_id = $1)
        OR (v.client_id = $1) )`;

async function clientDocuments(client, clientId) {
  return (await client.query(
    `${CLIENT_DOCUMENT_SELECT} ORDER BY v.created_at DESC LIMIT 200`,
    [clientId],
  )).rows;
}

/** Ownership + visibility check for one document, or null. The download route
 *  goes through this so the bytes are served only when the doc is VERIFIED,
 *  client-visible by type, and the caller's client actually owns it. */
async function clientDocument(client, clientId, docId) {
  const { rows } = await client.query(
    `${CLIENT_DOCUMENT_SELECT} AND v.doc_id = $2 LIMIT 1`,
    [clientId, docId],
  );
  return rows[0] || null;
}

// ── Client onboarding command centre (PRD §11.1, migration 10706) ────────────

async function isClient(client, clientId) {
  const { rows } = await client.query("SELECT 1 FROM client_master WHERE client_id = $1", [clientId]);
  return rows.length > 0;
}

async function onboardingSteps(client, clientId) {
  const { rows } = await client.query(
    `SELECT client_onboarding_step_id, step_key, label_en, label_fr,
            done, done_at, done_by, sort_order
       FROM client_onboarding_step
      WHERE client_id = $1 ORDER BY sort_order, created_at`,
    [clientId],
  );
  return rows;
}

/**
 * Bring a client's checklist in line with the tenant's template (14240): add
 * the active steps it lacks, carry the template's wording and order, and drop
 * a step the template switched off — only while it is still unticked, because
 * a ticked step is a record of something that happened for this client.
 */
async function syncOnboarding(client, clientId) {
  await client.query(
    `INSERT INTO client_onboarding_step (client_id, step_key, label_en, label_fr, sort_order)
     SELECT $1, t.step_key, t.label_en, t.label_fr, t.sort_order
       FROM client_onboarding_template t WHERE t.is_active
     ON CONFLICT (client_id, step_key) DO NOTHING`,
    [clientId],
  );
  await client.query(
    `UPDATE client_onboarding_step s
        SET label_en = t.label_en, label_fr = t.label_fr, sort_order = t.sort_order
       FROM client_onboarding_template t
      WHERE s.client_id = $1 AND s.step_key = t.step_key
        AND (s.label_en, s.label_fr, s.sort_order) IS DISTINCT FROM (t.label_en, t.label_fr, t.sort_order)`,
    [clientId],
  );
  await client.query(
    `DELETE FROM client_onboarding_step s
      USING client_onboarding_template t
     WHERE s.client_id = $1 AND s.step_key = t.step_key AND NOT t.is_active AND NOT s.done`,
    [clientId],
  );
}

// ── The onboarding template (14240) — the Clients screen's ⚙ Settings ────────

async function onboardingTemplate(client) {
  const { rows } = await client.query(
    `SELECT step_key, label_en, label_fr, sort_order, is_active, updated_at
       FROM client_onboarding_template ORDER BY is_active DESC, sort_order, step_key`,
  );
  return rows;
}

async function insertTemplateStep(client, { stepKey, labelEn, labelFr, sortOrder, actorId }) {
  const { rows } = await client.query(
    `INSERT INTO client_onboarding_template (step_key, label_en, label_fr, sort_order, updated_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (step_key) DO NOTHING
     RETURNING step_key, label_en, label_fr, sort_order, is_active, updated_at`,
    [stepKey, labelEn, labelFr, sortOrder, actorId],
  );
  return rows[0] || null;
}

async function updateTemplateStep(client, stepKey, { labelEn, labelFr, sortOrder, isActive, actorId }) {
  const { rows } = await client.query(
    `UPDATE client_onboarding_template
        SET label_en   = COALESCE($2, label_en),
            label_fr   = COALESCE($3, label_fr),
            sort_order = COALESCE($4, sort_order),
            is_active  = COALESCE($5, is_active),
            updated_by = $6,
            updated_at = now()
      WHERE step_key = $1
      RETURNING step_key, label_en, label_fr, sort_order, is_active, updated_at`,
    [stepKey, labelEn ?? null, labelFr ?? null, sortOrder ?? null, typeof isActive === "boolean" ? isActive : null, actorId],
  );
  return rows[0] || null;
}

/** The next free position at the end of the template. */
async function nextTemplateSort(client) {
  const { rows } = await client.query("SELECT COALESCE(max(sort_order), 0) + 10 AS n FROM client_onboarding_template");
  return rows[0] ? Number(rows[0].n) : 10;
}

// ── Portal settings that apply to every client (section 'portal') ───────────

const PORTAL_SETTING_SECTION = "portal";

async function portalSetting(client, key) {
  const { rows } = await client.query(
    "SELECT value FROM setting WHERE section = $1 AND key = $2",
    [PORTAL_SETTING_SECTION, key],
  );
  return rows[0] ? rows[0].value : null;
}

async function savePortalSetting(client, key, value, actorId) {
  await client.query(
    `INSERT INTO setting (section, key, value, updated_by)
     VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (section, key) DO UPDATE
        SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
            updated_at = now(), version = setting.version + 1`,
    [PORTAL_SETTING_SECTION, key, JSON.stringify(value), actorId],
  );
}

// ── A client's portal users, managed from the Client 360 ─────────────────────

const CLIENT_GRANT_COLUMNS = `portal_access_id, subject_email::text AS email, client_id, access_scope,
            is_client_admin, invited_by_email::text AS invited_by_email, created_at, expires_at`;

/** A client's live CLIENT grants — admins first, then in the order given. */
async function clientGrants(client, clientId) {
  const { rows } = await client.query(
    `SELECT ${CLIENT_GRANT_COLUMNS}
       FROM portal_access
      WHERE portal = 'CLIENT' AND client_id = $1 AND is_active
      ORDER BY is_client_admin DESC, created_at`,
    [clientId],
  );
  return rows;
}

/** One live CLIENT grant, only when it belongs to this client. */
async function clientGrant(client, clientId, grantId) {
  const { rows } = await client.query(
    `SELECT ${CLIENT_GRANT_COLUMNS}
       FROM portal_access
      WHERE portal_access_id = $1 AND client_id = $2 AND portal = 'CLIENT' AND is_active`,
    [grantId, clientId],
  );
  return rows[0] || null;
}

/**
 * Any live CLIENT grant this email holds, whichever client it is for, with the
 * client's name — staff are told WHICH company already has the person.
 */
async function liveClientGrantFor(client, email) {
  const { rows } = await client.query(
    `SELECT pa.portal_access_id, pa.client_id, cm.name AS client_name
       FROM portal_access pa
       LEFT JOIN client_master cm ON cm.client_id = pa.client_id
      WHERE pa.portal = 'CLIENT' AND pa.subject_email = $1 AND pa.is_active
        AND (pa.expires_at IS NULL OR pa.expires_at > now())
      ORDER BY pa.created_at DESC LIMIT 1`,
    [email],
  );
  return rows[0] || null;
}

/**
 * Staff change what one person at a client sees, whether they manage the
 * team, the address they sign in with, and until when. `setExpiry` false leaves the date alone; true writes
 * `expiresAt`, where null clears it.
 */
async function updateClientGrant(client, { clientId, grantId, email = null, scope, isAdmin, setExpiry, expiresAt }) {
  const { rows } = await client.query(
    `UPDATE portal_access
        SET access_scope    = COALESCE($3, access_scope),
            is_client_admin = COALESCE($4, is_client_admin),
            expires_at      = CASE WHEN $5 THEN $6::timestamptz ELSE expires_at END,
            subject_email   = COALESCE($7, subject_email)
      WHERE portal_access_id = $1 AND client_id = $2 AND portal = 'CLIENT' AND is_active
      RETURNING ${CLIENT_GRANT_COLUMNS}`,
    [grantId, clientId, scope || null, typeof isAdmin === "boolean" ? isAdmin : null, setExpiry === true, expiresAt || null, email || null],
  );
  return rows[0] || null;
}

/** Copied, never moved: the old address may still hold another access. */
async function carryPersonOver(client, { clientId, fromEmail, toEmail, fromUserId = null, toUserId = null }) {
  await client.query(
    `INSERT INTO portal_notify_setting (client_id, subject_email, language, email_off, push_off)
     SELECT client_id, $3, language, email_off, push_off
       FROM portal_notify_setting WHERE client_id = $1 AND subject_email = $2
     ON CONFLICT (client_id, subject_email) DO NOTHING`,
    [clientId, fromEmail, toEmail],
  );
  if (!fromUserId || !toUserId) return;
  await client.query(
    `INSERT INTO client_message_cursor (client_id, portal_user_id, thread_key, last_read_at)
     SELECT client_id, $3, thread_key, last_read_at
       FROM client_message_cursor WHERE client_id = $1 AND portal_user_id = $2
     ON CONFLICT (client_id, portal_user_id, thread_key)
     DO UPDATE SET last_read_at = GREATEST(client_message_cursor.last_read_at, EXCLUDED.last_read_at)`,
    [clientId, fromUserId, toUserId],
  );
}

/** Staff correct an auditor's address or last day. Only a live auditor grant. */
async function updateAuditorGrant(client, id, { email = null, expiresAt = null }) {
  const { rows } = await client.query(
    `UPDATE portal_access
        SET subject_email = COALESCE($2, subject_email), expires_at = COALESCE($3::timestamptz, expires_at)
      WHERE portal_access_id = $1 AND portal = 'AUDITOR' AND is_active
      RETURNING *`,
    [id, email, expiresAt],
  );
  return rows[0] || null;
}
async function auditorGrant(client, id) {
  const { rows } = await client.query(
    "SELECT * FROM portal_access WHERE portal_access_id = $1 AND portal = 'AUDITOR' AND is_active",
    [id],
  );
  return rows[0] || null;
}

async function revokeClientGrant(client, { clientId, grantId }) {
  const { rows } = await client.query(
    `UPDATE portal_access SET is_active = false
      WHERE portal_access_id = $1 AND client_id = $2 AND portal = 'CLIENT' AND is_active
      RETURNING ${CLIENT_GRANT_COLUMNS}`,
    [grantId, clientId],
  );
  return rows[0] || null;
}

async function markOnboardingStep(client, clientId, stepKey, actorUserId) {
  const { rows } = await client.query(
    `UPDATE client_onboarding_step
        SET done = NOT done, done_at = CASE WHEN NOT done THEN now() ELSE NULL END,
            done_by = CASE WHEN NOT done THEN $3::uuid ELSE NULL END
      WHERE client_id = $1 AND step_key = $2
      RETURNING *`,
    [clientId, stepKey, actorUserId],
  );
  return rows[0] || null;
}

// ── Client portal secure messaging (PRD §11.1, migration 10707) ──────────────

async function clientMessages(client, clientId, { dossierId = null, limit = 200 } = {}) {
  const params = [clientId, limit];
  let wh = "m.client_id = $1";
  if (dossierId) {
    params.push(dossierId);
    wh += " AND m.dossier_id = $" + params.length;
  }
  // The LATEST `limit` messages, handed back oldest first. An ascending sort
  // with a limit returned the FIRST two hundred, so a long thread stopped
  // showing anything new once it passed that length.
  const { rows } = await client.query(
    `SELECT * FROM (
       SELECT m.*, u.full_name AS author_name, d.ref AS dossier_ref
         FROM client_message m
         LEFT JOIN person_seen u ON u.user_id = m.author_user_id
         LEFT JOIN dossier_visible d ON d.dossier_id = m.dossier_id
        WHERE ${wh} ORDER BY m.created_at DESC LIMIT $2
     ) latest ORDER BY latest.created_at ASC`,
    params,
  );
  return rows;
}

async function insertClientMessage(client, { clientId, dossierId = null, direction, body, authorUserId = null, authorEmail = null }) {
  const { rows } = await client.query(
    `INSERT INTO client_message (client_id, dossier_id, direction, body, author_user_id, author_email)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [clientId, dossierId, direction, body, authorUserId, authorEmail],
  );
  return rows[0];
}

// ── Self-service quoting (PRD §11.1, migration 10705) ────────────────────────

/**
 * What we know of a signed-in client for the quote form (POR-01): their
 * company, their name on its contact list, and a phone. The phone is the one
 * they last sent a request with, else their contact's, else the company's.
 */
async function quoteRequester(client, { clientId, email }) {
  const { rows } = await client.query(
    `SELECT cm.name AS company, cc.name AS contact_name,
            COALESCE(
              (SELECT NULLIF(q.requester_phone, '') FROM quote_request q
                WHERE q.client_id = cm.client_id AND q.intake_channel = 'PORTAL'
                  AND lower(q.requester_email) = lower($2) AND q.requester_phone <> ''
                ORDER BY q.created_at DESC LIMIT 1),
              NULLIF(cc.phone, ''), NULLIF(cm.phone, '')) AS phone
       FROM client_master cm
       LEFT JOIN LATERAL (
         SELECT c.name, c.phone FROM client_contact c
          WHERE c.client_id = cm.client_id AND c.is_active AND lower(c.email::text) = lower($2)
          ORDER BY c.is_primary DESC, c.created_at LIMIT 1) cc ON true
      WHERE cm.client_id = $1`,
    [clientId, email],
  );
  return rows[0] || null;
}

async function clientQuoteRequests(client, clientId) {
  const { rows } = await client.query(
    `SELECT q.quote_request_id, q.public_ref, q.stage, q.service_category, q.service_type,
            q.service_type_id, q.hinterland_direction,
            st.name_en AS service_name_en, st.name_fr AS service_name_fr,
            st.transport_mode AS service_mode, st.key AS service_key, st.territory AS service_territory,
            q.origin_location, q.destination_location, q.collection_location, q.delivery_location,
            q.warehouse_location, q.warehouse_duration,
            q.incoterm, q.estimated_weight, q.package_sizes, q.volume_cbm, q.cargo_description, q.created_at,
            (SELECT COUNT(*)::int FROM quote_request_attachment a WHERE a.quote_request_id = q.quote_request_id) AS documents
       FROM quote_request q
       LEFT JOIN service_type st ON st.service_type_id = q.service_type_id
      WHERE q.client_id = $1
      ORDER BY q.created_at DESC LIMIT 50`,
    [clientId],
  );
  return rows;
}
/**
 * The client-facing milestone chain for one of their dossiers, plus the
 * published assumptions the dates rest on.
 *
 * SCOPED TWICE, deliberately. The dossier must belong to THIS client, and only
 * `is_client_visible` stages and assumptions are returned — our invoicing and
 * internal handling stages are not a client's business, and the flag is set per
 * stage in the template editor.
 *
 * A DATE ONLY WHEN SOMEBODY ENTERED ONE (owner, 26/12/2026: "No fake promises").
 * The delivery stage carries the date promised on the file, or none, and no other
 * stage has a date to come: what the app works out for itself stays with us,
 * unless the company chose to show its estimates.
 *
 * Of a stage's two notes only `public_progress_note` leaves here, whatever the
 * stage's status: it holds the note once somebody ticked "Show to the client"
 * (15921). `team_note` is the team's and is not even read.
 */
async function clientDossierChain(client, { clientId, dossierId, showForecast = false }) {
  const owns = await client.query(
    "SELECT d.dossier_id, d.ref, d.status, d.service_type_id, d.promised_delivery_date, st.name_fr AS service_fr, st.name_en AS service_en " +
      "  FROM dossier_visible d LEFT JOIN service_type st ON st.service_type_id = d.service_type_id " +
      " WHERE d.dossier_id = $1 AND d.client_id = $2",
    [dossierId, clientId],
  );
  if (!owns.rows[0]) return null;
  const { promised_delivery_date: promised, ...dossier } = owns.rows[0];

  const stages = await client.query(
    "SELECT code, label, label_en, is_target_lock AS is_delivery" +
      (showForecast ? ", CASE WHEN status <> 'DONE' THEN forecast_due END AS estimated_on" : "") +
      ", status, completed_at, stage_seq, public_progress_note AS progress_note " +
      "  FROM milestone_instance " +
      " WHERE dossier_id = $1 AND is_client_visible ORDER BY stage_seq",
    [dossierId],
  );

  const assumptions = dossier.service_type_id
    ? (await client.query(
        "SELECT code, text_fr, text_en FROM service_type_assumption " +
          " WHERE service_type_id = $1 AND is_client_visible ORDER BY seq, code",
        [dossier.service_type_id],
      )).rows
    : [];

  const milestones = stages.rows.map((s) => ({ ...s, promised_on: (s.is_delivery && promised) || null }));
  return { dossier, milestones, assumptions };
}

/**
 * The invoice statuses a CLIENT may see: issued ones. A draft, or one still
 * awaiting internal validation or approval, is our working paper, not a demand
 * for payment — it was listed here until 14130's follow-up, amounts and all.
 */
const CLIENT_VISIBLE_INVOICE = "status NOT IN ('DRAFT', 'SUBMITTED_FOR_VALIDATION', 'SUBMITTED_FOR_APPROVAL')";

async function clientInvoices(client, clientId) {
  return (await client.query(
    "SELECT invoice_id, doc_number, total_ttc, status, payment_due_on, currency FROM invoice " +
      `WHERE client_id = $1 AND type = 'FINAL' AND ${CLIENT_VISIBLE_INVOICE} ORDER BY created_at DESC LIMIT 100`,
    [clientId],
  )).rows;
}

/**
 * One invoice's lines, for the client who was billed — scoped in SQL to that
 * client and to an issued invoice, so an id guessed from another client's
 * invoice returns nothing. The heading columns ride along so the service can
 * group the lines exactly as the printed invoice does (meeting 5).
 */
async function clientInvoiceWithLines(client, { clientId, invoiceId }) {
  const { CLIENT_HEADING_COLUMNS, clientHeadingJoin } = require("../master/financial_dictionary/client-heading.sql");
  const { saleVatJoin } = require("../../shared/finance/sales-vat");
  const { LINE_RATE_SQL } = require("../../shared/finance/line-vat");
  const { invoiceDateSql } = require("../../shared/finance/invoice-owed.sql");
  const { rows: [invoice] } = await client.query(
    `SELECT invoice_id, doc_number, ${invoiceDateSql("invoice")} AS issued_on, payment_due_on, status, currency, service_ht, disbursement_total, vat_total, total_ttc, ` +
      "COALESCE((SELECT je.entry_date FROM journal_entry je WHERE je.entry_id = invoice.entry_id), (SELECT company_today()))::text AS taxed_on " +
      `FROM invoice WHERE invoice_id = $1 AND client_id = $2 AND type = 'FINAL' AND ${CLIENT_VISIBLE_INVOICE}`,
    [invoiceId, clientId],
  );
  if (!invoice) return null;
  // The rate as the printed invoice reads it (template.service): the line's
  // own code, else the charge's sale rule, so both group the same rows.
  const { rows: lines } = await client.query(
    `SELECT il.label, il.qty, il.unit_price, il.supplier_vat_amount, il.line_ht, il.is_disbursement, il.client_heading,
            ${LINE_RATE_SQL} AS tax_rate_percent, ${CLIENT_HEADING_COLUMNS}
       FROM invoice_line il
       LEFT JOIN dictionary_item di ON di.dictionary_item_id = il.dictionary_item_id
       LEFT JOIN tax_code tc ON tc.tax_code_id = il.tax_code_id
       ${saleVatJoin("di", { day: "$2" })}
       ${clientHeadingJoin("di")}
      WHERE il.invoice_id = $1 ORDER BY il.line_no`,
    [invoiceId, invoice.taxed_on],
  );
  const { rows: registry } = await client.query(
    "SELECT code, name_fr AS fr, name_en AS en, sort_order AS sort FROM dictionary_ref WHERE kind = 'CLIENT_HEADING'",
  );
  return { invoice, lines, registry };
}

module.exports = {
  insertAccess, listAccess, activeFor, revoke, countClientGrants, setTeamRole, clientDossiers, clientDossierChain,
  clientInvoices, clientInvoiceWithLines, page, clientDocuments, clientDocument,
  isClient, onboardingSteps, syncOnboarding, markOnboardingStep,
  onboardingTemplate, insertTemplateStep, updateTemplateStep, nextTemplateSort,
  portalSetting, savePortalSetting,
  clientGrants, clientGrant, liveClientGrantFor, updateClientGrant, carryPersonOver, updateAuditorGrant, auditorGrant, revokeClientGrant,
  clientMessages, insertClientMessage, clientQuoteRequests,
  quoteRequester,
};
