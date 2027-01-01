/**
 * Currency & live FX (MOD-08, feature finance.fx). Two halves:
 *   - the CURRENCY MASTER — add from the ISO-4217 catalogue, edit, activate /
 *     deactivate, set the base, delete (FK-safe), and the per-currency 360; and
 *   - FX RESOLUTION — the rate to stamp on a transaction (rateFor), conversion,
 *     manual overrides (setRate), and the live sync (syncNow).
 * The daily exchangerate-api sync runs from the `fx-sync` worker job; the "Sync
 * now" button calls the same core (currency.sync). SQL lives in the repo.
 */
"use strict";
const repo = require("./currency.repo");
const events = require("./currency.events");
const dossierSvc = require("./currency.dossier");
const sync = require("./currency.sync");
const { pickRate, fixedRate, convert, rebaseRates } = require("./currency.rules");
const { currencies } = require("@praxis/shared");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { dayFirst } = require("../../../shared/date/day-first");
const { companyToday } = require("../../../services/documents/numbering.service");

const up = (c) => String(c || "").toUpperCase().trim();
/** The currencies a rate is about: the pair, but the franc, which every other one is priced in. */
const ratedIn = (...pair) => pair.map(up).filter((code) => code !== "XAF").map((code) => "currency:" + code);

/* ── FX resolution ────────────────────────────────────────────────────────── */

/**
 * The rate to apply for base→quote on a date. A FIXED PARITY (XAF/XOF ↔ EUR)
 * is answered from the peg in @praxis/shared before any row is read — in either
 * direction, at full precision, marked `is_fixed` — so no feed row and no
 * override can move it. Everything else resolves through pickRate.
 */
async function rateFor(client, { base, quote, date }) {
  const d = date || (await companyToday(client));
  const b = up(base);
  const q = up(quote);
  if (b === q) return { base: b, quote: q, rate: 1, source: "identity", as_of_date: d, is_override: false };
  const fixed = fixedRate(b, q, d);
  if (fixed) return { base: b, quote: q, ...fixed };
  const rows = await repo.ratesForPair(client, b, q, d);
  const row = pickRate(rows, b, q, d);
  if (!row) throw new AppError("NO_FX_RATE", `No exchange rate from ${b} to ${q} on or before ${dayFirst(d)}`, 422);
  return row;
}

/** The sentence every refusal of a fixed pair uses — one wording, everywhere. */
function fixedParityMessage(p) {
  const anchorToPegged = p.anchor === p.base ? p : currencies.fixedParity(p.quote, p.base);
  const shown = anchorToPegged || p;
  return (
    `${p.base} ↔ ${p.quote} is a fixed parity (${p.authority}): 1 ${shown.base} = ${shown.rate} ${shown.quote}. ` +
    "No feed or manual rate can change it."
  );
}

/**
 * The rate a document priced in `code` converts to XAF at, when that is fixed by
 * a peg — and a refusal when the caller sent a different figure. Returns null for
 * a currency a market sets, so the caller keeps its own resolution.
 *
 * Costings, cash requests and petty-cash advances store "1 <currency> = rate
 * XAF". For EUR that is 655.957 by law (meeting 6, F1): the sheet shows it
 * read-only, and an API caller sending 656.168 is told why rather than having
 * the figure silently swapped.
 */
function parityToXaf(code, explicit) {
  const p = currencies.fixedParity(code, "XAF");
  if (!p) return null;
  if (explicit !== undefined && explicit !== null && explicit !== "") {
    const n = Number(explicit);
    if (!(Math.abs(n - p.rate) <= p.rate * 1e-9)) {
      throw new AppError("FIXED_PARITY", fixedParityMessage(p), 422, { base: p.base, quote: p.quote, rate: p.rate, authority: p.authority });
    }
  }
  return p.rate;
}

async function convertAmount(client, { amount, base, quote, date }) {
  const row = await rateFor(client, { base, quote, date });
  const converted = convert(amount, row, await decimalsOf(client, quote));
  return { amount: Number(amount), base, quote, rate: Number(row.rate), converted, as_of_date: row.as_of_date, source: row.source };
}

