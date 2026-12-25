/**
 * ⌘K's record search — one term, every module that answers for it, and only
 * what this person may open (tenant review, meeting 6, PR 4 — G5).
 *
 * ── WHO MAY SEE WHAT ────────────────────────────────────────────────────────
 *
 * `allowedModules` asks the SAME question `requirePermission(module, "view")`
 * asks, through the same cached grant read (identity-cache `getGrants`, the
 * `can_read` column), for every provider's module — before any provider runs.
 * A provider whose module the person cannot view is never queried, so its
 * rows cannot leak through a count, a timing or an error. The CEO bypass is
 * rbac.js's, and only that.
 *
 * ── LIVE / TEST ─────────────────────────────────────────────────────────────
 *
 * Providers run on the request's tenant connection (`req.tenantDb`), which is
 * already pinned to the LIVE or the sandbox schema by tenant-context. A TEST
 * search reads TEST rows and nothing else; there is no environment argument to
 * get wrong.
 *
 * ── BOUNDED ─────────────────────────────────────────────────────────────────
 *
 * Every group is LIMITed (default 5, at most 10), the whole search runs under
 * a 2-second statement timeout, and each provider sits in its own SAVEPOINT: a
 * provider that fails (a column renamed under it, pg_trgm absent) costs its
 * own group, never the others — the palette still answers. The route is rate
 * limited per user (search.routes.js).
 *
 * ── AND BOUNDED AS A WHOLE (fault 4e7beff5, 16/12/2026) ─────────────────────
 *
 * "q=people" held a connection of SmartLS for over 2 minutes. The 2-second
 * limit above is per STATEMENT, and a search is dozens of them: the grant of
 * every module, each restricting provider's reader check, then one or two
 * queries per provider. On a database slow enough for each to run near its
 * limit, that adds up to minutes, and the reader checks had no limit at all.
 * So the whole request now has one budget, SEARCH_BUDGET_MS from its start
 * (`deadlineFrom`): each statement may take only what is left of it, and
 * nothing new starts once it is spent. The search then answers with what it
 * has found and `partial: true`, and the palette says some records may be
 * missing (owner's decision 16/12/2026). Written to the server log, not filed
 * as a fault: a held connection is still filed by tenant-context.
 */
"use strict";

const { search: shared } = require("@praxis/shared");
const { atomically } = require("../../shared/db/tx");
const identityCache = require("../../shared/cache/identity-cache");
const { logger } = require("../../config/logger");
const registry = require("./registry");
const featureModules = require("../../shared/http/feature-modules");

const DEFAULT_LIMIT = 5;
/** The whole search, grants and providers together (fault 4e7beff5). */
const SEARCH_BUDGET_MS = 5_000;
/** The most any one statement may take, as before. */
const STATEMENT_MS = 2_000;

/** When a search that starts now must be finished. */
function deadlineFrom(now = Date.now(), budget = SEARCH_BUDGET_MS) {
  return now + budget;
}

/** Thrown, and caught by the controller, when the budget runs out before any provider ran. */
class SearchOutOfTime extends Error {
  constructor() {
    super("search ran out of time");
    this.name = "SearchOutOfTime";
  }
}

function msLeft(deadline) {
  return deadline === null || deadline === undefined ? Infinity : deadline - Date.now();
}

function checkTime(deadline) {
  if (msLeft(deadline) <= 0) throw new SearchOutOfTime();
}

/** Postgres cancelled the statement at statement_timeout. */
function isCancelled(err) {
  return Boolean(err && err.code === "57014");
}

/**
 * Run the identity half (grants, reader checks) with each statement held to
 * what is left of the budget, in a transaction of its own so the limit ends
 * with it. A cancelled statement, or a budget spent between statements, is
 * SearchOutOfTime.
 */
async function withinBudget(client, deadline, fn) {
  checkTime(deadline);
  try {
    return await atomically(client, async () => {
      const ms = Math.max(1, Math.floor(msLeft(deadline)));
      await client.query("SELECT set_config('statement_timeout', $1, true)", [String(ms)]);
      return fn();
    });
  } catch (err) {
    if (isCancelled(err)) throw new SearchOutOfTime();
    throw err;
  }
}

/**
 * Which of these modules the person may view — rbac.js's answer, per module —
 * less any module switched off for the company (decision D3), which nobody
 * searches, the CEO included: its routes refuse everyone.
 */
async function allowedModules(identityClient, user, modules, { deadline = null } = {}) {
  if (!user) return new Set();
  const off = new Set(await featureModules.offModuleKeys(identityClient));
  const wanted = [...new Set(modules)].filter((m) => !off.has(String(m).toUpperCase()));
  if (user.is_ceo === true) return new Set(wanted);
  const out = new Set();
  for (const module of wanted) {
    checkTime(deadline);
    const grants = await identityCache.getGrants(identityClient, { role_ids: user.role_ids, module });
    if (grants.some((g) => g.can_read === true)) out.add(module);
  }
  return out;
}

/**
 * "facture 0042", "0042 facture", "client acme": a synonym-list word at either
 * end of the term that names a record type narrows the search to that type
 * and searches the rest. A term that is ONLY a type word ("factures") is not a
 * hint — it is a search for the page, which the palette answers itself.
 */
