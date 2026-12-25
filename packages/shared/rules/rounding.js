"use strict";
/**
 * Money, rounded to what its currency really has: whole francs for XAF, cents
 * for EUR and USD (owner, 24/12/2026, E2E-83).
 *
 * An amount is rounded ONCE, where it is worked out: a quantity at its price, a
 * percentage, a conversion, a share. Every total is then a sum of amounts that
 * are already whole, so the lines, the VAT and the total add up on the page,
 * the entry that posts them balances, and paying the printed total settles it.
 *
 * `decimals` is the currency's own, read from the company's currency table. It
 * is never assumed: a caller that leaves it out would put cents on a franc.
 *
 * A half goes up, as Postgres ROUND takes the same figures, so a screen, the
 * server and a report never differ by one.
 */

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Lifts a half that binary holds a hair too low: 91,437.499999999985 is 91,437.5. */
const HAIR = 1 + 4 * Number.EPSILON;

/** The amount in its currency's smallest unit, whole. */
function units(v, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0) {
    throw new TypeError("Rounding an amount needs the decimals of its currency");
  }
  const n = num(v) * 10 ** decimals;
  return Math.sign(n) * Math.round(Math.abs(n) * HAIR) || 0;
}

/** The amount as its currency writes it. */
const round = (v, decimals) => units(v, decimals) / 10 ** decimals;

/** So many percent of an amount: its VAT, the tax withheld on it. */
const percentOf = (amount, percent, decimals) => round((num(amount) * num(percent)) / 100, decimals);

/** A sum, each amount rounded first. */
const sumOf = (amounts, decimals) =>
  (Array.isArray(amounts) ? amounts : []).reduce((a, v) => a + units(v, decimals), units(0, decimals)) / 10 ** decimals;

exports.units = units;
exports.round = round;
exports.percentOf = percentOf;
exports.sumOf = sumOf;
