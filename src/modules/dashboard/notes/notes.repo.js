/**
 * Data access for My Notes (`user_note`, migration 15820).
 *
 * EVERY STATEMENT A PERSON REACHES BINDS `user_id`. It is the first argument of
 * every function here and it comes from the session, so a note's id on its own
 * finds nothing: somebody else's note reads as one that does not exist.
 * tests/unit/notes-private.test.js fails on a statement without it.
 *
 * The two functions at the end are the nightly job's and take nobody's id;
 * they delete and count, and never return a word of a note.
 */
"use strict";

/** How long a deleted note can be brought back, and how long a leaver's are kept. */
const TRASH_DAYS = 30;
const CLOSED_DAYS = 90;

const SUMMARY =
  "note_id, label, snippet, is_starred, todo_total, todo_done, jsonb_array_length(starred_lines) AS starred_count, rev, created_at, updated_at, deleted_at";
const FULL = "note_id, title, doc, is_starred, rev, created_at, updated_at, deleted_at";

const escapeLike = (s) => String(s).replace(/[\\%_]/g, (m) => `\\${m}`);

/** A page's last row as the next page's start: its date to the microsecond, and its id. */
const CURSOR = `to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || note_id`;

/**
 * One page of the list, last written first. `q` matches every word of the note
 * and its title, whatever the accents and capitals. `table` is for ⌘K, whose
 * connection may be on the TEST schema (notes.search.js).
 */
