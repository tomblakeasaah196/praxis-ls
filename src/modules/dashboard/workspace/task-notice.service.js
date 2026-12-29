/**
 * Telling people about their tasks (LED-09, owner decisions 23/12/2026).
 *
 * ── WHO WRITES TO WHOM ─────────────────────────────────────────────────────
 *
 *   ASSIGNED  whoever gave the task, to the person who has it now
 *   DONE      whoever finished it, to the person who gave it
 *   CHANGED   whoever moved its date or its priority, to the person who has it
 *   MOVED     whoever gave it to someone else, to the person who had it
 *   OVERDUE   whoever gave it, to the person who has it, once per due date
 *   OFFERED   Praxis, to everyone who may take a task it gives a team
 *   REMINDER  the same people, once, when its time has passed with nobody on it
 *   WAITING   a bell to the head of the company about a lead still unanswered
 *             (the last three: team-task.service.js)
 *
 * Each is a direct message in Smart Comms, in that person's own name because it
 * is their request, with the task under it as a live card, and one bell. Nobody
 * is told about their own act.
 *
 * ── WRITTEN WITH THE TASK, SENT AFTER IT ───────────────────────────────────
 *
 * `write` puts a row in `task_notice` on the caller's transaction, so a task
 * that is saved always has its telling and one that is not never does. The
 * message goes the moment that transaction commits (`afterCommit`), and what
 * did not go is swept by the workspace-reminder job each minute. A telling that
 * fails never fails the task.
 *
 * ── WHEN PRAXIS GIVES THE TASK ─────────────────────────────────────────────
 *
 * `from: SYSTEM` is written in the name of the people chosen under Task Settings
 * (task-settings.service.js), each from their own conversation. The first rings
 * the phone; the others only write.
 *
 * Chat is real in both modes and TEST is practice, so in TEST the bell rings and
 * no chat message is posted (smartcomm/smartcomm.env.js).
 */
"use strict";

const { randomUUID } = require("crypto");
const repo = require("./task-notice.repo");
const tasksRepo = require("./tasks.repo");
const words = require("./task-notice.words");
const events = require("./workspace.events");
const { timezoneOf } = require("./workspace.time");
const { afterCommit } = require("../../../shared/db/tx");
const { guarded } = require("../../../shared/notifications/record-label");
const { firstNameOf } = require("../../../shared/text/greeting");
const { entityRoute } = require("@praxis/shared");
const { logger } = require("../../../config/logger");
const { capture } = require("../../../shared/observability/capture");

/** The sender of a task nobody in particular gave: whoever Task Settings names. */
const SYSTEM = "SYSTEM";

/** What each kind rings as. The bell, its switch and its email are this event's. */
const EVENTS = {
  ASSIGNED: events.TASK_ASSIGNED,
  DONE: events.TASK_STATUS_CHANGED,
  CHANGED: events.TASK_UPDATED,
  MOVED: events.TASK_MOVED,
  OVERDUE: events.TASK_OVERDUE,
  OFFERED: events.TASK_OFFERED,
  REMINDER: events.TASK_OFFERED,
  WAITING: events.TASK_WAITING,
};

/** These always say when the task is due. The others only when that is what changed. */
const DATED = new Set(["ASSIGNED", "OVERDUE", "OFFERED", "REMINDER", "WAITING"]);
/** These are for whoever has it, and these for whoever could still take it. */
const TO_HOLDER = new Set(["ASSIGNED", "OVERDUE"]);
const TO_TEAM = new Set(["OFFERED", "REMINDER"]);
const ALWAYS_HIGH = new Set(["OVERDUE", "REMINDER", "WAITING"]);

/** After this many tries what is left of a telling is given up, and reported. */
const TRIES_MAX = 6;

const CLOSED = new Set(["DONE", "CANCELLED"]);

