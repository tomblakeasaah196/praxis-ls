/**
 * Asking a client or supplier for the documents its flags say are missing, and
 * what comes back (Vault › Compliance Flags redesign). All SQL is here.
 *
 *   compliance_doc_request   one "Request" from a card: the documents, the
 *                            mailbox it went from, to whom, and the Message-ID
 *                            of every email sent for it (the first and each
 *                            chase), which is how a reply is recognised.
 *   compliance_doc_received  an attachment on a reply. A suggestion only, until
 *                            a person approves it on the card.
 */
"use strict";

const UUIDS = "::uuid[]";

/* ── reads for the board ─────────────────────────────────────────────────── */

async function openRequestsFor(client, entityRefs) {
  if (!entityRefs.length) return [];
  const { rows } = await client.query(
    `SELECT request_id, entity_ref, party_kind, party_id, document_type_ids, other_documents, due_on::text AS due_on,
            from_address::text AS from_address, to_addresses, status, chase_count, last_sent_at, last_reply_at, created_at
       FROM compliance_doc_request
      WHERE entity_ref = ANY($1::text[]) AND status <> 'CLOSED'
      ORDER BY created_at DESC`,
    [entityRefs],
  );
  return rows;
}

/** Still to decide: a file somebody said is not a document waits for nobody. */
const WAITS = (r) => `${r}.status = 'PENDING'
        AND NOT EXISTS (SELECT 1 FROM client_email_not_paper n WHERE n.email_attachment_id = ${r}.email_attachment_id)`;

async function pendingReceivedFor(client, entityRefs) {
  if (!entityRefs.length) return [];
  const { rows } = await client.query(
    `SELECT r.received_id, r.request_id, q.entity_ref, r.filename, r.vault_id, r.from_address::text AS from_address,
            r.suggested_document_type_id, r.created_at
       FROM compliance_doc_received r
       JOIN compliance_doc_request q ON q.request_id = r.request_id
      WHERE q.entity_ref = ANY($1::text[]) AND ${WAITS("r")}
      ORDER BY r.created_at`,
    [entityRefs],
  );
  return rows;
}

/** Files a client sent through the portal that wait for review, per client. */
async function portalSubmittedFor(client, clientIds) {
  if (!clientIds.length) return {};
  const { rows } = await client.query(
    `SELECT client_id::text AS client_id, count(*)::int AS n
       FROM client_request
      WHERE client_id = ANY($1${UUIDS}) AND kind = 'DOCUMENT' AND status = 'SUBMITTED'
      GROUP BY client_id`,
    [clientIds],
  );
  return Object.fromEntries(rows.map((r) => [r.client_id, r.n]));
}

/* ── the party being asked ───────────────────────────────────────────────── */

const PARTY = {
  client: { table: "client_master", pk: "client_id", contacts: "client_contact", documents: "client_document" },
  supplier: { table: "supplier_master", pk: "supplier_id", contacts: "supplier_contact", documents: "supplier_document" },
};

async function party(client, kind, partyId) {
  const p = PARTY[kind];
  if (!p) return null;
  const { rows } = await client.query(
    `SELECT ${p.pk}::text AS party_id, name, legal_name, preferred_language, email::text AS email
       FROM ${p.table} WHERE ${p.pk} = $1`,
    [partyId],
  );
  return rows[0] || null;
}

async function contacts(client, kind, partyId) {
  const p = PARTY[kind];
  if (!p) return [];
  const { rows } = await client.query(
    `SELECT contact_id, name, title, email::text AS email, is_primary, language
       FROM ${p.contacts}
      WHERE ${p.pk} = $1 AND is_active IS NOT FALSE AND email IS NOT NULL AND email <> ''
      ORDER BY is_primary DESC, name`,
    [partyId],
  );
  return rows;
}

/** The party's open flags that are about one of its documents. */
async function documentGaps(client, entityRef) {
  const { rows } = await client.query(
    `SELECT f.flag_id, f.rule_key, f.message, f.document_type_id, f.severity
       FROM compliance_flag f
      WHERE f.entity_ref = $1 AND f.resolved_at IS NULL
        AND f.rule_key IN ('party.doc_missing','party.doc_expiring','party.doc_expired',
                           'party.doc_rejected','party.scan_pending','party.scan_overdue')`,
    [entityRef],
  );
  return rows;
}

async function documentTypesByIds(client, ids) {
  if (!ids.length) return [];
  const { rows } = await client.query(
    `SELECT document_type_id, code::text AS code, name, applies_to, requires_expiry, requires_issuing_authority
       FROM party_document_type WHERE document_type_id = ANY($1${UUIDS})`,
    [ids],
  );
  return rows;
}

