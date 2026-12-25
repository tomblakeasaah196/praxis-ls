/**
 * A quotation in another currency, as its invoice bills it (E2E-74).
 *
 * Invoices are in francs. The rate is fixed the day the quotation is first
 * sent, printed on it and used by its invoice, so the client pays what they
 * accepted and the company carries any change in between (owner, 23/12/2026).
 *
 * ONE conversion for the invoice made from the quotation and for the check of
 * an invoice against it: worked out in two places, a quotation could be refused
 * against itself.
 */
"use strict";

const { lineMoney, rounding: { round, sumOf } } = require("@praxis/shared");
const currencySvc = require("../../modules/master/currency/currency.service");
const { BASE, isBase, spread } = require("./foreign-currency");
const { decimalsTable } = require("./currency-decimals");

/**
 * What one unit of the quotation's currency is worth on its invoice: the rate
 * it was sent with. One sent in euros before that was kept reads the legal
 * parity, which never changes; any other has none, and null says so.
 */
function rateOf(q) {
  if (isBase(q.currency)) return 1;
  return Number(q.fx_rate) > 0 ? Number(q.fx_rate) : currencySvc.parityToXaf(String(q.currency).trim().toUpperCase(), null);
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

module.exports = { rateOf, linesInFrancs };