async function list(client, userId, { q = null, trash = false, before = null, limit, table = "user_note" }) {
  const params = [userId, limit];
  const where = ["user_id = $1", trash ? `deleted_at > now() - interval '${TRASH_DAYS} days'` : "deleted_at IS NULL"];
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    where.push(`search_fold(title || ' ' || body_text) LIKE search_fold($${params.length})`);
  }
  if (before) {
    const [at, id] = before.split("_");
    params.push(at, id);
    where.push(`(updated_at, note_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
  }
  const { rows } = await client.query(
    `SELECT ${SUMMARY}, ${CURSOR} AS cursor${q ? ", body_text" : ""}
       FROM ${table}
      WHERE ${where.join(" AND ")}
      ORDER BY updated_at DESC, note_id DESC
      LIMIT $2`,
    params,
  );
  return rows;
}

/** The starred notes, all of them: they sit above the pages, whatever their date. */
async function starredNotes(client, userId, limit) {
  const { rows } = await client.query(
    `SELECT ${SUMMARY} FROM user_note
      WHERE user_id = $1 AND deleted_at IS NULL AND is_starred
      ORDER BY updated_at DESC, note_id DESC LIMIT $2`,
    [userId, limit],
  );
  return rows;
}

/** The notes holding a starred line, with those lines. */
async function starredLines(client, userId, limit) {
  const { rows } = await client.query(
    `SELECT note_id, label, updated_at, starred_lines FROM user_note
      WHERE user_id = $1 AND deleted_at IS NULL AND starred_lines <> '[]'::jsonb
      ORDER BY updated_at DESC, note_id DESC LIMIT $2`,
    [userId, limit],
  );
  return rows;
}

async function get(client, userId, noteId) {
  const { rows } = await client.query(`SELECT ${FULL} FROM user_note WHERE user_id = $1 AND note_id = $2`, [userId, noteId]);
  return rows[0] || null;
}

const values = (n) => [n.title, JSON.stringify(n.doc), n.label, n.snippet, n.text, JSON.stringify(n.starred_lines), n.todo_total, n.todo_done];

/** A new note. Null when the id is already used, by this person or by anybody. */
async function insert(client, userId, noteId, note) {
  const { rows } = await client.query(
    `INSERT INTO user_note (user_id, note_id, title, doc, label, snippet, body_text, starred_lines, todo_total, todo_done)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9, $10)
     ON CONFLICT (note_id) DO NOTHING
     RETURNING ${SUMMARY}`,
    [userId, noteId, ...values(note)],
  );
  return rows[0] || null;
}

/** The next version of a note, only over the version it was written on. */
async function update(client, userId, noteId, note, baseRev) {
  const { rows } = await client.query(
    `UPDATE user_note
        SET title = $3, doc = $4::jsonb, label = $5, snippet = $6, body_text = $7, starred_lines = $8::jsonb,
            todo_total = $9, todo_done = $10, rev = rev + 1, updated_at = now()
      WHERE user_id = $1 AND note_id = $2 AND rev = $11 AND deleted_at IS NULL
      RETURNING ${SUMMARY}`,
    [userId, noteId, ...values(note), baseRev],
  );
  return rows[0] || null;
}

/** Is what is stored exactly this? A save whose answer was lost is asked again. */
async function same(client, userId, noteId, note) {
  const { rows } = await client.query(
    `SELECT ${SUMMARY} FROM user_note
      WHERE user_id = $1 AND note_id = $2 AND title = $3 AND doc = $4::jsonb AND deleted_at IS NULL`,
    [userId, noteId, note.title, JSON.stringify(note.doc)],
  );
  return rows[0] || null;
}

async function setStarred(client, userId, noteId, starred) {
  const { rows } = await client.query(
    `UPDATE user_note SET is_starred = $3 WHERE user_id = $1 AND note_id = $2 AND deleted_at IS NULL RETURNING ${SUMMARY}`,
    [userId, noteId, starred],
  );
  return rows[0] || null;
}

async function setDeleted(client, userId, noteId, deleted) {
  const { rows } = await client.query(
    `UPDATE user_note SET deleted_at = ${deleted ? "COALESCE(deleted_at, now())" : "NULL"}
      WHERE user_id = $1 AND note_id = $2 RETURNING ${SUMMARY}`,
    [userId, noteId],
  );
  return rows[0] || null;
}

/** For good, and only from Recently Deleted. */
async function erase(client, userId, noteId) {
  const { rowCount } = await client.query("DELETE FROM user_note WHERE user_id = $1 AND note_id = $2 AND deleted_at IS NOT NULL", [userId, noteId]);
  return rowCount > 0;
}

async function count(client, userId) {
  const { rows } = await client.query("SELECT count(*)::int AS n FROM user_note WHERE user_id = $1", [userId]);
  return rows[0].n;
}

/* ── the nightly job ─────────────────────────────────────────────────────── */

/**
 * An account is closed when its person was removed, or when their employment
 * ended and their sign-in was closed with it. A suspension on its own is not
 * one: the person is expected back.
 */
const CLOSED = `u.status = 'SUSPENDED' AND (u.archived_at IS NOT NULL OR EXISTS (
  SELECT 1 FROM employee e WHERE e.employee_id = u.employee_id AND e.status = 'TERMINATED'))`;

/** Since when each leaver's account has been closed; forgotten when it opens again. */
async function syncClosures(client) {
  await client.query(
    `DELETE FROM user_note_closure c USING app_user u WHERE u.user_id = c.user_id AND NOT (${CLOSED})`,
  );
  await client.query(
    `INSERT INTO user_note_closure (user_id)
     SELECT u.user_id FROM app_user u
      WHERE ${CLOSED} AND EXISTS (SELECT 1 FROM user_note n WHERE n.user_id = u.user_id)
     ON CONFLICT (user_id) DO NOTHING`,
  );
}

/** What is past its time, for good. Returns how many of each, and nothing else. */
async function purge(client) {
  const left = await client.query(
    `DELETE FROM user_note n USING user_note_closure c
      WHERE c.user_id = n.user_id AND c.closed_at < now() - interval '${CLOSED_DAYS} days'`,
  );
  const trash = await client.query(`DELETE FROM user_note WHERE deleted_at < now() - interval '${TRASH_DAYS} days'`);
  return { left: left.rowCount, trash: trash.rowCount };
}

module.exports = {
  TRASH_DAYS, CLOSED_DAYS,
  list, starredNotes, starredLines, get, insert, update, same, setStarred, setDeleted, erase, count,
  syncClosures, purge,
};