/**
 * The base→quote rate table as a `{ [code]: rate }` map for a given date,
 * INCLUDING the base at 1. This is the shape the simulators need (one lookup
 * per currency), and it is resolved LIVE from fx_rate_daily via rateFor — not
 * a JS literal — so a treasurer's rate edit moves every quote immediately.
 *
 * `extra` are additional codes the caller wants even if they are not active
 * (e.g. a legacy simulation that quoted a since-deactivated currency). An
 * unknown/unpriced code is simply omitted; callers fall back to identity for
 * anything missing rather than crashing a what-if.
 *
 * PROPERTY-INJECTION HARDENING (CodeQL js/remote-property-injection). `extra`
 * can originate in a request body, so a computed property write keyed on it
 * (`out[code] = …`) is the exact sink the query flags — and the query does
 * not credit regex guards or null prototypes as sanitisers, so the sink has
 * to GO, not be fenced. Rates therefore accumulate in a Map (Map.set is not
 * a property write; "__proto__" is just an ordinary Map key) and become a
 * plain object once, via Object.fromEntries, at the end. The ISO-4217 shape
 * filter on extras stays as defence in depth: a non-code never even joins
 * the lookup set, which is the same "omit and fall back" contract as an
 * unpriced code.
 */
const ISO_CODE = /^[A-Z0-9]{3}$/;

async function rateMap(client, { date, extra = [] } = {}) {
  const d = date || (await companyToday(client));
  const base = (await repo.getBaseCode(client)) || "XAF";
  const wanted = (Array.isArray(extra) ? extra : [])
    .map((c) => String(c || "").toUpperCase().trim())
    .filter((c) => ISO_CODE.test(c));
  const codes = new Set((await repo.listActiveCodes(client)).concat(wanted));
  codes.delete(base);
  const rates = new Map([[base, 1]]);
  for (const code of codes) {
    try {
      const r = await rateFor(client, { base, quote: code, date: d });
      rates.set(code, Number(r.rate));
    } catch {
      /* @silent:storage — a missing FX pair is an expected what-if state
         (a currency the tenant has not priced yet), not an error; omit it and
         let the caller fall back to identity for that code. */
    }
  }
  return Object.fromEntries(rates);
}

async function setRate(client, { base, quote, rate, asOfDate, source = "manual", isOverride = true, actor = {} }) {
  if (!(Number(rate) > 0)) throw new AppError("BAD_RATE", "The rate must be above 0", 422);
  const fixed = currencies.fixedParity(base, quote);
  if (fixed) throw new AppError("FIXED_PARITY", fixedParityMessage(fixed), 422, { base: fixed.base, quote: fixed.quote, rate: fixed.rate, authority: fixed.authority });
  // Persist the actor on the rate row (audit #9 — "who set it") AND in the
  // immutable ledger. The denormalised column lets the 360 override log render
  // the name without a cross-table join; the audit is the tamper-evident record.
  const row = await repo.upsertRate(client, { base, quote, rate, asOfDate: asOfDate || (await companyToday(client)), source, isOverride, setByUserId: actor.user_id || null });
  await emitEvent(client, { eventTypeKey: events.RATE_SET, moduleKey: events.MODULE, entityRef: "fx:" + base + "-" + quote, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.RATE_SET, moduleKey: events.MODULE, entityRef: "fx:" + base + "-" + quote, partOf: ratedIn(base, quote), after: row });
  return row;
}

/**
 * "Follow the feed again" — release every standing manual override on a pair.
 *
 * Since meeting 6 (3.1) an override stands until a newer one or this. The
 * release is dated (`released_at`), so the past still resolves to the override
 * that was in force then; from today the newest feed row applies. A pair with
 * nothing to release is a 409 — the screen offers the button only when one
 * stands, so a second click means someone else got there first.
 */
