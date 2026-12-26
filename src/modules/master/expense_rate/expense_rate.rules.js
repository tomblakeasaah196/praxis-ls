/** Expense rate card (MOD-10) — pure resolver. Given a set of effective-dated
 *  rows for one dictionary item, pick the rate effective at a date, optionally
 *  scoped by a rate provider (carrier/authority) and a container type — most
 *  specific match wins, cascading down to the carrier's general rate and then
 *  the item's default. */
"use strict";
const { AppError } = require("../../../utils/errors");
const { dayFirst } = require("../../../shared/date/day-first");

function within(row, date) {
  const from = row.effective_from ? Date.parse(row.effective_from) : -Infinity;
  const to = row.effective_to ? Date.parse(row.effective_to) : Infinity;
  const d = Date.parse(date);
  return d >= from && d <= to;
}

/**
 * Cascade: (provider + container type) → (provider, any type) →
 * (any provider, container type) → (the item's plain default). A row that
 * NAMES a provider/type only applies when the request matches it — it is
 * never a fallback for a different provider — which is what keeps a Maersk
 * 40ft rate from silently answering an MSC 20ft request.
 */
function pickRate(rows, { date, rateProviderId = null, containerTypeRefId = null }) {
  // A deactivated carrier's rates price nothing new (services audit D2, ER-04):
  // costings already made stored their figure, a new one falls through to the
  // next rung of the cascade. A row read without its provider's state (no
  // `provider_is_active`) is not filtered, so an old caller keeps working.
  const eff = rows.filter((r) => r.provider_is_active !== false && within(r, date));
  // "No rate on file" is a not-found condition, not bad input: the caller
  // (costing) catches it and falls back to a free-typed rate. A 422 here would
  // route through the validation reporter and surface as
  // `ValidationError: NO_RATE: unknown` in the error centre — noise for a
  // condition the product treats as normal.
  if (eff.length === 0) throw new AppError("NO_RATE", `No expense rate is in force on ${dayFirst(date)}`, 404);
  const eligible = eff.filter((r) =>
    (!r.rate_provider_id || r.rate_provider_id === rateProviderId) &&
    (!r.container_type_ref_id || r.container_type_ref_id === containerTypeRefId));
  if (eligible.length === 0) throw new AppError("NO_RATE_MATCH", "No expense rate matches this carrier or authority and this container type", 404);
  const score = (r) => (r.rate_provider_id ? 2 : 0) + (r.container_type_ref_id ? 1 : 0);
  eligible.sort((a, b) => score(b) - score(a) || Date.parse(b.effective_from) - Date.parse(a.effective_from));
  return eligible[0];
}

/**
 * G7 — bulk Excel import contract (meeting §11.3: "an Excel template the
 * client fills, which we import"). The column list is the single contract for
 * the template, the parser and the error file — a column can never exist in
 * one and not the others. `fr` is what the French template says; a file is
 * read back in either language.
 */
const IMPORT_COLUMNS = [
  { key: "dictionary_item", header: "Dictionary item (name or code)", fr: { header: "Ligne du catalogue (nom ou code)" }, aliases: ["Ligne du dictionnaire (nom ou code)"], width: 34, required: true },
  { key: "rate_provider", header: "Rate provider (name or code)", fr: { header: "Transporteur ou autorité (nom ou code)" }, width: 36 },
  { key: "container_type", header: "Container type (code)", fr: { header: "Type de conteneur (code)" }, width: 24 },
  { key: "rate", header: "Rate", fr: { header: "Tarif" }, width: 12, required: true },
  { key: "currency", header: "Currency", fr: { header: "Devise" }, width: 10 },
  // A date typed in Excel arrives as a date cell, and a person in this
  // corridor types it day-first: both are accepted (toDay below), so the
  // header names no format.
  { key: "effective_from", header: "Effective from", fr: { header: "En vigueur à partir du" }, width: 22, required: true, aliases: ["Effective from (YYYY-MM-DD)"] },
  { key: "effective_to", header: "Effective to", fr: { header: "En vigueur jusqu'au" }, width: 20, aliases: ["Effective to (YYYY-MM-DD)"] },
  { key: "note", header: "Note", fr: { header: "Note" }, width: 30 },
];

/** Resolve human identifiers → ids. All lookups are case-insensitive. */
function buildLookups(ctx) {
  const byName = (rows) => {
    const m = new Map();
    for (const r of rows || []) {
      m.set(String(r.name || "").toLowerCase(), r);
      if (r.code) m.set(String(r.code).toLowerCase(), r);
    }
    return m;
  };
  const byItem = new Map();
  for (const r of ctx.dictionaryItems || []) {
    for (const k of [r.label_en, r.label_fr, r.code]) {
      if (k) byItem.set(String(k).toLowerCase(), r);
    }
  }
  return {
    dictionaryItems: byItem,
    providers: byName(ctx.rateProviders),
    containerTypes: byName(ctx.containerTypes),
  };
}

