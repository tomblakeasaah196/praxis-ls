/**
 * A search provider — how one module answers ⌘K (tenant review, meeting 6,
 * PR 4 — G5).
 *
 * ── DECLARED NEXT TO THE MODULE ─────────────────────────────────────────────
 *
 * A module that has records people look up by number or by name ships a
 * `<module>.search.js` beside its `<module>.ai.js`, exporting one provider (or
 * an array of them) built with `recordProvider` below. `registry.js` discovers
 * them the way the AI action registrar discovers manifests: a module that is
 * not declared is invisible to search. `scripts/check-search-registry.js`
 * fails the build on a module with records and neither a provider nor a
 * written `// search:none <reason>` in its controller.
 *
 * ── WHAT A PROVIDER MAY NOT DO ──────────────────────────────────────────────
 *
 *   · decide who may see it. The search service checks the provider's
 *     `module` with the same `view` grant `requirePermission` checks, BEFORE
 *     the query runs, and a provider without a module key is refused at load;
 *   · choose the environment. It is handed the request's connection, which is
 *     already pinned to LIVE or TEST (`req.tenantDb`), so a TEST search reads
 *     the sandbox schema and nothing else;
 *   · return unbounded rows. `limit` is the service's, and it is applied here.
 *
 * ── HOW IT MATCHES ──────────────────────────────────────────────────────────
 *
 * Every column is compared FOLDED (`search_fold`, 14382: lower-case, no
 * accents) — as a prefix (ranked first), as a substring, and, for a term of
 * four letters or more where pg_trgm is installed, by trigram WORD similarity,
 * which tolerates a one-letter typo ("Ngeuma" finds "Nguema"). The 14382
 * indexes are on exactly these expressions.
 *
 * Trigrams only gather the candidates. They also like any word that BEGINS the
 * same way: "congé" shares half its trigrams with "Container", so a search for
 * leave listed every container charge and pushed the help below the fold. So
 * a row found by likeness alone is kept only when a word of it is a real slip
 * away (`isSlip`), counted in letters by the rule the port search already uses.
 */
"use strict";

const { placeSearch } = require("@praxis/shared");

/** `%` and `_` typed by a person are letters, not wildcards. */
const escapeLike = (s) => String(s).replace(/[\\%_]/g, (m) => `\\${m}`);