function typeHint(term, known) {
  const words = term.split(/\s+/);
  if (words.length < 2) return null;
  const tryEnd = (head, rest) => {
    const key = shared.conceptOf(head);
    if (!key || !known.has(key)) return null;
    const remainder = rest.join(" ").trim();
    return remainder.length >= 2 ? { type: key, term: remainder } : null;
  };
  // Two-word phrases first ("bon de commande 12" is three words of hint).
  for (let n = Math.min(4, words.length - 1); n >= 1; n -= 1) {
    const front = tryEnd(words.slice(0, n).join(" "), words.slice(n));
    if (front) return front;
    const back = tryEnd(words.slice(-n).join(" "), words.slice(0, -n));
    if (back) return back;
  }
  return null;
}

/** Is pg_trgm usable on this connection's search_path? Decides the typo pass. */
async function trigramReady(c) {
  const { rows } = await c.query(
    `SELECT EXISTS (
       SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
        WHERE e.extname = 'pg_trgm' AND n.nspname = ANY (current_schemas(true))
     ) AS ok`,
  );
  return rows[0] ? rows[0].ok === true : false;
}

/**
 * @param c          the request's tenant connection (LIVE or TEST, pinned)
 * @param q          the term, as typed
 * @param types      record types asked for (null = all)
 * @param limit      rows per group
 * @param allowed    Set of module keys this person may view (allowedModules)
 * @param contexts   per type, what a restricting provider's `prepare` returned
 *                   for this person (contextsFor); a missing one answers nothing
 */
async function search(c, { q, types = null, limit = DEFAULT_LIMIT, allowed, contexts = {}, deadline = null }) {
  let term = String(q || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const all = registry.providers();
  const known = new Set(all.map((p) => p.type));
  let wanted = types && types.length ? new Set(types) : null;

  const hint = !wanted ? typeHint(term, known) : null;
  if (hint) {
    wanted = new Set([hint.type]);
    term = hint.term;
  }
  const out = { q: term, hint: hint ? hint.type : null, groups: [] };
  if (term.length < 2) return out;

  // A self-gated provider (module: null) runs only with what its gate
  // returned for this person; no answer is nothing, never everything.
  const run = all.filter(
    (p) => (p.module ? allowed.has(p.module) : Boolean(contexts[p.type])) && (!wanted || wanted.has(p.type)),
  );
  if (!run.length) return out;

  const folded = shared.fold(term);
  const max = Math.min(Math.max(Number(limit) || DEFAULT_LIMIT, 1), 10);
  if (msLeft(deadline) <= 0) return stopped(out, run.length);

  let statementMs = Math.min(STATEMENT_MS, Math.floor(msLeft(deadline)));
  let skipped = 0;
  await atomically(c, async () => {
    // Transaction-local: the timeout and the typo threshold end with this search.
    // 0.25, not more: two letters swapped leave a word few trigrams ("maresk"
    // for Maersk scores 0.29). What it lets in too widely, the provider's
    // `isSlip` refuses.
    await c.query(
      // JIT off: a search is a handful of short queries, and compiling one
      // the planner prices high (the documents' record names) costs more than
      // running it.
      "SELECT set_config('statement_timeout', $1, true), set_config('pg_trgm.word_similarity_threshold', '0.25', true), set_config('jit', 'off', true)",
      [String(statementMs)],
    );
    // Inside the limits, so a stalled database cannot hold this one either.
    const fuzzy = await trigramReady(c);
    for (let i = 0; i < run.length; i += 1) {
      const p = run[i];
      const left = Math.floor(msLeft(deadline));
      if (left <= 0) {
        skipped = run.length - i;
        break;
      }
      // Near the end of the budget, a statement gets only what is left.
      if (left < statementMs) {
        statementMs = left;
        await c.query("SELECT set_config('statement_timeout', $1, true)", [String(statementMs)]);
      }
      await c.query("SAVEPOINT praxis_search");
      try {
        const items = await p.search(c, { term, folded, limit: max, fuzzy, context: contexts[p.type] });
        await c.query("RELEASE SAVEPOINT praxis_search");
        if (items.length) out.groups.push({ type: p.type, module: p.module, label: p.label, route: p.route, items });
      } catch (err) {
        await c.query("ROLLBACK TO SAVEPOINT praxis_search");
        if (isCancelled(err) && msLeft(deadline) <= 0) {
          skipped = run.length - i;
          break;
        }
        // taxonomy: degraded-optional — one module's search failing costs its
        // own group; the palette still answers from every other module.
        logger.warn({ err, type: p.type }, "search provider failed");
      }
    }
  });
  return skipped ? stopped(out, skipped) : out;
}

/** The answer of a search the budget stopped: what it found, marked partial. */
function stopped(out, skipped) {
  logger.warn({ q: out.q, skipped, budget_ms: SEARCH_BUDGET_MS }, "search stopped at its time budget; answered with what it had");
  return { ...out, partial: true };
}

/**
 * What each restricting provider this person may search lets them reach, on
 * the identity connection (grants are identity data). Providers without
 * `prepare` need nothing: their module's `view` grant is the whole rule. A
 * self-gated provider's `gate` is its whole rule, and is asked here too.
 */
async function contextsFor(identityClient, user, allowed, { deadline = null } = {}) {
  const out = {};
  for (const p of registry.providers()) {
    if (p.gate || (p.prepare && allowed.has(p.module))) checkTime(deadline);
    if (p.gate) out[p.type] = user ? await p.gate(identityClient, user) : null;
    else if (p.prepare && allowed.has(p.module)) out[p.type] = await p.prepare(identityClient, user);
  }
  return out;
}

module.exports = {
  search,
  allowedModules,
  contextsFor,
  typeHint,
  trigramReady,
  withinBudget,
  deadlineFrom,
  stopped,
  SearchOutOfTime,
  DEFAULT_LIMIT,
  SEARCH_BUDGET_MS,
};