/**
 * A cell as an ISO day, or null when it is not a date.
 *
 * Excel hands a date cell to the parser as a Date or as an ISO string with a
 * time ("2026-09-01T00:00:00.000Z"); a person types "01/09/2026", day-first,
 * which is how this corridor reads a date (CLAUDE.md, the second rule). All
 * three are the same day. A month-first reading is never tried.
 */
function toDay(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  const s = String(v ?? "").trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(s);
  let y; let mo; let d;
  if (m) [, y, mo, d] = m;
  else {
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
    if (!m) return null;
    [, d, mo, y] = m;
  }
  const iso = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const t = new Date(iso + "T00:00:00Z");
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

/**
 * Validate one raw row against the lookups. Returns { valid, reasons?, data? }.
 * `data` carries ONLY the WRITABLE columns, resolved to ids — never the raw
 * human text, which the insert allow-list would reject.
 */
function validateImportRow(raw = {}, lookups, { baseCurrency = null } = {}) {
  const reasons = [];
  const text = (v) => String(v ?? "").trim();

  const itemName = text(raw.dictionary_item);
  const item = itemName ? lookups.dictionaryItems.get(itemName.toLowerCase()) : null;
  if (!itemName) reasons.push("Dictionary item is required.");
  else if (!item) reasons.push(`Unknown dictionary item "${itemName}".`);

  const providerName = text(raw.rate_provider);
  const provider = providerName ? lookups.providers.get(providerName.toLowerCase()) : null;
  if (providerName && !provider) reasons.push(`Unknown rate provider "${providerName}".`);

  const typeName = text(raw.container_type);
  const container = typeName ? lookups.containerTypes.get(typeName.toLowerCase()) : null;
  if (typeName && !container) reasons.push(`Unknown container type "${typeName}".`);

  const rate = Number(raw.rate);
  if (raw.rate === undefined || raw.rate === null || raw.rate === "") reasons.push("Rate is required.");
  else if (!Number.isFinite(rate) || rate < 0) reasons.push("Rate must be a number, zero or more.");

  const fromText = text(raw.effective_from);
  const from = raw.effective_from instanceof Date ? toDay(raw.effective_from) : fromText ? toDay(fromText) : null;
  if (!fromText && !(raw.effective_from instanceof Date)) reasons.push("Effective from is required.");
  else if (!from) reasons.push("Effective from is not a date: type it as dd/mm/yyyy.");

  const toText = text(raw.effective_to);
  const to = raw.effective_to instanceof Date ? toDay(raw.effective_to) : toText ? toDay(toText) : null;
  if ((toText || raw.effective_to instanceof Date) && !to) reasons.push("Effective to is not a date: type it as dd/mm/yyyy.");
  if (from && to && to < from) reasons.push("Effective to is before effective from.");

  // The company's base currency unless the row names another (services audit
  // X-06): a company on XOF importing a rate card gets XOF, never XAF.
  const currency = text(raw.currency) || baseCurrency || "";
  if (!currency) reasons.push("Currency is required.");
  else if (!/^[A-Za-z]{3}$/.test(currency)) reasons.push("Currency must be a 3-letter code.");

  if (reasons.length) return { valid: false, reasons };

  return {
    valid: true,
    data: {
      dictionary_item_id: item.dictionary_item_id,
      rate_provider_id: provider ? provider.rate_provider_id : null,
      container_type_ref_id: container ? container.ref_id : null,
      rate,
      currency: currency.toUpperCase(),
      effective_from: from,
      effective_to: to || null,
      note: text(raw.note) || null,
    },
  };
}

/** Split parsed rows into valid / rejected with row numbers for the staging table. */
function partitionImport(rows, ctx) {
  const lookups = buildLookups(ctx);
  const valid = [];
  const rejected = [];
  rows.forEach((raw, i) => {
    const rowNo = i + 2; // header is row 1
    const check = validateImportRow(raw, lookups, { baseCurrency: ctx.baseCurrency });
    if (check.valid) valid.push({ row: rowNo, data: check.data, raw });
    else rejected.push({ row: rowNo, reasons: check.reasons, raw });
  });
  return { valid, rejected };
}

module.exports = { pickRate, within, IMPORT_COLUMNS, buildLookups, validateImportRow, partitionImport, toDay };
