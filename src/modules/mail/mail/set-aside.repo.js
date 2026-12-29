/**
 * SQL for stored rows that are not an email of their own (16420): old draft
 * versions, and the second copy of an email that was sent once.
 *
 * Such a row is taken OUT of its conversation (`email_thread_id` NULL) and kept,
 * with the reason and where it was. Everything that shows, counts or times
 * emails goes through the conversation, so nothing meets it again; its id still
 * finds it when a folder is read again; and nothing is deleted.
 */
"use strict";

const threadRepo = require("./thread.repo");
const { takeOut } = require("./set-aside");
const { UNKNOWN_SENDER } = require("./sender");
const { atomically } = require("../../../shared/db/tx");

/* ── Setting aside ────────────────────────────────────────────────────────── */

/** Take these rows out of their conversations as drafts. Returns the ids that were in one, with it. */
const setDraftsAside = (client, ids) =>
  (ids.length ? client.query(
    `UPDATE email_message SET ${takeOut("DRAFT")}
      WHERE email_message_id = ANY($1::uuid[]) AND email_thread_id IS NOT NULL
      RETURNING email_message_id, set_aside_thread_id`,
    [ids],
  ).then((r) => r.rows) : Promise.resolve([]));

/**
 * An old draft row whose id the server now uses for the email that was really
 * sent from it (Outlook and some IMAP programs keep the id). The email is
 * stored as a new row, so the draft lets go of the id.
 */
const releaseId = (client, messageId) =>
  client.query(
    "UPDATE email_message SET external_message_id = NULL WHERE email_message_id = $1 AND set_aside_reason = 'DRAFT'",
    [messageId],
  );

/** What a set-aside draft said, for somebody who opens it from Old Drafts. */
async function draftContent(client, messageId) {
  const { rows } = await client.query(
    `SELECT subject, to_address::text[] AS to_address, cc_address::text[] AS cc_address, bcc_address::text[] AS bcc_address,
            body_html, body_html_original, body_text
       FROM email_message WHERE email_message_id = $1 AND set_aside_reason = 'DRAFT'`,
    [messageId],
  );
  if (!rows[0]) return null;
  const { rows: attachments } = await client.query(
    `SELECT vault_id, filename, content_type, disposition, content_id FROM email_attachment
      WHERE email_message_id = $1 AND vault_id IS NOT NULL ORDER BY created_at`,
    [messageId],
  );
  return { ...rows[0], attachments };
}

/**
 * Conversations that lost messages: recounted, and the ones left empty that
 * nobody did anything with removed. One with a note, a label, a record link or
 * an assignee stays, empty, with them. Returns `{ removed, kept }`.
 */
async function tidyThreads(client, threadIds) {
  const ids = [...new Set(threadIds.filter(Boolean))];
  if (!ids.length) return { removed: 0, kept: 0 };
  await threadRepo.recomputeThreads(client, ids);
  const { rows } = await client.query(
    `SELECT t.email_thread_id, ${threadRepo.plainThread()} AS plain FROM email_thread t
      WHERE t.email_thread_id = ANY($1::uuid[])
        AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m.email_thread_id = t.email_thread_id)`,
    [ids],
  );
  for (const r of rows.filter((x) => x.plain)) await threadRepo.deleteThreadIfEmpty(client, r.email_thread_id);
  const removed = rows.filter((x) => x.plain).length;
  return { removed, kept: rows.length - removed };
}

/* ── The other copy of a sent email ───────────────────────────────────────── */

const COPY_COLS = `m.email_message_id, m.email_thread_id, m.email_connection_id, m.direction, m.folder, m.sent_via,
  m.received_at, m.subject, m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address,
  m.message_id_header, m.alt_message_ids, m.in_reply_to, m.references_header, m.body_text,
  -- Where the text may be a preview (Google, Microsoft), or there is none: see copies.sameSend.
  CASE WHEN c.provider = 'imap_smtp' AND m.body_text ~ '[^[:space:]]' THEN NULL ELSE m.body_html END AS body_html,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('name', a.filename, 'sum', a.checksum_sha256, 'inline', a.disposition IS NOT DISTINCT FROM 'inline'))
              FROM email_attachment a WHERE a.email_message_id = m.email_message_id), '[]'::jsonb) AS files`;
const COPIES = "email_message m JOIN email_connection c ON c.email_connection_id = m.email_connection_id";

