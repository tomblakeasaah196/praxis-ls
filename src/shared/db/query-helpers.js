/**
 * Small SQL builders shared by module repos. Values are parameterised. No ORM.
 *
 * SEC H3 (High). This file's header used to assert "Table/column names are
 * always code-provided (never user input)". THAT WAS NOT TRUE, and the
 * assertion is why nobody looked.
 *
 * `insertOne`/`updateOne` build their column list from `Object.keys(data)`.
 * That is safe for a module with a zod validator, because `z.object` strips
 * unknown keys and the middleware reassigns `req.body = p.data`. It is not safe
 * for the ten modules on `passthrough`, which was a pair of no-op middlewares:
 * `makeController.create/update` handed `req.body` through untouched.
 *
 * Two defects followed. MASS ASSIGNMENT: any column of the target table could
 * be written, so a holder of MOD-67 `edit` could clear `killed_at` on a revoked
 * session — resurrecting an administrator session security staff believed they
 * had terminated — or repoint a session's `user_id`. IDENTIFIER INJECTION: the
 * keys were concatenated with no quoting or validation, so a key WAS a SQL
 * fragment, turning a tenant-admin grant into arbitrary SQL on the tenant
 * database under the shared application role.
 *
 * Three layers now, because either one alone leaves a gap:
 *
 *   1. every identifier is validated against a strict pattern and rejected if
 *      it does not match — this is what closes injection, and it cannot be
 *      forgotten by a module author because it lives here;
 *   2. every identifier is double-quoted, so even a valid-but-reserved word
 *      behaves;
 *   3. `makeRepo` may declare `writable`, an explicit allow-list, which closes
 *      mass assignment independently of injection.
 */
"use strict";

const { AppError } = require("../../utils/errors");

/**
 * A bare SQL identifier: letter or underscore, then letters, digits,
 * underscores. Deliberately NARROWER than Postgres allows — no dollar signs, no
 * unicode, no embedded quotes, 63 chars (Postgres's own NAMEDATALEN limit).
 *
 * Every column name in this schema fits it. Anything that does not is either a
 * mistake or an attack, and both should stop here.
 */
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_]{0,62}$/;

/**
 * Validate and quote one identifier.
 *
 * Quoting alone is NOT sufficient — a key containing a double quote would
 * escape it — which is why the pattern check comes first and the two are done
 * together in one place that cannot be bypassed.
 */
function ident(name, ctx) {
  if (typeof name !== "string" || !IDENT_RE.test(name)) {
    throw new AppError(
      "INVALID_FIELD",
      `"${String(name).slice(0, 40)}" is not a valid column name`,
      422,
      { [ctx || "body"]: [`unrecognised field "${String(name).slice(0, 40)}"`] },
    );
  }
  return `"${name}"`;
}

/**
 * Reject any key outside the allow-list, when one is declared.
 *
 * Rejecting rather than silently dropping: a caller who sends `killed_at`
 * should be told the field is not writable, not have it quietly ignored while
 * the response looks successful. Silent dropping is how F-16's unknown-filter
 * bug went unnoticed for so long.
 */
function assertWritable(keys, allow, table) {
  if (!allow) return;
  const set = allow instanceof Set ? allow : new Set(allow);
  const bad = keys.filter((k) => !set.has(k));
  if (bad.length) {
    throw new AppError(
      "FIELD_NOT_WRITABLE",
      `${bad.length === 1 ? "Field" : "Fields"} ${bad.map((b) => `"${b}"`).join(", ")} cannot be written on ${table}`,
      422,
      bad.reduce((a, b) => ({ ...a, [b]: ["not a writable field"] }), {}),
    );
  }
}

/** INSERT one row from a plain object → RETURNING *. An empty object inserts a
 *  fully-defaulted row (`DEFAULT VALUES`) rather than emitting the invalid
 *  `() VALUES ()` — lets modules whose columns are all defaulted (e.g. an
 *  outbound order created in status CREATED) be opened with an empty body. */
