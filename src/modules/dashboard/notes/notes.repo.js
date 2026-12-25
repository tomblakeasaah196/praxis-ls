/**
 * Data access for My Notes (`user_note`, migrations 15820 and 15830).
 *
 * EVERY STATEMENT A PERSON REACHES BINDS `user_id`. It is the first argument of
 * every function here and it comes from the session, so a note's id on its own
 * finds nothing: somebody else's note reads as one that does not exist.
 * tests/unit/notes-private.test.js fails on a statement without it.
 *
 * The functions at the end are the jobs' and take nobody's id. The nightly ones
 * delete and count, and never return a word of a note; the reminder sweep
 * returns each note's name beside the one person it may be said to.
 */
"use strict";

/**
 * How long a deleted note can be brought back, how long a leaver's are kept,
 * and how long the words from before a Tidy Up are.
 */
const TRASH_DAYS = 30;
const CLOSED_DAYS = 90;
const ORIGINAL_DAYS = 30;

/** Only a reminder still to come: one that has rung is over. */
const REMINDER = "CASE WHEN reminded_at IS NULL THEN remind_at END AS remind_at";
const SUMMARY =
  `note_id, label, snippet, is_starred, todo_total, todo_done, jsonb_array_length(starred_lines) AS starred_count, ${REMINDER}, rev, created_at, updated_at, deleted_at`;
const FULL =
  `note_id, title, doc, is_starred, links, ${REMINDER}, tidied_at, tidy_kept, (tidy_original IS NOT NULL) AS has_original, rev, created_at, updated_at, deleted_at`;
/** What a search looks through: the title, the words, and the names of what the note is about. */
const WORDS = "search_fold(title || ' ' || body_text || ' ' || jsonb_path_query_array(links, '$[*].label')::text)";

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
    where.push(`${WORDS} LIKE search_fold($${params.length})`);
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

/** The notes about one record or one meeting, last written first. */
async function linkedTo(client, userId, ref, limit) {
  const { rows } = await client.query(
    `SELECT ${SUMMARY} FROM user_note
      WHERE user_id = $1 AND deleted_at IS NULL AND links @> $2::jsonb
      ORDER BY updated_at DESC, note_id DESC LIMIT $3`,
    [userId, JSON.stringify([{ ref }]), limit],
  );
  return rows;
}

/**
 * The notes that say the most of `words`, for Praxis AI: a question is not the
 * sentence that was written down, so each word counts on its own. With no word,
 * the last ones written.
 */
async function findByWords(client, userId, { words = [], limit, table = "user_note" }) {
  const params = [userId, limit, ...words.map((w) => `%${escapeLike(w)}%`)];
  const said = words.map((_, i) => `CASE WHEN ${WORDS} LIKE search_fold($${i + 3}) THEN 1 ELSE 0 END`).join(" + ") || "1";
  const { rows } = await client.query(
    `SELECT * FROM (
       SELECT note_id, label, body_text, starred_lines, links, is_starred, created_at, updated_at, (${said}) AS hits
         FROM ${table} WHERE user_id = $1 AND deleted_at IS NULL) n
      WHERE hits > 0 ORDER BY hits DESC, updated_at DESC, note_id DESC LIMIT $2`,
    params,
  );
  return rows;
}

const values = (n) => [n.title, JSON.stringify(n.doc), n.label, n.snippet, n.text, JSON.stringify(n.starred_lines), n.todo_total, n.todo_done];
/** Not given: they stay as they are. */
const linksOf = (n) => (n.links ? JSON.stringify(n.links) : null);

/** A new note. Null when the id is already used, by this person or by anybody. */
async function insert(client, userId, noteId, note) {
  const { rows } = await client.query(
    `INSERT INTO user_note (user_id, note_id, title, doc, label, snippet, body_text, starred_lines, todo_total, todo_done, links)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8::jsonb, $9, $10, COALESCE($11::jsonb, '[]'::jsonb))
     ON CONFLICT (note_id) DO NOTHING
     RETURNING ${SUMMARY}`,
    [userId, noteId, ...values(note), linksOf(note)],
  );
  return rows[0] || null;
}

/** The next version of a note, only over the version it was written on. */
async function update(client, userId, noteId, note, baseRev) {
  const { rows } = await client.query(
    `UPDATE user_note
        SET title = $3, doc = $4::jsonb, label = $5, snippet = $6, body_text = $7, starred_lines = $8::jsonb,
            todo_total = $9, todo_done = $10, links = COALESCE($12::jsonb, links), rev = rev + 1, updated_at = now()
      WHERE user_id = $1 AND note_id = $2 AND rev = $11 AND deleted_at IS NULL
      RETURNING ${SUMMARY}`,
    [userId, noteId, ...values(note), baseRev, linksOf(note)],
  );
  return rows[0] || null;
}

