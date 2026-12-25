/**
 * @praxis/shared `lineMoney`, in SQL: what a line of a quotation or an invoice
 * comes to, and which charges a client is ever billed. One twin each, held to
 * the rule by tests/integration/quotation-supplier-vat.test.js.
 */
"use strict";

const COLUMNS = new Set(["unit_price", "unit_cost"]);

/**
 * `lineMoney.lineAmount` (by `unit_price`) or `lineMoney.lineCost` (by
 * `unit_cost`), rounded line by line as they are. A charge passed on carries
 * the supplier's VAT (15775); a service carries none.
 */
function lineAmountSql(alias, column) {
  if (!COLUMNS.has(column)) throw new Error(`lineAmountSql: unknown column "${column}"`);
  return `(ROUND(${alias}.qty * COALESCE(${alias}.${column}, 0), 2) + CASE WHEN ${alias}.is_disbursement THEN COALESCE(${alias}.supplier_vat_amount, 0) ELSE 0 END)`;
}

/** True for a catalogue charge a client may be billed: the opposite of `lineMoney.neverBilled`. */
const billedSql = (alias) =>
  `(${alias}.is_billable IS NOT FALSE AND (${alias}.is_disbursement = true OR ${alias}.direction NOT IN ('EXPENSE', 'ASSET')))`;

module.exports = { lineAmountSql, billedSql };
