/**
 * The tasks Praxis gives out by itself (LED-09, owner decisions 23/12/2026).
 *
 * ── ONE TASK, THE FIRST TO TAKE IT ─────────────────────────────────────────
 *
 * A request from the website used to go to one desk. It is now ONE task asked
 * of everybody who may do the work: each gets a direct message at once, and it
 * belongs to the first who presses Take It. The others keep the message, whose
 * card then says who has it. When only one person may do it, it is simply
 * theirs, and a company somebody already looks after goes to them alone.
 *
 * ── WHO IS ASKED ───────────────────────────────────────────────────────────
 *
 * Task Settings says so per kind: the people who hold the permission, or people
 * chosen by name. The head of the company is who the message comes FROM, so
 * they are not asked themselves unless there is nobody else.
 *
 * ── IT CLOSES BY ITSELF ────────────────────────────────────────────────────
 *
 * The module that sees the work done calls `closeFor`: the task is Done, with a
 * line saying how, by whom and when. Nobody is told by a message of their own;
 * the card in the chat says it.
 *
 * ── NOBODY TOOK IT ─────────────────────────────────────────────────────────
 *
 * Once, when its time has passed (`sweepWaiting`): everyone who was asked gets a
 * second message, and for a lead the head of the company hears it is waiting.
 */
"use strict";

const repo = require("./team-task.repo");
const tasksRepo = require("./tasks.repo");
const noticeRepo = require("./task-notice.repo");
const notices = require("./task-notice.service");
const settings = require("./task-settings.service");
const messageWords = require("./task-notice.words");
const { describe, wordsFor } = require("./team-task.words");
const events = require("./workspace.events");
const { timezoneOf } = require("./workspace.time");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { atomically } = require("../../../shared/db/tx");
const { logger } = require("../../../config/logger");

/** Who may do each one: whoever holds this permission. The grant its own screen asks for. */
const TEAMS = {
  LEAD_NEW: { module: "MOD-20", action: "edit" },
  ENQUIRY: { module: "MOD-25", action: "edit" },
  QUOTATION_ACCEPTED: { module: "MOD-29", action: "edit" },
  CLIENT_DOCUMENT: { module: "MOD-29", action: "edit" },
  PAYMENT_PROOF: { module: "MOD-52", action: "create" },
};

/** How long each may wait, in working hours: half a day to answer somebody, a day for the rest. */
const WITHIN_HOURS = { LEAD_NEW: 4, ENQUIRY: 4, QUOTATION_ACCEPTED: 9, PAYMENT_PROOF: 9, CLIENT_DOCUMENT: 9 };

/** Minutes before it is due that whoever has it is reminded. */
const REMINDER_MINUTES = 15;

const CLOSED = new Set(["DONE", "CANCELLED"]);

const leads = () => require("../../sales/lead/lead.service");
const heads = (client) => require("../../notification/notification.repo").roleCodeRecipients(client, ["CEO"]);

/* ── who is asked ───────────────────────────────────────────────────────── */

/** The people one kind of task goes to now: `owner` alone when the record already has one. */
async function receiversOf(client, kind, setting, owner = null) {
  const active = async (ids) => {
    const known = await noticeRepo.people(client, ids);
    return ids.filter((u) => known.get(u) && known.get(u).active);
  };
  if (owner && (await active([owner])).length) return [owner];
  if (setting.receivers === "PEOPLE") {
    const chosen = await active(setting.user_ids);
    if (chosen.length) return chosen;
  }
  const { recipientsWithPermission } = require("../../notification/notification.repo");
  const team = await recipientsWithPermission(client, TEAMS[kind].module, TEAMS[kind].action);
  const asking = new Set([...(await heads(client)), ...(await settings.senders(client))]);
  const others = team.filter((u) => !asking.has(u));
  if (others.length) return others;
  return team.length ? team : heads(client);
}