/** The next version, written by Tidy Up, with the one it replaces kept beside it. */
async function tidy(client, userId, noteId, note, baseRev) {
  const { rows } = await client.query(
    `UPDATE user_note
        SET tidy_original = jsonb_build_object('title', title, 'doc', doc), tidied_at = now(), tidy_kept = false, tidy_rev = rev + 1,
            title = $3, doc = $4::jsonb, label = $5, snippet = $6, body_text = $7, starred_lines = $8::jsonb,
            todo_total = $9, todo_done = $10, rev = rev + 1, updated_at = now()
      WHERE user_id = $1 AND note_id = $2 AND rev = $11 AND deleted_at IS NULL
      RETURNING note_id`,
    [userId, noteId, ...values(note), baseRev],
  );
  return rows.length > 0;
}

/** What was typed before Tidy Up, held while it is put back. */
async function originalOf(client, userId, noteId) {
  const { rows } = await client.query(
    `SELECT title, doc, links, rev, tidy_rev, tidy_original FROM user_note
      WHERE user_id = $1 AND note_id = $2 AND deleted_at IS NULL AND tidy_original IS NOT NULL FOR UPDATE`,
    [userId, noteId],
  );
  return rows[0] || null;
}

/** "Keep" (the question goes, the original stays its 30 days) or, once it is put back, nothing left to put back. */
async function settleTidy(client, userId, noteId, { putBack }) {
  const { rowCount } = await client.query(
    `UPDATE user_note SET ${putBack ? "tidy_original = NULL, tidied_at = NULL, tidy_rev = NULL, tidy_kept = false" : "tidy_kept = true"}
      WHERE user_id = $1 AND note_id = $2 AND deleted_at IS NULL`,
    [userId, noteId],
  );
  return rowCount > 0;
}

async function setReminder(client, userId, noteId, at) {
  const { rows } = await client.query(
    `UPDATE user_note SET remind_at = $3::timestamptz, reminded_at = NULL
      WHERE user_id = $1 AND note_id = $2 AND deleted_at IS NULL RETURNING ${SUMMARY}`,
    [userId, noteId, at],
  );
  return rows[0] || null;
}

/** Is what is stored exactly this? A save whose answer was lost is asked again. */
async function same(client, userId, noteId, note) {
  const { rows } = await client.query(
    `SELECT ${SUMMARY} FROM user_note
      WHERE user_id = $1 AND note_id = $2 AND title = $3 AND doc = $4::jsonb AND links = COALESCE($5::jsonb, links) AND deleted_at IS NULL`,
    [userId, noteId, note.title, JSON.stringify(note.doc), linksOf(note)],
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
  const originals = await client.query(
    `UPDATE user_note SET tidy_original = NULL, tidied_at = NULL, tidy_rev = NULL
      WHERE tidy_original IS NOT NULL AND tidied_at < now() - interval '${ORIGINAL_DAYS} days'`,
  );
  return { left: left.rowCount, trash: trash.rowCount, originals: originals.rowCount };
}

/* ── the minute sweep ────────────────────────────────────────────────────── */

/**
 * The reminders whose time has come, stamped as they are taken: two workers
 * never take the same one, and one that cannot be delivered is not tried again
 * every minute (workspace-reminder.js says why). A closed account has none.
 */
async function takeDueReminders(client, limit) {
  const { rows } = await client.query(
    `UPDATE user_note n SET reminded_at = now()
       FROM app_user u
      WHERE u.user_id = n.user_id AND n.note_id IN (
        SELECT note_id FROM user_note
         WHERE remind_at <= now() AND reminded_at IS NULL AND deleted_at IS NULL
         ORDER BY remind_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING n.user_id, n.note_id, n.label, n.remind_at, (u.status <> 'SUSPENDED') AS is_open`,
    [limit],
  );
  return rows.filter((r) => r.is_open);
}

module.exports = {
  TRASH_DAYS, CLOSED_DAYS, ORIGINAL_DAYS,
  list, starredNotes, starredLines, linkedTo, findByWords, get, insert, update, same,
  tidy, originalOf, settleTidy, setReminder, setStarred, setDeleted, erase, count,
  syncClosures, purge, takeDueReminders,
};