/**
 * Encode the jsonb columns of a patch before it is bound as query parameters.
 *
 * WHY THIS HAS TO BE EXPLICIT. node-postgres serialises a JS object to JSON,
 * but a JS ARRAY becomes a POSTGRES ARRAY LITERAL — `{"a","b"}` — which is not
 * JSON. Bound to a jsonb column that raises 22P02, which the error handler
 * turns into `400 INVALID_VALUE`, "One of the values is in the wrong format":
 * no column named, no field named. It shipped twice, in
 * `service_type_web_profile.highlights_*` and `service_type_field.options_json`,
 * and in both cases it made a whole screen unsaveable while looking like a
 * mysterious rejection of the user's text.
 *
 * `insertOne`/`updateOne` cannot infer this: they do not know the schema, and
 * `uuid[]` columns need the raw array that jsonb must not get. So the caller,
 * which does know its own table, names the jsonb columns here.
 *
 * ALWAYS stringifies rather than guessing whether a string is already JSON.
 * The values arriving here are logical values off a validated request body —
 * the string "FCL" is the JSON document `"FCL"`, and passing it through raw is
 * a 22P02 of its own. `null`/`undefined` become SQL NULL; a NOT NULL column
 * whose empty state is `[]` or `{}` must substitute that before calling.
 *
 * @param {object} data
 * @param {Iterable<string>} columns jsonb column names on this table
 */
function jsonbFields(data, columns) {
  const out = { ...data };
  for (const col of columns) {
    if (!Object.prototype.hasOwnProperty.call(out, col)) continue;
    const v = out[col];
    out[col] = v === null || v === undefined ? null : JSON.stringify(v);
  }
  return out;
}

async function insertOne(client, table, data, returning = "*", allow = null) {
  const keys = Object.keys(data);
  if (keys.length === 0) {
    const { rows } = await client.query(`INSERT INTO ${table} DEFAULT VALUES RETURNING ${returning}`);
    return rows[0];
  }
  assertWritable(keys, allow, table);
  const cols = keys.map((k) => ident(k)).join(", ");
  const params = keys.map((_, i) => `$${i + 1}`).join(", ");
  const { rows } = await client.query(
    `INSERT INTO ${table} (${cols}) VALUES (${params}) RETURNING ${returning}`,
    keys.map((k) => data[k]),
  );
  return rows[0];
}

/**
 * UPDATE one row by pk from a patch object → RETURNING * (or null if absent).
 *
 * `opts.touch` names a timestamp column to set to `now()` in the same
 * statement. It exists because 46 module repos hand-rolled this builder for the
 * sole purpose of appending `, updated_at = now()`, and in doing so bypassed
 * every protection in this file (PERF S19 / S20 — see the note on `ident`).
 * The column is validated like any other identifier and is deliberately NOT
 * subject to the allow-list: it is code-provided, never body-provided.
 */
async function updateOne(client, table, pk, id, patch, returning = "*", allow = null, opts = {}) {
  const keys = Object.keys(patch);
  if (keys.length === 0 && !opts.touch) return getById(client, table, pk, id);
  assertWritable(keys, allow, table);
  const set = keys.map((k, i) => `${ident(k)} = $${i + 2}`);
  if (opts.touch) set.push(`${ident(opts.touch)} = now()`);
  const { rows } = await client.query(
    `UPDATE ${table} SET ${set.join(", ")} WHERE ${ident(pk)} = $1 RETURNING ${returning}`,
    [id, ...keys.map((k) => patch[k])],
  );
  return rows[0] || null;
}

/**
 * `pk` is validated and quoted here too.
 *
 * It was the one identifier in this file still interpolated raw. Every current
 * caller passes a literal from a module's `cfg`, so there is no live path from
 * a request to it — but that is exactly the argument the header of this file
 * used to make about the column list, and PERF S20's point is that the helper
 * should not depend on every caller being careful. One unvalidated identifier
 * in a shared helper is one forgotten whitelist away from being the live one.
 */
async function getById(client, table, pk, id, cols = "*") {
  const { rows } = await client.query(
    `SELECT ${cols} FROM ${table} WHERE ${ident(pk)} = $1`,
    [id],
  );
  return rows[0] || null;
}

/** Clamp pagination params. */
function page(q = {}) {
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
  const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
  return { limit, offset };
}

/**
 * The `COUNT(*) OVER()` column a paged list SELECT adds to report how many rows
 * match the filter BEFORE `LIMIT` truncates them.
 *
 * Why this exists: `page()` above silently clamps every list to 50 rows. A
 * caller that renders the result and filters it in the browser is therefore
 * filtering a truncated set — the Finance hub showed "No invoices match" for
 * invoices that exist, because the match sat at row 80 of 300. Returning the
 * true total alongside the page is what lets a client page through instead of
 * quietly showing a prefix of the data.
 *
 * A window function keeps this to ONE round trip and one WHERE clause. A
 * separate `SELECT COUNT(*)` would duplicate the filter, and the two copies
 * would drift.
 */
const TOTAL_COL = "COUNT(*) OVER() AS _total";

/** What the figures above a list ride on, beside {@link TOTAL_COL}. */
const FIGURE = "_figure_";

