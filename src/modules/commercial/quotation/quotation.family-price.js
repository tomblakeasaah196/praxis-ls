/**
 * The price typed for a family (launch review, QUO-07): what is kept on the
 * quotation (`family_prices`, 15825), and the lines it is shared over.
 *
 * The arithmetic and the refusals are packages/shared `quotation`
 * (`holdFamilyPrices`), which the worksheet runs as a price is typed. Here is
 * what only the server knows: the family of each stored line, its real VAT
 * rate, and a caller that has never heard of family prices.
 */
"use strict";

const { quotation: shared, rounding: { round, sumOf }, lineMoney } = require("@praxis/shared");
const { resolveHeading } = require("../../../services/documents/templates/client-headings");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");
const repo = require("./quotation.repo");

const isObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** The prices that count: of families that print as One Price, whole in the currency. */
function pricesFor(prices, billing, decimals) {
  const out = {};
  for (const [key, price] of Object.entries(isObject(prices) ? prices : {})) {
    const amount = Number(price);
    if (isObject(billing) && billing[key] === "PRICE" && Number.isFinite(amount) && amount >= 0) out[key] = round(amount, decimals);
  }
  return out;
}

const sameIn = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

/** What each family's lines came to by their prices for one, as a screen that knows no family price adds them. */
const typedSums = (lines, keyOf, decimals) => (key) =>
  sumOf(lines.filter((l) => keyOf(l) === key).map((l) => lineMoney.lineAmount({ ...l, line_ht: null }, decimals)), decimals);

/**
 * The family prices after a save that did not mention them: a tab opened before
 * the release, or an assistant. Untouched lines leave the price as it is; lines
 * it priced otherwise say what the family is sold at now.
 */
function pricesTypedOver(prices, { was, now, keyOf, decimals }) {
  const before = typedSums(was, keyOf, decimals);
  const after = typedSums(now, keyOf, decimals);
  return Object.fromEntries(Object.entries(prices).map(([key, price]) => [key, before(key) === after(key) ? price : after(key)]));
}

/** Refuse a family that cannot be sold at its price: which one, why, and what to do. */
function assertHeld(refused, nameOf) {
  const [first] = Object.entries(refused);
  if (!first) return;
  const [key, reason] = first;
  const { en: family, fr } = nameOf(key);
  const why = shared.FAMILY_PRICE_REFUSALS[reason];
  throw new AppError("FAMILY_PRICE_REFUSED", `Check the price of ${family}. ${why}`, 422, { family: key, family_en: family, family_fr: fr, reason });
}

/** What tells two VAT rates apart. A code with no rate of its own takes the company's. */
const vatOf = (l) => {
  if (!l.tax_code_id) return 0;
  return l.tax_rate_percent === null || l.tax_rate_percent === undefined ? "company" : Number(l.tax_rate_percent);
};

/**
 * Share the quotation's family prices over its lines, just written: each
 * service gets its exact amount (`line_ht`) and the price for one that goes
 * with it. `was`: the lines before a save that sent no family prices. Returns
 * the lines as they now stand.
 */
async function hold(client, quotation, { decimals, was = null }) {
  const lines = await repo.listLines(client, quotation.quotation_id);
  const kept = isObject(quotation.family_prices) ? quotation.family_prices : {};
  if (!Object.keys(kept).length) return lines;
  const registry = await repo.headingRegistry(client);
  const keyOf = (l) => resolveHeading(l, registry).key;
  const here = new Set(lines.map(keyOf));
  let prices = pricesFor(kept, quotation.family_billing, decimals);
  if (was) prices = pricesTypedOver(prices, { was, now: lines, keyOf, decimals });
  // A family whose last line went has nothing left to price.
  prices = Object.fromEntries(Object.entries(prices).filter(([key]) => here.has(key)));
  if (!sameIn(prices, kept)) await repo.update(client, quotation.quotation_id, { family_prices: JSON.stringify(prices) });

  const held = shared.holdFamilyPrices(lines, prices, { keyOf, vatOf, decimals });
  assertHeld(held.refused, (key) => resolveHeading(lines.find((l) => keyOf(l) === key), registry));
  for (let i = 0; i < lines.length; i += 1) {
    const { unit_price, line_ht } = held.lines[i];
    if (held.lines[i] !== lines[i]) await repo.updateLine(client, lines[i].quotation_line_id, { unit_price, line_ht });
  }
  return held.lines;
}

/**
 * How many of each family the client accepted, for the invoice made from it,
 * with the price for one its francs come to; null when none was typed. `lines`
 * are the quotation's in francs. An amount no price for one comes to is left
 * out: the invoice then says one, as the quotation did.
 */
async function unitsInFrancs(client, quotation, lines) {
  const typed = isObject(quotation.family_units) ? quotation.family_units : {};
  if (!Object.keys(typed).length) return null;
  const registry = await repo.headingRegistry(client);
  const decimals = await decimalsOf(client, "XAF");
  const out = {};
  for (const [key, unit] of Object.entries(typed)) {
    const own = lines.filter((l) => resolveHeading(l, registry).key === key);
    if (!own.length) continue;
    const amounts = own.map((l) => lineMoney.lineAmount(l, decimals));
    const rows = own.map((l, i) => ({ qty: l.qty, unit: lineMoney.unitBilled(l, amounts[i]) }));
    const one = shared.familyUnit(rows, sumOf(amounts, decimals), { typed: unit, decimals });
    if (one.exact) out[key] = { qty: one.qty, unit_price: one.unit };
  }
  return Object.keys(out).length ? out : null;
}

module.exports = { hold, unitsInFrancs, pricesFor, pricesTypedOver, sameIn };