/* ── giving one out ─────────────────────────────────────────────────────── */

/**
 * Give out one automatic task, on the caller's transaction. The task, or null
 * when this kind is switched off or there is nobody at all to ask.
 *
 *   entityType, entityId  the record it is about
 *   title                 one of the app's own (own-titles.js, lead.step-words.js)
 *   facts                 what it says about the record (team-task.words.js); `ref`
 *                         names the record an event is raised about, when another
 *   owner                 whoever already looks after this company
 *   belled                people another alert is telling right now: they get the
 *                         message without a second bell
 *   again                 a second one is right even while the first is open
 */
async function open(client, { kind, entityType, entityId, title, facts = {}, owner = null, dossierId = null, belled = [], again = false }) {
  const setting = await settings.kindOf(client, kind);
  if (!setting.on) return null;
  const description = describe(kind, facts, "en");
  if (!again) {
    const [same] = await repo.openOn(client, { kind, entityType, entityId });
    // Sent again before anybody looked: the same task, saying what is there now.
    if (same) return restate(client, same, facts, title);
  }
  const people = await receiversOf(client, kind, setting, owner);
  if (!people.length) {
    logger.error({ kind, entityType, entityId }, "[team-task] nobody may do this and there is no head of the company: no task was given");
    return null;
  }
  const from = await settings.senders(client);
  const dueAt = await leads().withinWorkingHours(client, WITHIN_HOURS[kind]);
  const alone = people.length === 1 ? people[0] : null;
  const row = await tasksRepo.insertTask(client, {
    title, description, status: "TO_DO", priority: setting.priority,
    assigned_to: alone, created_by: from[0] || people[0], due_at: dueAt,
    entity_type: entityType, entity_id: entityId, dossier_id: dossierId,
    auto_kind: kind, auto_facts: facts,
  });
  await repo.insertOffers(client, row.task_id, people);
  if (alone) await remind(client, row);
  await emitEvent(client, {
    eventTypeKey: events.TASK_CREATED, moduleKey: events.MODULE, entityRef: `task:${row.task_id}`, actorUserId: null,
    payload: { status: row.status, priority: row.priority, entity_ref: `${entityType}:${entityId}` },
  });
  await audit(client, {
    actorUserId: null, action: events.TASK_CREATED, moduleKey: events.MODULE, entityRef: `task:${row.task_id}`,
    after: { title: row.title, due_at: row.due_at, entity_ref: `${entityType}:${entityId}`, asked_of: people.length },
  });
  const told = new Set(belled);
  for (const to of people) {
    await notices.write(client, { kind: alone ? "ASSIGNED" : "OFFERED", task: row, from: notices.SYSTEM, to, told: told.has(to) });
  }
  return row;
}

/** The same task, saying what its record says now. A description somebody rewrote is left alone. */
async function restate(client, task, facts, title = task.title) {
  const ours = wordsFor(task.auto_kind, task.auto_facts).read(task.description);
  const row = await tasksRepo.updateTask(client, task.task_id, {
    title, auto_facts: facts, ...(ours ? { description: describe(task.auto_kind, facts, "en") } : {}),
  });
  await notices.cardChanged(client, task.task_id);
  return row;
}

/**
 * `open`, for a module whose own work must go through whatever becomes of the
 * task: a client's payment or document, a visitor's message, a won deal.
 */
async function give(client, what) {
  const { guarded } = require("../../../shared/notifications/record-label");
  return guarded(client, () => atomically(client, () => open(client, what)).catch((err) => {
    logger.error({ err, kind: what.kind, entityId: what.entityId }, "[team-task] the record is saved; the task for it could not be given out");
    throw err;
  }));
}

const remind = async (client, task) =>
  require("./tasks.service").writeReminders(client, {
    ownerType: "task", ownerId: task.task_id,
    input: { reminders: [{ reminder_minutes: REMINDER_MINUTES }] },
    anchor: task.due_at, timeZone: await timezoneOf(client), actor: { user_id: task.assigned_to },
  });