/**
 * The figures a screen shows ABOVE its list ("4 drafts", "12 000 000 billed"),
 * as window columns to add after {@link TOTAL_COL}.
 *
 * They were added up in the browser from the rows it held, which are one page:
 * a tenant with 300 invoices read "Billed" as the sum of the newest 50. Counted
 * here they cover every row the filter matches, in the same query and under the
 * same WHERE, so they cannot drift from the list below them.
 *
 * @example
 * const FIGURES = { drafts: "COUNT(*) FILTER (WHERE i.status = 'DRAFT')" };
 * `SELECT i.*, ${TOTAL_COL}${figureCols(FIGURES)} FROM invoice i … LIMIT $1 OFFSET $2`
 *
 * Each is ONE bare aggregate, FILTER allowed: ` OVER()` goes on the end of it,
 * so `COALESCE(SUM(x), 0)` or `MAX(x) - MIN(x)` would not be SQL. None matching
 * reads as 0 without a COALESCE, and a difference is two figures.
 *
 * @param {Record<string, string>} figures name -> SQL aggregate, code-provided
 */
function figureCols(figures) {
  return Object.entries(figures || {})
    .map(([name, sql]) => `, ${sql} OVER() AS ${ident(FIGURE + name)}`)
    .join("");
}

/**
 * Split the window-function total off a paged result set, and the figures of
 * {@link figureCols} when the query counted some. The shipment a paper keeps
 * for its own page (0661) goes with it: no list shows it, and it is longer than
 * everything else on the row.
 *
 * @param {Array<object>} rows rows from a SELECT that included {@link TOTAL_COL}
 * @param {Record<string, string>|null} [figures] what figureCols was given
 * @returns {{rows: Array<object>, total: number, figures?: Record<string, number>}}
 */
function splitTotal(rows, figures = null) {
  const all = rows || [];
  // No rows means no window-function output to read; the total is genuinely 0.
  const first = all[0] || {};
  const extra = new Set(["_total", "shipment_details_snapshot"]);
  if (figures) Object.keys(figures).forEach((name) => extra.add(FIGURE + name));
  const out = {
    rows: all.map((r) => Object.fromEntries(Object.entries(r).filter(([col]) => !extra.has(col)))),
    total: Number(first._total) || 0,
  };
  if (figures) {
    out.figures = Object.fromEntries(
      Object.keys(figures).map((name) => [name, Number(first[FIGURE + name]) || 0]),
    );
  }
  return out;
}

/** What a list knows beyond its rows: how many match, which page this is, the figures above it. */
function carry(rows, { total, page: at, figures }) {
  const hidden = { _total: total, _page: at, _figures: figures };
  for (const [key, value] of Object.entries(hidden)) {
    Object.defineProperty(rows, key, { value, enumerable: false, configurable: true });
  }
  return rows;
}

/**
 * One page of a list, answered as the plain ARRAY its other readers expect (a
 * service that maps it, the AI's list tools, a report), with the total on
 * properties JSON, spread and Object.keys do not see. `sendList`
 * (shared/http/paged) puts them in `meta`.
 *
 * @param {Array<object>} rows rows from a SELECT that included {@link TOTAL_COL}
 * @param {{limit: number, offset: number}} at the page asked for
 * @param {Record<string, string>|null} [figures] what figureCols was given
 */
function listed(rows, at, figures = null) {
  const split = splitTotal(rows, figures);
  return carry(split.rows, { total: split.total, page: { limit: at.limit, offset: at.offset }, figures: split.figures });
}

/**
 * The same page once its rows were worked on: `.map` answers a new array, which
 * knows no total. `more` is what SQL could not count above it, an amount in
 * francs at each document's own rate for one.
 */
const sameList = (from, rows, more = null) =>
  carry(rows, { total: from._total, page: from._page, figures: more ? { ...from._figures, ...more } : from._figures });

/**
 * `?focus=<id>`: the record a link points at goes FIRST, whatever its age, so
 * the page that opens always holds it. Compared as text, because the id comes
 * from the address bar and one that is not a uuid must find nothing, not fail.
 *
 * @returns {string} the start of the ORDER BY, or "" when nothing is asked for
 */
function focusFirst(q, params, column) {
  if (!q || !q.focus) return "";
  params.push(String(q.focus));
  return `(${column}::text = $${params.length}) DESC, `;
}

