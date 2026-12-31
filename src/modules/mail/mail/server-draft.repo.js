/**
 * SQL for the drafts written outside Praxis (16420, MAI-33): one row for each
 * draft the mailbox holds, and the old ones.
 *
 * ── SCOPED BY MAILBOX, NOT BY AUTHOR ────────────────────────────────────────
 *
 * A Praxis draft belongs to its author alone (outbox.repo). A draft in the
 * mailbox's own Drafts folder is already in front of everyone who opens that
 * mailbox in Outlook, and nothing on it says who wrote it, so whoever may read
 * the mailbox sees it here too, and nobody else (owner, 29 Dec 2026). A draft
 * that answers a conversation also takes that conversation's visibility: a
 * colleague who may not open the conversation does not read the answer to it.
 */
"use strict";

const threadRepo = require("./thread.repo");
const rules = require("./set-aside");
const visibility = require("../triage/visibility");

const COLS = `d.email_server_draft_id, d.email_connection_id, d.external_message_id, d.draft_ref, d.version,
  d.provider_folder, d.message_id_header, d.in_reply_to, d.thread_index, d.email_thread_id, d.answers_message_id,
  d.subject, d.to_address::text[] AS to_address, d.cc_address::text[] AS cc_address, d.bcc_address::text[] AS bcc_address,
  d.body_preview, d.attachment_names, d.written_in, d.saved_at, d.status, d.sent_at, d.sent_by, d.source_message_id`;

/** May this reader see it: the mailbox, and the conversation it answers when there is one. */
const visible = () => `d.email_connection_id IN ${threadRepo.accessible(1)}
        AND (d.email_thread_id IS NULL OR EXISTS (
              SELECT 1 FROM email_thread t JOIN email_connection c ON c.email_connection_id = t.email_connection_id
               WHERE t.email_thread_id = d.email_thread_id AND ${visibility.clause("$1")}))`;

/** Two saves of one draft: the provider's name for it, or Outlook's Thread-Index (see unsent.js). */
const SAME = `((o.draft_ref IS NOT NULL AND o.draft_ref = d.draft_ref)
              OR (o.thread_index IS NOT NULL AND o.thread_index = d.thread_index))`;

/* ── What the sync writes ─────────────────────────────────────────────────── */

/**
 * One reader of a mailbox's drafts at a time, for the length of the open
 * transaction. Sync Now, the schedule and a send that just left can all be
 * comparing the same Drafts folder with the rows here.
 */
const lock = (client, connectionId) =>
  client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`mail-server-drafts:${connectionId}`]);

const known = (client, connectionId) =>
  client.query(
    `SELECT email_server_draft_id, external_message_id, draft_ref, version, thread_index, in_reply_to, subject, status, saved_at,
            sent_at, sent_by
       FROM email_server_draft WHERE email_connection_id = $1 ORDER BY saved_at DESC`,
    [connectionId],
  ).then((r) => r.rows);

const FIELDS = {
  external_message_id: "", draft_ref: "", version: "", provider_folder: "", message_id_header: "", in_reply_to: "",
  references_header: "", thread_index: "", email_thread_id: "", answers_message_id: "", subject: "",
  to_address: "::citext[]", cc_address: "::citext[]", bcc_address: "::citext[]", body_preview: "",
  attachment_names: "", written_in: "", saved_at: "", status: "", source_message_id: "", sent_at: "", sent_by: "",
};

/** Write the fields given over the row `id`; a field left out keeps what it holds. */
const update = (client, id, fields) => {
  const keys = Object.keys(FIELDS).filter((k) => fields[k] !== undefined);
  return client.query(
    `UPDATE email_server_draft SET ${[...keys.map((k, i) => `${k} = $${i + 2}${FIELDS[k]}`), "updated_at = now()"].join(", ")}
      WHERE email_server_draft_id = $1 RETURNING email_server_draft_id`,
    [id, ...keys.map((k) => fields[k])],
  ).then((r) => r.rows[0] || null);
};

/** Store a draft under its provider id, over the row that has that id when there is one. */
const put = (client, connectionId, fields) => {
  const keys = Object.keys(FIELDS).filter((k) => fields[k] !== undefined);
  return client.query(
    `INSERT INTO email_server_draft (email_connection_id, ${keys.join(", ")})
     VALUES ($1, ${keys.map((k, i) => `$${i + 2}${FIELDS[k]}`).join(", ")})
     ON CONFLICT (email_connection_id, external_message_id) DO UPDATE
        SET ${[...keys.filter((k) => k !== "external_message_id").map((k) => `${k} = EXCLUDED.${k}`), "updated_at = now()"].join(", ")}
     RETURNING email_server_draft_id, status`,
    [connectionId, ...keys.map((k) => fields[k])],
  ).then((r) => r.rows[0]);
};

