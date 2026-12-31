"use strict";
/**
 * Pure rules for the financial dictionary (MOD-05) — no DB, unit-testable.
 *   - code minting format (#<L><NNN>, letter from direction),
 *   - débours follows direction,
 *   - the nested Basic ⊆ Advanced ⊆ Full tier membership,
 *   - the compliance "needs attention" gap.
 *
 * PR2 adds the three families the money views need, all still DB-free:
 *   - period maths (normalisePeriod / monthKeys / spendSeries),
 *   - rate-history maths (rateTimeline / trend),
 *   - import-row validation (validateImportRow), including the OHADA-mapping
 *     completeness rule that a row cannot be committed without,
 *   - the proof obligation an item places on a document (proofObligation).
 */

const LETTER = { REVENUE: "R", EXPENSE: "E", DISBURSEMENT: "D", ASSET: "A" };

/** Code letter for a direction ('X' for an unknown value — never minted). */
function directionLetter(direction) { return LETTER[direction] || "X"; }

/** "#D263" — letter from direction, serial zero-padded to at least 3 digits. */
function formatCode(direction, serial) {
  return `#${directionLetter(direction)}${String(serial).padStart(3, "0")}`;
}

/**
 * Title Case for a catalogue label (meeting 5, 01:44:14 — "Shipping Line
 * Charges", not "shipping line charges"), with the small words left small.
 *
 * The function now lives in packages/shared/text/title-case.js, unchanged:
 * the owner made Title Case the standard for every label on the public website
 * and the client portal too (tenant review 29 Sep 2026, D5), and one rule
 * applied in two places is one function, not two copies. Re-exported here so
 * the dictionary's callers and tests read it where they always have.
 *
 * The seed 90995 applies the identical rule in SQL to the rows already stored,
 * and tests/integration/dictionary-standard-rate.test.js runs both on the same
 * cases — change one and change the other.
 */
const { titleCase } = require("@praxis/shared/text/title-case");
const { moneyText } = require("../../../shared/text/figures");

/** A débours item always carries the flag; otherwise the explicit toggle wins. */
function resolveDisbursement(direction, isDisbursement) { return direction === "DISBURSEMENT" ? true : !!isDisbursement; }

const TIER_RANK = { BASIC: 1, ADVANCED: 2, FULL: 3 };
function tierRank(tier) { return TIER_RANK[tier] || 3; }

/**
 * Does an item tagged `itemTier` surface when the service is pulled at
 * `selected` tier? Nested: pulling ADVANCED yields BASIC + ADVANCED lines.
 */
function tierIncludes(selected, itemTier) { return tierRank(itemTier) <= tierRank(selected); }

/** A billable item that always needs a receipt but names no proof source. */
function needsAttention(item) {
  return item.receipt_requirement === "ALWAYS_REQUIRED" && !item.proof_source;
}

/* ═══════════════════ SPEND OVER A PERIOD — period maths ═══════════════════ */

/**
 * The three lenses, in the order the dossier reads them. `ACTUAL` is the
 * headline: estimated is what someone hoped, committed is what was promised to
 * a third party, actual is what the ledger says left the building.
 */
const SPEND_LENSES = ["estimated", "committed", "actual"];

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s) => typeof s === "string" && ISO_DAY.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));
const dayOf = (d) => d.toISOString().slice(0, 10);

/**
 * Resolve the requested window into a concrete [from, to] pair of ISO days.
 *
 * Defaults to the trailing twelve months INCLUDING the current one, because
 * that is the window a "how much does this line cost us?" question is actually
 * asking; an unbounded default would scan the whole ledger to answer it.
 *
 * `to` is inclusive — a period picker that says "August" means the whole of
 * August, so the repo's date predicates are `>= from AND <= to`, never `< to`.
 */
function normalisePeriod({ from = null, to = null, today = null } = {}) {
  const now = today && isDay(today) ? new Date(today + "T00:00:00Z") : new Date();
  const end = isDay(to) ? to : dayOf(now);
  let start;
  if (isDay(from)) {
    start = from;
  } else {
    const e = new Date(end + "T00:00:00Z");
    // 11 months back + the 1st = a 12-month window inclusive of `end`'s month.
    start = dayOf(new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth() - 11, 1)));
  }
  if (Date.parse(start) > Date.parse(end)) return { from: end, to: end, swapped: true };
  return { from: start, to: end, swapped: false };
}

