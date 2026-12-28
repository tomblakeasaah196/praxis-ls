"use strict";

/**
 * The deposit a pro forma asks for (BIL-01): what staff pick, and what it comes to.
 *
 *   PERCENT        a share of the quotation's total
 *   AMOUNT         a figure
 *   DISBURSEMENTS  everything we pay for the client, and nothing of our services
 *   TOTAL          the whole price
 *   TO_DISCUSS     none agreed yet: the paper says so and names no figure
 *
 * One reading for the window that shows the figure while it is chosen, the
 * server that keeps the choice and the paper that prints it. Amounts are in the
 * quotation's own currency.
 */
const { percentOf, round, sumOf } = require("./rounding");
const { lineAmount } = require("./line-money");

const BASES = Object.freeze(["PERCENT", "AMOUNT", "DISBURSEMENTS", "TOTAL", "TO_DISCUSS"]);
/** The two that need a figure beside them. */
const TYPED = Object.freeze(["PERCENT", "AMOUNT"]);

const NO_DISBURSEMENTS = "This quotation has no disbursements to ask for.";
const OVER_TOTAL = "The deposit cannot be more than the total of the quotation.";

/** What the lines pay for the client: the part of the total that is not our own services. */
const disbursementsOf = (lines, decimals) => sumOf((lines || []).filter((l) => l && l.is_disbursement === true).map((l) => lineAmount(l, decimals)), decimals);

/**
 * `{ basis, percent, amount, left, disbursements, services }`: what is asked and
 * what it leaves for the final invoice, both null when it is to be discussed or
 * nobody chose. `disbursements` and `services` say what the quotation holds, so a
 * paper knows whether the order they are paid in is worth a sentence.
 */
function askedOn({ basis = null, value = null, total, lines }, decimals) {
  const whole = round(total, decimals);
  // Two decimals, as it is kept.
  const percent = basis === "PERCENT" ? round(value, 2) : null;
  const disbursements = disbursementsOf(lines, decimals);
  const amount = {
    PERCENT: () => percentOf(whole, percent, decimals),
    AMOUNT: () => round(value, decimals),
    DISBURSEMENTS: () => disbursements,
    TOTAL: () => whole,
  }[basis];
  const asked = amount ? amount() : null;
  return {
    basis: BASES.includes(basis) ? basis : null,
    percent,
    amount: asked,
    left: asked === null ? null : round(whole - asked, decimals),
    disbursements,
    services: round(whole - disbursements, decimals),
  };
}

/** Why this quotation cannot be asked for that, or null. */
function refusal({ basis, amount, left, disbursements }) {
  if (basis === "DISBURSEMENTS" && !(disbursements > 0)) return NO_DISBURSEMENTS;
  if (amount !== null && left < 0) return OVER_TOTAL;
  return null;
}

module.exports = { BASES, TYPED, NO_DISBURSEMENTS, OVER_TOTAL, disbursementsOf, askedOn, refusal };
