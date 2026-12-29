"use strict";
/**
 * Ask to Read (doc/DOCUMENT_LIBRARY.md §12; owner, 29/12/2026): a manager asks
 * people to read a text of Learning, or some of its pages, by a date. Each gets a
 * task in My Workspace, with its reminder the day before, and presses Mark as Read
 * in the reader. The manager sees who has.
 *
 * WHO MAY ASK WHOM. Whoever runs Training (MOD-18 create) asks anybody. A line
 * manager, or the head of a department, asks those under them and no further. It
 * is worked out from the records at each ask, so it moves with the reporting line.
 *
 * READ is `read_at` here, not the task: a task can be deleted. The two move
 * together: Mark as Read finishes the task, and the person's own task ticked off
 * from the board marks the text as read (`taskMoved`, from tasks.service.js).
 *
 * A NEW EDITION asks nobody by itself. Ticked at Publish, everybody who had to
 * read the one before is asked again, each by whoever asked them (`askAgain`).
 */
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { atomically } = require("../../../shared/db/tx");
const { audit } = require("../../../shared/events/emit");
const { appLanguage } = require("../../../shared/notifications/mail/language");
const { localToday } = require("../../master/employees/employees.lifecycle");
const { write: titleOf } = require("../../dashboard/workspace/own-titles");
const repo = require("./reference.asks.repo");

/** What a task about an ask points at (packages/shared/rules/entity-route.js opens it). */
const RECORD = "reading_request";
const MODULE = "MOD-64";
/** The day before, at the hour it is due. */
const REMIND_BEFORE = 24 * 60;
/** Over this many people, their messages go with the sweep of the next minute, and whoever asks does not wait for them. */
const TOLD_AT_ONCE = 10;

const notFound = () => new AppError("READING_NOT_FOUND", "That request to read is no longer there.", 404);

/* ── who may ask ── */

/**
 * `who` is the caller: `{ user_id, employee_id, all }`, `all` for somebody who may
 * ask anybody. Departments hold everybody in them and below them.
 */
async function people(c, who) {
  const rows = await repo.people(c, { me: who.user_id, employeeId: who.employee_id, all: who.all });
  const scopes = await repo.departments(c);
  const parent = new Map(scopes.map((s) => [s.scope_id, s.parent_scope_id]));
  const within = new Map(scopes.map((s) => [s.scope_id, { user_ids: [], no_login: 0 }]));
  for (const r of rows) {
    const seen = new Set();
    for (let at = r.scope_id; at && within.has(at) && !seen.has(at); at = parent.get(at)) {
      seen.add(at);
      if (r.user_id) within.get(at).user_ids.push(r.user_id);
      else within.get(at).no_login += 1;
    }
  }
  const names = new Map(scopes.map((s) => [s.scope_id, s.name]));
  return {
    all: who.all,
    people: rows.filter((r) => r.user_id).map(({ scope_id: scope, ...p }) => ({ ...p, department: names.get(scope) || null })),
    departments: scopes.map((s) => ({ scope_id: s.scope_id, name: s.name, ...within.get(s.scope_id) })).filter((d) => d.user_ids.length),
    no_login: rows.filter((r) => !r.user_id).length,
  };
}

/** Is there anybody this person may ask? What decides whether Ask to Read is offered. */
const mayAsk = async (c, who) => who.all || (await repo.people(c, { me: who.user_id, employeeId: who.employee_id, all: false })).length > 0;

/* ── asking ── */

/** Give each of them the task, and keep who was asked. In the caller's transaction. */
async function give(c, who, request, userIds) {
  const tasks = require("../../dashboard/workspace/tasks.service");
  const pages = request.page_from === request.page_to ? request.page_from : `${request.page_from}-${request.page_to}`;
  const key = request.again ? "READ_AGAIN" : request.page_from ? "READ_PAGES" : "READ";
  const ctx = { user: { ...who, user_id: request.asked_by }, audience: "mine", tellLater: userIds.length > TOLD_AT_ONCE };
  for (const userId of userIds) {
    const french = (await appLanguage(c, userId)) === "fr";
    const document = french ? request.title_fr || request.title_en : request.title_en || request.title_fr;
    const task = await tasks.createTask(c, ctx, {
      title: titleOf(key, { document, pages: String(pages) }),
      description: request.note,
      assigned_to: userId,
      due_at: request.due_on,
      entity_type: RECORD,
      entity_id: request.request_id,
      reminders: [{ reminder_minutes: REMIND_BEFORE }],
    });
    await repo.addPerson(c, { requestId: request.request_id, userId, taskId: task.task_id });
  }
}