const setStatus = (client, ids, status) =>
  (ids.length ? client.query(
    `UPDATE email_server_draft SET status = $2, updated_at = now()
      WHERE email_server_draft_id = ANY($1::uuid[]) AND status <> $2`,
    [ids, status],
  ).then((r) => r.rowCount) : Promise.resolve(0));

/** What the server knows as this draft has really been sent: it is no draft any more. */
const releaseExternal = (client, connectionId, externalMessageId) =>
  client.query(
    `UPDATE email_server_draft SET status = 'GONE', updated_at = now()
      WHERE email_connection_id = $1 AND external_message_id = $2 AND status <> 'GONE'`,
    [connectionId, externalMessageId],
  );

/* ── What a reader sees ───────────────────────────────────────────────────── */

/**
 * What a list of drafts holds, for the reader $1, the status $2 and the mailbox
 * $3 (null for every one). One row per draft, the newest save of it. A LIVE
 * draft the reader is already writing in Praxis is left out: their Praxis draft
 * is in the same list and holds the newer text.
 */
const listed = () => `${visible()} AND d.status = $2 AND ($3::uuid IS NULL OR d.email_connection_id = $3)
        AND NOT EXISTS (SELECT 1 FROM email_server_draft o
                         WHERE o.email_connection_id = d.email_connection_id AND o.status = d.status AND ${SAME}
                           AND (o.saved_at, o.email_server_draft_id) > (d.saved_at, d.email_server_draft_id))
        AND NOT (d.status = 'LIVE' AND EXISTS (
              SELECT 1 FROM email_draft e WHERE e.email_server_draft_id = d.email_server_draft_id AND e.user_id = $1))`;

/** How many drafts `list` holds: the mailbox's part of the number beside Drafts. */
const count = (client, userId, { status = "LIVE", connectionId = null } = {}) =>
  client.query(
    `SELECT count(*)::int AS n FROM email_server_draft d WHERE ${listed()}`,
    [userId, status, connectionId],
  ).then((r) => r.rows[0].n);

/**
 * The drafts of the mailboxes this person may read, newest first: LIVE for the
 * Drafts folder, TRASHED for Old Drafts in Trash. See `listed`.
 */
const list = (client, userId, { status = "LIVE", connectionId = null, limit = 100 } = {}) =>
  client.query(
    `SELECT ${COLS}, c.email_address AS mailbox_address, su.full_name AS sent_by_name,
            (SELECT count(*) FROM email_server_draft o
              WHERE o.email_connection_id = d.email_connection_id AND o.status = d.status
                AND (o.email_server_draft_id = d.email_server_draft_id OR ${SAME}))::int AS versions,
            ARRAY(SELECT DISTINCT u.full_name FROM email_draft e JOIN person_seen u ON u.user_id = e.user_id
                   WHERE e.email_server_draft_id = d.email_server_draft_id AND e.user_id <> $1) AS continued_by
       FROM email_server_draft d
       JOIN email_connection c ON c.email_connection_id = d.email_connection_id
       LEFT JOIN person_seen su ON su.user_id = d.sent_by
      WHERE ${listed()}
      ORDER BY d.saved_at DESC LIMIT $4`,
    [userId, status, connectionId, Math.min(Math.max(Number(limit) || 100, 1), 200)],
  ).then((r) => r.rows);

/** One draft, for somebody who may see it. */
const getVisible = (client, userId, id) =>
  client.query(
    `SELECT ${COLS}, su.full_name AS sent_by_name
       FROM email_server_draft d LEFT JOIN person_seen su ON su.user_id = d.sent_by
      WHERE d.email_server_draft_id = $2 AND ${visible()}`,
    [userId, id],
  ).then((r) => r.rows[0] || null);

const getById = (client, id) =>
  client.query(`SELECT ${COLS} FROM email_server_draft d WHERE d.email_server_draft_id = $1`, [id])
    .then((r) => r.rows[0] || null);

/** This person's own Praxis draft that continues it, if they opened it before. */
const ownContinuation = (client, userId, id) =>
  client.query(
    `SELECT email_draft_id, server_draft_version FROM email_draft
      WHERE email_server_draft_id = $1 AND user_id = $2 ORDER BY updated_at DESC LIMIT 1`,
    [id, userId],
  ).then((r) => r.rows[0] || null);

const continuedBy = (client, userId, id) =>
  client.query(
    `SELECT DISTINCT u.full_name FROM email_draft e JOIN person_seen u ON u.user_id = e.user_id
      WHERE e.email_server_draft_id = $1 AND e.user_id <> $2 ORDER BY 1`,
    [id, userId],
  ).then((r) => r.rows.map((x) => x.full_name));

/** Tie a new Praxis draft to the draft it continues, and to the save of it that was read. */
const tie = (client, userId, draftId, { id, version, hasOwnSignature = false }) =>
  client.query(
    `UPDATE email_draft SET email_server_draft_id = $3, server_draft_version = $4, has_own_signature = $5
      WHERE email_draft_id = $1 AND user_id = $2`,
    [draftId, userId, id, version || null, hasOwnSignature],
  );

