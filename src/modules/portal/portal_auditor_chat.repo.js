/**
 * The auditor's conversations (SET-19, migration 15240). See
 * portal_auditor_chat.service.js for what they are and who reads them.
 *
 * Every query that answers the AUDITOR is scoped by `portal_access_id`, the
 * grant their request was signed in with, so one auditor can never name
 * another auditor's conversation, message or file.
 */
"use strict";

/** The people an auditor may ask: active staff, by name. Nothing else about
 *  them leaves the building (no email, no phone, no presence). */
async function people(client, { q = "", limit = 30 } = {}) {
  const params = [Math.min(Math.max(Number(limit) || 30, 1), 50)];
  let where = "u.status = 'ACTIVE'";
  const term = String(q || "").trim().slice(0, 100);
  if (term) {
    params.push(`%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    where += ` AND search_fold(u.full_name) LIKE search_fold($${params.length})`;
  }
  return (await client.query(
    `SELECT u.user_id, u.full_name
       FROM app_user u
      WHERE ${where} AND u.full_name IS NOT NULL
      ORDER BY u.full_name, u.user_id LIMIT $1`,
    params,
  )).rows;
}

async function activeStaff(client, userId) {
  return (await client.query(
    "SELECT user_id, full_name FROM app_user WHERE user_id = $1 AND status = 'ACTIVE'", [userId],
  )).rows[0] || null;
}

async function findThread(client, portalAccessId, staffUserId) {
  return (await client.query(
    "SELECT * FROM comms_auditor_thread WHERE portal_access_id = $1 AND staff_user_id = $2",
    [portalAccessId, staffUserId],
  )).rows[0] || null;
}

/** The thread behind a conversation, for THIS grant only. */
async function threadFor(client, portalAccessId, groupId) {
  return (await client.query(
    "SELECT t.*, g.name FROM comms_auditor_thread t JOIN comms_group g ON g.group_id = t.group_id " +
      "WHERE t.group_id = $1 AND t.portal_access_id = $2",
    [groupId, portalAccessId],
  )).rows[0] || null;
}

/** The thread behind a conversation, whichever grant it belongs to (staff side). */
async function threadByGroup(client, groupId) {
  return (await client.query(
    "SELECT t.*, pa.is_active, pa.expires_at, pa.subject_email " +
      "FROM comms_auditor_thread t JOIN portal_access pa ON pa.portal_access_id = t.portal_access_id " +
      "WHERE t.group_id = $1",
    [groupId],
  )).rows[0] || null;
}

async function insertThread(client, { groupId, portalAccessId, staffUserId, auditorName }) {
  return (await client.query(
    "INSERT INTO comms_auditor_thread (group_id, portal_access_id, staff_user_id, auditor_name) " +
      "VALUES ($1, $2, $3, $4) ON CONFLICT (portal_access_id, staff_user_id) DO NOTHING RETURNING *",
    [groupId, portalAccessId, staffUserId, auditorName],
  )).rows[0] || null;
}

/**
 * The grant's conversations, newest activity first: whom each one asks, its
 * last message and how many staff messages the auditor has not read.
 */
async function listThreads(client, portalAccessId) {
  return (await client.query(
    `SELECT t.group_id, t.staff_user_id, u.full_name AS staff_name,
            t.auditor_read_at, t.created_at,
            lm.body AS last_body, lm.created_at AS last_at,
            (lm.sender_portal_access_id IS NOT NULL) AS last_mine,
            lm.attachment_count AS last_attachments,
            (SELECT COUNT(*)::int FROM comms_message x
              WHERE x.group_id = t.group_id AND x.deleted_at IS NULL AND x.sender_portal_access_id IS NULL
                AND x.sender_user_id IS NOT NULL
                AND (t.auditor_read_at IS NULL OR x.created_at > t.auditor_read_at)) AS unread
       FROM comms_auditor_thread t
       JOIN app_user u ON u.user_id = t.staff_user_id
       LEFT JOIN LATERAL (
         SELECT x.body, x.created_at, x.sender_portal_access_id,
                (SELECT COUNT(*)::int FROM comms_attachment a WHERE a.message_id = x.message_id) AS attachment_count
           FROM comms_message x WHERE x.group_id = t.group_id AND x.deleted_at IS NULL
          ORDER BY x.created_at DESC LIMIT 1) lm ON true
      WHERE t.portal_access_id = $1
      ORDER BY COALESCE(lm.created_at, t.created_at) DESC, t.group_id`,
    [portalAccessId],
  )).rows;
}

/** Every conversation of a grant, for the people who oversee them. */
async function listThreadsForGrant(client, portalAccessId) {
  return (await client.query(
    `SELECT t.group_id, t.staff_user_id, u.full_name AS staff_name, t.auditor_name, t.created_at,
            (SELECT COUNT(*)::int FROM comms_message x WHERE x.group_id = t.group_id AND x.deleted_at IS NULL) AS messages,
            (SELECT MAX(x.created_at) FROM comms_message x WHERE x.group_id = t.group_id AND x.deleted_at IS NULL) AS last_at
       FROM comms_auditor_thread t
       JOIN app_user u ON u.user_id = t.staff_user_id
      WHERE t.portal_access_id = $1
      ORDER BY last_at DESC NULLS LAST, t.created_at DESC`,
    [portalAccessId],
  )).rows;
}

/** A page of a conversation, oldest first, ending before `before` when given. */
async function messagesPage(client, groupId, { before = null, limit = 50 } = {}) {
  const params = [groupId, Math.min(Math.max(Number(limit) || 50, 1), 100)];
  let cursor = "";
  if (before) {
    params.push(before);
    cursor = ` AND x.created_at < $${params.length}`;
  }
  const { rows } = await client.query(
    `SELECT x.message_id, x.body, x.created_at, x.sender_user_id, x.sender_portal_access_id,
            u.full_name AS sender_name
       FROM comms_message x LEFT JOIN person_seen u ON u.user_id = x.sender_user_id
      WHERE x.group_id = $1 AND x.deleted_at IS NULL${cursor}
      ORDER BY x.created_at DESC, x.message_id DESC LIMIT $2`,
    params,
  );
  return rows.reverse();
}

/** The attachments of a page of messages, with what a reader needs to draw them. */
async function attachmentsFor(client, messageIds) {
  if (!messageIds.length) return [];
  return (await client.query(
    `SELECT a.attachment_id, a.message_id, a.attachment_kind, a.vault_id, a.media_id,
            COALESCE(a.filename, m.original_name, d.original_name) AS filename,
            COALESCE(a.content_type, m.content_type) AS content_type,
            COALESCE(a.size_bytes, m.size_bytes) AS size_bytes,
            m.kind AS media_kind, m.is_voice_note, m.duration_ms, m.width, m.height
       FROM comms_attachment a
       LEFT JOIN comms_media m ON m.media_id = a.media_id
       LEFT JOIN document_vault d ON d.doc_id = a.vault_id
      WHERE a.message_id = ANY($1::uuid[])
      ORDER BY a.created_at`,
    [messageIds],
  )).rows;
}

/** One attachment, only if it sits on a message of this conversation. */
async function attachmentIn(client, groupId, attachmentId) {
  return (await client.query(
    `SELECT a.*, m.storage_path, m.content_type AS media_type, m.original_name AS media_name
       FROM comms_attachment a
       JOIN comms_message x ON x.message_id = a.message_id AND x.deleted_at IS NULL
       LEFT JOIN comms_media m ON m.media_id = a.media_id
      WHERE a.attachment_id = $1 AND x.group_id = $2`,
    [attachmentId, groupId],
  )).rows[0] || null;
}

async function markRead(client, groupId, portalAccessId) {
  await client.query(
    "UPDATE comms_auditor_thread SET auditor_read_at = now() WHERE group_id = $1 AND portal_access_id = $2",
    [groupId, portalAccessId],
  );
}

module.exports = {
  people, activeStaff, findThread, threadFor, threadByGroup, insertThread,
  listThreads, listThreadsForGrant, messagesPage, attachmentsFor, attachmentIn, markRead,
};
