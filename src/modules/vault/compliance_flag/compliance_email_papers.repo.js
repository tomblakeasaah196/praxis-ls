/** SQL of "Received by Email" on a client's Documents tab (compliance_email_papers.service). */
"use strict";

const { decorativeSql } = require("../../mail/mail/decorative");
const threads = require("../../mail/mail/thread.repo");
const visibility = require("../../mail/triage/visibility");

/**
 * Every record a conversation of this client can be linked to: the client, and
 * the lead it came from with the rows merged into that lead. Not its operations
 * files: a packing list written about a shipment is that file's, and a carrier
 * writes there too.
 */
const REFS = `
  SELECT 'client:' || $1::text AS ref
  UNION
  SELECT 'lead:' || l.lead_id::text FROM lead l LEFT JOIN lead main ON main.lead_id = l.merged_into_lead_id
   WHERE $1::uuid IN (l.client_id, main.client_id)`;

/** This reader ($2) may open the conversation: its mailbox is theirs, or shared with them. */
const OPENS = `(t.email_connection_id IN ${threads.accessible(2)} AND ${visibility.clause("$2")})`;

/**
 * Whose file it is to see (lead's review, 31/12/2026). An answer to one of our
 * requests, and what came to a shared mailbox of the company, are for whoever
 * may open the client. A file from somebody's own mailbox, or from a
 * conversation kept private, is for a reader who may open that conversation.
 */
const SHOWN = `(r.received_id IS NOT NULL
           OR (c.kind IN (${visibility.TEAM_KINDS.map((k) => `'${k}'`).join(", ")}) AND t.visibility <> 'PRIVATE')
           OR ${OPENS})`;

const COLUMNS = `email_attachment_id, vault_id, filename, content_type, size_bytes, received_at, from_address, from_name, subject,
              email_thread_id, received_id, request_id, suggested_document_type_id, asked_type_ids, can_open`;

/**
 * The files the client sent by email that nobody has dealt with yet, newest
 * first, an answer to one of our requests before the rest.
 *
 * Left out: the pictures of a signature, what we sent ourselves, what is on one
 * of the client's documents already, what was filed from the mailbox or on a
 * quote request, and what a person said is not a document. One file sent several
 * times is listed once: the bytes decide, not the name.
 *
 * `readerId` is the person, when they have the Mail right; nobody otherwise.
 * `can_open` says whether they may open the email itself; the service takes who
 * wrote and the subject off the row when they may not.
 */
async function waiting(client, { clientId, readerId = null, attachmentId = null }) {
  const { rows } = await client.query(
    `WITH refs AS (${REFS}),
     found AS (
       SELECT a.email_attachment_id, a.vault_id, a.filename, a.content_type, a.size_bytes,
              COALESCE(a.checksum_sha256, a.vault_id::text) AS bytes,
              m.received_at, m.from_address::text AS from_address, NULLIF(btrim(m.from_name), '') AS from_name, m.subject,
              t.email_thread_id, r.received_id, r.request_id, r.suggested_document_type_id, q.document_type_ids AS asked_type_ids,
              ${OPENS} AS can_open
         FROM email_attachment a
         JOIN email_message m ON m.email_message_id = a.email_message_id
         JOIN email_thread t ON t.email_thread_id = m.email_thread_id
         JOIN email_connection c ON c.email_connection_id = t.email_connection_id
         JOIN document_vault v ON v.doc_id = a.vault_id AND v.trashed_at IS NULL AND v.status <> 'ARCHIVED'
         LEFT JOIN compliance_doc_received r ON r.email_attachment_id = a.email_attachment_id
         LEFT JOIN compliance_doc_request q ON q.request_id = r.request_id
        WHERE ((q.party_kind = 'client' AND q.party_id = $1::uuid) OR t.entity_ref IN (SELECT ref FROM refs))
          AND m.direction = 'IN' AND ${threads.READABLE} AND NOT ${decorativeSql("a")}
          AND (r.received_id IS NULL OR r.status = 'PENDING')
          AND ${SHOWN}
     )
     SELECT ${COLUMNS} FROM (
       SELECT DISTINCT ON (f.bytes) ${COLUMNS} FROM found f
        WHERE NOT EXISTS (SELECT 1 FROM client_document d WHERE d.client_id = $1::uuid AND d.vault_id = f.vault_id)
          AND NOT EXISTS (SELECT 1 FROM quote_request_attachment qa WHERE qa.vault_id = f.vault_id)
          AND NOT EXISTS (SELECT 1 FROM email_attachment_classification k
                            JOIN email_attachment o ON o.email_attachment_id = k.email_attachment_id
                           WHERE COALESCE(o.checksum_sha256, o.vault_id::text) = f.bytes
                             AND k.status = 'FILED')
          AND NOT EXISTS (SELECT 1 FROM client_email_not_paper n
                            JOIN email_attachment o ON o.email_attachment_id = n.email_attachment_id
                           WHERE n.client_id = $1::uuid AND COALESCE(o.checksum_sha256, o.vault_id::text) = f.bytes)
        ORDER BY f.bytes, (f.received_id IS NOT NULL) DESC, f.received_at DESC
     ) one
      WHERE ($3::uuid IS NULL OR one.email_attachment_id = $3::uuid)
      ORDER BY (one.received_id IS NOT NULL) DESC, one.received_at DESC, one.filename
      LIMIT 100`,
    [clientId, readerId, attachmentId],
  );
  return rows;
}

