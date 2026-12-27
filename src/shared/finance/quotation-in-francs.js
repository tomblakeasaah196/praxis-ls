/**
 * A quotation in another currency: the rate it is approved with, and what its
 * invoice bills (E2E-74).
 *
 * Invoices are in francs. The rate is fixed the day the quotation is approved,
 * because our signature covers it (QUO-7, 27/12/2026; before that, the day it
 * was sent), printed on it and used by its invoice, so the client pays what they
 * accepted and the company carries any change in between (owner, 23/12/2026).
 *
 * ONE conversion for the invoice made from the quotation and for the check of
 * an invoice against it: worked out in two places, a quotation could be refused
 * against itself.
 */
"use strict";

const { lineMoney, rounding: { round, sumOf } } = require("@praxis/shared");
const currencySvc = require("../../modules/master/currency/currency.service");
const { companyToday } = require("../../services/documents/numbering.service");
const { BASE, isBase, rateOrNull, rateToBase, spread } = require("./foreign-currency");
const { decimalsTable } = require("./currency-decimals");

/** A rate as it can be written out: what the client reads is exactly what their invoice is worked out with. */
const written = (rate) => round(rate, rate >= 1 ? 6 : 8);
const fixedOn = (q) => (Number(q.fx_rate) > 0 ? Number(q.fx_rate) : null);

/**
 * What one unit of the quotation's currency is worth on its invoice: the rate
 * it was sent with. One sent in euros before that was kept reads the legal
 * parity, which never changes; any other has none, and null says so.
 */
function rateOf(q) {
  if (isBase(q.currency)) return 1;
  return fixedOn(q) ?? currencySvc.parityToXaf(String(q.currency).trim().toUpperCase(), null);
}

/**
 * The rate to keep with a quotation that is approved: today's, the first time.
 * Sent again, it keeps the one its client already holds. A currency with no
 * rate cannot be promised in francs, so it is refused here, before it leaves.
 */
async function fixRate(client, q) {
  if (isBase(q.currency) || fixedOn(q) !== null) return {};
  return { fx_rate: written(await rateToBase(client, q.currency, await companyToday(client, q.entity_id || null))) };
}

/**
 * What the page and the screen say about the rate: `{ rate, fixed }`, or null
 * for a quotation in francs and when no rate is known. A draft shows today's,
 * which is what it would be sent with.
 */
async function rateSaid(client, q) {
  if (isBase(q.currency)) return null;
  const kept = fixedOn(q);
  if (kept !== null) return { rate: kept, fixed: true };
  const rate = q.status === "DRAFT" ? await rateOrNull(client, q.currency, await companyToday(client, q.entity_id || null)) : rateOf(q);
  return rate === null ? null : { rate: written(rate), fixed: false };
}

/**
 * Its lines in francs, or null when nobody fixed a rate. The whole is turned
 * into francs once and shared over the lines, so they add up to it to the
 * franc: `line_ht` is each one's exact share, and the price for one beside it
 * keeps two decimals, as on any invoice.
 */
async function linesInFrancs(client, quotation, lines) {
  if (isBase(quotation.currency)) return lines;
  const rate = rateOf(quotation);
  if (rate === null) return null;
  const decimals = await decimalsTable(client);
  const [own, francs] = [decimals(quotation.currency), decimals(BASE)];
  const amounts = lines.map((l) => lineMoney.lineAmount(l, own));
  const shares = spread(amounts, round(sumOf(amounts, own) * rate, francs), francs);
  return lines.map((l, i) => {
    const vat = lineMoney.supplierVatOf(l, own);
    const supplierVat = vat > 0 ? round(vat * rate, francs) : null;
    return {
      ...l,
      line_ht: shares[i],
      supplier_vat_amount: supplierVat,
      unit_price: round((shares[i] - (supplierVat || 0)) / (Number(l.qty) || 1), 2),
    };
  });
}

module.exports = { rateOf, fixRate, rateSaid, linesInFrancs };