/** Every "YYYY-MM" bucket the window touches, oldest first. Capped at 120. */
function monthKeys(from, to) {
  const a = new Date(from + "T00:00:00Z");
  const b = new Date(to + "T00:00:00Z");
  const out = [];
  const cur = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1));
  const last = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), 1);
  while (cur.getTime() <= last && out.length < 120) {
    out.push(cur.toISOString().slice(0, 7));
    cur.setUTCMonth(cur.getUTCMonth() + 1);
  }
  return out;
}

const n = (v) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/**
 * Merge the three per-lens month rollups onto ONE dense month axis.
 *
 * Dense, not sparse, and that is the point: a month in which nothing was spent
 * is a fact about the item, and a chart drawn from sparse rows silently closes
 * the gap and reports a flat line where there was a pause. Every month in the
 * window gets a row, zero-filled.
 *
 * @param {string[]} months     from monthKeys()
 * @param {object} byLens       { estimated: [{month, amount, count}], … }
 * @returns {{months: object[], totals: object}}
 */
function spendSeries(months, byLens = {}) {
  const index = {};
  for (const lens of SPEND_LENSES) {
    index[lens] = new Map();
    for (const r of byLens[lens] || []) index[lens].set(String(r.month).slice(0, 7), r);
  }
  const rows = months.map((month) => {
    const row = { month };
    for (const lens of SPEND_LENSES) {
      const hit = index[lens].get(month);
      row[lens] = hit ? n(hit.amount) : 0;
      row[`${lens}_count`] = hit ? n(hit.count) : 0;
    }
    return row;
  });
  const totals = {};
  for (const lens of SPEND_LENSES) {
    totals[lens] = rows.reduce((s, r) => s + r[lens], 0);
    totals[`${lens}_count`] = rows.reduce((s, r) => s + r[`${lens}_count`], 0);
  }
  // Headline = actual (KB: the ledger is the only lens that has actually
  // happened). variance is what was committed but has not yet been posted.
  totals.headline = totals.actual;
  totals.variance_committed_actual = totals.committed - totals.actual;
  totals.variance_estimated_actual = totals.estimated - totals.actual;
  return { months: rows, totals };
}

/* ═══════════════════ COST EVOLUTION — effective-dated rates ═══════════════ */

/**
 * Order an item's rate rows into a readable timeline, oldest first, marking the
 * one in force at `asOf`.
 *
 * "In force" is `effective_from <= asOf AND (effective_to IS NULL OR >= asOf)` —
 * the same window the tax-code picker uses. A row can be superseded (has an
 * effective_to) and still be the current one for a back-dated question, which is
 * why `asOf` is a parameter rather than `now()` baked in.
 */
function rateTimeline(rates = [], asOf = null) {
  return [...rates]
    .filter((r) => r && r.effective_from)
    .sort((a, b) => Date.parse(a.effective_from) - Date.parse(b.effective_from))
    .map((r) => ({ ...r, rate: n(r.rate), ...rateState(r, asOf) }));
}

/**
 * One rate row's state at `asOf` (today when absent) — the window above, for a
 * row on its own. The 360's Rates drill-in lists rows a page at a time rather
 * than as a timeline, and must still call "in force" exactly what the Cost &
 * evolution tab calls it.
 */
function rateState(r, asOf = null) {
  const t = Date.parse(isDay(asOf) ? asOf : dayOf(new Date()));
  const from = r && r.effective_from ? Date.parse(r.effective_from) : NaN;
  const to = r && r.effective_to ? Date.parse(r.effective_to) : Infinity;
  return { in_force: from <= t && t <= to, superseded: !!(r && r.effective_to) };
}