/** The pages asked for are pages of a file people read now, and of that many. */
function checkPages(doc, { file_id: fileId, page_from: from, page_to: to }) {
  if (!fileId) return;
  const file = doc.edition.files.find((f) => f.file_id === fileId && f.live);
  if (!file) throw notFound();
  if (file.pages && to > file.pages) {
    const say = `This text has ${file.pages} pages.`;
    throw new AppError("VALIDATION_ERROR", say, 422, { page_to: [say] });
  }
  if (to < from) throw new AppError("VALIDATION_ERROR", "The last page comes after the first.", 422, { page_to: ["The last page comes after the first."] });
}

/** `doc` is the document as this reader has it: one that is not published is not there to be asked for. */
async function ask(c, who, doc, wish) {
  if (!doc.edition) throw notFound();
  checkPages(doc, wish);
  if (wish.due_on < (await localToday(c))) throw new AppError("VALIDATION_ERROR", "Choose today or a later day.", 422, { due_on: ["Choose today or a later day."] });
  const mine = new Set((await people(c, who)).people.map((p) => p.user_id));
  const chosen = [...new Set(wish.user_ids)];
  if (chosen.some((u) => !mine.has(u))) throw new AppError("NOT_YOUR_TEAM", "You can ask the people who report to you. For anybody else, ask whoever runs Training.", 403);
  const what = { shelf: doc.scope, document_id: doc.document_id, file_id: wish.file_id, page_from: wish.page_from, page_to: wish.page_to };
  return atomically(c, async () => {
    const already = new Set(await repo.stillReading(c, what, chosen));
    const asked = chosen.filter((u) => !already.has(u));
    if (!asked.length) throw new AppError("ALREADY_ASKED", "They were already asked to read this, and have not read it yet.", 409);
    const request = await repo.insert(c, {
      ...what, edition_id: doc.edition.edition_id, title_en: doc.title_en, title_fr: doc.title_fr, due_on: wish.due_on, note: wish.note, asked_by: who.user_id,
    });
    await give(c, who, request, asked);
    await note(c, who, "asked_to_read", request, { people: asked.length, due_on: wish.due_on });
    return { request_id: request.request_id, asked: asked.length, already: already.size };
  });
}

const note = (c, who, action, r, extra = {}) =>
  audit(c, {
    actorUserId: who.user_id || null, action: `reference.${action}`, moduleKey: MODULE,
    entityRef: `reference:${r.document_id}`, after: { title: r.title_en || r.title_fr, ...extra },
  });

/* ── reading ── */

const shown = (r) => ({ ...r, scope: r.shelf, shelf: undefined });
const toRead = async (c, userId) => (await repo.toRead(c, userId)).map(shown);

/**
 * One ask, for whoever followed a link to it: the person asked, or whoever may see
 * who has read. Anybody else is told it is not there.
 */
async function open(c, who, id) {
  const r = await repo.one(c, id);
  if (!r) throw notFound();
  const person = await repo.person(c, id, who.user_id);
  const manages = who.all || r.asked_by === who.user_id;
  if (!person && !manages) throw notFound();
  return {
    ...shown({ request_id: r.request_id, shelf: r.shelf, document_id: r.document_id, file_id: r.file_id, page_from: r.page_from, page_to: r.page_to }),
    asked: Boolean(person), read_at: person ? person.read_at : null, over: Boolean(r.stopped_at || r.replaced_at), manages,
  };
}

/** Mark as Read, by the person who was asked. Pressed twice, it is read once. */
async function read(c, who, id) {
  const r = await repo.one(c, id);
  const person = r && (await repo.person(c, id, who.user_id));
  if (!person) throw notFound();
  await atomically(c, async () => {
    if (!(await repo.markRead(c, id, who.user_id))) return;
    if (person.task_id) await require("../../dashboard/workspace/team-task.service").finish(c, { taskId: person.task_id, actorId: who.user_id });
    await tellAllRead(c, r, who.user_id);
  });
  return { read: true };
}

/** The person's task was moved on the board: ticked off is read, reopened is not. Anybody else moving it says nothing of what they read. */
async function taskMoved(c, { task, status, userId }) {
  if (task.entity_type !== RECORD || task.assigned_to !== userId) return;
  if (status === "DONE") {
    if (await repo.markRead(c, task.entity_id, userId)) await tellAllRead(c, await repo.one(c, task.entity_id), userId);
  } else if (task.status === "DONE") await repo.unread(c, task.entity_id, userId);
}