/** One person at a time decides about a file: a second click finds it dealt with. */
const lock = (client, attachmentId) =>
  client.query("SELECT 1 FROM email_attachment WHERE email_attachment_id = $1 FOR UPDATE", [attachmentId]);

/** The document types a client's paper can be. */
const clientTypes = (client) =>
  client.query(
    `SELECT document_type_id, code::text AS code, name FROM party_document_type
      WHERE is_active AND code <> 'OTHER' AND applies_to IN ('CLIENT', 'BOTH')`,
  ).then((r) => r.rows);

/** The client's document of this type that waits for its file, the oldest first. */
const withoutFile = (client, { clientId, documentTypeId }) =>
  client.query(
    `SELECT document_id FROM client_document
      WHERE client_id = $1 AND document_type_id = $2 AND vault_id IS NULL
      ORDER BY created_at, document_id LIMIT 1 FOR UPDATE`,
    [clientId, documentTypeId],
  ).then((r) => r.rows[0] || null);

/** Filed as the client's document: what the mailbox proposed for the file is settled with it. */
async function filed(client, { attachmentId, clientId, vaultId, decidedBy = null }) {
  const values = [attachmentId, `client:${clientId}`, vaultId, decidedBy];
  const { rowCount } = await client.query(
    `UPDATE email_attachment_classification
        SET status = 'FILED', suggested_entity_ref = $2, filed_doc_id = $3, decided_by = $4, decided_at = now()
      WHERE email_attachment_id = $1 AND status = 'SUGGESTED'`,
    values,
  );
  if (rowCount) return;
  await client.query(
    `INSERT INTO email_attachment_classification (email_attachment_id, suggested_entity_ref, status, filed_doc_id, decided_by, decided_at)
     VALUES ($1, $2, 'FILED', $3, $4, now())`,
    values,
  );
}

/** Not one of this client's papers. What the mailbox proposed for it stays: it may still be right. */
const notPaper = (client, { attachmentId, clientId, decidedBy = null }) =>
  client.query(
    `INSERT INTO client_email_not_paper (client_id, email_attachment_id, decided_by) VALUES ($1, $2, $3)
     ON CONFLICT (client_id, email_attachment_id) DO NOTHING`,
    [clientId, attachmentId, decidedBy],
  );

/** The one stored copy of the file belongs to this client, unless it had an owner. */
const ownedBy = (client, { vaultId, clientId }) =>
  client.query("UPDATE document_vault SET client_id = COALESCE(client_id, $2::uuid) WHERE doc_id = $1", [vaultId, clientId]);

module.exports = { waiting, lock, clientTypes, withoutFile, filed, notPaper, ownedBy };
