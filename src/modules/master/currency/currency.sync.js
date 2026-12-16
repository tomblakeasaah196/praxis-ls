/**
 * Live FX sync core (MOD-08) — ONE implementation shared by the "Sync now"
 * button (runs in-request via req.tenantDb) and the daily midnight cron (runs in
 * the fx-sync worker via withTenantConnection). Both hand it a tenant client, so
 * the fetch/upsert logic and the key-resolution order never drift between them.
 *
 * The key is resolved in priority order (BUILD_CONVENTIONS §7 — NOT .env-only):
 *   1. encrypted integration_secret 'fx_exchangerate' (Settings, AES-256-GCM)
 *   2. legacy plaintext setting fx.exchangerate_api_key (back-compat)
 *   3. config.EXCHANGERATE_API_KEY or config.FX_API_KEY (deploy default)
 *
 * Rates are written with source 'exchangerate-api' and is_override=false, so a
 * manual override (source 'manual', is_override=true) always wins in the
 * resolver and a failed/late feed can never corrupt a hand-set rate.
 *
 * A FIXED PARITY is never written (meeting 6, F1). XAF/XOF ↔ EUR is 655.957 by
 * treaty; the feed's 0.001524 is that figure rounded to four significant digits,
 * and storing it is how the Currencies screen came to show 656.168. Pegged
 * pairs are skipped and reported under `fixed`, so the run says why they were
 * not updated rather than looking like the provider dropped them.
 */
"use strict";
const axios = require("axios");
const repo = require("./currency.repo");
const { getSetting } = require("../../../shared/config/settings");
const settingService = require("../../security/setting/setting.service");
const { atomically } = require("../../../shared/db/tx");
const { config } = require("../../../config/env");
const { currencies } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/**
 * What a person reads about a sync, in plain words (audit C-01, C-03). No
 * secret name, setting key or environment variable: the screen that shows
 * these is read by Finance, and the fix is always "check the key under
 * Settings" or "try again". These are also the only reasons a run row may be
 * shown with (publicReason), so an older row that stored the provider's own
 * words is mapped onto one of them.
 */
const MESSAGES = {
  NO_KEY: "No exchange-rate key is set. Add one under Settings to sync rates automatically.",
  ALL_FIXED: "Every other active currency is at a fixed parity, so there was nothing to sync.",
  NO_QUOTES: "There is no other active currency to sync.",
  FX_KEY_REFUSED: "The exchange-rate provider refused the key. Check it under Settings.",
  FX_PROVIDER_LIMIT: "The exchange-rate key has used up its allowance with the provider. Try again later, or check the plan under Settings.",
  FX_BASE_UNSUPPORTED: "The exchange-rate provider does not publish rates against the base currency.",
  FX_PROVIDER_UNAVAILABLE: "The exchange-rate provider could not be reached. Try again in a few minutes.",
  FAILED: "The sync did not finish. Try Sync Now again.",
};

/**
 * The status each refusal answers with. All 4xx: the request reached us and we
 * answered. NOT 502 for an unreachable provider, because the client reads a 502
 * as "our own server is down" (api-client GATEWAY_DOWN) and would show the
 * connection screen; 424 (failed dependency) says what happened. Not 429
 * either, which the client may treat as its own rate limit.
 */
const STATUS = {
  FX_KEY_REFUSED: 422,
  FX_PROVIDER_LIMIT: 422,
  FX_BASE_UNSUPPORTED: 422,
  FX_PROVIDER_UNAVAILABLE: 424,
};

/** exchangerate-api `error-type`s that mean the key itself was refused. */
const KEY_ERRORS = new Set(["invalid-key", "inactive-account"]);

const refusal = (code, details = null) => new AppError(code, MESSAGES[code], STATUS[code], details);

async function resolveKey(client) {
  return (
    (await settingService.readSecret(client, "fx_exchangerate")) ||
    (await getSetting(client, "fx", "exchangerate_api_key", null)) ||
    config.EXCHANGERATE_API_KEY ||
    config.FX_API_KEY ||
    null
  );
}

/**
 * Fetch base→quotes from exchangerate-api.com and upsert each as today's feed
 * rate. Resolves base (the tenant's base currency) and quotes (all other active
 * currencies) from the DB when the caller does not pass them.
 *
 * @returns { base, as_of_date, fetched_at, source, updated: [{quote, rate}], unsupported: [code] }
 *          on a real run, or { skipped: true, reason } when the run was a no-op
 *          (no key configured, no active quote currencies).
 *
 * `skipped` is ALWAYS a boolean — the sentinel that says "no HTTP call was
 * made, no rows were written". Quote codes the provider returned no rate for
 * live on `unsupported` on a success payload. This split matters: callers
 * check `if (result.skipped === true)` (or the negation) to gate audit,
 * event-emission and the UI banner. The previous shape overloaded `skipped`
 * as an array on success — and an empty array is truthy in JS, so a fully
 * successful sync (four rates for XAF against CNY/EUR/NGN/USD → `skipped: []`)
 * looked like a skip to every caller: `service.syncNow` never emitted its
 * `RATE_SYNCED` audit, and the client's "Sync now" banner permanently read
 * "Sync skipped — no API key configured." even though rates were being
 * written. Boolean-only sentinel keeps the two states unambiguously distinct.
 */
