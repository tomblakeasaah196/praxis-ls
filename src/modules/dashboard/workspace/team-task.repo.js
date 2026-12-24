/**
 * SQL for the tasks Praxis gives a team (15790, LED-09): who each was asked of,
 * who took it, and which are still waiting past their time.
 */
"use strict";

const OPEN = "t.is_deleted = false AND t.status NOT IN ('DONE', 'CANCELLED')";

async function insertOffers(client, taskId, userIds) {
  await client.query(
    `INSERT INTO task_offer (task_id, user_id) SELECT $1, u FROM unnest($2::uuid[]) AS u ON CONFLICT DO NOTHING`,
    [taskId, userIds],
  );
}

/** Who this task was asked of, in the order they were. */
async function offeredTo(client, taskId) {
  const { rows } = await client.query("SELECT user_id FROM task_offer WHERE task_id = $1 ORDER BY created_at, user_id", [taskId]);
  return rows.map((r) => r.user_id);
}

/**
 * Give it to this person if it is still nobody's. The row, or null when
 * somebody was faster: two people pressing at once is what this is for.
 * A task taken after its due date is not told late again to the one who took it.
 */
async function take(client, { taskId, userId }) {
  const { rows } = await client.query(
    `UPDATE task t SET assigned_to = $2, assigned_by = NULL, updated_at = now(),
            overdue_told_for = CASE WHEN t.due_at <= now() THEN t.due_at ELSE t.overdue_told_for END
      WHERE t.task_id = $1 AND t.assigned_to IS NULL AND ${OPEN}
      RETURNING t.*`,
    [taskId, userId],
  );
  return rows[0] || null;
}

/** The open automatic tasks of one kind on one record, oldest first. */
async function openOn(client, { kind, entityType, entityId }) {
  const { rows } = await client.query(
    `SELECT t.* FROM task t
      WHERE t.auto_kind = $1 AND t.entity_type = $2 AND t.entity_id = $3 AND ${OPEN}
      ORDER BY t.created_at, t.task_id`,
    [kind, entityType, entityId],
  );
  return rows;
}

/** Automatic tasks whose time has passed with nobody told so: untaken ones, and a lead's whoever has it. */
async function waiting(client, { now, limit = 100 }) {
  const { rows } = await client.query(
    `SELECT t.* FROM task t
      WHERE t.auto_kind IS NOT NULL AND ${OPEN} AND t.team_reminded_at IS NULL
        AND t.due_at <= $1 AND (t.assigned_to IS NULL OR t.auto_kind = 'LEAD_NEW')
      ORDER BY t.due_at LIMIT $2`,
    [now, limit],
  );
  return rows;
}

const markReminded = (client, taskId) =>
  client.query("UPDATE task SET team_reminded_at = now() WHERE task_id = $1", [taskId]);

/**
 * Who has just been told of this record by a task of their own, so the module's
 * broadcast about the same thing leaves them out. `ref` is the record the event
 * is about: the task's own, or the one its facts name (a lead's request).
 */
async function toldOf(client, ref) {
  const { rows } = await client.query(
    `SELECT DISTINCT n.to_user_id
       FROM task_notice n JOIN task t ON t.task_id = n.task_id
      WHERE t.auto_kind IS NOT NULL AND n.kind IN ('OFFERED', 'ASSIGNED')
        AND n.created_at > now() - interval '10 minutes'
        AND (t.entity_type || ':' || t.entity_id::text = $1 OR t.auto_facts->>'ref' = $1)`,
    [ref],
  );
  return rows.map((r) => r.to_user_id);
}

/** The leads still waiting for their first answer, and since when. */
async function leadsWaiting(client, { limit = 200 } = {}) {
  const { rows } = await client.query(
    `SELECT t.entity_id AS lead_id, min(t.created_at) AS since
       FROM task t WHERE t.auto_kind = 'LEAD_NEW' AND t.entity_type = 'lead' AND ${OPEN}
      GROUP BY t.entity_id ORDER BY min(t.created_at) DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

/** The website messages still waiting for an answer that have an address to write to. */
async function messagesWaiting(client, { limit = 200 } = {}) {
  const { rows } = await client.query(
    `SELECT e.contact_enquiry_id, e.email::text AS email, t.created_at AS since
       FROM task t JOIN contact_enquiry e ON e.contact_enquiry_id = t.entity_id
      WHERE t.auto_kind = 'ENQUIRY' AND t.entity_type = 'contact_enquiry' AND ${OPEN} AND btrim(COALESCE(e.email::text, '')) <> ''
      ORDER BY t.created_at DESC LIMIT $1`,
    [limit],
  );
  return rows;
}

module.exports = { insertOffers, offeredTo, take, openOn, waiting, markReminded, toldOf, leadsWaiting, messagesWaiting };