/**
 * The rate a series charges today: the NEWEST point in force (services audit
 * ER-02). Points come oldest first, so where two overlap (a legacy row the one
 * supersede path never wrote) the last one wins, exactly as costing's
 * `expense_rate.rules.pickRate` picks it, and the grid cannot show a figure
 * costing does not use.
 */
function currentPoint(points = []) {
  for (let i = points.length - 1; i >= 0; i -= 1) if (points[i] && points[i].in_force) return points[i];
  return null;
}

/** The first point that starts after `asOf` (today when absent): a rate set
 *  for later, which the grid shows as "From dd/mm/yyyy" (ER-05). */
function upcomingPoint(points = [], asOf = null) {
  const t = Date.parse(isDay(asOf) ? asOf : dayOf(new Date()));
  return points.find((p) => p && p.effective_from && Date.parse(p.effective_from) > t) || null;
}

/**
 * First → last movement across a timeline. Returns nulls rather than 0 when
 * there is nothing to compare: "no change" and "only one data point" are
 * different answers and a chart that renders 0% for both is lying.
 */
function rateTrend(points = []) {
  const vals = points.map((p) => n(p.rate)).filter((v) => Number.isFinite(v));
  if (vals.length === 0) return { first: null, last: null, delta: null, delta_pct: null, direction: "flat", points: 0 };
  const first = vals[0];
  const last = vals[vals.length - 1];
  const delta = last - first;
  const pct = first === 0 ? null : (delta / Math.abs(first)) * 100;
  return {
    first, last, delta,
    delta_pct: pct === null ? null : Math.round(pct * 100) / 100,
    direction: delta > 0 ? "up" : delta < 0 ? "down" : "flat",
    points: vals.length,
  };
}

/**
 * The day before `effectiveFrom` — where a superseded rate's window closes, so
 * the series is continuous with no overlapping day. Mirrors
 * tax_jurisdiction.service.supersedeCode, deliberately: an item's rate history
 * and a tax code's history are the same discipline and must not drift apart.
 */
function dayBefore(effectiveFrom) {
  return dayOf(new Date(Date.parse(effectiveFrom + "T00:00:00Z") - 86400000));
}

/* ═══════════════════ PROOF OBLIGATIONS (compliance hook) ═══════════════════ */

/**
 * Does this catalogue line demand a supporting document, and why?
 *
 * Two independent triggers, and they are NOT the same claim:
 *   receipt_requirement = ALWAYS_REQUIRED  → a third-party receipt must exist
 *   requires_justification = true          → the spender must explain the spend
 * An item can set either, both, or neither. CONDITIONALLY_REQUIRED is
 * deliberately NOT an obligation here: "it depends" cannot be decided from the
 * catalogue row alone, and a flag raised on a maybe is noise.
 */
function proofObligation(item = {}) {
  const reasons = [];
  if (item.receipt_requirement === "ALWAYS_REQUIRED") reasons.push("ALWAYS_REQUIRED");
  if (item.requires_justification === true) reasons.push("REQUIRES_JUSTIFICATION");
  return {
    required: reasons.length > 0,
    reasons,
    // WARN, never RED. This is advisory (§Q4): a missing receipt must not block
    // a disbursement that operations need today — it must be visible and chased.
    severity: reasons.length > 0 ? "WARN" : null,
  };
}

/** An obliged item used on a document line that carries no proof_vault_id. */
function missingProof(item, line = {}) {
  if (!proofObligation(item).required) return false;
  return !line.proof_vault_id;
}

/** Who gives the paper, in words. A person reads this in a notification, so no
 *  code, neither here nor for the charge. */
const PROOF_SOURCE = {
  en: {
    CARRIER_AIRLINE: "carrier or airline", PORT_TERMINAL: "port or terminal", GOVERNMENT_AUTHORITY: "government or customs",
    THIRD_PARTY_VENDOR: "third-party vendor", INTERNAL_SERVICE: "internal service",
  },
  fr: {
    CARRIER_AIRLINE: "compagnie de transport", PORT_TERMINAL: "terminal portuaire", GOVERNMENT_AUTHORITY: "administration",
    THIRD_PARTY_VENDOR: "prestataire", INTERNAL_SERVICE: "service interne",
  },
};

