/**
 * The live card of a task inside a chat message (LED-09).
 *
 * RESOLVED AT EACH READ, like a record card (smartcomm.erp.service.js): a
 * message from last week shows what the task says today, who has it and whether
 * it is done. Never the figures as they were when it was sent.
 *
 * FOR THE READER, NOT THE SENDER. Somebody who may no longer open the task (it
 * was given to someone else) keeps the title they were told and learns nothing
 * new. The app's own titles are said in the reader's language on the way out
 * (middleware/reader-steps.js reads `title` beside `entity_type`).
 */
"use strict";

const repo = require("./tasks.repo");
const { timezoneOf } = require("./workspace.time");
const { entityRoute } = require("@praxis/shared");

const CLOSED = new Set(["DONE", "CANCELLED"]);

/** Whether this person may take the task: asked of them, open, and nobody has it. */
const canTake = (task, userId) =>
  Boolean(task.auto_kind && !task.assigned_to && !CLOSED.has(task.status) && (task.offered_to || []).includes(userId));

/** The two or three things worth reading before opening it: what, where, and who to call. */
function factsOf(facts) {
  if (!facts) return null;
  const { service = null, route = null, contact = null, phone = null } = facts;
  return service || route || contact || phone ? { service, route, contact, phone } : null;
}

function shape(task, { label, reader, watching, timeZone = null }) {
  if (!task) return { task_id: null, title: label || null, gone: true, redacted: true, url: null };
  const { canSeeTask } = require("./tasks.service");
  const ctx = { user: { user_id: reader.user_id }, scope_ids: reader.scope_ids || null };
  const audience = reader.permission_scope === "all" ? "all" : reader.scope_ids && reader.scope_ids.length ? "team" : "mine";
  if (!watching && !canSeeTask(task, ctx, audience)) {
    return { task_id: null, title: label || task.title, entity_type: task.entity_type || null, gone: false, redacted: true, url: null };
  }
  return {
    task_id: task.task_id,
    title: task.title,
    entity_type: task.entity_type || null,
    status: task.status,
    priority: task.priority,
    due_at: task.due_at || null,
    // The company's clock, so the date reads as it does in the message above it.
    time_zone: timeZone,
    assignee_id: task.assigned_to || null,
    assignee_name: task.assigned_to_name || null,
    // Asked of a team and still nobody's: the reader may take it from here.
    can_take: canTake(task, reader.user_id),
    asked: task.auto_kind ? (task.offered_to || []).length : 0,
    facts: factsOf(task.auto_facts),
    file: task.dossier_ref || null,
    client: task.dossier_client_name || null,
    gone: false,
    redacted: false,
    url: entityRoute.urlFor(`task:${task.task_id}`) || null,
  };
}

/** A card per task named on a page of messages: `[{ task_id, label }]` in, a Map by task id out. */
async function cardsFor(client, refs, reader) {
  const labels = new Map(refs.filter((r) => r.task_id).map((r) => [r.task_id, r.label || null]));
  const ids = [...labels.keys()];
  if (!ids.length) return new Map();
  const tasks = new Map((await repo.findTasks(client, ids)).map((t) => [t.task_id, t]));
  const watched = new Set(await repo.watchedAmong(client, ids, reader.user_id));
  const timeZone = await timezoneOf(client);
  return new Map(ids.map((id) => [id, shape(tasks.get(id), { label: labels.get(id), reader, watching: watched.has(id), timeZone })]));
}

module.exports = { cardsFor, shape, canTake };
