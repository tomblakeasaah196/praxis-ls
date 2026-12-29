/**
 * Billing › Invoices › By File (BIL-01): what each operations file was quoted,
 * billed, received and has left to pay, one row for each. The figures are in
 * final_invoice.by-file.repo.js; this adds what the client accepted, in francs
 * as its invoice is.
 *
 * It says totals, and never compares an invoice with the quotation line by line
 * (decision D9).
 */
"use strict";
const { rounding: { round, sumOf } } = require("@praxis/shared");
const { rateOf } = require("../../../shared/finance/quotation-in-francs");
const { BASE } = require("../../../shared/finance/foreign-currency");
const { decimalsTable } = require("../../../shared/finance/currency-decimals");
const repo = require("./final_invoice.by-file.repo");

const FIGURES = ["billed", "received", "left_to_pay", "paid_ahead"];
const inNumbers = (row) => ({ ...row, ...Object.fromEntries(FIGURES.map((k) => [k, Number(row[k])])) });

async function listPaged(client, query = {}) {
  const { rows, total } = await repo.listPaged(client, query);
  const quotations = await repo.quotationsOf(client, rows.map((r) => r.dossier_id));
  const decimals = (await decimalsTable(client))(BASE);
  return {
    total,
    rows: rows.map((row) => {
      const own = quotations.filter((q) => q.dossier_id === row.dossier_id);
      const francs = own.map((q) => {
        const rate = rateOf(q);
        return rate === null ? null : round(Number(q.total_ttc) * rate, decimals);
      });
      return {
        ...inNumbers(row),
        /** Null with no accepted quotation, or with one nobody fixed a rate for: its own amount is said instead. */
        quoted: own.length && !francs.includes(null) ? sumOf(francs, decimals) : null,
        quotations: own.map((q) => ({ quotation_id: q.quotation_id, doc_number: q.doc_number, currency: q.currency, total_ttc: Number(q.total_ttc) })),
      };
    }),
  };
}

const totals = async (client, query = {}) => inNumbers(await repo.totals(client, query));

module.exports = { listPaged, totals };
