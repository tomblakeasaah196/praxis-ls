/**
 * Running one of the catalogue's reads for the assistant: all of it, as this
 * person may see it.
 *
 * TWO THINGS THE OLD PATH DID NOT DO.
 *
 * 1. READ THE WHOLE LIST. List services page at 50 rows by default and 200 at
 *    most (`query-helpers.page`). The assistant asked once, got the first 50,
 *    and answered "how many" from that. A `list_*` read is now paged through
 *    here, 200 at a time, until the service runs out or the dataset ceiling
 *    (`datasets.MAX_ROWS`) is reached, and the dataset says which.
 *    Guarded against a service that ignores `offset` (the same first row comes
 *    back): paging stops rather than counting the same people twice.
 *
 * 2. APPLY THE FIELD MASKS. Salary, bank details, the personal block, dossier
 *    margins, supplier cost rates and account codes are masked per role
 *    (`field_visibility`, PRD §7.3). The screens apply the mask in their
 *    controllers (`maskForUserVia`), but the assistant calls SERVICES, so a
 *    person masked on salary could read every salary by asking Praxis AI. Every
 *    read result now passes through the same `maskData` before anything else
 *    sees it, and the mask is resolved from the LIVE identity schema (where
 *    `field_visibility` lives) even in TEST, exactly as `maskForUserVia` does.
 *    The CEO is unrestricted, as on every screen.
 */
"use strict";

const { maskData, maskedPropsFor } = require("../../shared/rbac/field-mask");
const { rowsOf, MAX_ROWS, PAGE_SIZE, FULL_PAGES } = require("./datasets");

/** Page lengths that mean "there may be more": a service's own clamp lands on one of these. */
const ROUND_PAGES = new Set([20, 25, 50, 100, 200, 250, 500, 1000]);
/** Wall-clock budget for paging one read. A slow list stops and says it is partial. */
const PAGING_BUDGET_MS = 12_000;

/** Is `actionKey` a list read that may be paged? */
const isPageable = (actionKey, payload) =>
  /^(list|search)_/.test(String(actionKey || "")) &&
  !(payload && (payload.limit !== undefined || payload.offset !== undefined || payload.page !== undefined));

const dataOf = (out) => (out && out.data !== undefined ? out.data : out);
/**
 * What was said to the read and never looked at (action-registrar.readAdapter).
 * Of no account when no row came back: a list with nothing in it has nothing for
 * the client named either.
 */
const ignoredBy = (out, r) => (out && out.unused && !(r && !r.rows.length) ? { unused: out.unused, takes: out.takes || [] } : {});

/**
 * The masked-field keys for this person, resolved on the live identity schema.
 * `onLedger` is governance's "run on live" helper; it is passed in to keep this
 * file free of a dependency on the governance module.
 */
async function maskedKeysFor(client, user, onLive) {
  if (!user || user.is_ceo || !user.user_id) return [];
  const identity = require("../../shared/cache/identity-cache");
  return onLive(client, (live) => identity.getMaskedFieldKeys(live, user.user_id));
}

/**
 * Run one read executor and return `{ data, complete, total }`, masked, with
 * `unused` and `takes` when it was told something it does not take.
 *
 * `fn` is the registry executor (`({ client, user, payload }) => { data }`).
 */
async function runRead({ fn, client, user, payload = {}, actionKey, maskedKeys = [], maxRows = MAX_ROWS, budgetMs = PAGING_BUDGET_MS }) {
  const mask = (d) => maskData(d, maskedKeys);
  if (!isPageable(actionKey, payload)) {
    const out = await fn({ client, user, payload });
    const data = dataOf(out);
    const r = rowsOf(data);
    const total = r ? totalOf(r) : null;
    return { data: mask(data), complete: !r || isWhole(r.rows.length, total, payload), total, ...ignoredBy(out, r) };
  }

  const out = await fn({ client, user, payload: { ...payload, limit: PAGE_SIZE, offset: 0 } });
  const first = dataOf(out);
  const r = rowsOf(first);
  if (!r) return { data: mask(first), complete: true, total: null, ...ignoredBy(out, r) };
  const rows = r.rows.slice();
  const pageLen = rows.length;
  let complete = true;
  if (pageLen > 0 && ROUND_PAGES.has(pageLen)) {
    const started = Date.now();
    const firstKey = JSON.stringify(rows[0]);
    for (;;) {
      if (rows.length >= maxRows) { complete = false; break; }
      if (Date.now() - started > budgetMs) { complete = false; break; }
      const next = rowsOf(dataOf(await fn({ client, user, payload: { ...payload, limit: PAGE_SIZE, offset: rows.length } })));
      if (!next || !next.rows.length) break;
      // A service that ignores `offset` hands back the first page again.
      if (JSON.stringify(next.rows[0]) === firstKey) { complete = pageLen < PAGE_SIZE; break; }
      rows.push(...next.rows);
      if (next.rows.length < pageLen) break;
    }
  }
  const kept = rows.slice(0, maxRows);
  const total = totalOf({ rows, total: r.total });
  return { data: mask(kept), complete: complete && kept.length === rows.length, total, ...ignoredBy(out, r) };
}

/**
 * Is that all of them? A read that is not paged stops at the page its service
 * cuts, or at the few the model asked for. Said, so "how many" is not answered
 * with the length of a page.
 */
function isWhole(n, total, payload) {
  if (total !== null) return n >= total;
  const asked = Number(payload && payload.limit);
  return !FULL_PAGES.has(n) && !(asked > 0 && n >= asked);
}

/** The true total a list reported (a `_total` window column or a wrapper count), or null. */
function totalOf({ rows, total }) {
  if (Number.isFinite(total)) return total;
  const t = rows && rows[0] && rows[0]._total;
  return t !== undefined && t !== null && Number.isFinite(Number(t)) ? Number(t) : null;
}

/** Response property names hidden from this person, for the dataset digest. */
const hiddenPropsFor = (maskedKeys) => [...maskedPropsFor(maskedKeys)];

module.exports = { runRead, maskedKeysFor, hiddenPropsFor, isPageable, PAGING_BUDGET_MS };