/**
 * One sentence for the flag and the notification, the same in both on purpose.
 * It names the charge and the amount; the record is named by the card or the
 * bell that shows it, and is what they open. A charge the dictionary asks
 * nothing for is here because somebody ticked its line.
 */
function proofMessage(item, { amount, currency = "XAF" }) {
  const what = item.label_en || item.label_fr || item.code;
  const from = item.proof_source ? ` Expected source: ${PROOF_SOURCE.en[item.proof_source] || item.proof_source}.` : "";
  if (item.receipt_requirement === "ALWAYS_REQUIRED") return `${what} (${moneyText(amount, currency)}) always requires a receipt, and none is attached yet.${from}`;
  return item.requires_justification === true
    ? `${what} (${moneyText(amount, currency)}) requires a written justification, and none is attached yet.${from}`
    : `${what} (${moneyText(amount, currency)}) needs a receipt, and none is attached yet.${from}`;
}

/** The same sentence for a reader of French (WSP-03). */
function proofMessageFr(item, { amount, currency = "XAF" }) {
  const what = item.label_fr || item.label_en || item.code;
  const money = moneyText(amount, currency, "fr");
  const from = item.proof_source ? ` Source attendue\u00a0: ${PROOF_SOURCE.fr[item.proof_source] || item.proof_source}.` : "";
  if (item.receipt_requirement === "ALWAYS_REQUIRED") return `${what} (${money}) exige toujours un reçu, et aucun n'est encore joint.${from}`;
  if (item.requires_justification === true) return `${what} (${money}) exige une justification écrite, et aucune n'est encore jointe.${from}`;
  return `${what} (${money}) demande un reçu, et aucun n'est encore joint.${from}`;
}

/* ═══════════════════ BULK IMPORT — the row contract ═══════════════════════ */

const CATEGORIES = ["disbursement", "service", "overhead", "asset", "other"];
const DIRECTIONS = ["REVENUE", "EXPENSE", "DISBURSEMENT", "ASSET"];
const APPLICABILITIES = ["SERVICE_SCOPED", "ANY_OPERATIONS", "NON_OPERATIONAL"];
const RECEIPTS = ["ALWAYS_REQUIRED", "CONDITIONALLY_REQUIRED", "NOT_REQUIRED"];
const PROVIDER_KINDS = ["SHIPPING_LINE", "CUSTOMS_AUTHORITY", "PORT_TERMINAL", "OTHER"];
const CONTEXTS = ["sale", "purchase", "disbursement"];
const TIERS = ["BASIC", "ADVANCED", "FULL"];

/**
 * The spreadsheet contract, in ONE place, because the template writer, the
 * parser and the error-file writer must agree on it exactly. A column added
 * here appears in all three.
 *
 * `enum` drives the Excel data-validation dropdown; `required` drives the
 * per-row rejection. `code` is absent by design — it is minted server-side from
 * the direction (#<L><NNN>), so a spreadsheet cannot smuggle one in.
 *
 * `fr` is the column in the French template: its header, its width where the
 * French is longer, and `words`, what its dropdown offers for each code. The
 * parser turns such a word back into its code, so everything below reads codes
 * whichever template was filled in. `were` holds a word that changed since: a
 * template somebody downloaded before still reads. The words are the screen's own
 * (client/src/features/masterdata/financial-dictionary-labels.ts).
 */