/**
 * What a Praxis draft continues, and whether the mailbox's copy was saved again
 * since: `[{ email_draft_id, … }]` for the drafts asked about, all one person's.
 */
const continuations = (client, userId, draftIds) =>
  (draftIds.length ? client.query(
    `SELECT e.email_draft_id, d.email_server_draft_id, d.email_connection_id, d.written_in, d.status, d.sent_at,
            e.has_own_signature, su.full_name AS sent_by_name, COALESCE(d.version, '') <> COALESCE(e.server_draft_version, '') AS changed
       FROM email_draft e
       JOIN email_server_draft d ON d.email_server_draft_id = e.email_server_draft_id
       LEFT JOIN person_seen su ON su.user_id = d.sent_by
      WHERE e.user_id = $1 AND e.email_draft_id = ANY($2::uuid[])`,
    [userId, draftIds],
  ).then((r) => r.rows) : Promise.resolve([]));

/* ── Sending it from Praxis ───────────────────────────────────────────────── */

/** The draft a send continues, held until the send is queued, so two people cannot both queue it unseen. */
const forSend = (client, userId, draftId) =>
  client.query(
    `SELECT d.email_server_draft_id, d.answers_message_id, d.status, d.version, d.written_in, d.sent_at,
            e.server_draft_version, e.has_own_signature,
            (SELECT m.email_thread_id FROM email_message m WHERE m.email_message_id = d.answers_message_id) AS answers_thread_id,
            (SELECT full_name FROM person_seen WHERE user_id = d.sent_by) AS sent_by_name
       FROM email_draft e JOIN email_server_draft d ON d.email_server_draft_id = e.email_server_draft_id
      WHERE e.email_draft_id = $2 AND e.user_id = $1
        FOR UPDATE OF d`,
    [userId, draftId],
  ).then((r) => r.rows[0] || null);

const sentState = (client, id) =>
  client.query(
    `SELECT d.sent_at, u.full_name AS sent_by_name FROM email_server_draft d LEFT JOIN person_seen u ON u.user_id = d.sent_by
      WHERE d.email_server_draft_id = $1`,
    [id],
  ).then((r) => r.rows[0] || null);

/**
 * Who else has this draft in the Outbox now. A send of the same Praxis draft is
 * guarded by its own rule (`waitingForDraft`), and one made in TEST carries no
 * outside draft at all.
 */
const beingSent = (client, id, draftId) =>
  client.query(
    `SELECT u.full_name FROM email_send_queue q LEFT JOIN person_seen u ON u.user_id = q.user_id
      WHERE q.email_server_draft_id = $1 AND q.email_draft_id IS DISTINCT FROM $2
        AND q.status IN ('HELD','QUEUED','SENDING')
      LIMIT 1`,
    [id, draftId],
  ).then((r) => r.rows[0] || null);

const markSent = (client, id, userId) =>
  client.query(
    "UPDATE email_server_draft SET sent_at = COALESCE(sent_at, now()), sent_by = COALESCE(sent_by, $2), updated_at = now() WHERE email_server_draft_id = $1",
    [id, userId || null],
  );

const setOutcome = async (client, queueId, outcome) =>
  client.query(
    "UPDATE email_send_queue SET server_draft_outcome = $2, updated_at = now() WHERE email_send_queue_id = $1",
    [queueId, rules.outcome(outcome)],
  );

/** Sends that left whose draft is still to be moved to Trash. A week is long enough to have tried. */
const waitingToTrash = (client, connectionId) =>
  client.query(
    `SELECT q.email_send_queue_id, q.email_server_draft_id, q.user_id, q.payload->>'serverDraftVersion' AS version
       FROM email_send_queue q JOIN email_server_draft d ON d.email_server_draft_id = q.email_server_draft_id
      WHERE d.email_connection_id = $1 AND q.status = 'SENT' AND q.server_draft_outcome = 'PENDING'
        AND q.sent_at > now() - interval '7 days'
      ORDER BY q.sent_at LIMIT 20`,
    [connectionId],
  ).then((r) => r.rows);

/** Empty Trash: the old drafts the reader may see in this mailbox leave the screen. */
const clearOld = (client, userId, connectionId) =>
  client.query(
    `UPDATE email_server_draft d SET status = 'GONE', updated_at = now()
      WHERE d.status = 'TRASHED' AND d.email_connection_id = $2 AND ${visible()}`,
    [userId, connectionId],
  ).then((r) => r.rowCount);

module.exports = {
  lock, known, update, put, setStatus, releaseExternal,
  list, count, getVisible, getById, ownContinuation, continuedBy, tie, continuations,
  forSend, sentState, beingSent, markSent, setOutcome, waitingToTrash, clearOld,
};
