/**
 * @praxis/shared `lineMoney`, in SQL: what a line of a quotation, an invoice or
 * a costing comes to, and which charges a client is ever billed. One twin each,
 * held to the rule by tests/integration/quotation-supplier-vat.test.js.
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

/**
 * A COSTING line's cost, VAT and TTC, each whole in the sheet's currency
 * (`costing.rules.lineAmounts`). A débours carries the supplier's VAT as an
 * amount, a service line derives it from its tax code.
 *
 * `cost` is what the line takes out of the company (KB §6.7), the figure a
 * recorded cost is compared with: a service of ours before VAT, a charge paid
 * for the client with its supplier's VAT.
 *
 * The calling query exposes the line as `cl` and the sheet's currency as `cur`
 * (`currencyJoin`); `vat` and `ttc` read the line's tax code as `tc` too.
 */
const COSTING_NET = "ROUND(cl.qty * cl.unit_cost, cur.decimals)";
const COSTING_SUPPLIER_VAT = "ROUND(COALESCE(cl.upstream_vat_amount, 0), cur.decimals)";
const COSTING_VAT =
  `CASE WHEN cl.is_disbursement THEN ${COSTING_SUPPLIER_VAT} ` +
  `ELSE ROUND(${COSTING_NET} * COALESCE(tc.rate_percent, 0) / 100, cur.decimals) END`;
const COSTING_LINE = Object.freeze({
  net: COSTING_NET,
  vat: COSTING_VAT,
  ttc: `(${COSTING_NET} + ${COSTING_VAT})`,
  cost: `(${COSTING_NET} + CASE WHEN cl.is_disbursement THEN ${COSTING_SUPPLIER_VAT} ELSE 0 END)`,
});
const currencyJoin = (costing) => `JOIN currency cur ON cur.code = ${costing}.currency`;

/**
 * What the lines of the costings in a query plan to take out of the company, in
 * francs at each sheet's own rate, the one its approver saw. The sheet is `c`,
 * its lines `cl`, its currency `cur`. `only` narrows it to some of the lines.
 */
const plannedCostSql = (only = null) =>
  `ROUND(COALESCE(SUM(${COSTING_LINE.cost} * c.exchange_rate_to_xaf)${only ? ` FILTER (WHERE ${only})` : ""}, 0), ` +
  "(SELECT francs.decimals FROM currency francs WHERE francs.code = 'XAF'))";

module.exports = { lineAmountSql, lineCostSql, billedSql, COSTING_LINE, currencyJoin, plannedCostSql };
