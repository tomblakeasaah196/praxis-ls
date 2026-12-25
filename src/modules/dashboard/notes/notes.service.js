/**
 * My Notes (15820, 15830): one person's private notebook.
 *
 * NOTHING HERE EMITS AN EVENT, AN AUDIT ROW OR A LOG LINE WITH WORDS IN IT. The
 * Audit Log and the server log are read by other people, and a private note is
 * private from them too. That is why these writes are the exception to the rule
 * that every write is audited.
 *
 * ── TWO DEVICES ─────────────────────────────────────────────────────────────
 *
 * A save says which version it was written on (`base_rev`). When the note has
 * moved on since, was deleted, or the id is taken, the answer is 409
 * NOTE_CHANGED and nothing is written; the window then keeps the person's words
 * as a second note. So the last save never wipes what the other device wrote,
 * and nothing typed is ever lost.
 *
 * A save whose answer was lost on the way back is asked again with the same
 * version. `same` recognises it by its words, so it answers as the first did.
 */
"use strict";

const { myNote, search } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { capture } = require("../../../shared/observability/capture");
const { timezoneOf, toInstant } = require("../workspace/workspace.time");
const repo = require("./notes.repo");

/** Past this a notebook is a script writing to it. */
const MAX_NOTES = 5000;
const MAX_STARRED = 200;
/** How many earlier notes about the same record are worth naming. */
const MAX_ABOUT = 5;

const notFound = () => new AppError("NOTE_NOT_FOUND", "This note no longer exists.", 404);
const changed = () =>
  new AppError("NOTE_CHANGED", "This note was changed on another device. What you wrote here is kept as a second note.", 409);

/** A list row, as the window draws it. */
function summary(row) {
  return {
    note_id: row.note_id,
    label: row.label,
    snippet: row.snippet,
    is_starred: row.is_starred,
    starred_count: Number(row.starred_count) || 0,
    todo_total: row.todo_total,
    todo_done: row.todo_done,
    remind_at: row.remind_at || null,
    rev: row.rev,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
  };
}

/** For a search, the line that holds the words is shown under the title. */
function lineWith(text, q) {
  const wanted = search.fold(q);
  const line = String(text || "").split("\n").find((l) => search.fold(l).includes(wanted));
  if (!line) return null;
  const at = search.fold(line).indexOf(wanted);
  return at > 60 ? `…${line.slice(at - 40)}`.slice(0, 160) : line.slice(0, 160);
}

async function list(client, { userId, q, view, before, limit, table }) {
  const trash = view === "trash";
  // One more than the page says whether there is another.
  const rows = await repo.list(client, userId, { q: q || null, trash, before, limit: limit + 1, table });
  const page = rows.slice(0, limit);
  const first = !before && !trash && !q;
  return {
    notes: page.map((r) => {
      const row = summary(r);
      return q ? { ...row, snippet: lineWith(r.body_text, q) || row.snippet } : row;
    }),
    // The starred ones sit at the top whatever their age, so they come whole
    // with the first page.
    starred: first ? (await repo.starredNotes(client, userId, MAX_STARRED)).map(summary) : [],
    next: rows.length > limit ? page[page.length - 1].cursor : null,
  };
}

async function starredLines(client, { userId }) {
  return repo.starredLines(client, userId, MAX_STARRED);
}

async function get(client, { userId, noteId }) {
  const row = await repo.get(client, userId, noteId);
  if (!row) throw notFound();
  const { tidied_at: at, tidy_kept: kept, has_original: hasOriginal, ...note } = row;
  // Something to put back, and whether the person has already said they keep it.
  return { ...note, tidy: hasOriginal ? { at, kept } : null };
}

async function save(client, { userId, noteId, title, doc, links, baseRev }) {
  const words = { title, doc };
  if (myNote.isBlank(words)) throw new AppError("NOTE_BLANK", "Write something first. A blank note is not kept.", 422);
  const note = { ...words, ...myNote.digest(words), links };
  let row;
  if (baseRev === 0) {
    if ((await repo.count(client, userId)) >= MAX_NOTES) {
      throw new AppError("NOTE_LIMIT", "Your notebook is full. Delete some notes you no longer need.", 409);
    }
    row = await repo.insert(client, userId, noteId, note);
  } else {
    row = await repo.update(client, userId, noteId, note, baseRev);
  }
  row = row || (await repo.same(client, userId, noteId, note));
  if (!row) throw changed();
  return summary(row);
}

async function star(client, { userId, noteId, starred }) {
  const row = await repo.setStarred(client, userId, noteId, starred);
  if (!row) throw notFound();
  return summary(row);
}

/** Into Recently Deleted, or back out of it. */
async function setDeleted(client, { userId, noteId, deleted }) {
  const row = await repo.setDeleted(client, userId, noteId, deleted);
  if (!row) throw notFound();
  return summary(row);
}