/** What this mailbox sent in the same second, one email excepted. `copies.sameSend` says which is the same email. */
const sentInThatSecond = (client, connectionId, at, exceptId = null) =>
  client.query(
    `SELECT ${COPY_COLS} FROM ${COPIES}
      WHERE m.email_connection_id = $1 AND m.direction = 'OUT' AND m.folder = 'SENT' AND m.email_thread_id IS NOT NULL
        AND m.received_at >= date_trunc('second', $2::timestamptz)
        AND m.received_at < date_trunc('second', $2::timestamptz) + interval '1 second'
        AND ($3::uuid IS NULL OR m.email_message_id <> $3)
      ORDER BY m.created_at, m.email_message_id LIMIT 20`,
    [connectionId, at, exceptId],
  ).then((r) => r.rows);

/** The next sent emails, in id order after `after`, that share their second with another. */
const sentTogether = (client, connectionId, after, limit) =>
  client.query(
    `SELECT ${COPY_COLS} FROM ${COPIES}
      WHERE m.email_connection_id = $1 AND m.direction = 'OUT' AND m.folder = 'SENT' AND m.email_thread_id IS NOT NULL
        AND ($2::uuid IS NULL OR m.email_message_id > $2)
        AND EXISTS (SELECT 1 FROM email_message o
                     WHERE o.email_connection_id = $1 AND o.direction = 'OUT' AND o.folder = 'SENT' AND o.email_thread_id IS NOT NULL
                       AND o.email_message_id <> m.email_message_id
                       AND o.received_at >= date_trunc('second', m.received_at)
                       AND o.received_at < date_trunc('second', m.received_at) + interval '1 second')
      ORDER BY m.email_message_id LIMIT $3`,
    [connectionId, after || null, limit],
  ).then((r) => r.rows);

const getCopy = (client, id) =>
  client.query(`SELECT ${COPY_COLS} FROM ${COPIES} WHERE m.email_message_id = $1 AND m.email_thread_id IS NOT NULL`, [id])
    .then((r) => r.rows[0] || null);

/**
 * What the stored mail says about each Message-ID, for `copies.delivered`: how
 * many of the company's mailboxes RECEIVED it, and how many emails received in
 * this mailbox answer it.
 */
async function evidence(client, connectionId, ids) {
  const { rows } = await client.query(
    `SELECT x.id,
            (SELECT count(DISTINCT m.email_connection_id) FROM email_message m
              WHERE m.direction = 'IN' AND m.message_id_header IN (x.id, btrim(x.id, '<>')))::int AS received,
            (SELECT count(*) FROM email_message m
              WHERE m.email_connection_id = $1 AND m.direction = 'IN'
                AND (m.in_reply_to IN (x.id, btrim(x.id, '<>')) OR m.references_header && ARRAY[x.id, btrim(x.id, '<>')]))::int AS answered
       FROM unnest($2::text[]) AS x(id)`,
    [connectionId, ids],
  );
  return new Map(rows.map((r) => [r.id, { received: r.received, answered: r.answered }]));
}

/** Everything that points at one message now points at the other. */
const REPOINT = [
  "UPDATE email_message SET duplicate_of = $1 WHERE duplicate_of = $2",
  "UPDATE email_draft SET reply_to_message_id = $1 WHERE reply_to_message_id = $2 AND NOT EXISTS (SELECT 1 FROM email_draft o WHERE o.user_id = email_draft.user_id AND o.kind = email_draft.kind AND o.reply_to_message_id = $1)",
  "UPDATE email_server_draft SET answers_message_id = $1 WHERE answers_message_id = $2",
  "UPDATE email_send_queue SET sent_message_id = $1 WHERE sent_message_id = $2",
  "UPDATE email_bounce SET original_message_id = $1 WHERE original_message_id = $2",
  "UPDATE email_binding_suggestion SET email_message_id = $1 WHERE email_message_id = $2",
  // A certified copy that was issued says what was printed, and stays as it is. One still to be prepared, or to try again, follows.
  `UPDATE email_certified_copy
      SET message_ids = CASE WHEN $1::uuid = ANY(message_ids) THEN array_remove(message_ids, $2::uuid) ELSE array_replace(message_ids, $2::uuid, $1::uuid) END
    WHERE status <> 'READY' AND $2::uuid = ANY(message_ids)`,
];

/**
 * `drop` is the second copy of `keep`: set aside, and `keep` remembers every id
 * it had, so that a reply naming either finds the one that stays. What each
 * reader did to either copy (read it, starred it) is true of the one that stays.
 */