const IMPORT_COLUMNS = [
  { key: "label_fr", header: "Name (FR) *", fr: { header: "Nom (FR) *" }, width: 32, required: true },
  { key: "label_en", header: "Name (EN)", fr: { header: "Nom (EN)" }, width: 32 },
  {
    key: "category", header: "Category *", width: 14, required: true, enum: CATEGORIES,
    fr: { header: "Catégorie *", width: 18, words: { disbursement: "Débours", service: "Service", overhead: "Frais généraux", asset: "Actif", other: "Autre" }, were: { asset: ["Immobilisation"] } },
  },
  {
    key: "direction", header: "Direction *", width: 14, required: true, enum: DIRECTIONS,
    fr: { header: "Nature *", width: 20, words: { REVENUE: "Prestation", EXPENSE: "Dépense", DISBURSEMENT: "Débours", ASSET: "Actif" }, were: { REVENUE: ["Chiffre d'affaires"], ASSET: ["Immobilisation"] } },
  },
  { key: "subcategory", header: "Sub-category", fr: { header: "Sous-catégorie" }, width: 20, ref: "SUBCATEGORY" },
  {
    key: "applicability_mode", header: "Applicability", width: 20, enum: APPLICABILITIES,
    fr: { header: "Applicabilité", width: 32, words: { SERVICE_SCOPED: "Lié à des services", ANY_OPERATIONS: "Toute opération", NON_OPERATIONAL: "Frais généraux / administration" } },
  },
  { key: "service_type_keys", header: "Service keys (comma)", fr: { header: "Clés de service (séparées par une virgule)", width: 42 }, width: 26 },
  { key: "tier", header: "Tier", fr: { header: "Palier", words: { BASIC: "Basique", ADVANCED: "Avancé", FULL: "Complet" } }, width: 12, enum: TIERS },
  { key: "unit_of_measure", header: "Unit", fr: { header: "Unité" }, width: 16, ref: "UNIT" },
  { key: "default_price", header: "Default price", fr: { header: "Tarif standard", width: 16 }, aliases: ["Prix par défaut"], width: 14, number: true },
  { key: "currency", header: "Currency", fr: { header: "Devise" }, width: 10 },
  { key: "is_billable", header: "Billable (Y/N)", fr: { header: "Facturable (O/N)", width: 18 }, width: 14, bool: true },
  { key: "provider_kind", header: "Provider kind", fr: { header: "Type de prestataire", width: 22 }, width: 20, ref: "PROVIDER_KIND" },
  { key: "proof_source", header: "Proof source", fr: { header: "Source du justificatif", width: 24 }, width: 22, ref: "PROOF_SOURCE" },
  {
    key: "receipt_requirement", header: "Receipt requirement", width: 24, enum: RECEIPTS,
    fr: { header: "Reçu à fournir", words: { ALWAYS_REQUIRED: "Toujours exigé", CONDITIONALLY_REQUIRED: "Exigé sous condition", NOT_REQUIRED: "Non requis" } },
  },
  { key: "requires_justification", header: "Justification (Y/N)", fr: { header: "Justification exigée (O/N)", width: 26 }, width: 18, bool: true },
  { key: "disbursement_vat_transparent", header: "Show upstream VAT (Y/N)", fr: { header: "Montrer la TVA du fournisseur (O/N)", width: 34 }, width: 22, bool: true },
  { key: "description", header: "Description", fr: { header: "Description" }, width: 40 },
  // OHADA mapping — one debit/credit pair per context. At least one complete
  // pair is what makes a row importable at all (see validateImportRow).
  { key: "sale_debit", header: "Sale · debit account", fr: { header: "Vente · compte débité", width: 22 }, width: 20, account: true },
  { key: "sale_credit", header: "Sale · credit account", fr: { header: "Vente · compte crédité", width: 22 }, width: 20, account: true },
  { key: "sale_tax_code", header: "Sale · tax code", fr: { header: "Vente · code de taxe", width: 20 }, width: 16, taxCode: true },
  { key: "purchase_debit", header: "Purchase · debit account", fr: { header: "Achat · compte débité" }, width: 22, account: true },
  { key: "purchase_credit", header: "Purchase · credit account", fr: { header: "Achat · compte crédité" }, width: 22, account: true },
  { key: "purchase_tax_code", header: "Purchase · tax code", fr: { header: "Achat · code de taxe", width: 20 }, width: 18, taxCode: true },
  { key: "disbursement_debit", header: "Disbursement · debit account", fr: { header: "Débours · compte débité" }, width: 24, account: true },
  { key: "disbursement_credit", header: "Disbursement · credit account", fr: { header: "Débours · compte crédité" }, width: 24, account: true },
];

const str = (v) => (v === null || v === undefined ? "" : String(typeof v === "object" && v.text ? v.text : v).trim());
const upper = (v) => str(v).toUpperCase();