async function erase(client, { userId, noteId }) {
  if (!(await repo.erase(client, userId, noteId))) throw notFound();
}

/* ── what a note is about ────────────────────────────────────────────────── */

const RECORD_KIND = { dossier: "DOSSIER", client: "CLIENT", invoice: "INVOICE", purchase_order: "PURCHASE_ORDER", supplier_invoice: "SUPPLIER_INVOICE" };

/** The record's name as this person may read it, or null when they may not. */
async function nameOf(client, { ref, allow }) {
  const [type, id] = String(ref).split(":");
  if (!RECORD_KIND[type]) return null;
  const card = await require("../../smartcomm/smartcomm.erp.service").resolve(client, { kind: RECORD_KIND[type], id, allow });
  if (!card || card.redacted) return null;
  const label = type === "client" ? card.title : card.ref;
  return label && label !== "(draft)" ? { ref, label } : null;
}

/**
 * What the person has around them as they open My Notes: the record on screen
 * and what they already wrote about it, and the meeting they are in.
 * `allow` is the set of modules they may read, `calendar` whether they have one.
 */
async function around(client, { userId, ref, allow, calendar }) {
  const record = ref ? await nameOf(client, { ref, allow }) : null;
  const about = async (r) => (await repo.linkedTo(client, userId, r, MAX_ABOUT)).map(summary);
  const event = calendar ? await require("../workspace/event-now").eventNow(client, userId) : null;
  const eventRef = event && `calendar_event:${event.calendar_event_id}`;
  return {
    record: record && { ...record, notes: await about(record.ref) },
    meeting: event && {
      ref: eventRef,
      label: event.title,
      start_at: event.start_at,
      end_at: event.end_at,
      location: event.location,
      people: event.people || [],
      notes: await about(eventRef),
    },
  };
}

/** The tasks the note's lines became, as this person may see them today. */
async function tasks(client, { user, noteId }) {
  const note = await get(client, { userId: user.user_id, noteId });
  const refs = myNote.linesOf(note.doc).filter((l) => l.task).map((l) => ({ task_id: l.task, label: null }));
  if (!refs.length) return [];
  const scope = await require("../../../services/ai/caller-scope").scopeIdsFor(client, user);
  const cards = await require("../workspace/task-card").cardsFor(client, refs, {
    user_id: user.user_id, permission_scope: scope ? "scoped" : "all", scope_ids: scope,
  });
  return [...cards.entries()]
    .filter(([, c]) => !c.redacted)
    .map(([id, c]) => ({ task_id: id, title: c.title, status: c.status, due_at: c.due_at, assignee_name: c.assignee_name }));
}

/* ── the reminder ────────────────────────────────────────────────────────── */

const REMINDER_BATCH = 200;

async function remind(client, { userId, noteId, at }) {
  const when = at === null ? null : toInstant(at, { timeZone: await timezoneOf(client) });
  if (at !== null && !when) throw new AppError("VALIDATION_ERROR", "Choose a date and a time.", 422);
  if (when && new Date(when).getTime() <= Date.now()) throw new AppError("REMINDER_IN_THE_PAST", "Choose a time that is still to come.", 422);
  const row = await repo.setReminder(client, userId, noteId, when);
  if (!row) throw notFound();
  return summary(row);
}

/**
 * The reminders whose time has come, each told to the note's writer and to
 * nobody else (jobs/handlers/workspace-reminder.js, live schema, every minute).
 * The bell and the phone name the note; an email says only that there is a
 * reminder (`private` in mail/words.js), because mail is kept by other systems.
 */
async function ringDue(client, { notify, limit = REMINDER_BATCH }) {
  let rung = 0;
  for (const note of await repo.takeDueReminders(client, limit)) {
    try {
      await notify(client, {
        userId: note.user_id,
        eventTypeKey: "note.reminder_due",
        title: "Reminder from My Notes",
        body: note.label,
        // Its own French, because the email's words hold back the note's name.
        fr: { title: "Rappel de Mes notes", body: note.label },
        entityRef: `note:${note.note_id}`,
        url: `/workspace/notes?note=${note.note_id}`,
        dedupeKey: `note-reminder:${note.note_id}:${new Date(note.remind_at).getTime()}`,
      });
      rung += 1;
    } catch (err) {
      capture(err, { origin: "worker", route: "job/workspace-reminder/note" });
    }
  }
  return rung;
}

/** The nightly job, for one tenant (live schema). */
async function nightly(client) {
  await repo.syncClosures(client);
  return repo.purge(client);
}

module.exports = { MAX_NOTES, changed, list, starredLines, get, save, star, setDeleted, erase, around, tasks, remind, ringDue, nightly };