/** The newest document of each type on file with this party, and until when it is good. */
async function onFile(client, kind, partyId) {
  const p = PARTY[kind];
  if (!p) return [];
  const { rows } = await client.query(
    `SELECT DISTINCT ON (d.document_type_id)
            d.document_type_id, d.expires_on::text AS expires_on, d.verification_status
       FROM ${p.documents} d
      WHERE d.${p.pk} = $1 AND d.document_type_id IS NOT NULL AND d.verification_status <> 'REJECTED'
        AND (d.expires_on IS NULL OR d.expires_on >= (SELECT company_today()))
      ORDER BY d.document_type_id, d.updated_at DESC`,
    [partyId],
  );
  return rows;
}

/**
 * Of the types a request asked for, the ones settled since it was made: a file
 * came in (by reply, by the portal or by hand), or somebody waived the paper.
 */
async function settledSince(client, { kind, partyId, entityRef, ids, since }) {
  const p = PARTY[kind];
  if (!p || !ids.length) return new Set();
  const { rows } = await client.query(
    `SELECT d.document_type_id FROM ${p.documents} d
      WHERE d.${p.pk} = $1 AND d.document_type_id = ANY($2${UUIDS}) AND d.vault_id IS NOT NULL
        AND d.verification_status <> 'REJECTED' AND d.updated_at > $3
     UNION
     SELECT w.document_type_id FROM compliance_waiver w
      WHERE w.entity_ref = $4 AND w.document_type_id = ANY($2${UUIDS}) AND w.revoked_at IS NULL AND w.waived_at > $3`,
    [partyId, ids, since, entityRef],
  );
  return new Set(rows.map((r) => r.document_type_id));
}

/** How many files that came back for this request were filed under a type it did not name. */
async function filedAsOther(client, requestId) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS n
       FROM compliance_doc_received r JOIN compliance_doc_request q ON q.request_id = r.request_id
      WHERE r.request_id = $1 AND r.status = 'APPROVED' AND NOT (r.document_type_id = ANY(q.document_type_ids))`,
    [requestId],
  );
  return rows[0] ? rows[0].n : 0;
}

/** The described papers of a request that its client still has to send in the portal. */
async function describedStillOpen(client, clientRequestIds) {
  const { rows } = await client.query(
    `SELECT title FROM client_request
      WHERE client_request_id = ANY($1${UUIDS}) AND title IS NOT NULL AND status IN ('OPEN','REJECTED')
      ORDER BY array_position($1${UUIDS}, client_request_id)`,
    [clientRequestIds],
  );
  return rows.map((r) => r.title);
}

/** Whether anyone at this client has signed in to the portal: the email then says it can be used. */
async function clientHasPortalUsers(client, clientId) {
  const { rows } = await client.query(
    `SELECT 1
       FROM portal_access a JOIN portal_user u ON u.email = a.subject_email
      WHERE a.portal = 'CLIENT' AND a.client_id = $1 AND a.is_active
        AND (a.expires_at IS NULL OR a.expires_at > now())
        AND u.status = 'ACTIVE' AND u.last_login_at IS NOT NULL
      LIMIT 1`,
    [clientId],
  );
  return rows.length > 0;
}

/* ── requests ────────────────────────────────────────────────────────────── */

async function insertRequest(client, r) {
  const { rows } = await client.query(
    `INSERT INTO compliance_doc_request
       (entity_ref, party_kind, party_id, document_type_ids, email_connection_id, from_address,
        to_addresses, cc_addresses, subject, language, note, message_ids, client_request_ids, requested_by,
        other_documents, due_on)
     VALUES ($1,$2,$3,$4${UUIDS},$5,$6,$7::text[],$8::text[],$9,$10,$11,$12::text[],$13${UUIDS},$14,$15::text[],$16)
     RETURNING request_id`,
    [
      r.entity_ref, r.party_kind, r.party_id, r.document_type_ids, r.email_connection_id || null, r.from_address || null,
      r.to_addresses, r.cc_addresses || [], r.subject || null, r.language || null, r.note || null,
      r.message_ids || [], r.client_request_ids || [], r.requested_by || null,
      r.other_documents || [], r.due_on || null,
    ],
  );
  return rows[0];
}

/**
 * The first email of a request was queued: record what it went out as.
 *
 * The row is saved BEFORE the email is queued (compliance_request.service
 * `request`), so a request that cannot be saved never sends anything; this
 * fills in what only the queue knows.
 */
async function recordFirstSend(client, id, { fromAddress, messageId, clientRequestIds = [] }) {
  await client.query(
    `UPDATE compliance_doc_request
        SET from_address = $2,
            message_ids = CASE WHEN $3::text IS NULL THEN message_ids ELSE array_append(message_ids, $3::text) END,
            client_request_ids = $4${UUIDS},
            last_sent_at = now()
      WHERE request_id = $1`,
    [id, fromAddress || null, messageId || null, clientRequestIds],
  );
}

/**
 * Take back a request whose email could not be queued. Only one that never
 * sent anything: a row carrying a Message-ID is a conversation that exists.
 */
async function deleteUnsentRequest(client, id) {
  const { rowCount } = await client.query(
    "DELETE FROM compliance_doc_request WHERE request_id = $1 AND cardinality(message_ids) = 0",
    [id],
  );
  return rowCount > 0;
}

async function requestById(client, id) {
  const { rows } = await client.query(
    `SELECT request_id, entity_ref, party_kind, party_id::text AS party_id, document_type_ids, other_documents,
            due_on::text AS due_on, email_connection_id,
            from_address::text AS from_address, to_addresses, cc_addresses, subject, language, note,
            message_ids, client_request_ids, status, chase_count, last_sent_at, last_reply_at, requested_by, created_at
       FROM compliance_doc_request WHERE request_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/**
 * A chase or a reply went out: remember its Message-ID so the answer finds us.
 * With `after`, only while it has been chased that many times: false when
 * somebody else chased it in between.
 */
