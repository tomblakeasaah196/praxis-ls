/**
 * Certified copies: the rows, and the one read of a conversation that a copy is
 * made from. Who may see the conversation is decided before any of this runs
 * (mail/visible.js on every route); the job reads by id what a person allowed
 * to read it asked for.
 */
"use strict";

/** Not written yet, so not evidence of anything: a draft never enters a copy. */
const SENT_OR_RECEIVED = "m.folder IS DISTINCT FROM 'DRAFTS'";

/** The emails of a conversation a copy may hold, oldest first. */
const emailIds = (client, threadId) =>
  client.query(
    `SELECT m.email_message_id FROM email_message m
      WHERE m.email_thread_id = $1 AND ${SENT_OR_RECEIVED}
      ORDER BY m.received_at, m.created_at`,
    [threadId],
  ).then((r) => r.rows.map((x) => x.email_message_id));

/**
 * The emails themselves, each with its seal. `follows` is whether the seal it
 * names as the one before it is really there: two emails sealed at the same
 * instant may name the same one, so the last few are looked at, not the last.
 */
const emails = (client, ids) =>
  client.query(
    `SELECT m.email_message_id, m.email_thread_id, m.direction, m.message_id_header, m.external_message_id,
            m.from_address::text AS from_address, m.from_name,
            m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
            m.subject, m.body_html, m.body_html_original, m.body_text, m.received_at, m.auth_verdict,
            u.full_name AS origin_user_name,
            CASE WHEN a.email_archive_id IS NULL THEN NULL ELSE jsonb_build_object(
              'content_hash', a.content_hash, 'prev_hash', a.prev_hash, 'chain_hash', a.chain_hash,
              'attachment_hashes', a.attachment_hashes, 'archived_at', a.archived_at,
              'follows', a.prev_hash IS NULL OR EXISTS (
                 SELECT 1 FROM (SELECT p.chain_hash FROM email_archive p WHERE p.seq < a.seq ORDER BY p.seq DESC LIMIT 50) before
                  WHERE before.chain_hash = a.prev_hash)) END AS seal
       FROM email_message m
       LEFT JOIN email_archive a ON a.email_message_id = m.email_message_id
       LEFT JOIN person_seen u ON u.user_id = m.origin_user_id
      WHERE m.email_message_id = ANY($1::uuid[])
      ORDER BY m.received_at, m.created_at`,
    [ids],
  ).then((r) => r.rows);

const attachments = (client, ids) =>
  client.query(
    `SELECT a.email_message_id, a.filename, a.content_type, a.size_bytes, a.checksum_sha256, a.disposition,
            a.content_id, a.vault_id, v.storage_path
       FROM email_attachment a
       LEFT JOIN document_vault v ON v.doc_id = a.vault_id
      WHERE a.email_message_id = ANY($1::uuid[])
      ORDER BY a.created_at, a.filename`,
    [ids],
  ).then((r) => r.rows);

/**
 * Who answered an email we sent, first answer first. An answer names the email
 * it answers, so it is proof the email arrived that does not come from us.
 */
const answers = (client, messageIds) =>
  client.query(
    `SELECT DISTINCT ON (o.email_message_id) o.email_message_id, r.from_address::text AS from_address, r.from_name, r.received_at
       FROM email_message o
       JOIN email_message r ON r.email_connection_id = o.email_connection_id AND r.direction = 'IN'
        AND r.received_at > o.received_at
        AND (r.in_reply_to = o.message_id_header OR o.message_id_header = ANY(r.references_header)
             -- or the id a mail program filed its own copy under (16420)
             OR r.in_reply_to = ANY(o.alt_message_ids) OR o.alt_message_ids && r.references_header)
      WHERE o.email_message_id = ANY($1::uuid[]) AND o.direction = 'OUT' AND o.message_id_header IS NOT NULL
        AND r.email_thread_id = o.email_thread_id
      ORDER BY o.email_message_id, r.received_at`,
    [messageIds],
  ).then((r) => r.rows);

/* ── The copies ───────────────────────────────────────────────────────────── */

const COLUMNS = `email_certified_copy_id, verify_code, email_thread_id, message_ids, emails_total, subject, language,
  status, failure, emails_done, facts, artifact_hash, page_count, document_vault_id, issued_by, issued_by_name, issued_by_title,
  issued_at, withdrawn_at, withdrawn_by, withdrawn_reason`;

