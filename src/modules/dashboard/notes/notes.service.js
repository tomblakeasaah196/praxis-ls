/**
 * My Notes (15820): one person's private notebook.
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
const repo = require("./notes.repo");

/** Past this a notebook is a script writing to it. */
const MAX_NOTES = 5000;
const MAX_STARRED = 200;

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
  const note = await repo.get(client, userId, noteId);
  if (!note) throw notFound();
  return note;
}

async function save(client, { userId, noteId, title, doc, baseRev }) {
  const words = { title, doc };
  if (myNote.isBlank(words)) throw new AppError("NOTE_BLANK", "Write something first. A blank note is not kept.", 422);
  const note = { ...words, ...myNote.digest(words) };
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

/** The nightly job, for one tenant (live schema). */
async function nightly(client) {
  await repo.syncClosures(client);
  return repo.purge(client);
}

module.exports = { MAX_NOTES, list, starredLines, get, save, star, setDeleted, erase, nightly };