async function releaseOverride(client, { base, quote, actor = {} }) {
  const b = up(base);
  const q = up(quote);
  const fixed = currencies.fixedParity(b, q);
  if (fixed) throw new AppError("FIXED_PARITY", fixedParityMessage(fixed), 422);
  const released = await repo.releaseOverrides(client, { base: b, quote: q, userId: actor.user_id || null });
  if (!released.length) {
    throw new AppError("NO_STANDING_OVERRIDE", `No manual ${b}→${q} rate is standing: the pair already follows the daily feed.`, 409);
  }
  const ref = "fx:" + b + "-" + q;
  await emitEvent(client, { eventTypeKey: events.RATE_RELEASED, moduleKey: events.MODULE, entityRef: ref, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.RATE_RELEASED, moduleKey: events.MODULE, entityRef: ref, partOf: ratedIn(b, q), before: released, after: { follows: "feed" } });
  const now = await rateFor(client, { base: b, quote: q }).catch((e) => {
    // @silent:expected — a pair with no feed row yet resolves to nothing after
    // a release; the release itself stands, and the screen says "no rate".
    if (e.code !== "NO_FX_RATE") throw e;
    return null;
  });
  return { base: b, quote: q, released: released.length, rate: now };
}

/**
 * Run the live sync now (base→all active). Same core as the daily cron, and now
 * WRAPPED IN A SYNC-RUN RECORD (audit #6) so an administrator can see when sync
 * last ran, whether it succeeded, and what it updated/left unsupported. A skip
 * (no key / no quotes) and a real failure are both recorded — a disabled sync
 * and a silently-failing one must be distinguishable. `trigger` marks manual vs
 * cron so the master-page banner can say which.
 */
async function syncNow(client, actor = {}, { trigger = "manual" } = {}) {
  const runId = await repo.startSyncRun(client, { trigger, actorUserId: actor.user_id || null });
  try {
    const result = await sync.syncRates(client, {});
    // Strict `=== true`: `skipped` is the sentinel boolean, never an array. See
    // the syncRates JSDoc — an empty-array escape used to make this branch
    // silently skip the audit on every successful sync.
    if (result.skipped === true) {
      await repo.finishSyncRun(client, runId, { status: "skipped", reason: result.reason || null, base: result.base || null });
    } else {
      const status = result.unsupported && result.unsupported.length ? "partial" : "ok";
      await repo.finishSyncRun(client, runId, {
        status,
        updatedCount: result.updated ? result.updated.length : 0,
        unsupported: result.unsupported || [],
        reason: sync.fixedNote(result),
        base: result.base || null,
      });
      await emitEvent(client, { eventTypeKey: events.RATE_SYNCED, moduleKey: events.MODULE, entityRef: "fx:sync", actorUserId: actor.user_id || null, payload: { updated: result.updated ? result.updated.length : 0, base: result.base } });
      await audit(client, { actorUserId: actor.user_id || null, action: events.RATE_SYNCED, moduleKey: events.MODULE, entityRef: "fx:sync", after: result });
    }
    return result;
  } catch (e) {
    // Record the failure before rethrowing so the run log shows WHY, not just
    // that a run started and vanished. The row keeps the plain sentence the
    // tenant may read (audit C-01): our own coded refusal, or a generic line
    // when something unexpected failed. The raw error goes to the server log
    // through the error handler, never into the row the banner prints.
    await repo.finishSyncRun(client, runId, { status: "error", reason: sync.storedFailure(e) });
    throw e;
  }
}

/* ── Currency master ──────────────────────────────────────────────────────── */

const listCurrencies = (client) => repo.listCurrencies(client);
const listCurrenciesRich = (client, q = {}) =>
  repo.listCurrenciesRich(client, { all: q.all === "1" || q.all === true, usage: q.usage === "1" || q.usage === true, sort: q.sort });
const listRates = (client, q) => repo.listRates(client, q);
const dossier = (client, code) => dossierSvc.dossier(client, code);

/**
 * A page of rate history for a pair — the Gate-0 contract shared with the
 * dossier and the generic list: `{ data, total, limit, offset, has_more }`,
 * deterministic ordering, actor name for overrides. The dossier's first page is
 * embedded in the 360; this endpoint serves the "load more" beyond it.
 */
async function rateHistoryPage(client, { base, quote, limit, offset } = {}) {
  if (!base || !quote) throw new AppError("VALIDATION_ERROR", "Choose both currencies of the pair", 422);
  const r = await repo.rateHistory(client, { base, quote, limit, offset });
  return { data: r.rows, total: r.total, limit: r.limit, offset: r.offset, has_more: r.offset + r.rows.length < r.total };
}