/** Everybody has read it: whoever asked is told, once. One bell, not one for each reader. */
async function tellAllRead(c, r, byUserId) {
  const [now] = await repo.asked(c, { id: r.request_id });
  if (!now || now.people.some((p) => !p.read_at) || r.asked_by === byUserId) return;
  const { afterCommit } = require("../../../shared/db/tx");
  const { notify } = require("../../notification/notification.service");
  const names = { en: r.title_en || r.title_fr, fr: r.title_fr || r.title_en };
  await afterCommit(c, () => notify(c, {
    userId: r.asked_by,
    eventTypeKey: "reference.read_by_all",
    title: "Everyone you asked has read it",
    body: names.en,
    fr: { title: "Tout le monde a lu le document", body: names.fr },
    entityRef: `${RECORD}:${r.request_id}`,
    about: { count: now.people.length > 1 ? now.people.length : null },
    url: `/library/learning?ask=${r.request_id}`,
    dedupeKey: `reading-by-all:${r.request_id}`,
  }));
}

/* ── the manager ── */

/** What was asked and who has read it: theirs, or everybody's for whoever may ask anybody. */
const asked = async (c, who, { scope = null, document_id: documentId = null } = {}) =>
  (await repo.asked(c, { by: who.all ? null : who.user_id, shelf: scope, documentId })).map(shown);

/** Close an ask, and take the task from whoever had not read it. */
async function close(c, r, how, actorId = null) {
  const { finish } = require("../../dashboard/workspace/team-task.service");
  const tasks = await repo.openTasks(c, r.request_id);
  await repo.close(c, r.request_id, how);
  for (const taskId of tasks) await finish(c, { taskId, status: "CANCELLED", actorId });
}

async function stop(c, who, id) {
  const r = await repo.one(c, id);
  if (!r || (!who.all && r.asked_by !== who.user_id)) throw notFound();
  if (!r.stopped_at) {
    await atomically(c, async () => {
      await close(c, r, "stopped", who.user_id);
      await note(c, who, "stopped_asking", r);
    });
  }
  return { stopped: true };
}

/* ── a new edition, and a text that went ── */

/** How many people had to read this text: whether the tick at Publish means anything. */
async function askedCount(c, scope, documentId) {
  const asks = await repo.standing(c, { shelf: scope, documentId });
  return new Set((await repo.askedPeople(c, asks.map((r) => r.request_id))).map((p) => p.user_id)).size;
}

/**
 * Everybody who had to read an earlier edition is asked to read this one, whole:
 * the pages of the old one are not the pages of the new. Once each, by whoever
 * asked them last. Run again, it finds nobody left to ask.
 */
async function askAgain(c, doc, dueOn) {
  return atomically(c, async () => {
    const old = await repo.standing(c, { shelf: doc.scope, documentId: doc.document_id, edition: doc.edition.edition_id });
    if (!old.length) return 0;
    const people_ = await repo.askedPeople(c, old.map((r) => r.request_id));
    const seen = new Set();
    for (const r of old) await close(c, r, "replaced");
    for (const by of new Set(old.map((r) => r.asked_by))) {
      const theirs = new Set(old.filter((r) => r.asked_by === by).map((r) => r.request_id));
      const users = [...new Set(people_.filter((p) => theirs.has(p.request_id)).map((p) => p.user_id))].filter((u) => !seen.has(u));
      users.forEach((u) => seen.add(u));
      if (!users.length) continue;
      const request = await repo.insert(c, {
        shelf: doc.scope, document_id: doc.document_id, edition_id: doc.edition.edition_id, title_en: doc.title_en, title_fr: doc.title_fr,
        due_on: dueOn, asked_by: by, again: true,
      });
      await give(c, { user_id: by }, request, users);
    }
    return seen.size;
  });
}

/** A text taken out of Learning is no longer to be read. */
async function forget(c, scope, documentId) {
  await atomically(c, async () => {
    for (const r of await repo.standing(c, { shelf: scope, documentId })) await close(c, r, "stopped");
  });
}

/**
 * The shared texts, seen from one company: whoever had to read one that has a new
 * edition is asked again where our staff ticked it, and one deleted for good is no
 * longer asked for. `find(id)` is the shared document, or null.
 */
async function followIncluded(c, find) {
  let again = 0;
  for (const id of new Set((await repo.standing(c, { shelf: "included" })).map((r) => r.document_id))) {
    try {
      const doc = await find(id);
      if (!doc) await forget(c, "included", id);
      else if (doc.edition && doc.ask_again_by) again += await askAgain(c, doc, laterOf(doc.ask_again_by, await localToday(c)));
    } catch (err) {
      logger.error({ err, document_id: id }, "[reference] the readers of a shared text were not asked again; the next run does it");
    }
  }
  return { again };
}
const laterOf = (a, b) => (a > b ? a : b);

module.exports = { RECORD, people, mayAsk, ask, toRead, open, read, taskMoved, asked, stop, askedCount, askAgain, forget, followIncluded };