async function addSent(client, id, { messageId, chase = false, after = null }) {
  const { rowCount } = await client.query(
    `UPDATE compliance_doc_request
        SET message_ids = CASE WHEN $2::text IS NULL THEN message_ids ELSE array_append(message_ids, $2::text) END,
            last_sent_at = now(),
            chase_count = chase_count + CASE WHEN $3 THEN 1 ELSE 0 END
      WHERE request_id = $1 AND ($4::int IS NULL OR chase_count = $4)`,
    [id, messageId, chase, after],
  );
  return rowCount > 0;
}

async function closeRequest(client, id) {
  await client.query(
    "UPDATE compliance_doc_request SET status = 'CLOSED', closed_at = now() WHERE request_id = $1 AND status <> 'CLOSED'",
    [id],
  );
}

/**
 * The open request an inbound message answers, by the Message-IDs it
 * references. A reply names the message it answers in In-Reply-To and the
 * whole conversation in References, so either is enough.
 *
 * The request remembers the id WE wrote; Gmail sends under its own, and that is
 * the one a reply names. The sent email in Mail carries both, so what the reply
 * names is looked up there first (31/12/2026).
 */
async function requestAnswered(client, messageIds) {
  const ids = (messageIds || []).filter(Boolean).map(String);
  if (!ids.length) return null;
  const { rows } = await client.query(
    `WITH named AS (
       SELECT unnest($1::text[]) AS id
       UNION SELECT unnest(m.message_id_header || COALESCE(m.alt_message_ids, '{}')) FROM email_message m
              WHERE m.message_id_header = ANY($1::text[]) OR m.alt_message_ids && $1::text[])
     SELECT request_id, entity_ref, party_kind, party_id::text AS party_id, document_type_ids, requested_by
       FROM compliance_doc_request
      WHERE status <> 'CLOSED' AND message_ids && ARRAY(SELECT id FROM named WHERE id IS NOT NULL)
      ORDER BY created_at DESC
      LIMIT 1`,
    [ids],
  );
  return rows[0] || null;
}

async function markAnswered(client, id) {
  await client.query(
    "UPDATE compliance_doc_request SET status = 'ANSWERED', last_reply_at = now() WHERE request_id = $1 AND status <> 'CLOSED'",
    [id],
  );
}

/** The thread one of our own sent messages sits in, for a chase or a reply. */
async function sentThread(client, messageIds) {
  const ids = (messageIds || []).filter(Boolean).map(String);
  if (!ids.length) return null;
  const { rows } = await client.query(
    `SELECT email_thread_id, message_id_header
       FROM email_message
      WHERE email_thread_id IS NOT NULL
        AND (message_id_header = ANY($1::text[]) OR alt_message_ids && $1::text[])
      ORDER BY received_at DESC
      LIMIT 1`,
    [ids],
  );
  return rows[0] || null;
}

/** Tie the conversation to the party, so the inbox shows whose it is. */
async function bindThread(client, threadId, entityRef) {
  if (!threadId) return;
  await client.query(
    "UPDATE email_thread SET entity_ref = $2 WHERE email_thread_id = $1 AND entity_ref IS NULL",
    [threadId, entityRef],
  );
}