/* ── taking it ──────────────────────────────────────────────────────────── */

/**
 * It is somebody's now, however that came about: they pressed Take It, a
 * colleague gave it to them, or they finished it without taking it first.
 * The lead behind it becomes theirs too, when it was nobody's.
 */
async function settled(client, task, { by = null } = {}) {
  if (!CLOSED.has(task.status)) await remind(client, task);
  if (task.auto_kind === "LEAD_NEW" && task.entity_type === "lead") {
    await leads().belongsTo(client, { leadId: task.entity_id, userId: task.assigned_to, actor: { user_id: by } });
  }
  await emitEvent(client, {
    eventTypeKey: events.TASK_TAKEN, moduleKey: events.MODULE, entityRef: `task:${task.task_id}`,
    actorUserId: by || task.assigned_to, payload: { assigned_to: task.assigned_to },
  });
  await audit(client, {
    actorUserId: by || task.assigned_to, action: events.TASK_TAKEN, moduleKey: events.MODULE,
    entityRef: `task:${task.task_id}`, after: { assigned_to: task.assigned_to },
  });
}

/**
 * Take It: the first to press has the task, and everyone's card says so. The
 * same person pressing twice is one taking; anybody after them is told who has
 * it (409 TASK_TAKEN, with the name).
 */
async function take(client, ctx, taskId) {
  const tasks = require("./tasks.service");
  const me = ctx.user.user_id;
  const before = await tasks.getTask(client, ctx, taskId, ctx.audience);
  if (before.assigned_to === me) return before;
  if (!before.auto_kind) throw new AppError("NOT_TO_TAKE", "This task was not offered to a team. Ask whoever made it to give it to you.", 422);
  if (CLOSED.has(before.status)) throw new AppError("TASK_CLOSED", "This task is already finished.", 409);
  const row = await atomically(client, async () => {
    const mine = await repo.take(client, { taskId, userId: me });
    if (!mine) return null;
    await settled(client, mine);
    await notices.cardChanged(client, taskId);
    return mine;
  });
  const after = await tasks.getTask(client, ctx, taskId, ctx.audience);
  if (!row && after.assigned_to !== me) {
    throw new AppError(
      "TASK_TAKEN",
      after.assigned_to_name ? `${after.assigned_to_name} already took this task.` : "Somebody already took this task.",
      409, { assigned_to: after.assigned_to, assigned_to_name: after.assigned_to_name || null },
    );
  }
  return after;
}

/* ── finishing it ───────────────────────────────────────────────────────── */

/**
 * Close a task from the work it was about: DONE when it was done, CANCELLED
 * when there is nothing left to do. Its armed reminders are stamped, as a
 * finished task's are. `note` is what the person who did it wrote; `auto` is
 * the line Praxis writes instead ({ kind, facts }, task-notice.words.js NOTES).
 * Whoever gave the task hears it is done.
 */
async function finish(client, { taskId, status = "DONE", actorId = null, note = null, auto = null }) {
  const before = await tasksRepo.findTask(client, taskId);
  if (!before || CLOSED.has(before.status)) return before;
  // Done without anybody taking it first: it was theirs.
  const doer = status === "DONE" && before.auto_kind && !before.assigned_to ? actorId : null;
  const row = await tasksRepo.updateTask(client, taskId, { status, ...(doer ? { assigned_to: doer, assigned_by: null } : {}) });
  await tasksRepo.settleRemindersForDoneTask(client, taskId, new Date().toISOString());
  if (note) await noticeRepo.insertNote(client, { taskId, body: String(note).trim().slice(0, 2000), createdBy: actorId });
  else if (auto) await noticeRepo.insertNote(client, { taskId, body: messageWords.say(auto, "en"), auto });
  if (doer) await settled(client, row);
  await emitEvent(client, {
    eventTypeKey: events.TASK_STATUS_CHANGED, moduleKey: events.MODULE,
    entityRef: `task:${taskId}`, actorUserId: actorId, payload: { from: before.status, to: status },
  });
  await audit(client, {
    actorUserId: actorId, action: events.TASK_STATUS_CHANGED, moduleKey: events.MODULE,
    entityRef: `task:${taskId}`, before: { status: before.status }, after: { status },
  });
  if (status === "DONE") await notices.writeDone(client, { task: before, actorId, note });
  await notices.cardChanged(client, taskId);
  return row;
}