/** Y/yes/true/1/oui → true; N/no/false/0/non → false; blank → undefined. */
function parseBool(v) {
  const s = str(v).toLowerCase();
  if (s === "") return undefined;
  if (["y", "yes", "true", "1", "oui", "o", "x"].includes(s)) return true;
  if (["n", "no", "false", "0", "non"].includes(s)) return false;
  return null; // unparseable — the caller rejects the row
}

/** A spreadsheet number, tolerant of "1 250,50" and "1,250.50". Blank → undefined. */
function parseNumber(v) {
  if (v === null || v === undefined || v === "") return undefined;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = str(v).replace(/\s/g, "");
  // "1.250,50" (fr) → the comma is the decimal separator; "1,250.50" (en) → it isn't.
  const norm = /,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const x = Number(norm);
  return Number.isFinite(x) ? x : null;
}

const splitList = (v) => str(v).split(/[,;|]/).map((s) => s.trim()).filter(Boolean);

/**
 * Validate ONE spreadsheet row against the catalogue contract and the tenant's
 * reference data. Pure: the caller supplies what exists (`ctx`), this decides.
 *
 * THE RULE THAT MATTERS — OHADA-mapping completeness. A dictionary item without
 * a posting rule is not a lesser item, it is an unusable one: the moment it
 * lands on an invoice the determination engine has nowhere to post it and the
 * document fails. `create()` already refuses one over HTTP; an import that let
 * it through would be a bulk loader for broken catalogue rows. So a row needs
 * at least ONE context with BOTH a debit and a credit, and any context the user
 * has half-filled is an error rather than a silent drop — a row with a purchase
 * debit and no purchase credit is a typo, not a decision.
 *
 * @param {object} raw   header-keyed cell values (see IMPORT_COLUMNS)
 * @param {object} ctx   { accounts:Set<code>, taxCodes:Map<code,id>,
 *                         serviceTypes:Map<key,id>,
 *                         refs?:{ SUBCATEGORY, UNIT, PROOF_SOURCE, PROVIDER_KIND: Set<code> },
 *                         existingLabels?:Map<lower label, code> }
 *   A reference list that is supplied is checked (services audit FD-12): a
 *   unit or provider kind the company does not have was saved before and then
 *   showed as a raw code everywhere. Without it, only the fixed lists apply.
 * @returns {{valid:boolean, reasons:string[], data:object|null}}
 */