const insert = (client, row) =>
  client.query(
    `INSERT INTO email_certified_copy
       (verify_code, email_thread_id, message_ids, emails_total, subject, language, issued_by, issued_by_name, issued_by_title)
     VALUES ($1,$2,$3::uuid[],$4,$5,$6,$7,$8,$9) RETURNING ${COLUMNS}`,
    [row.verify_code, row.email_thread_id, row.message_ids, row.emails_total, row.subject || null, row.language,
      row.issued_by, row.issued_by_name, row.issued_by_title || null],
  ).then((r) => r.rows[0]);

const get = (client, id) =>
  client.query(`SELECT ${COLUMNS} FROM email_certified_copy WHERE email_certified_copy_id = $1`, [id])
    .then((r) => r.rows[0] || null);

const getInThread = (client, threadId, id) =>
  client.query(`SELECT ${COLUMNS} FROM email_certified_copy WHERE email_certified_copy_id = $1 AND email_thread_id = $2`, [id, threadId])
    .then((r) => r.rows[0] || null);

const listForThread = (client, threadId) =>
  client.query(`SELECT ${COLUMNS} FROM email_certified_copy WHERE email_thread_id = $1 ORDER BY issued_at DESC LIMIT 50`, [threadId])
    .then((r) => r.rows);

/** The copy a printed code opens. Only one that was really issued: a code is minted before the PDF exists. */
const getByCode = (client, code) =>
  client.query(`SELECT ${COLUMNS} FROM email_certified_copy WHERE verify_code = $1 AND status = 'READY'`, [code])
    .then((r) => r.rows[0] || null);

const markReady = (client, id, { facts, artifactHash, pageCount, docId }) =>
  client.query(
    `UPDATE email_certified_copy
        SET status = 'READY', failure = NULL, facts = $2::jsonb, artifact_hash = $3, page_count = $4, document_vault_id = $5
      WHERE email_certified_copy_id = $1 AND status = 'PREPARING' RETURNING ${COLUMNS}`,
    [id, JSON.stringify(facts), artifactHash, pageCount, docId],
  ).then((r) => r.rows[0] || null);

/** So many of its emails are read and checked: what the window waiting for it shows. */
const markProgress = (client, id, done) =>
  client.query(
    "UPDATE email_certified_copy SET emails_done = $2 WHERE email_certified_copy_id = $1 AND status = 'PREPARING'",
    [id, done],
  );

/**
 * Back to the start, in the name of whoever asks now. Only from the state it
 * was seen in: two people pressing Try Again start it once.
 */
const restart = (client, before, next) =>
  client.query(
    `UPDATE email_certified_copy
        SET status = 'PREPARING', failure = NULL, emails_done = 0, issued_at = now(), message_ids = $4::uuid[],
            emails_total = $5, issued_by = $6, issued_by_name = $7, issued_by_title = $8
      WHERE email_certified_copy_id = $1 AND status = $2 AND date_trunc('milliseconds', issued_at) = $3 RETURNING ${COLUMNS}`,
    [before.email_certified_copy_id, before.status, before.issued_at, next.message_ids,
      next.emails_total, next.issued_by, next.issued_by_name, next.issued_by_title || null],
  ).then((r) => r.rows[0] || null);

const markFailed = (client, id, failure) =>
  client.query(
    `UPDATE email_certified_copy SET status = 'FAILED', failure = $2
      WHERE email_certified_copy_id = $1 AND status = 'PREPARING'`,
    [id, failure],
  );

const withdraw = (client, id, { reason, userId }) =>
  client.query(
    `UPDATE email_certified_copy SET withdrawn_at = now(), withdrawn_by = $3, withdrawn_reason = $2
      WHERE email_certified_copy_id = $1 AND status = 'READY' AND withdrawn_at IS NULL RETURNING ${COLUMNS}`,
    [id, reason, userId],
  ).then((r) => r.rows[0] || null);

/** The person issuing, as their name and title go on paper (document_signature.service). */
const issuer = (client, userId) =>
  client.query(
    `SELECT COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name, u.email::text) AS name, e.job_title AS title
       FROM app_user u LEFT JOIN employee e ON e.employee_id = u.employee_id WHERE u.user_id = $1`,
    [userId],
  ).then((r) => r.rows[0] || null);

const featureOn = (client, key) =>
  client.query("SELECT 1 FROM feature_state WHERE feature_key = $1 AND state = 'on'", [key]).then((r) => r.rows.length > 0);

module.exports = {
  emailIds, emails, attachments, answers, insert, get, getInThread, listForThread, getByCode,
  markReady, markFailed, markProgress, restart, withdraw, issuer, featureOn,
};