/**
 * Operational sync status for the master page (audit #6): whether a provider key
 * is configured, whether the nightly scheduler is enabled, and the last run's
 * outcome/freshness. Read-only; safe to call on every page load.
 */
async function syncStatus(client) {
  const [key, last, base] = await Promise.all([
    sync.resolveKey(client),
    repo.lastSyncRun(client),
    repo.getBaseCode(client),
  ]);
  return {
    key_configured: !!key,
    scheduler_enabled: !!require("../../../config/env").config.FX_SYNC_CRON,
    base,
    // The reason as a person may read it: an older row can hold the provider's
    // own words, which name secrets and environment variables (audit C-01).
    last_run: last ? { ...last, reason: sync.publicReason(last) } : null,
  };
}

/** How many business records use a currency (the 360's "Usage" total). */
async function usageTotal(client, code) {
  const usage = await repo.usageForCode(client, code);
  return usage.reduce((sum, u) => sum + u.count, 0);
}

const inUse = (rates = false) =>
  new AppError(
    "CURRENCY_IN_USE",
    rates
      ? "This currency has rate history, so it cannot be deleted. Deactivate it instead: it leaves new transactions and keeps its history."
      : "This currency is used by existing records, so it cannot be deleted. Deactivate it instead: it leaves new transactions and keeps its history.",
    409,
  );

async function addCurrency(client, { code, name, symbol, decimals, actor = {} }) {
  const row = await repo.insertCurrency(client, { code, name, symbol, decimals });
  await emitEvent(client, { eventTypeKey: events.CURRENCY_ADDED, moduleKey: events.MODULE, entityRef: "currency:" + code, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CURRENCY_ADDED, moduleKey: events.MODULE, entityRef: "currency:" + code, after: row });
  return row;
}

async function editCurrency(client, code, patch, actor = {}) {
  const existing = await repo.getCurrency(client, code);
  if (!existing) throw new AppError("NOT_FOUND", "Currency not found", 404);
  // The base must always be active — deactivating it would leave FX with no anchor.
  if (patch.is_active === false && existing.is_base) {
    throw new AppError("BASE_CURRENCY", "The base currency cannot be deactivated. Set another base first.", 422);
  }
  // Decimals say how every stored amount in this currency is read. Once a
  // record uses the currency they are fixed (audit C-06): 1,250 with 0
  // decimals is not 12.50 with 2.
  if (patch.decimals !== undefined && Number(patch.decimals) !== Number(existing.decimals) && (await usageTotal(client, code)) > 0) {
    throw new AppError("CURRENCY_DECIMALS_LOCKED", "The decimals cannot change once the currency is used: every stored amount is read with them.", 409);
  }
  const row = await repo.updateCurrency(client, code, patch);
  await emitEvent(client, { eventTypeKey: events.CURRENCY_UPDATED, moduleKey: events.MODULE, entityRef: "currency:" + code, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CURRENCY_UPDATED, moduleKey: events.MODULE, entityRef: "currency:" + code, before: existing, after: row });
  return row;
}

/**
 * Change the base currency — FORMAL REBASE (Gate-0 decision, audit #7).
 *
 * A base change is not just a flag flip: the whole cross-rate table is anchored
 * on the base, so the CURRENT working rates are rebased onto the new base in the
 * same transaction (currency.rules.rebaseRates does the pure math):
 *   · new→old  = 1 / (old→new)          keeps the old base priced under the new one
 *   · new→quote = (old→quote)/(old→new)  cancels the old base out of every cross
 * The rebased rows are written as-of today with source 'rebase', is_override=true
 * so they win in the resolver immediately and are visibly distinct from a feed.
 *
 * DATED HISTORY IS NOT REWRITTEN. Old base→quote rows stay exactly as they are —
 * posted transactions already stamp their own fx_rate at posting time, so no
 * historical amount is reinterpreted. The rebase only sets the new CURRENT rate.
 *
 * A rebase requires a known old→new rate; without one there is no meaningful
 * anchor and we refuse (NO_REBASE_RATE) rather than silently leave the new base
 * unpriced. Flipping to the very first base (no prior base) is a plain flip.
 *
 * The whole thing runs in one transaction so a partial rebase can never leave
 * two bases or a half-written cross table.
 */