function validateImportRow(raw = {}, ctx = {}) {
  const accounts = ctx.accounts instanceof Set ? ctx.accounts : new Set(ctx.accounts || []);
  const taxCodes = ctx.taxCodes instanceof Map ? ctx.taxCodes : new Map(Object.entries(ctx.taxCodes || {}));
  const serviceTypes = ctx.serviceTypes instanceof Map ? ctx.serviceTypes : new Map(Object.entries(ctx.serviceTypes || {}));
  const reasons = [];
  const out = {};

  // ── identity + enums ──
  out.label_fr = str(raw.label_fr);
  if (!out.label_fr) reasons.push("Name (FR) is required");
  const labelEn = str(raw.label_en);
  if (labelEn) out.label_en = labelEn;
  const desc = str(raw.description);
  if (desc) out.description = desc;

  out.category = str(raw.category).toLowerCase();
  if (!out.category) reasons.push("Category is required");
  else if (!CATEGORIES.includes(out.category)) reasons.push(`Category "${out.category}" is not one of ${CATEGORIES.join(", ")}`);

  out.direction = upper(raw.direction);
  if (!out.direction) reasons.push("Direction is required");
  else if (!DIRECTIONS.includes(out.direction)) reasons.push(`Direction "${out.direction}" is not one of ${DIRECTIONS.join(", ")}`);

  const applic = upper(raw.applicability_mode);
  if (applic) {
    if (!APPLICABILITIES.includes(applic)) reasons.push(`Applicability "${applic}" is not one of ${APPLICABILITIES.join(", ")}`);
    else out.applicability_mode = applic;
  }
  const receipt = upper(raw.receipt_requirement);
  if (receipt) {
    if (!RECEIPTS.includes(receipt)) reasons.push(`Receipt requirement "${receipt}" is not one of ${RECEIPTS.join(", ")}`);
    else out.receipt_requirement = receipt;
  }
  const refs = ctx.refs || {};
  const known = (kind) => (refs[kind] instanceof Set ? refs[kind] : Array.isArray(refs[kind]) ? new Set(refs[kind]) : null);
  const provider = upper(raw.provider_kind);
  if (provider) {
    const kinds = known("PROVIDER_KIND") || new Set(PROVIDER_KINDS);
    if (!kinds.has(provider)) reasons.push(`Provider kind "${provider}" is not in your list (${[...kinds].join(", ")})`);
    else out.provider_kind = provider;
  }
  for (const [k, kind, label] of [["subcategory", "SUBCATEGORY", "Sub-category"], ["unit_of_measure", "UNIT", "Unit"], ["proof_source", "PROOF_SOURCE", "Proof source"]]) {
    const v = upper(raw[k]);
    if (!v) continue;
    const list = known(kind);
    if (list && !list.has(v)) reasons.push(`${label} "${v}" is not in your list. Add it in Operating Standards first`);
    else out[k] = v;
  }

  // ── numbers / booleans ──
  const price = parseNumber(raw.default_price);
  if (price === null) reasons.push(`Default price "${str(raw.default_price)}" is not a number`);
  else if (price !== undefined) {
    if (price < 0) reasons.push("Default price cannot be negative");
    else out.default_price = price;
  }
  const currency = upper(raw.currency);
  if (currency) {
    if (currency.length !== 3) reasons.push(`Currency "${currency}" must be a 3-letter code`);
    else out.currency = currency;
  }
  for (const [k, label] of [["is_billable", "Billable"], ["requires_justification", "Justification"], ["disbursement_vat_transparent", "Show upstream VAT"]]) {
    const b = parseBool(raw[k]);
    if (b === null) reasons.push(`${label} must be Y or N (got "${str(raw[k])}")`);
    else if (b !== undefined) out[k] = b;
  }

  // ── service tiers ──
  const keys = splitList(raw.service_type_keys);
  const tier = upper(raw.tier) || "BASIC";
  if (tier && !TIERS.includes(tier)) reasons.push(`Tier "${tier}" is not one of ${TIERS.join(", ")}`);
  const tiers = [];
  for (const key of keys) {
    const id = serviceTypes.get(key) || serviceTypes.get(key.toUpperCase());
    if (!id) reasons.push(`Service type "${key}" does not exist`);
    else tiers.push({ service_type_id: id, service_key: key, tier: TIERS.includes(tier) ? tier : "BASIC" });
  }
  out.service_tiers = tiers;
  if ((out.applicability_mode || "") === "SERVICE_SCOPED" && tiers.length === 0) {
    reasons.push("A SERVICE_SCOPED row must name at least one service key");
  }

  // ── OHADA mapping ──
  const postingRules = [];
  for (const ctxName of CONTEXTS) {
    const debit = str(raw[`${ctxName}_debit`]);
    const credit = str(raw[`${ctxName}_credit`]);
    const taxRaw = str(raw[`${ctxName}_tax_code`]);
    if (!debit && !credit && !taxRaw) continue;
    if (!debit || !credit) {
      const missing = !debit && !credit ? "both are empty" : debit ? "the credit account is empty" : "the debit account is empty";
      reasons.push(`${ctxName}: both a debit and a credit account are required (${missing})`);
      continue;
    }
    let bad = false;
    const unknown = (code) => accounts.size > 0 && !accounts.has(code);
    if (unknown(debit)) { reasons.push(`${ctxName}: debit account "${debit}" is not a postable account`); bad = true; }
    if (unknown(credit)) { reasons.push(`${ctxName}: credit account "${credit}" is not a postable account`); bad = true; }
    let taxCodeId = null;
    if (taxRaw) {
      taxCodeId = taxCodes.get(taxRaw) || taxCodes.get(taxRaw.toUpperCase()) || null;
      if (!taxCodeId) { reasons.push(`${ctxName}: tax code "${taxRaw}" does not exist`); bad = true; }
    }
    if (!bad) postingRules.push({ applies_context: ctxName, debit_account: debit, credit_account: credit, tax_code_id: taxCodeId });
  }
  if (postingRules.length === 0) {
    // An import may leave the posting for the AI to suggest (meeting 6, F8):
    // the row is valid PENDING a posting the person accepts in the preview —
    // unless the sheet tried to give one and got it wrong (a reason above).
    const triedAndFailed = reasons.some((r) => /^(sale|purchase|disbursement):/.test(r));
    if (ctx.allowMissingPosting && !triedAndFailed) out.needs_posting = true;
    else reasons.push("No posting: a row needs at least one context (sale, purchase or disbursement) with both a debit and a credit account");
  }
  out.posting_rules = postingRules;

  // A billable line needs a Sale rule (services audit FD-01, D4): an invoice
  // posts every line through it. Billable left blank follows the rules: a row
  // with a Sale rule is billable, one without is not. A row waiting for the AI
  // keeps a blank blank, so the suggestion decides it once accepted.
  if (postingRules.length) {
    const hasSale = postingRules.some((pr) => pr.applies_context === "sale");
    if (out.is_billable === undefined) out.is_billable = hasSale;
    else if (out.is_billable === true && !hasSale) {
      reasons.push("Billable is Y but there is no Sale rule. Add the Sale accounts, or set Billable to N");
    }
  }

  // A name already in the dictionary is a second line for the same thing (FD-12).
  const existing = ctx.existingLabels instanceof Map ? ctx.existingLabels : null;
  if (existing && out.label_fr && existing.has(out.label_fr.toLowerCase())) {
    reasons.push(`Already in the dictionary as ${existing.get(out.label_fr.toLowerCase())}`);
  }

  // A débours line always carries the flag — same rule as the HTTP path.
  if (DIRECTIONS.includes(out.direction)) out.is_disbursement = resolveDisbursement(out.direction, out.is_disbursement);

  return { valid: reasons.length === 0, reasons, data: reasons.length === 0 ? out : null };
}

