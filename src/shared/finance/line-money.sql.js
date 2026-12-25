/**
 * @praxis/shared `lineMoney`, in SQL: what a line of a quotation or an invoice
 * comes to, and which charges a client is ever billed. One twin each, held to
 * the rule by tests/integration/quotation-supplier-vat.test.js.
 */
"use strict";

/** The supplier's VAT a charge passed on carries (15775); a service carries none. */
const supplierVatSql = (alias) => `CASE WHEN ${alias}.is_disbursement THEN COALESCE(${alias}.supplier_vat_amount, 0) ELSE 0 END`;

/**
 * `lineMoney.lineAmount`: the amount the line was saved with. One saved before
 * a line kept its amount (15810) is worked out as it was then, to the cent.
 */
const lineAmountSql = (alias) => `COALESCE(${alias}.line_ht, ROUND(${alias}.qty * ${alias}.unit_price, 2) + ${supplierVatSql(alias)})`;

/** `lineMoney.lineCost`, whole in the currency `currencyColumn` names. A line with no cost counts at 0. */
const lineCostSql = (alias, currencyColumn) =>
  `(ROUND(${alias}.qty * COALESCE(${alias}.unit_cost, 0), (SELECT cur.decimals FROM currency cur WHERE cur.code = ${currencyColumn})) + ${supplierVatSql(alias)})`;

/** True for a catalogue charge a client may be billed: the opposite of `lineMoney.neverBilled`. */
const billedSql = (alias) =>
  `(${alias}.is_billable IS NOT FALSE AND (${alias}.is_disbursement = true OR ${alias}.direction NOT IN ('EXPENSE', 'ASSET')))`;

module.exports = { lineAmountSql, lineCostSql, billedSql };
