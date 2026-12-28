/** Project financing / debt (MOD-53, KB §11) — pure posting maths.
 *  Drawdown: Dr treasury (cash in) / Cr 162 (loan liability).
 *  Repayment: Dr 162 (principal) + Dr 671 (interest charge) / Cr treasury.
 *
 *  The account parameters below are LAST-RESORT fallbacks for direct callers of
 *  these pure helpers. debt.service resolves the real codes from
 *  ('finance','accounts') and passes them in, so these are not the live values.
 *  They previously read "521" and "671", NEITHER OF WHICH IS POSTABLE — 521 is a
 *  3-digit grouping (9000:77) and 671 was a childless leaf wrongly flagged
 *  (corrected by seed 9095). assert_line_valid (0640:150) rejects a
 *  non-postable account, so anything reaching those defaults failed at posting
 *  time. Kept in sync with shared/config/finance-accounts.FALLBACK. */
"use strict";
const { loan } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(n * 100) / 100;

function buildRepaymentLines({ principalPart = 0, interestPart = 0, treasuryCoa = "5211", loanCoa = "162", interestCoa = "671" }) {
  const pp = Number(principalPart) || 0;
  const ip = Number(interestPart) || 0;
  if (pp < 0 || ip < 0) throw new AppError("BAD_AMOUNT", "repayment parts must be >= 0", 422);
  const total = round2(pp + ip);
  if (total <= 0) throw new AppError("ZERO_REPAYMENT", "a repayment must be > 0", 422);
  const lines = [];
  if (pp > 0) lines.push({ account_code: loanCoa, debit: round2(pp), credit: 0 });
  if (ip > 0) lines.push({ account_code: interestCoa, debit: round2(ip), credit: 0 });
  lines.push({ account_code: treasuryCoa, debit: 0, credit: total });
  return lines;
}

/**
 * The repayment schedule of a loan (Transact restructure §7.4): the shared
 * arithmetic (@praxis/shared rules/loan), with what has been repaid said on
 * each line. The principal repaid so far covers it (PAID), it is past its date
 * (OVERDUE), or it is still to come (DUE).
 *
 * @returns {{ lines: Array<{ no:number, due_on:string, payment:number, principal:number, interest:number, balance_after:number, status:string }>, reason: string|null }}
 */
function buildSchedule({ principal, interestRate = null, startedOn = null, dueOn = null, repaidPrincipal = 0, today = new Date(), decimals }) {
  const { lines, reason } = loan.schedule({
    principal, rate: interestRate, rate_period: "YEAR", interest_method: "SIMPLE", day_basis: "MONTH",
    plan: "EQUAL", every: "MONTH", start: startedOn, end: dueOn,
  }, { decimals });
  const day = loan.dayOf(today);
  const repaid = round2(Number(repaidPrincipal) || 0);
  let cumulative = 0;
  return {
    reason,
    lines: lines.map((l) => {
      cumulative = round2(cumulative + l.principal);
      return { ...l, status: cumulative <= repaid + 0.005 ? "PAID" : l.due_on < day ? "OVERDUE" : "DUE" };
    }),
  };
}

module.exports = { buildRepaymentLines, buildSchedule };