/**
 * Split a parsed sheet into what can be committed and what cannot, preserving
 * the 1-based spreadsheet row number so the staging table and the error file
 * point at the line the user is looking at.
 *
 * Duplicate labels WITHIN the upload are rejected rather than silently merged:
 * two rows claiming the same name are a copy-paste mistake far more often than
 * an intent to create two identically-named lines, and minting two codes for
 * them makes the mistake permanent.
 */
function partitionImport(rows = [], ctx = {}) {
  const valid = [];
  const rejected = [];
  const seen = new Map();
  rows.forEach((r, i) => {
    const rowNumber = r.__row || i + 2; // +2: 1-based, and row 1 is the header
    const res = validateImportRow(r, ctx);
    const key = str(r.label_fr).toLowerCase();
    if (key && seen.has(key)) {
      rejected.push({ row: rowNumber, reasons: [...res.reasons, `Duplicate of row ${seen.get(key)} in this file (same Name (FR))`], raw: r });
      return;
    }
    if (key) seen.set(key, rowNumber);
    if (res.valid) valid.push({ row: rowNumber, data: res.data, raw: r });
    else rejected.push({ row: rowNumber, reasons: res.reasons, raw: r });
  });
  return { valid, rejected };
}

module.exports = {
  directionLetter, formatCode, titleCase, resolveDisbursement, tierRank, tierIncludes, needsAttention,
  // spend
  SPEND_LENSES, normalisePeriod, monthKeys, spendSeries,
  // cost evolution
  rateTimeline, rateState, rateTrend, dayBefore, currentPoint, upcomingPoint,
  // compliance
  proofObligation, missingProof, proofMessage, proofMessageFr,
  // import
  IMPORT_COLUMNS, CATEGORIES, DIRECTIONS, APPLICABILITIES, RECEIPTS, PROVIDER_KINDS, CONTEXTS, TIERS,
  parseBool, parseNumber, validateImportRow, partitionImport,
};