const joinCopies = (client, keepId, dropId) => atomically(client, async () => {
  const { rows } = await client.query(
    `UPDATE email_message SET ${takeOut("DUPLICATE")}, duplicate_of = $1
      WHERE email_message_id = $2 AND email_thread_id IS NOT NULL
      RETURNING message_id_header, alt_message_ids, set_aside_thread_id`,
    [keepId, dropId],
  );
  if (!rows[0]) return null;
  await rememberIds(client, keepId, [rows[0].message_id_header, ...(rows[0].alt_message_ids || [])]);
  await client.query(
    `INSERT INTO email_message_state (email_message_id, user_id, is_read, is_starred, read_at)
     SELECT $1, s.user_id, s.is_read, s.is_starred, s.read_at FROM email_message_state s WHERE s.email_message_id = $2
     ON CONFLICT (email_message_id, user_id) DO UPDATE
        SET is_read = email_message_state.is_read OR EXCLUDED.is_read,
            is_starred = email_message_state.is_starred OR EXCLUDED.is_starred,
            read_at = COALESCE(email_message_state.read_at, EXCLUDED.read_at)`,
    [keepId, dropId],
  );
  for (const sql of REPOINT) await client.query(sql, [keepId, dropId]);
  return { threadId: rows[0].set_aside_thread_id };
});

/** The other Message-IDs an email exists under, added to the ones already known. */
const rememberIds = (client, messageId, ids) =>
  client.query(
    `UPDATE email_message m
        SET alt_message_ids = ARRAY(SELECT DISTINCT i FROM unnest(COALESCE(m.alt_message_ids, '{}') || $2::text[]) AS i
                                     WHERE i IS NOT NULL AND i <> '' AND i <> COALESCE(m.message_id_header, '') ORDER BY i)
      WHERE m.email_message_id = $1`,
    [messageId, ids.filter(Boolean)],
  );

/* ── Two conversations that are one ───────────────────────────────────────── */

/** What was done to each conversation, for the decision which one stays. Locked until the merge is over. */
const mergeFacts = (client, connectionId, ids) =>
  client.query(
    `SELECT t.email_thread_id, t.visibility, t.entity_ref, t.converted_entity_ref, t.assigned_user_id, t.work_status, ${threadRepo.plainThread()} AS plain
       FROM email_thread t
      WHERE t.email_connection_id = $1 AND t.email_thread_id = ANY($2::uuid[])
      ORDER BY t.email_thread_id FOR UPDATE OF t`,
    [connectionId, ids],
  ).then((r) => r.rows);

/** Moved as they are: these tables hold a conversation's work, any number of rows for each. */
const FOLLOWS = ["email_draft", "email_send_queue", "email_followup", "email_certified_copy", "email_server_draft"];

/**
 * Everything of `loseId` goes to `keepId`: its emails (each move written to
 * email_rethread_move), record link, labels, notes, assignee, follow-ups,
 * shares, drafts, suggestions, and the links people were sent to it. The caller
 * has checked that the two do not contradict each other (`second-copy.service`).
 */