const wordsOf = (s) => String(s || "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Is this text what was typed, but for a slip? At least half of the typed words
 * must be a slip or less from a word of it: one letter in a word of four to
 * six, two in a longer one. A word under four letters is too short to tell. A
 * plain number is never forgiven: 0009 is not a misspelt 0002, it is another
 * record.
 *
 * @param {string} typed  the term, folded
 * @param {string} text   the columns the row was matched on, folded
 */
function isSlip(typed, text) {
  const asked = wordsOf(typed).filter((w) => w.length >= 4);
  if (!asked.length) return false;
  const held = wordsOf(text);
  const met = asked.filter((w) => held.includes(w) || (!/^\d+$/.test(w) && placeSearch.nearest(w, held) < Infinity));
  return met.length * 2 >= asked.length;
}

/** Rows read for each one shown when typos are allowed: most are then refused. */
const TYPO_READ_AHEAD = 12;

/**
 * @param {object} spec
 * @param {string} spec.type          record type key ("client", "quotation", …)
 * @param {string} spec.module        the MOD-xx whose `view` grant gates it
 * @param {{en: string, fr: string}} spec.label   the group heading
 * @param {string} spec.route         the screen a result opens on (registry route)
 * @param {string} spec.from          FROM clause, aliased
 * @param {string[]} spec.columns     the text columns matched (aliased)
 * @param {string} spec.select        the SELECT list: yields id, ref, title, and
 *                                    optionally title_fr, sub, status, amount,
 *                                    currency, date
 * @param {string} [spec.where]       an extra condition (soft-deleted, merged…)
 * @param {string} [spec.order]       a tie-break after the match rank
 * @param {(row: object) => string} spec.url   where the result opens
 * @param {(identityClient, user) => Promise<object>} [spec.prepare]
 *        what this reader may reach, worked out once per search on the
 *        identity connection (grants live there), for a module whose rows are
 *        not all open to everyone holding its `view` grant
 * @param {(context: object, params: any[]) => string} [spec.restrict]
 *        the condition `prepare`'s answer puts on the rows; it binds its own
 *        values onto `params`. A provider that restricts and is given no
 *        context answers nothing: it fails closed, never open.
 */
function recordProvider(spec) {
  for (const k of ["type", "module", "label", "route", "from", "columns", "select", "url"]) {
    if (!spec[k]) throw new Error(`search provider ${spec.type || "?"}: ${k} is required`);
  }
  if (!/^MOD-/.test(spec.module)) throw new Error(`search provider ${spec.type}: module must be a MOD-xx key`);
  if (!!spec.prepare !== !!spec.restrict) throw new Error(`search provider ${spec.type}: prepare and restrict go together`);

  const folded = spec.columns.map((col) => `search_fold(${col}::text)`);

  async function search(c, { folded: q, limit, fuzzy, context }) {
    if (spec.restrict && !context) return [];
    const like = `%${escapeLike(q)}%`;
    const prefix = `${escapeLike(q)}%`;
    const fuzzyOn = fuzzy && q.length >= 4;
    const matches = folded.map((f) => `${f} LIKE $1`);
    if (fuzzyOn) matches.push(...folded.map((f) => `$3 <% ${f}`));
    const rank = folded
      .map((f) => `CASE WHEN ${f} LIKE $2 THEN 3 WHEN ${f} LIKE $1 THEN 2 ELSE 0 END`)
      .concat(fuzzyOn ? folded.map((f) => `word_similarity($3, ${f})`) : []);
    const params = [like, prefix, q, limit];
    // Without the typo match the term ($3) is sent but read nowhere, and
    // PostgreSQL refuses a parameter whose type it cannot tell: every group
    // then failed on a short term. Naming its type keeps the query valid.
    const where = [fuzzyOn ? null : "$3::text IS NOT NULL", spec.where, spec.restrict ? spec.restrict(context, params) : null].filter(Boolean);
    const sql = `
      SELECT ${spec.select}, GREATEST(${rank.join(", ")}) AS search_rank${fuzzyOn ? `, concat_ws(' ', ${folded.join(", ")}) AS search_words` : ""}
        FROM ${spec.from}
       WHERE (${matches.join(" OR ")})${where.map((w) => ` AND (${w})`).join("")}
       ORDER BY search_rank DESC${spec.order ? `, ${spec.order}` : ""}
       LIMIT $4${fuzzyOn ? ` * ${TYPO_READ_AHEAD}` : ""}`;
    const { rows: read } = await c.query(sql, params);
    // 2 and 3 are the term as typed; below that, likeness alone.
    const rows = fuzzyOn ? read.filter((r) => !(Number(r.search_rank) < 2) || isSlip(q, r.search_words)).slice(0, limit) : read;
    return rows.map(itemOf);
  }

  // Amounts, dates and statuses travel as data, not as words: the palette
  // formats them in the reader's language (lib/format.ts, day-first).
  const itemOf = (r) => ({
    id: String(r.id),
    type: spec.type,
    ref: r.ref || null,
    title: r.title || r.ref || null,
    title_fr: r.title_fr || null,
    sub: r.sub || null,
    status: r.status || null,
    amount: r.amount === null || r.amount === undefined ? null : Number(r.amount),
    currency: r.currency || null,
    date: r.date || null,
    url: spec.url(r),
  });

  /**
   * One record by its id, exactly as the search gives it, or null when it is
   * gone or the search would no longer offer it: a record shared in a chat
   * (smartcomm.erp.service.js). Not for a provider that restricts its rows to
   * what each reader may reach: there is no reader here to ask about.
   */
  async function one(c, id) {
    if (spec.restrict) throw new Error(`search provider ${spec.type}: its rows are not all open to its module's readers`);
    const { rows } = await c.query(
      `SELECT * FROM (SELECT ${spec.select} FROM ${spec.from}${spec.where ? ` WHERE ${spec.where}` : ""}) found WHERE found.id = $1`,
      [id],
    );
    return rows[0] ? itemOf(rows[0]) : null;
  }

  return {
    type: spec.type,
    module: spec.module,
    label: spec.label,
    route: spec.route,
    search,
    one,
    url: spec.url,
    prepare: spec.prepare || null,
    // For tests and the gate: what it reads.
    columns: spec.columns,
  };
}

module.exports = { recordProvider, escapeLike, isSlip };
