"use strict";
/**
 * The open tasks and coming events of an operations file, closed with it.
 *
 * Owner, 23/12/2026: when a file closes, every open task and event on it closes
 * too. A task left open on a finished job is a reminder nobody can act on.
 *
 * ── NOBODY'S OWN PERMISSION IS ASKED ────────────────────────────────────────
 *
 * The workspace asks who may change a task, and answers with its people. Here
 * the file is closing and its work follows, so the module that closes the file
 * has already asked who may. That is also why only COUNTS leave this file: a
 * private task is closed like the others, and its title stays its owner's.
 *
 * ── WHAT IS OVER STAYS ──────────────────────────────────────────────────────
 *
 * A finished task and a past event are the file's history. Only a repeat is
 * ended on them, because the next one would be work on a closed file.
 */
const repo = require("./tasks.repo");
const events = require("./workspace.events");
const { emitEvent, audit } = require("../../../shared/events/emit");

const OPEN = ["TO_DO", "IN_PROGRESS", "IN_REVIEW"];

/** The file's own, and those of its transit orders and delivery notes. A task
 *  about its money stays with the money, unless somebody put it on the file. */
const onFile = (t) =>
  `(${t}.entity_type = 'dossier' AND ${t}.entity_id = $1
    OR ${t}.entity_type = 'transit_order' AND ${t}.entity_id IN (SELECT transit_order_id FROM transit_order WHERE dossier_id = $1)
    OR ${t}.entity_type = 'delivery_note' AND ${t}.entity_id IN (SELECT delivery_note_id FROM delivery_note WHERE dossier_id = $1))`;
const TASKS = `NOT t.is_deleted AND (t.dossier_id = $1 OR ${onFile("t")})`;
const EVENTS = `NOT e.is_deleted AND ${onFile("e")}`;

/** How many tasks and events closing this file would close. */
async function openOnFile(client, dossierId) {
  const { rows } = await client.query(
    `SELECT (SELECT count(*)::int FROM task t WHERE ${TASKS} AND t.status = ANY($2::text[])) AS tasks,
            (SELECT count(*)::int FROM calendar_event e WHERE ${EVENTS} AND e.start_at > now()) AS events`,
    [dossierId, OPEN],
  );
  return rows[0];
}

/**
 * Close them, in the caller's transaction.
 *
 * @returns {{ tasks: number, events: number, people: Map<string, {tasks: number, events: number}> }}
 *   `people`: how many of each closed record were each person's
 */
async function closeOnFile(client, { dossierId, actor = {} }) {
  const by = actor.user_id || null;
  const { rows: tasks } = await client.query(
    `SELECT t.task_id, t.status, t.created_by, t.assigned_to FROM task t
      WHERE ${TASKS} AND t.status = ANY($2::text[]) ORDER BY t.task_id FOR UPDATE`,
    [dossierId, OPEN],
  );
  const { rows: coming } = await client.query(
    `SELECT e.calendar_event_id, e.title, e.created_by FROM calendar_event e
      WHERE ${EVENTS} AND e.start_at > now() ORDER BY e.calendar_event_id FOR UPDATE`,
    [dossierId],
  );
  await client.query(`UPDATE task t SET recurrence_rule = NULL, recurrence_cursor_at = NULL WHERE ${TASKS} AND t.recurrence_rule IS NOT NULL`, [dossierId]);
  await client.query(`UPDATE calendar_event e SET recurrence_rule = NULL, recurrence_cursor_at = NULL WHERE ${EVENTS} AND e.recurrence_rule IS NOT NULL`, [dossierId]);

  const people = new Map();
  const count = (what, ids) => {
    for (const id of new Set(ids.filter(Boolean))) {
      const mine = people.get(id) || { tasks: 0, events: 0 };
      mine[what] += 1;
      people.set(id, mine);
    }
  };
  const now = new Date().toISOString();
  const payload = { file_closed: dossierId };
  for (const t of tasks) {
    const watchers = await repo.listWatchers(client, t.task_id);
    await repo.updateTask(client, t.task_id, { status: "CANCELLED" });
    await repo.settleRemindersForDoneTask(client, t.task_id, now);
    const entityRef = `task:${t.task_id}`;
    await emitEvent(client, { eventTypeKey: events.TASK_STATUS_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: by, payload: { from: t.status, to: "CANCELLED", ...payload } });
    await audit(client, { actorUserId: by, action: events.TASK_STATUS_CHANGED, moduleKey: events.MODULE, entityRef, before: { status: t.status }, after: { status: "CANCELLED", ...payload } });
    count("tasks", [t.created_by, t.assigned_to, ...watchers.map((w) => w.user_id)]);
  }
  for (const e of coming) {
    const guests = await repo.listParticipants(client, e.calendar_event_id);
    await repo.softDeleteEvent(client, e.calendar_event_id);
    const entityRef = `calendar_event:${e.calendar_event_id}`;
    await emitEvent(client, { eventTypeKey: events.EVENT_DELETED, moduleKey: events.MODULE, entityRef, actorUserId: by, payload });
    await audit(client, { actorUserId: by, action: events.EVENT_DELETED, moduleKey: events.MODULE, entityRef, before: { title: e.title }, after: payload });
    count("events", [e.created_by, ...guests.map((p) => p.user_id)]);
  }
  return { tasks: tasks.length, events: coming.length, people };
}

module.exports = { openOnFile, closeOnFile };
