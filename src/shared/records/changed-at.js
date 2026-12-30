/**
 * "Updated 16 Jan 2027" under each record of a register, and the order a reader
 * asks of it (owner, 30/12/2026).
 *
 * Whoever may open a register sees the day a person last changed each record,
 * and sorts by it or by the dates the page shows. WHO changed it is for those
 * who approve there, on the record's own page: no list answers it.
 *
 * The day is the last one kept for the record (records/change.js), or the day it
 * was entered when nobody has touched it since. It is worked out for the rows of
 * the page alone, unless the reader sorts by it.
 *
 * @example
 * const ORDER = sortable("invoice", "i", { invoice_date: "i.issued_on" });
 * `SELECT i.*, ${ORDER.changed}, ${TOTAL_COL} FROM invoice i …
 *   ORDER BY ${first}${ORDER.by(q, "i.issued_on DESC, i.created_at DESC")}, i.invoice_id
 *   LIMIT $1 OFFSET $2`
 */
"use strict";

const { KINDS } = require("./kinds");
const { resolveSort } = require("../db/query-helpers");

/**
 * The day, as SQL.
 *
 * @param {string} ref the record's name in the trail, as SQL: `'invoice:' || i.invoice_id`
 * @param {string|null} entered the day it was entered, where its table keeps it
 * @param {boolean} [fromLive] TEST shows a copy of the LIVE record (records/kinds.js):
 *        what was changed there is changed in the copy
 */
function changedAt(ref, entered, fromLive = false) {
  const last = (schema) => `(SELECT max(rc.changed_at) FROM ${schema}record_change rc WHERE rc.entity_ref = ${ref})`;
  const days = [entered, last(""), fromLive && last("live.")].filter(Boolean);
  return days.length > 1 ? `GREATEST(${days.join(", ")})` : days[0];
}

/**
 * For a register made of two tables, whose rows say which kind each is of:
 * `ordered(changedAt("lower(r.kind) || ':' || r.id", "r.created_at"), {…})`.
 *
 * @param {string} day from {@link changedAt}
 * @param {Record<string, string>} [columns] what else the page sorts by: the name
 *        `?sort=` takes, and the SQL of what the page SHOWS under it
 */
function ordered(day, columns = {}) {
  const names = { ...columns, changed_at: "changed_at" };
  return {
    /** For the SELECT. */
    changed: `${day} AS changed_at`,
    /** For the ORDER BY: what the reader asked for, then the order the list opens in, which settles the ties. */
    by(q, opensBy) {
      const asked = resolveSort(names, q, "");
      return asked ? `${asked}, ${opensBy}` : opensBy;
    },
  };
}

/**
 * @param {string} kind what the audit trail calls these records (records/kinds.js)
 * @param {string} from what the query calls their table: its alias, or its name
 * @param {Record<string, string>} [columns] as for {@link ordered}
 */
function sortable(kind, from, columns) {
  const { pk, undated, fromLive } = KINDS[kind];
  return ordered(changedAt(`'${kind}:' || ${from}.${pk}`, undated ? null : `${from}.created_at`, fromLive), columns);
}

module.exports = { sortable, ordered, changedAt };
