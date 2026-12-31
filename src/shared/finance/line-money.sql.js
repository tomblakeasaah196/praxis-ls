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
 * What a COSTING line costs us, and the money it takes to pay for it, each whole
 * in the sheet's currency. The SQL of `costing.rules.lineAmounts`: one rule, held
 * to it by tests/integration/costing-no-vat-of-ours.test.js.
 *
 * Our own sales VAT is in none of these (owner, 31/12/2026): it is no cost of
 * ours, and the quotation adds it. The only VAT here is the one a SUPPLIER
 * charges us (`upstream_vat_amount`), and the line's nature says what becomes of
 * it (KB §6.7):
 *
 *   paid for the client   nobody gives it back to us. It is part of the cost.
 *   our own service       we recover it (445x). It is money we pay the supplier,
 *                         and no cost. A company that charges no VAT recovers
 *                         none, and its lines say so (`vat_not_recovered`, 16642):
 *                         for it, that VAT is part of the cost too.
 *
 * `cost` is THE planned cost, everywhere. `cash` is what it takes to pay the
 * suppliers in full, the budget a payment request draws on: the cost and the VAT
 * we recover. `ttc` is `cash` by its older name.
 *
 * The calling query exposes the line as `cl` and the sheet's currency as `cur`
 * (`currencyJoin`).
 */
const COSTING_NET = "ROUND(cl.qty * cl.unit_cost, cur.decimals)";
const COSTING_SUPPLIER_VAT = "ROUND(COALESCE(cl.upstream_vat_amount, 0), cur.decimals)";
const COSTING_VAT_IS_COST = "(cl.is_disbursement OR cl.vat_not_recovered)";
const COSTING_CASH = `(${COSTING_NET} + ${COSTING_SUPPLIER_VAT})`;
const COSTING_LINE = Object.freeze({
  net: COSTING_NET,
  vat: COSTING_SUPPLIER_VAT,
  cost: `(${COSTING_NET} + CASE WHEN ${COSTING_VAT_IS_COST} THEN ${COSTING_SUPPLIER_VAT} ELSE 0 END)`,
  recoverable: `(CASE WHEN ${COSTING_VAT_IS_COST} THEN 0 ELSE ${COSTING_SUPPLIER_VAT} END)`,
  cash: COSTING_CASH,
  ttc: COSTING_CASH,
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