/** A due date as it reads on the tenant's clock: `{ day: "24/12/2026", time: "18:00" }`. */
function dueFacts(value, timeZone) {
  if (!value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  // @date-format:parts day first, on the tenant's clock; the words around it are task-notice.words.js.
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(at).reduce((acc, x) => ({ ...acc, [x.type]: x.value }), {});
  return { day: `${p.day}/${p.month}/${p.year}`, time: `${p.hour}:${p.minute}` };
}

const urlOf = (taskId) => entityRoute.urlFor(`task:${taskId}`) || null;

/**
 * Tell `to` about `task`, on the caller's transaction. Returns the rows written
 * (none when there is nobody to tell). `from` is a person, SYSTEM, or null for
 * a bell with nobody's name on it. `told` is a bell somebody already rang.
 * `later` leaves the sending to the sweep, within the minute: a hundred tasks given
 * at once are not a hundred messages the person who gave them waits for.
 */
async function write(client, { kind, task, from = null, to, facts = {}, key = null, told = false, later = false }) {
  if (!task || !to || to === from) return [];
  if (!EVENTS[kind]) throw new Error(`task-notice: "${kind}" is not a telling`);
  // On a savepoint: a telling that cannot be written must not take the task with it.
  const rows = await guarded(client, () => compose(client, { kind, task, from, to, facts, key, told }).catch((err) => {
    logger.error({ err, task_id: task.task_id, kind }, "[task-notice] not written");
    capture(err, { origin: "server", route: "task-notice/write" });
    throw err;
  })) || [];
  if (rows.length && !later) await afterCommit(client, () => flush(client, { ids: rows.map((r) => r.task_notice_id) }));
  return rows;
}

/** The rows of one telling: one per sender, for one receiver. */
async function compose(client, { kind, task, from, to, facts, key, told }) {
  const timeZone = await timezoneOf(client);
  const senders = from === SYSTEM ? (await require("./task-settings.service").senders(client)).filter((u) => u !== to) : [from];
  const stamp = key || randomUUID();
  const known = await repo.people(client, [to, ...senders]);
  if (!known.get(to) || !known.get(to).active) return [];
  const said = {
    ...facts,
    name: firstNameOf(known.get(to).name),
    ...(DATED.has(kind) || facts.due === true ? { due: dueFacts(task.due_at, timeZone) } : {}),
  };
  const out = [];
  for (const [i, sender] of (senders.length ? senders : [null]).entries()) {
    const who = sender ? known.get(sender) : null;
    const row = await repo.insertNotice(client, {
      taskId: task.task_id, kind, from: who && who.active ? sender : null, to,
      facts: { ...said, from: who ? who.name : null },
      dedupeKey: `${kind}:${task.task_id}:${to}:${sender || "-"}:${stamp}`,
      rings: i === 0, bell: told,
    });
    if (row) out.push(row);
  }
  return out;
}

/** Everything a task's change owes: who gave it, who has it, who had it. */
async function writeChange(client, { before, after, actorId, change = {} }) {
  if (!after || CLOSED.has(after.status)) return;
  if ("assigned_to" in change && after.assigned_to !== before.assigned_to) {
    if (before.assigned_to && before.assigned_to !== actorId) {
      const other = after.assigned_to ? (await repo.people(client, [after.assigned_to])).get(after.assigned_to) : null;
      await write(client, { kind: "MOVED", task: after, from: actorId, to: before.assigned_to, facts: { other: other ? other.name : null } });
    }
    await write(client, { kind: "ASSIGNED", task: after, from: actorId, to: after.assigned_to });
    return;
  }
  const sameInstant = (a, b) => (a ? new Date(a).getTime() : null) === (b ? new Date(b).getTime() : null);
  const facts = {};
  if ("due_at" in change && !sameInstant(before.due_at, after.due_at)) {
    if (after.due_at) facts.due = true;
    else facts.undated = true;
  }
  if ("priority" in change && before.priority !== after.priority) facts.priority = after.priority;
  if (!Object.keys(facts).length) return;
  await write(client, { kind: "CHANGED", task: after, from: actorId, to: after.assigned_to, facts });
}

/** Who gave a task: they hear when it is done, with the note that closed it. */
const giverOf = (task) => (task && (task.assigned_by || (task.auto_kind ? null : task.created_by))) || null;

/**
 * The person who gave the task hears it is done, from whoever finished it, with
 * the note they left. Not for a task Praxis gave out: the people in whose name
 * it was given did not ask for it one by one. One a colleague then gave to
 * somebody is that colleague's.
 */
async function writeDone(client, { task, actorId, note = null }) {
  // Whoever asked forty people to read a text hears once, when all have (vault/reference/reference.asks.js).
  if (task && task.entity_type === "reading_request") return [];
  const giver = giverOf(task);
  if (!giver || !actorId || giver === actorId) return [];
  const said = note || (await repo.lastNoteBy(client, task.task_id, actorId));
  return write(client, { kind: "DONE", task, from: actorId, to: giver, facts: said ? { note: said.slice(0, 1000) } : {} });
}

/** Every conversation the task was sent to draws its card again, once this commits. */
const cardChanged = (client, taskId) =>
  afterCommit(client, () => require("../../smartcomm/smartcomm.service").taskChanged(client, taskId));

/* ── sending ────────────────────────────────────────────────────────────── */

/** Ring the bell. In both languages: the reader's screen and phone take theirs. */
async function ringBell(client, n, task) {
  const { notify } = require("../../notification/notification.service");
  const lines = (lang) => {
    const said = words.ring(n, lang);
    return { title: said.title, body: [words.titleIn(task, lang), said.under].filter(Boolean).join("\n") };
  };
  await notify(client, {
    userId: n.to_user_id,
    eventTypeKey: EVENTS[n.kind],
    ...lines("en"),
    fr: lines("fr"),
    about: {
      actorUserId: n.from_user_id || null,
      person: n.facts.other || null,
      ...(n.kind === "DONE" ? { variant: "finished", text: n.facts.note || null, textBy: n.facts.from || null } : {}),
      ...(n.kind === "REMINDER" ? { variant: "again" } : {}),
    },
    entityRef: `task:${n.task_id}`,
    priority: task.priority === "URGENT" || task.priority === "HIGH" || ALWAYS_HIGH.has(n.kind) ? "HIGH" : "NORMAL",
    // It is no longer theirs to open once it is with somebody else.
    url: n.kind === "MOVED" ? "/workspace/tasks" : urlOf(n.task_id),
    dedupeKey: `task-notice:${n.task_notice_id}`,
  });
}

/** The direct message, with the task under it. Its id. `clientRef` makes a retry the same message. */
async function postDirect(client, n, task) {
  const comms = require("../../smartcomm/smartcomm.service");
  const { appLanguage } = require("../../../shared/notifications/mail/language");
  const names = await repo.people(client, [n.from_user_id, n.to_user_id]);
  const sender = names.get(n.from_user_id);
  const actor = { user_id: n.from_user_id, display_name: sender ? sender.name : null };
  const auto = { kind: n.kind, facts: n.facts };
  const dm = await comms.createChannel(client, {
    // The app names a new conversation after the other person, and so does this.
    data: { kind: "DIRECT", name: names.get(n.to_user_id).name, member_ids: [n.to_user_id] }, actor,
  });
  const m = await comms.postMessage(client, {
    groupId: dm.group_id,
    body: words.say(auto, await appLanguage(client, n.to_user_id)),
    auto,
    attachments: [{ attachment_kind: "TASK", task_id: n.task_id, erp_label: task.title }],
    actor,
    clientRef: n.task_notice_id,
    // The bell has already told them: a second one for the same sentence is noise.
    notifyMembers: false,
  });
  return m.message_id;
}

async function deliver(client, n) {
  const { isSandboxClient } = require("../../smartcomm/smartcomm.env");
  const task = await tasksRepo.findTask(client, n.task_id);
  // Deleted, finished, or already with somebody else, before anyone could be told.
  const past = !task
    || (TO_HOLDER.has(n.kind) && task.assigned_to !== n.to_user_id)
    || (TO_TEAM.has(n.kind) && task.assigned_to)
    || (DATED.has(n.kind) && CLOSED.has(task.status));
  if (past) {
    await repo.markNotice(client, n.task_notice_id, { settled: true });
    return false;
  }
  const last = n.tries >= TRIES_MAX;
  let failed = false;
  const attempt = async (what, fn) => {
    try {
      return await fn();
    } catch (err) {
      failed = true;
      logger.error({ err, task_id: n.task_id, task_notice_id: n.task_notice_id, what }, "[task-notice] not sent");
      if (last) capture(err, { origin: "server", route: `task-notice/${what}` });
      return null;
    }
  };
  if (n.from_user_id && !n.chat && !isSandboxClient(client)) {
    await attempt("chat", async () => {
      const messageId = await postDirect(client, n, task);
      await repo.markNotice(client, n.task_notice_id, { chat: true, messageId });
    });
  }
  // After the message: this one also reaches a phone and a mailbox, which take longer.
  if (n.rings && !n.bell) {
    await attempt("bell", async () => {
      await ringBell(client, n, task);
      await repo.markNotice(client, n.task_notice_id, { bell: true });
    });
  }
  if (!failed || last) await repo.markNotice(client, n.task_notice_id, { settled: true });
  return !failed;
}

/**
 * Send what is waiting: these ones, or everything (the sweep). Call it outside
 * a transaction. One that fails is left for the next sweep, and the rest go on.
 */
async function flush(client, { ids = null, limit = 100 } = {}) {
  let sent = 0;
  for (const n of await repo.claimNotices(client, { ids, limit })) {
    try {
      if (await deliver(client, n)) sent += 1;
    } catch (err) {
      logger.error({ err, task_notice_id: n.task_notice_id }, "[task-notice] delivery failed; the next sweep takes it");
    }
  }
  return sent;
}

/** Tell the doer, once, that a due date has gone by. From the sweep. */
async function sweepOverdue(client, { now = new Date(), limit = 100 } = {}) {
  let told = 0;
  for (const task of await repo.justOverdue(client, { now: now.toISOString(), limit })) {
    const rows = await write(client, {
      kind: "OVERDUE", task, from: task.assigned_by || (task.auto_kind ? SYSTEM : task.created_by), to: task.assigned_to,
      key: new Date(task.due_at).toISOString(),
    });
    // Stamped whatever came of it: a row that stays is one that comes back every minute.
    await repo.markOverdueTold(client, task.task_id, task.due_at);
    told += rows.length ? 1 : 0;
  }
  return told;
}

module.exports = { SYSTEM, EVENTS, write, writeChange, writeDone, giverOf, cardChanged, flush, sweepOverdue, dueFacts, urlOf, ringBell };
