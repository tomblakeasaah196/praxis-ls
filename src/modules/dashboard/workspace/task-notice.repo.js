/**
 * SQL for who was told what about a task (`task_notice`, 15780), for the notes
 * on one (`task_note`), and for the tasks whose date has just passed.
 */
"use strict";
const { identityPrefix } = require("../../../shared/db/identity-schema");

/** One telling, once: a second one with the same key is not written. Null then. */
async function insertNotice(client, { taskId, kind, from = null, to, facts = {}, dedupeKey, rings = true, bell = false }) {
  const { rows } = await client.query(
    `INSERT INTO task_notice (task_id, kind, from_user_id, to_user_id, facts, dedupe_key, rings, bell)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8)
     ON CONFLICT (dedupe_key) DO NOTHING
     RETURNING *`,
    [taskId, kind, from, to, JSON.stringify(facts), dedupeKey, rings, bell],
  );
  return rows[0] || null;
}

/**
 * Take what is waiting, so nobody else sends it too: the sender after the
 * commit and the minute sweep can both be looking at the same row. A claim is
 * good for two minutes; past that whoever held it is gone and it is taken again.
 */
async function claimNotices(client, { ids = null, limit = 100 } = {}) {
  const { rows } = await client.query(
    `UPDATE task_notice n SET claimed_at = clock_timestamp(), tries = n.tries + 1
      WHERE n.task_notice_id IN (
        SELECT task_notice_id FROM task_notice
         WHERE settled_at IS NULL
           AND (claimed_at IS NULL OR claimed_at < clock_timestamp() - interval '2 minutes')
           AND ($1::uuid[] IS NULL OR task_notice_id = ANY($1::uuid[]))
         ORDER BY created_at, rings DESC LIMIT $2
         FOR UPDATE SKIP LOCKED)
      RETURNING n.*`,
    [ids, limit],
  );
  // RETURNING keeps no order, and two senders' messages should read in it.
  return rows.sort((a, b) => a.created_at - b.created_at || Number(b.rings) - Number(a.rings));
}

/** What really went, as it goes: a retry must not ring or write twice. */
async function markNotice(client, id, { bell = null, chat = null, messageId = null, settled = false }) {
  await client.query(
    `UPDATE task_notice SET
        bell = COALESCE($2, bell), chat = COALESCE($3, chat), message_id = COALESCE($4, message_id),
        settled_at = CASE WHEN $5 THEN clock_timestamp() ELSE settled_at END
      WHERE task_notice_id = $1`,
    [id, bell, chat, messageId, settled],
  );
}

/** Name and standing of these people, from the live schema in both modes. */
async function people(client, ids) {
  const wanted = [...new Set((ids || []).filter(Boolean))];
  if (!wanted.length) return new Map();
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT user_id, COALESCE(NULLIF(full_name, ''), email) AS name, status = 'ACTIVE' AS active
       FROM ${id}app_user WHERE user_id = ANY($1::uuid[])`,
    [wanted],
  );
  return new Map(rows.map((r) => [r.user_id, r]));
}

/**
 * Open tasks whose due date has passed and whose doer has not been told so for
 * THAT date. Left out: a task made with a date already gone, one with a live
 * blockage (everyone knows why it waits), and one a person gave themself.
 */
async function justOverdue(client, { now, limit = 100 }) {
  const { rows } = await client.query(
    `SELECT t.* FROM task t
      WHERE t.is_deleted = false AND t.assigned_to IS NOT NULL
        AND t.status NOT IN ('DONE', 'CANCELLED')
        AND t.due_at <= $1 AND t.due_at > t.created_at
        AND COALESCE(t.overdue_told_for <> t.due_at, true)
        AND COALESCE(COALESCE(t.assigned_by, CASE WHEN t.auto_kind IS NULL THEN t.created_by END) <> t.assigned_to, true)
        AND NOT EXISTS (SELECT 1 FROM task_blockage b WHERE b.task_id = t.task_id AND b.resolved_at IS NULL)
      ORDER BY t.due_at LIMIT $2`,
    [now, limit],
  );
  return rows;
}

const markOverdueTold = (client, taskId, dueAt) =>
  client.query("UPDATE task SET overdue_told_for = $2 WHERE task_id = $1", [taskId, dueAt]);

/* ── notes ──────────────────────────────────────────────────────────────── */

async function insertNote(client, { taskId, body, auto = null, createdBy = null }) {
  const { rows } = await client.query(
    `INSERT INTO task_note (task_id, body, auto, created_by) VALUES ($1,$2,$3::jsonb,$4) RETURNING *`,
    [taskId, body, auto ? JSON.stringify(auto) : null, createdBy],
  );
  return rows[0];
}

/** A task's notes, oldest first, each with who wrote it. */
async function listNotes(client, taskId) {
  const { rows } = await client.query(
    `SELECT n.*, u.full_name AS created_by_name
       FROM task_note n LEFT JOIN person_seen u ON u.user_id = n.created_by
      WHERE n.task_id = $1 ORDER BY n.created_at, n.task_note_id LIMIT 200`,
    [taskId],
  );
  return rows;
}

/** The last thing this person wrote on this task since it was last open, for the message that says it is done. */
async function lastNoteBy(client, taskId, userId) {
  const { rows } = await client.query(
    `SELECT body FROM task_note WHERE task_id = $1 AND created_by = $2 AND auto IS NULL
        AND created_at > now() - interval '7 days'
      ORDER BY created_at DESC LIMIT 1`,
    [taskId, userId],
  );
  return rows[0] ? rows[0].body : null;
}

module.exports = {
  insertNotice, claimNotices, markNotice, people, justOverdue, markOverdueTold,
  insertNote, listNotes, lastNoteBy,
};