/**
 * `?sort=due_on`, or `?sort=-due_on` for the latest first (the JSON:API way of
 * saying it), as the ORDER BY it stands for (API F-29).
 *
 * Sorting was not exposed anywhere: order was fixed at config time, so every
 * consumer wanting a different order had to fetch and sort client-side, and by
 * F-26/F-27 that meant sorting a truncated 50-row window, i.e. sorting the
 * wrong rows.
 *
 * `sortable` is the allow-list, code-provided: column names, or a name for the
 * request and the SQL it stands for. Anything else is refused, not ignored: an
 * ORDER BY built from what a request says is precisely the injection this
 * codebase spent SEC H3 closing. A record without the date goes last, whichever
 * way the reader sorts.
 *
 * @param {string[]|Record<string, string>} sortable
 * @param {string} fallback the order when the request asks for none
 */
function resolveSort(sortable, q, fallback) {
  if (!q || q.sort === undefined || q.sort === "") return fallback;
  const raw = String(q.sort);
  const name = raw.replace(/^-/, "");
  const allowed = Array.isArray(sortable) ? Object.fromEntries(sortable.map((col) => [col, ident(col)])) : sortable || {};
  if (!Object.prototype.hasOwnProperty.call(allowed, name)) {
    const names = Object.keys(allowed);
    throw new AppError(
      "INVALID_SORT",
      names.length
        ? `Cannot sort by "${name}". Sortable fields: ${names.join(", ")}.`
        : `Sorting is not available on this resource.`,
      422,
      { sort: [`unsupported sort field "${name}"`] },
    );
  }
  return `${allowed[name]} ${raw === name ? "ASC" : "DESC"} NULLS LAST`;
}

/**
 * Run a list query that must return EVERY matching row, with a ceiling that
 * fails loudly instead of truncating quietly.
 *
 * API F-27. Seventeen list endpoints built their query with no LIMIT at all and
 * returned the whole table; `GET /api/tenant/sessions` returned every session
 * row the tenant had ever had.
 *
 * The obvious fix — apply the default limit of 50 — is wrong for several of
 * them, and dangerously so. `permission.listAll` EXISTS BECAUSE the paginated
 * version truncated: the grant matrix has more rows than the default seed
 * writes, so an editor loading through the paged endpoint could not see most
 * grants and overwrote them blind. Capping that endpoint would reintroduce
 * exactly the bug it was written to fix.
 *
 * So the rule here is: never silently truncate. Ask for `ceiling + 1` rows. If
 * that many come back, the caller's assumption that the set is small has been
 * violated, and the honest response is an error naming the endpoint — not a
 * prefix of the data presented as the whole. A loud 500 gets fixed; a silent
 * truncation on a permissions matrix corrupts the matrix.
 *
 * RETURNS `{ rows }`, deliberately — the same shape as `client.query`. Every
 * call site is a drop-in replacement for a `client.query` that was already
 * written as `const { rows } = await …`, and a helper that returned a bare
 * array would silently destructure to `undefined` at each one.
 *
 * @param {{query: Function}} client
 * @param {string} sql   without LIMIT — one is appended
 * @param {Array}  params
 * @param {{label: string, ceiling?: number}} opts
 * @returns {Promise<{rows: Array<object>}>}
 */
async function listComplete(client, sql, params = [], opts = {}) {
  const ceiling = opts.ceiling || 5000;
  const { rows } = await client.query(`${sql} LIMIT ${ceiling + 1}`, params);
  if (rows.length > ceiling) {
    throw new AppError(
      "RESULT_SET_TOO_LARGE",
      `${opts.label || "This list"} returned more than ${ceiling} rows. ` +
        "This endpoint is designed to return a complete set and cannot page; " +
        "returning a truncated one would silently corrupt whatever consumes it.",
      500,
    );
  }
  return { rows };
}

/**
 * Add a line to a document, after the ones it has. `line_no` keeps the order the
 * lines were entered in, which a random key does not (15860). Read them back
 * `ORDER BY line_no NULLS FIRST, <key>`: a line from before has none, and keeps
 * the place it was shown in, ahead of any added since.
 *
 * @param {string} parent  the column that says which document it belongs to
 */
async function appendLine(client, table, parent, data) {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(line_no), 0) + 1 AS line_no FROM ${table} WHERE ${ident(parent)} = $1`, [data[parent]]);
  return insertOne(client, table, { ...data, line_no: rows[0] ? rows[0].line_no : 1 });
}

/** What somebody typed in a search box, for ILIKE: found anywhere in the text, `%` and `_` read as the letters they are. */
const likeText = (typed) => `%${String(typed).trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

module.exports = {
  likeText,
  jsonbFields,
  insertOne, appendLine, updateOne, getById, page, listComplete,
  TOTAL_COL, figureCols, splitTotal, listed, sameList, focusFirst, resolveSort,
  ident, assertWritable, IDENT_RE,
};
