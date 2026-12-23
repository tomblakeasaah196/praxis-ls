/**
 * Variance over time (MOD-76): what the settled files say about our prices.
 *
 * One reconciliation answers "did THIS file make money?". This answers the
 * question no single file can: which services and which clients we keep pricing
 * too low, whether the money goes in the price or in the spending, and whether
 * it is getting better. It replaced the Pricing Variance screen (Commercial),
 * which showed one row per file and, since 13801, had no quoted price to
 * compare with: nothing wrote `dossier_reconciliation.quoted_ht` any more, so
 * every row read "no quote".
 *
 * ── THE TWO HALVES OF A LOST MARGIN ─────────────────────────────────────────
 *
 *   planned margin  quoted − budget   what the price promised (Sales)
 *   actual margin   quoted − actual   what the file earned
 *   overspend       actual − budget   what the job cost beyond its plan
 *
 * so  actual margin = planned margin − overspend,  and a reader can tell a
 * price that was too low (fix the next quotation) from a job that overspent
 * (fix the costing, or how the work is done). One "variance" would hide which.
 *
 * ── WHAT COUNTS ─────────────────────────────────────────────────────────────
 *
 * Only SETTLED reconciliations, dated by the day Finance settled them: an open
 * sheet still holds a hypothesis, and a trend built on hypotheses moves on its
 * own. Service lines only, HT, débours out of both sides (OHADA_KB §450). In
 * XAF, because files priced in different currencies are being added together.
 *
 * A settled file with no accepted quotation has nothing to compare with. It is
 * left out and COUNTED, never treated as a price of zero.
 */
"use strict";

const repo = require("./dossier_reconciliation.repo");
const rules = require("./dossier_reconciliation.rules");
const { rateFor } = require("../../master/currency/currency.service");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const { AppError } = require("../../../utils/errors");

const BASE = "XAF";
/** The windows the screen offers, in months. */
const WINDOWS = [3, 6, 12, 24];
const DEFAULT_WINDOW = 12;
/** How many losing files the list carries. The count says how many there are. */
const LOSSES_SHOWN = 10;

/** The `span` months ending with the current one in the tenant's zone, oldest
 *  first: ["2026-10", "2026-11", "2026-12"]. */
function monthsBack(span, timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const last = get("year") * 12 + (get("month") - 1);
  return Array.from({ length: span }, (_, i) => {
    const m = last - (span - 1 - i);
    return `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`;
  });
}

const isoDay = (v) => {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
};

/**
 * What `amount` of one quotation is worth in XAF on the day it was agreed, or
 * null when no rate was on record. Null, not a refusal: one exotic quotation
 * must not blank the whole report, and the caller counts it as left out.
 */
async function rateToBase(client, { currency, date, cache }) {
  const code = String(currency || BASE).trim().toUpperCase();
  if (code === BASE) return 1;
  const key = `${code}|${date || ""}`;
  if (cache.has(key)) return cache.get(key);
  let rate = null;
  try {
    const row = await rateFor(client, { base: code, quote: BASE, date });
    rate = Number(row.rate) || null;
  } catch (err) {
    // Not swallowed: the file is left out of the figures and counted under
    // `left_out.no_rate`, which the screen says. Anything else still throws.
    if (!(err instanceof AppError) || err.code !== "NO_FX_RATE") throw err;
  }
  cache.set(key, rate);
  return rate;
}

/**
 * The price each file was sold at, HT and without débours, in XAF.
 *
 * READ FROM THE ACCEPTED QUOTATION, every time. A file can carry more than one
 * (the job, then an extra agreed later), and each is money the client agreed to
 * pay, so they add up. Returns Map(dossier_id → { quoted_xaf, quotations }),
 * with `quoted_xaf` null when one of them has no rate: a partial price would
 * read as a loss.
 */
async function quotedByDossier(client, dossierIds, cache = new Map()) {
  const out = new Map();
  if (!dossierIds.length) return out;
  for (const q of await repo.acceptedQuotations(client, dossierIds)) {
    const rate = await rateToBase(client, { currency: q.currency, date: isoDay(q.agreed_on), cache });
    const prev = out.get(q.dossier_id) || { quoted_xaf: 0, quotations: 0 };
    out.set(q.dossier_id, {
      quoted_xaf: rate === null || prev.quoted_xaf === null ? null : rules.round2(prev.quoted_xaf + Number(q.quoted_ht) * rate),
      quotations: prev.quotations + 1,
    });
  }
  return out;
}

/**
 * One file's quoted price in ITS OWN sheet's currency, for the sheet's third
 * question ("Did the file make money?"). Null when nothing was accepted, or
 * when the price cannot be brought to the sheet's currency.
 */
async function quotedForSheet(client, { dossierId, rateToXaf }) {
  const found = (await quotedByDossier(client, [dossierId])).get(dossierId);
  if (!found || found.quoted_xaf === null) return null;
  const rate = Number(rateToXaf) || 1;
  return rules.round2(found.quoted_xaf / rate);
}

/**
 * The report. `months` is one of WINDOWS; the current month counts as one of
 * them, so "3 months" on 23 December is October, November and December.
 */
async function variance(client, { months } = {}) {
  const span = WINDOWS.includes(Number(months)) ? Number(months) : DEFAULT_WINDOW;
  const timeZone = await timezoneOf(client);
  const window = monthsBack(span, timeZone);
  const rows = await repo.settledFiles(client, { since: `${window[0]}-01`, timeZone });
  const quoted = await quotedByDossier(client, rows.map((r) => r.dossier_id));

  const leftOut = { no_quotation: 0, no_rate: 0, no_costing: 0 };
  const files = [];
  for (const r of rows) {
    const q = quoted.get(r.dossier_id);
    if (r.budget_ht === null) leftOut.no_costing += 1;
    else if (!q) leftOut.no_quotation += 1;
    else if (q.quoted_xaf === null) leftOut.no_rate += 1;
    else {
      const rate = Number(r.exchange_rate_to_xaf) || 1;
      files.push(rules.fileVariance({
        ...r,
        quoted: q.quoted_xaf,
        budget: Number(r.budget_ht) * rate,
        actual: Number(r.actual_ht) * rate,
      }));
    }
  }

  const losses = files.filter((f) => f.actual_margin < 0).sort((a, b) => a.actual_margin - b.actual_margin);
  return {
    currency: BASE,
    months: span,
    settled: rows.length,
    left_out: leftOut,
    totals: rules.varianceTotals(files),
    by_month: rules.varianceByMonth(files, window),
    by_service: rules.varianceGroups(files, {
      keyOf: (f) => f.service_type_id,
      nameOf: (f) => ({ name_en: f.service_en, name_fr: f.service_fr }),
    }),
    by_client: rules.varianceGroups(files, {
      keyOf: (f) => f.client_id,
      nameOf: (f) => ({ name_en: f.client_name, name_fr: f.client_name }),
    }),
    losses_total: losses.length,
    losses: losses.slice(0, LOSSES_SHOWN),
  };
}

module.exports = { WINDOWS, DEFAULT_WINDOW, LOSSES_SHOWN, monthsBack, variance, quotedByDossier, quotedForSheet };
