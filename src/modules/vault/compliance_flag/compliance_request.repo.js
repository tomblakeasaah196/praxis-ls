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
    `SELECT request_id, entity_ref, party_kind, party_id, document_type_ids, from_address::text AS from_address,
            to_addresses, status, chase_count, last_sent_at, last_reply_at, created_at
       FROM compliance_doc_request
      WHERE entity_ref = ANY($1::text[]) AND status <> 'CLOSED'
      ORDER BY created_at DESC`,
    [entityRefs],
  );
  return rows;
}

async function pendingReceivedFor(client, entityRefs) {
  if (!entityRefs.length) return [];
  const { rows } = await client.query(
    `SELECT r.received_id, r.request_id, q.entity_ref, r.filename, r.vault_id, r.from_address::text AS from_address,
            r.suggested_document_type_id, r.created_at
       FROM compliance_doc_received r
       JOIN compliance_doc_request q ON q.request_id = r.request_id
      WHERE q.entity_ref = ANY($1::text[]) AND r.status = 'PENDING'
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
  client: { table: "client_master", pk: "client_id", contacts: "client_contact" },
  supplier: { table: "supplier_master", pk: "supplier_id", contacts: "supplier_contact" },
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
        to_addresses, cc_addresses, subject, language, note, message_ids, client_request_ids, requested_by)
     VALUES ($1,$2,$3,$4${UUIDS},$5,$6,$7::text[],$8::text[],$9,$10,$11,$12::text[],$13${UUIDS},$14)
     RETURNING request_id`,
    [
      r.entity_ref, r.party_kind, r.party_id, r.document_type_ids, r.email_connection_id || null, r.from_address || null,
      r.to_addresses, r.cc_addresses || [], r.subject || null, r.language || null, r.note || null,
      r.message_ids || [], r.client_request_ids || [], r.requested_by || null,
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
    `SELECT request_id, entity_ref, party_kind, party_id::text AS party_id, document_type_ids, email_connection_id,
            from_address::text AS from_address, to_addresses, cc_addresses, subject, language, note,
            message_ids, client_request_ids, status, chase_count, last_sent_at, last_reply_at, requested_by, created_at
       FROM compliance_doc_request WHERE request_id = $1`,
    [id],
  );
  return rows[0] || null;
}

/** A chase or a reply went out: remember its Message-ID so the answer finds us. */
async function addSent(client, id, { messageId, chase = false }) {
  await client.query(
    `UPDATE compliance_doc_request
        SET message_ids = array_append(message_ids, $2::text),
            last_sent_at = now(),
            chase_count = chase_count + CASE WHEN $3 THEN 1 ELSE 0 END
      WHERE request_id = $1`,
    [id, messageId, chase],
  );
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
 */
async function requestAnswered(client, messageIds) {
  const ids = (messageIds || []).filter(Boolean).map(String);
  if (!ids.length) return null;
  const { rows } = await client.query(
    `SELECT request_id, entity_ref, party_kind, party_id::text AS party_id, document_type_ids, requested_by
       FROM compliance_doc_request
      WHERE status <> 'CLOSED' AND message_ids && $1::text[]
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
 * the client to answer twice.
 */
async function closePortalRequestsFor(client, { clientId, documentTypeId, reviewedBy }) {
  await client.query(
    `UPDATE client_request
        SET status = 'CANCELLED', review_note = 'Received by email', reviewed_by = $3, reviewed_at = now()
      WHERE client_id = $1 AND dossier_id IS NULL AND party_document_type_id = $2 AND status IN ('OPEN','REJECTED')`,
    [clientId, documentTypeId, reviewedBy],
  );
}

/** A request with nothing left to answer closes itself. */
async function closeIfDone(client, requestId) {
  await client.query(
    `UPDATE compliance_doc_request q
        SET status = 'CLOSED', closed_at = now()
      WHERE q.request_id = $1 AND q.status <> 'CLOSED'
        AND NOT EXISTS (SELECT 1 FROM compliance_doc_received r WHERE r.request_id = q.request_id AND r.status = 'PENDING')
        AND NOT EXISTS (
          SELECT 1 FROM compliance_flag f
           WHERE f.entity_ref = q.entity_ref AND f.resolved_at IS NULL
             AND f.document_type_id = ANY(q.document_type_ids)
             AND f.rule_key IN ('party.doc_missing','party.doc_expiring','party.doc_expired','party.doc_rejected'))`,
    [requestId],
  );
}

module.exports = {
  openRequestsFor, pendingReceivedFor, portalSubmittedFor,
  party, contacts, documentGaps, documentTypesByIds, clientHasPortalUsers,
  insertRequest, recordFirstSend, deleteUnsentRequest, requestById, addSent, closeRequest, requestAnswered, markAnswered, sentThread, bindThread,
  messageAttachments, insertReceived, receivedById, decideReceived, verifyVault, closePortalRequestsFor, closeIfDone,
};