/** How, by whom and when, as the line on the task says it. */
async function doneBy(client, { how, actorId = null, byName = null, at = new Date() }) {
  const person = actorId ? (await noticeRepo.people(client, [actorId])).get(actorId) : null;
  return { kind: how, facts: { by: (person && person.name) || byName || null, at: notices.dueFacts(at, await timezoneOf(client)) } };
}

/**
 * The work was done: every open task of this kind on this record (`only` picks
 * among them) closes, saying how. Returns the ones it closed. Never throws into
 * the work it follows.
 */
async function closeFor(client, { kind, entityType, entityId, how, actor = {}, byName = null, at = new Date(), status = "DONE", only = null }) {
  const { guarded } = require("../../../shared/notifications/record-label");
  return (await guarded(client, () => atomically(client, async () => {
    const tasks = (await repo.openOn(client, { kind, entityType, entityId })).filter((t) => !only || only(t));
    if (!tasks.length) return [];
    const actorId = await resolveActorId(client, actor.user_id);
    const auto = await doneBy(client, { how, actorId, byName, at });
    const out = [];
    for (const t of tasks) out.push(await finish(client, { taskId: t.task_id, status, actorId, auto }));
    return out;
  }).catch((err) => {
    logger.error({ err, kind, entityType, entityId }, "[team-task] the work is saved; its task could not be closed with it");
    throw err;
  }))) || [];
}

/* ── nobody took it ─────────────────────────────────────────────────────── */

/** Once per task, when its time has passed: the team again, and the head of the company about a lead. */
async function sweepWaiting(client, { now = new Date(), limit = 100 } = {}) {
  let told = 0;
  for (const task of await repo.waiting(client, { now: now.toISOString(), limit })) {
    const key = new Date(task.due_at).toISOString();
    if (!task.assigned_to) {
      for (const to of await repo.offeredTo(client, task.task_id)) {
        await notices.write(client, { kind: "REMINDER", task, from: notices.SYSTEM, to, key });
      }
    }
    if (task.auto_kind === "LEAD_NEW") {
      const has = task.assigned_to ? (await noticeRepo.people(client, [task.assigned_to])).get(task.assigned_to) : null;
      const asked = task.assigned_to ? [task.assigned_to] : await repo.offeredTo(client, task.task_id);
      for (const to of (await heads(client)).filter((u) => !asked.includes(u))) {
        await notices.write(client, {
          kind: "WAITING", task, to, key,
          facts: { company: (task.auto_facts && task.auto_facts.company) || null, other: has ? has.name : null },
        });
      }
    }
    // Whatever came of it, once: a row that stays is one that comes back every minute.
    await repo.markReminded(client, task.task_id);
    told += 1;
  }
  return told;
}

/** Who a task has just told about this record, for the broadcast about the same thing. Never throws. */
async function toldByTask(client, entityRef) {
  if (!entityRef) return [];
  const { guarded } = require("../../../shared/notifications/record-label");
  return (await guarded(client, () => repo.toldOf(client, entityRef))) || [];
}

module.exports = {
  TEAMS, WITHIN_HOURS, REMINDER_MINUTES, CLOSED,
  receiversOf, open, give, restate, openOn: repo.openOn, take, settled, finish, doneBy, closeFor, sweepWaiting, toldByTask,
};
