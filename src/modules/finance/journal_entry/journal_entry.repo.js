/**
 * Journal-entry repository — the real SQL for the ledger posting engine.
 * (Replaces the generic makeRepo, which could not build a valid multi-line
 * balanced entry or assign entry_no. See doc/PHASE1_ACCOUNTING_AUDIT.md.)
 * All functions take an already-open tenant client so the service can run the
 * whole post inside one transaction.
 */
"use strict";

const { insertOne, getById, page, TOTAL_COL, figureCols, splitTotal, focusFirst, updateOne } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

async function getJournal(client, { journalId, journalCode, entityId }) {
  if (journalId) {
    const { rows } = await client.query("SELECT * FROM journal WHERE journal_id = $1", [journalId]);
    return rows[0] || null;
  }
  const { rows } = await client.query(
    "SELECT * FROM journal WHERE code = $1 AND (entity_id = $2 OR entity_id IS NULL) ORDER BY entity_id NULLS LAST LIMIT 1",
    [journalCode, entityId],
  );
  return rows[0] || null;
}

async function getPeriodForDate(client, { entityId, date }) {
  const { rows } = await client.query(
    "SELECT * FROM accounting_period WHERE entity_id = $1 AND $2::date BETWEEN starts_on AND ends_on ORDER BY starts_on DESC LIMIT 1",
    [entityId, date],
  );
  return rows[0] || null;
}

/** The first day of an entity's books: the start of its earliest period, ISO. */
async function booksStart(client, entityId) {
  const { rows } = await client.query(
    "SELECT to_char(MIN(starts_on), 'YYYY-MM-DD') AS d FROM accounting_period WHERE entity_id = $1",
    [entityId],
  );
  return (rows[0] && rows[0].d) || null;
}

async function lockSequence(client, journalId, periodId) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [journalId + ":" + periodId]);
}

async function nextEntryNo(client, journalId, periodId) {
  const { rows } = await client.query(
    "SELECT COALESCE(MAX(entry_no), 0) + 1 AS n FROM journal_entry WHERE journal_id = $1 AND period_id = $2",
    [journalId, periodId],
  );
  return rows[0].n;
}

function insertEntry(client, data) {
  return insertOne(client, "journal_entry", data);
}

function insertLine(client, data) {
  return insertOne(client, "journal_line", data);
}

async function setStatus(client, entryId, patch) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  return updateOne(client, "journal_entry", "entry_id", entryId, patch, "*", null);
}

const getEntry = (client, id) => getById(client, "journal_entry", "entry_id", id);

async function listLines(client, entryId) {
  const { rows } = await client.query(
    "SELECT * FROM journal_line WHERE entry_id = $1 ORDER BY line_no ASC",
    [entryId],
  );
  return rows;
}

/** What Accounting › Journals counts above its list. */
const FIGURES = { validated: "COUNT(*) FILTER (WHERE status = 'validated')" };

/** The entry that reversed this one, and the one it reverses, by their numbers (INV-60), as the treasury account shows them. */
const REVERSAL_COLS =
  "(SELECT rev.entry_no FROM journal_entry rev WHERE rev.corrects_entry_id = journal_entry.entry_id AND rev.status = 'validated') AS reversed_by_entry_no, " +
  "(SELECT orig.entry_no FROM journal_entry orig WHERE orig.entry_id = journal_entry.corrects_entry_id) AS reverses_entry_no";

const ORDER = sortable("journal_entry", "journal_entry", { entry_date: "entry_date" });

/**
 * One page of journal entries, plus how many match the filter in total.
 *
 * `q` searches source_doc_ref and source — the two fields the Finance hub's
 * Journals tab filters on, previously done in the browser over a set already
 * clamped to 50.
 *
 * `entity_id` scopes the page to one legal entity. Added for the corporate-entity
 * dossier, whose Journal tile counts `journal_entry WHERE entity_id = $1`: the
 * drill-in that opens from that tile has to read the same set the number was
 * computed from, and it could not ask for it.
 *
 * The limit/offset clamp now comes from the shared `page()` rather than a
 * hand-copied pair of Math.min/Math.max lines that had drifted here.
 *
 * @returns {Promise<{rows: Array<object>, total: number}>}
 */
async function listEntries(client, q = {}) {
  const { limit, offset } = page(q);
  const wh = [];
  const params = [limit, offset];
  // One legal entity's ledger (the corporate-entity dossier's Journal drill).
  // `entity_id` is NOT NULL on journal_entry (0220_ledger.sql), so this is an
  // equality on an indexed column and never has to reason about a NULL bucket.
  if (q.entity_id) { params.push(q.entity_id); wh.push("entity_id = $" + params.length); }
  if (q.journal_id) { params.push(q.journal_id); wh.push("journal_id = $" + params.length); }
  if (q.period_id) { params.push(q.period_id); wh.push("period_id = $" + params.length); }
  if (q.status) { params.push(q.status); wh.push("status = $" + params.length); }
  if (q.q) {
    params.push("%" + q.q + "%");
    const p = "$" + params.length;
    wh.push(`(source_doc_ref ILIKE ${p} OR source ILIKE ${p})`);
  }
  const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
  const first = focusFirst(q, params, "entry_id");
  const { rows } = await client.query(
    `SELECT *, ${REVERSAL_COLS}, ${ORDER.changed}, ${TOTAL_COL}${figureCols(FIGURES)} FROM journal_entry ` + where +
      ` ORDER BY ${first}${ORDER.by(q, "entry_date DESC, entry_no DESC")}, entry_id LIMIT $1 OFFSET $2`,
    params,
  );
  return splitTotal(rows, FIGURES);
}

/** Earliest OPEN period on or after a date — the date the posting can move TO
 *  when the real spent_on is closed. Used by Budget Reconciliation settlement
 *  so the PERIOD_CLOSED error can offer the user a concrete alternative (guide
 *  §4.3). NULL when no open period exists yet. */
async function earliestOpenPeriod(client, { entityId, onOrAfter }) {
  const { rows } = await client.query(
    `SELECT * FROM accounting_period
      WHERE entity_id = $1 AND status = 'OPEN' AND starts_on >= $2::date
      ORDER BY starts_on ASC LIMIT 1`,
    [entityId, onOrAfter],
  );
  return rows[0] || null;
}

module.exports = {
  getJournal, getPeriodForDate, earliestOpenPeriod, booksStart, lockSequence, nextEntryNo,
  insertEntry, insertLine, setStatus, getEntry, listLines, listEntries,
};