async function syncRates(client, { base, quotes } = {}) {
  const baseCode = base || (await repo.getBaseCode(client)) || "XAF";
  const candidates = (quotes || (await repo.listActiveCodes(client))).filter((q) => q && q !== baseCode);
  const fixed = candidates
    .map((q) => currencies.fixedParity(baseCode, q))
    .filter(Boolean)
    .map((p) => ({ quote: p.quote, rate: p.rate, authority: p.authority }));
  const quoteCodes = candidates.filter((q) => !currencies.isFixedPair(baseCode, q));

  const key = await resolveKey(client);
  if (!key) return { skipped: true, reason: MESSAGES.NO_KEY };
  if (!quoteCodes.length) {
    return {
      skipped: true,
      base: baseCode,
      fixed,
      reason: fixed.length ? MESSAGES.ALL_FIXED : MESSAGES.NO_QUOTES,
    };
  }

  const url = "https://v6.exchangerate-api.com/v6/" + key + "/latest/" + baseCode;

  // `validateStatus: () => true` — axios must NOT throw on a non-2xx here. A
  // network failure (DNS, timeout, refused) still throws, and is the provider
  // "could not be reached".
  let res;
  try {
    res = await axios.get(url, { timeout: 15000, validateStatus: () => true });
  } catch (e) {
    // NEVER log `url` or the axios config: the API key is a path segment.
    logger.warn({ base: baseCode, err_code: e && e.code }, "fx sync: provider unreachable");
    throw refusal("FX_PROVIDER_UNAVAILABLE");
  }
  const data = res.data;
  const errorType = data && data["error-type"] ? String(data["error-type"]) : null;

  // The provider's own words (status, error-type) go to the server log only.
  // What the tenant reads is a plain sentence with a code (audit C-01): the old
  // message named the secret, the setting and the environment variable.
  if (res.status !== 200 || (data && data.result === "error")) {
    logger.warn({ base: baseCode, provider_status: res.status, error_type: errorType }, "fx sync: provider refused");
    if (res.status === 401 || res.status === 403 || res.status === 404 || KEY_ERRORS.has(errorType)) throw refusal("FX_KEY_REFUSED");
    if (errorType === "quota-reached") throw refusal("FX_PROVIDER_LIMIT");
    if (errorType === "unsupported-code") throw refusal("FX_BASE_UNSUPPORTED", { base: baseCode });
    throw refusal("FX_PROVIDER_UNAVAILABLE");
  }
  const rates = (data && data.conversion_rates) || {};
  const fetchedAt = new Date().toISOString();
  const asOf = fetchedAt.slice(0, 10);

  // ONE TRANSACTION for the whole daily run (audit #6 — no partial write). A
  // database failure part-way through would otherwise leave some quotes at
  // today's rate and others stale, with no signal that the run was incomplete.
  // Feed rows only (is_override=false), so a manual override is never touched.
  const updated = [];
  const unsupported = [];
  await atomically(client, async () => {
    for (const quote of quoteCodes) {
      const rate = Number(rates[quote]);
      if (!(rate > 0)) {
        unsupported.push(quote);
        continue;
      }
      await repo.upsertRate(client, { base: baseCode, quote, rate, asOfDate: asOf, source: "exchangerate-api", isOverride: false });
      updated.push({ quote, rate });
    }
  });
  return { skipped: false, base: baseCode, as_of_date: asOf, fetched_at: fetchedAt, source: "exchangerate-api", updated, unsupported, fixed };
}

/**
 * The line a sync run records about the pairs it deliberately did not touch,
 * "EUR (BEAC) at fixed parity: not synced", or null when there were none.
 * Stored as the run's `reason` so the freshness banner can say it.
 */
function fixedNote(result) {
  const fixed = (result && result.fixed) || [];
  if (!fixed.length) return null;
  return fixed.map((f) => `${f.quote} (${f.authority})`).join(", ") + " at fixed parity: not synced";
}

const PLAIN = new Set(Object.values(MESSAGES));

/**
 * The reason a stored sync run may be SHOWN with (audit C-01). New runs store
 * one of MESSAGES, which pass through. Runs written before that stored the
 * provider's own words ("exchangerate-api: 404 … EXCHANGERATE_API_KEY") or an
 * unexpected error's message, and those are mapped onto a plain line rather
 * than printed. The fixed-parity note of a successful run keeps its currency
 * list, with the dash older runs wrote turned into a colon.
 */
function publicReason(run) {
  if (!run || !run.reason) return null;
  const r = String(run.reason);
  if (PLAIN.has(r)) return r;
  if (run.status === "ok" || run.status === "partial") {
    return /at fixed parity/i.test(r) ? r.replace(/\s+[\u2013\u2014]\s+/g, ": ") : null;
  }
  if (run.status === "skipped") {
    if (/key/i.test(r)) return MESSAGES.NO_KEY;
    if (/fixed parity/i.test(r)) return MESSAGES.ALL_FIXED;
    if (/no active quote/i.test(r)) return MESSAGES.NO_QUOTES;
    return null;
  }
  if (/\b(401|403|404)\b|not recognised|invalid-key|inactive-account|api.?key/i.test(r)) return MESSAGES.FX_KEY_REFUSED;
  if (/quota/i.test(r)) return MESSAGES.FX_PROVIDER_LIMIT;
  return MESSAGES.FAILED;
}

/** What a failed run stores: our own plain refusal, or the generic line. The
 *  raw error is in the server log (error handler / worker), never in the row. */
function storedFailure(e) {
  return e instanceof AppError && PLAIN.has(e.message) ? e.message : MESSAGES.FAILED;
}

module.exports = { resolveKey, syncRates, fixedNote, publicReason, storedFailure, MESSAGES };