async function setBase(client, code, actor = {}) {
  const existing = await repo.getCurrency(client, code);
  if (!existing) throw new AppError("NOT_FOUND", "Currency not found", 404);
  if (existing.is_base) return { base: code, changed: [], rebased: [], skipped: "already-base" };

  const oldBase = await repo.getBaseCode(client);
  // D3 (15/12/2026): the base can change only before the first posted entry.
  // Every posted amount is read in the base, so changing it afterwards would
  // reinterpret the books. The screen stops offering Set as Base once this is
  // true (dossier.base_locked); this is the refusal behind it. Naming the very
  // first base, when none is set, is not a change and stays allowed.
  if (oldBase && (await repo.hasPostedEntries(client))) {
    throw new AppError("BASE_CURRENCY_LOCKED", "The base currency cannot change once journal entries are posted.", 409);
  }
  const asOf = await companyToday(client);

  return atomically(client, async () => {
    const rebased = [];
    // Only rebase when there IS an old base to rebase FROM. The first-ever base
    // (oldBase === null) has no cross table to convert.
    if (oldBase && oldBase !== code) {
      const rows = await repo.latestRatesFromBase(client, oldBase);
      const { pairs, missing } = rebaseRates(rows, oldBase, code);
      if (missing) {
        throw new AppError(
          "NO_REBASE_RATE",
          `Cannot rebase onto ${code}: there is no current ${oldBase}→${code} rate to anchor the conversion. Sync or set that rate first, then change the base.`,
          422,
        );
      }
      for (const p of pairs) {
        const row = await repo.upsertRate(client, {
          base: code,
          quote: p.quote,
          rate: p.rate,
          asOfDate: asOf,
          source: "rebase",
          isOverride: true,
        });
        rebased.push({ quote: p.quote, rate: Number(row.rate) });
      }
    }

    const changed = await repo.setBase(client, code);
    await emitEvent(client, { eventTypeKey: events.BASE_SET, moduleKey: events.MODULE, entityRef: "currency:" + code, actorUserId: actor.user_id || null, payload: { from: oldBase, to: code, rebased: rebased.length } });
    if (rebased.length) {
      await emitEvent(client, { eventTypeKey: events.BASE_REBASED, moduleKey: events.MODULE, entityRef: "currency:" + code, actorUserId: actor.user_id || null, payload: { from: oldBase, to: code, pairs: rebased.length } });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.BASE_SET, moduleKey: events.MODULE, entityRef: "currency:" + code, before: { base: oldBase }, after: { base: code, rebased } });
    return { base: code, previous_base: oldBase, changed, rebased };
  });
}

async function removeCurrency(client, code, actor = {}) {
  const existing = await repo.getCurrency(client, code);
  if (!existing) throw new AppError("NOT_FOUND", "Currency not found", 404);
  if (existing.is_base) throw new AppError("BASE_CURRENCY", "The base currency cannot be deleted. Set another base first.", 409);
  // Asked first rather than left to the foreign key (audit C-05): the screen
  // hides Delete on a currency in use, and this is the same rule.
  if ((await usageTotal(client, code)) > 0) throw inUse();
  try {
    await repo.deleteCurrency(client, code);
  } catch (e) {
    // 23503 = FK violation: something still references this currency. Deleting it
    // would orphan real financial records, so refuse and point to deactivation,
    // which hides it from new transactions while keeping its history intact.
    // A currency with rate history is held by fx_rate_daily, which the usage
    // count leaves out on purpose (a rate is FX plumbing, not business use).
    if (e && e.code === "23503") throw inUse(/fx_rate/.test(String(e.table || e.constraint || "")));
    throw e;
  }
  await emitEvent(client, { eventTypeKey: events.CURRENCY_REMOVED, moduleKey: events.MODULE, entityRef: "currency:" + code, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CURRENCY_REMOVED, moduleKey: events.MODULE, entityRef: "currency:" + code, before: existing });
  return { code };
}

module.exports = {
  rateFor,
  parityToXaf,
  convertAmount,
  rateMap,
  setRate,
  releaseOverride,
  syncNow,
  listCurrencies,
  listCurrenciesRich,
  listRates,
  rateHistoryPage,
  syncStatus,
  dossier,
  addCurrency,
  editCurrency,
  setBase,
  removeCurrency,
};