/* ── received files ──────────────────────────────────────────────────────── */

async function messageAttachments(client, messageId) {
  const { rows } = await client.query(
    `SELECT email_attachment_id, filename, vault_id, content_type
       FROM email_attachment
      WHERE email_message_id = $1 AND vault_id IS NOT NULL
        AND COALESCE(disposition, 'attachment') <> 'inline'`,
    [messageId],
  );
  return rows;
}

async function insertReceived(client, r) {
  const { rows } = await client.query(
    `INSERT INTO compliance_doc_received
       (request_id, email_attachment_id, email_message_id, vault_id, filename, from_address, suggested_document_type_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (email_attachment_id) DO NOTHING
     RETURNING received_id`,
    [r.request_id, r.email_attachment_id, r.email_message_id, r.vault_id, r.filename, r.from_address || null, r.suggested_document_type_id || null],
  );
  return rows[0] || null;
}

async function receivedById(client, id) {
  const { rows } = await client.query(
    `SELECT r.received_id, r.request_id, r.email_message_id, r.vault_id, r.filename, r.from_address::text AS from_address,
            r.suggested_document_type_id, r.status, q.entity_ref, q.party_kind, q.party_id::text AS party_id,
            q.client_request_ids
       FROM compliance_doc_received r
       JOIN compliance_doc_request q ON q.request_id = r.request_id
      WHERE r.received_id = $1`,
    [id],
  );
  return rows[0] || null;
}

async function decideReceived(client, id, { status, documentTypeId = null, filedDocumentId = null, note = null, decidedBy = null }) {
  const { rows } = await client.query(
    `UPDATE compliance_doc_received
        SET status = $2, document_type_id = $3, filed_document_id = $4, note = $5, decided_by = $6, decided_at = now()
      WHERE received_id = $1 AND status = 'PENDING'
      RETURNING received_id, status`,
    [id, status, documentTypeId, filedDocumentId, note, decidedBy],
  );
  return rows[0] || null;
}

/** The vault copy a person approved is verified like any reviewed upload. */
async function verifyVault(client, { vaultId, partyKind, partyId, verifiedBy }) {
  await client.query(
    `UPDATE document_vault
        SET status = 'VERIFIED', verified_by = $2,
            client_id = CASE WHEN $3 = 'client' THEN COALESCE(client_id, $4::uuid) ELSE client_id END
      WHERE doc_id = $1`,
    [vaultId, verifiedBy, partyKind, partyId],
  );
}

/**
 * A portal request for the same document is answered by the approved email
 * attachment. Closed as CANCELLED with the reason, rather than left open for
 * the client to answer twice. A described paper ("Other") has no type to tell
 * it from another one: only the first of this request's own is closed, or one
 * lease filed would close every other paper anybody described.
 */
async function closePortalRequestsFor(client, { clientId, documentTypeId, reviewedBy, clientRequestIds = [] }) {
  await client.query(
    `UPDATE client_request w
        SET status = 'CANCELLED', review_note = 'Received by email', reviewed_by = $3, reviewed_at = now()
      WHERE w.client_id = $1 AND w.dossier_id IS NULL AND w.party_document_type_id = $2 AND w.status IN ('OPEN','REJECTED')
        AND (w.title IS NULL OR w.client_request_id = (
              SELECT o.client_request_id FROM client_request o
               WHERE o.client_request_id = ANY($4${UUIDS}) AND o.title IS NOT NULL
                 AND o.party_document_type_id = $2 AND o.status IN ('OPEN','REJECTED')
               ORDER BY array_position($4${UUIDS}, o.client_request_id) LIMIT 1))`,
    [clientId, documentTypeId, reviewedBy, clientRequestIds],
  );
}

/** Whether a file that came back for this request still waits for somebody to look at it. */
async function hasPending(client, requestId) {
  const { rows } = await client.query(
    `SELECT 1 FROM compliance_doc_received r WHERE r.request_id = $1 AND ${WAITS("r")} LIMIT 1`,
    [requestId],
  );
  return rows.length > 0;
}

module.exports = {
  openRequestsFor, pendingReceivedFor, portalSubmittedFor,
  party, contacts, documentGaps, documentTypesByIds, clientHasPortalUsers,
  onFile, settledSince, filedAsOther, describedStillOpen, hasPending,
  insertRequest, recordFirstSend, deleteUnsentRequest, requestById, addSent, closeRequest, requestAnswered, markAnswered, sentThread, bindThread,
  messageAttachments, insertReceived, receivedById, decideReceived, verifyVault, closePortalRequestsFor,
};
