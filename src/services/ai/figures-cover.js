"use strict";
/**
 * What a figure of the books covers, in words: whose books, and which days.
 *
 * The page says it in its own filters ("All entities", the dates). The assistant
 * answered with the figure alone, so a result of every company, all years
 * together, read as the one company and month the question had named
 * (31/12/2026). Each of those reads now carries it as `covers`, and the
 * assistant's standing instructions have it said beside the figure (SYSTEM_RULES,
 * WHICH ONE).
 *
 * A company nobody has is refused here rather than answered with zeros.
 */
const { AppError } = require("../../utils/errors");

const NAMED = 8;

/** Whose books: the company asked for, the only one there is, or all of them together, by name. */
async function booksOf(client, entityId) {
  const { rows } = await client.query("SELECT entity_id, legal_name FROM corporate_entity ORDER BY legal_name");
  if (entityId) {
    const one = rows.find((r) => String(r.entity_id).toLowerCase() === String(entityId).toLowerCase());
    if (!one) throw new AppError("NOT_FOUND", "Nothing was read: no company has that entity_id. Take it from list_entities.", 404);
    return one.legal_name;
  }
  if (rows.length <= 1) return rows.length ? rows[0].legal_name : "the company";
  const names = rows.slice(0, NAMED).map((r) => r.legal_name).join(", ");
  return `all ${rows.length} companies together (${names}${rows.length > NAMED ? ", and more" : ""})`;
}

/** Which days: `as_of` for how things stand on a day, else the days asked for. */
function daysOf({ from, to, as_of: asOf }) {
  if (asOf) return `as of ${asOf}`;
  if (from && to) return from === to ? `on ${from}` : `from ${from} to ${to}`;
  if (from) return `from ${from} on`;
  if (to) return `up to ${to}`;
  return "every date in the books";
}

/** "SMART LS SARL, from 2026-12-01 to 2026-12-31". */
const coverOf = async (client, asked = {}) => `${await booksOf(client, asked.entity_id)}, ${daysOf(asked)}`;

/** The facts a statement is asked with, as the finance services name them. */
const statementFilters = (p) => ({ entityId: p.entity_id, from: p.from, to: p.to });

/** A statement read with what it covers beside its figures. */
const withCover = (read, filters = statementFilters) => async (client, p = {}) => ({
  covers: await coverOf(client, p),
  ...(await read(client, filters(p))),
});

module.exports = { coverOf, booksOf, daysOf, withCover, statementFilters };