async function mergeThreads(client, connectionId, keepId, loseId) {
  const pair = [keepId, loseId];
  await client.query(
    `INSERT INTO email_rethread_move (email_connection_id, email_message_id, from_thread_id, to_thread_id)
     SELECT $3, email_message_id, $2, $1 FROM email_message WHERE email_thread_id = $2`,
    [...pair, connectionId],
  );
  await client.query("UPDATE email_message SET email_thread_id = $1 WHERE email_thread_id = $2", pair);
  await client.query("UPDATE email_message SET set_aside_thread_id = $1 WHERE set_aside_thread_id = $2", pair);
  await client.query(
    `INSERT INTO email_thread_label (email_thread_id, email_label_id, applied_at)
     SELECT $1, email_label_id, applied_at FROM email_thread_label WHERE email_thread_id = $2 ON CONFLICT DO NOTHING`,
    pair,
  );
  await client.query(
    `INSERT INTO email_thread_share (email_thread_id, user_id, granted_by, granted_at)
     SELECT $1, user_id, granted_by, granted_at FROM email_thread_share WHERE email_thread_id = $2 ON CONFLICT DO NOTHING`,
    pair,
  );
  await client.query(
    `UPDATE email_binding_suggestion b SET email_thread_id = $1 WHERE b.email_thread_id = $2
        AND NOT EXISTS (SELECT 1 FROM email_binding_suggestion o
                         WHERE o.email_thread_id = $1 AND o.entity_ref = b.entity_ref AND o.signal = b.signal)`,
    pair,
  );
  await require("../binding/notes.service").moveNotes(client, loseId, keepId);
  for (const table of FOLLOWS) await client.query(`UPDATE ${table} SET email_thread_id = $1 WHERE email_thread_id = $2`, pair);
  await client.query(
    `UPDATE notification SET entity_ref = 'email_thread:' || $1::text, link_url = replace(link_url, $2::text, $1::text)
      WHERE entity_ref = 'email_thread:' || $2::text`,
    pair,
  );
  await client.query(
    `UPDATE email_thread k
        SET entity_ref = COALESCE(k.entity_ref, l.entity_ref),
            converted_entity_ref = COALESCE(k.converted_entity_ref, l.converted_entity_ref),
            converted_at = COALESCE(k.converted_at, l.converted_at), converted_by = COALESCE(k.converted_by, l.converted_by),
            assigned_user_id = COALESCE(k.assigned_user_id, l.assigned_user_id),
            assigned_at = CASE WHEN k.assigned_user_id IS NULL THEN l.assigned_at ELSE k.assigned_at END,
            is_vip = k.is_vip OR l.is_vip,
            stream = CASE WHEN 'HUMAN' IN (k.stream, l.stream) THEN 'HUMAN' ELSE k.stream END,
            first_response_due_at = LEAST(k.first_response_due_at, l.first_response_due_at),
            resolution_due_at = LEAST(k.resolution_due_at, l.resolution_due_at),
            sla_breached_at = LEAST(k.sla_breached_at, l.sla_breached_at),
            resolution_breached_at = LEAST(k.resolution_breached_at, l.resolution_breached_at),
            updated_at = now()
       FROM email_thread l WHERE k.email_thread_id = $1 AND l.email_thread_id = $2`,
    pair,
  );
  await threadRepo.recomputeThreads(client, [keepId]);
  await threadRepo.deleteThreadIfEmpty(client, loseId);
}

/* ── The one-time pass (tidy.service.js) ──────────────────────────────────── */

const STORED = `m.email_message_id, m.email_thread_id, m.external_message_id, m.folder, m.provider_folder, m.direction,
  m.message_id_header, m.in_reply_to, m.references_header, m.thread_index, m.subject, m.from_address,
  m.to_address::text[] AS to_address, m.cc_address::text[] AS cc_address, m.bcc_address::text[] AS bcc_address,
  m.body_preview, m.received_at,
  ARRAY(SELECT a.filename FROM email_attachment a
         WHERE a.email_message_id = m.email_message_id AND a.disposition IS DISTINCT FROM 'inline' AND a.filename IS NOT NULL) AS filenames`;

/** Rows the old sync stored from the Drafts folder. What Praxis sent itself never comes from there. */
const storedDrafts = (client, connectionId, limit) =>
  client.query(
    `SELECT ${STORED} FROM email_message m
      WHERE m.email_connection_id = $1 AND m.folder = 'DRAFTS' AND m.direction = 'OUT' AND m.email_thread_id IS NOT NULL
        AND m.sent_via IS DISTINCT FROM 'PRAXIS'
      ORDER BY m.received_at, m.email_message_id LIMIT $2`,
    [connectionId, limit],
  ).then((r) => r.rows);

/**
 * Rows that may be a draft somebody threw away, in id order after `after`:
 * outside the Inbox, Sent and Drafts, stored as received, and from nobody or
 * from the mailbox itself (some programs name the sender in a draft).
 */
const maybeThrownAway = (client, connectionId, after, limit) =>
  client.query(
    `SELECT ${STORED} FROM email_message m JOIN email_connection c ON c.email_connection_id = m.email_connection_id
      WHERE m.email_connection_id = $1 AND m.email_thread_id IS NOT NULL AND m.sent_via IS DISTINCT FROM 'PRAXIS'
        AND (m.from_address = $2 OR (m.direction = 'IN' AND m.from_address = c.email_address))
        AND m.folder NOT IN ('INBOX', 'SENT', 'DRAFTS') AND ($3::uuid IS NULL OR m.email_message_id > $3)
      ORDER BY m.email_message_id LIMIT $4`,
    [connectionId, UNKNOWN_SENDER, after || null, limit],
  ).then((r) => r.rows);

module.exports = {
  setDraftsAside, releaseId, draftContent, tidyThreads,
  sentInThatSecond, sentTogether, getCopy, evidence, joinCopies, rememberIds, mergeFacts, mergeThreads,
  storedDrafts, maybeThrownAway,
};
