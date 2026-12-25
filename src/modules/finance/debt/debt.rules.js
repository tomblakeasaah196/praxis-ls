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
const { rounding: { round } } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
/** A sum or a difference of amounts already rounded to their currency: this only drops the binary dust. */
const round2 = (n) => Math.round(n * 100) / 100;

function buildDrawdownLines({ principal, treasuryCoa = "5211", loanCoa = "162" }) {
  const p = Number(principal);
  if (!Number.isFinite(p) || p <= 0) throw new AppError("BAD_PRINCIPAL", "principal must be > 0", 422);
  return [
    { account_code: treasuryCoa, debit: round2(p), credit: 0 },
    { account_code: loanCoa, debit: 0, credit: round2(p) },
  ];
}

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

const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (v) => {
  if (!v) return null;
  // node-postgres reads a `date` column as local midnight: keep its calendar day.
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate()));
  const d = new Date(String(v).slice(0, 10) + "T00:00:00Z");
  return Number.isNaN(d.getTime()) ? null : d;
};
/** The same day `k` months on, held to the month's last day (31 Jan + 1 = 28 Feb). */
function addMonths(d, k) {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + k;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last)));
}

/**
 * The repayment schedule of a loan (Transact restructure §7.4): monthly
 * instalments from the start to the due date, each the same amount (an
 * annuity at the yearly rate), interest first on what is still owed, the last
 * instalment taking the rounding (to the `decimals` of the loan's currency).
 * Without a rate, equal parts of the principal.
 *
 * Computed, never stored: the terms are on the engagement, the repayments in
 * the ledger, so a stored schedule could only drift (§1.8, "a stored balance
 * beside the ledger"). Each line says whether the principal repaid so far
 * covers it (PAID), it is past its date (OVERDUE), or it is still to come
 * (DUE).
 *
 * @returns {{ lines: Array<{ no:number, due_on:string, payment:number, principal:number, interest:number, balance_after:number, status:string }>, reason: string|null }}
 */
function buildSchedule({ principal, interestRate = null, startedOn = null, dueOn = null, repaidPrincipal = 0, today = new Date(), decimals }) {
  const p = round2(Number(principal) || 0);
  const start = parse(startedOn);
  const end = parse(dueOn);
  if (!(p > 0)) return { lines: [], reason: "NO_PRINCIPAL" };
  if (!start || !end) return { lines: [], reason: "NO_TERM" };
  if (end <= start) return { lines: [], reason: "NO_TERM" };
  let n = (end.getUTCFullYear() - start.getUTCFullYear()) * 12 + (end.getUTCMonth() - start.getUTCMonth());
  if (end.getUTCDate() > start.getUTCDate()) n += 1;
  n = Math.max(1, Math.min(n, 600));
  const r = Number(interestRate) > 0 ? Number(interestRate) / 100 / 12 : 0;
  const payment = round(r > 0 ? (p * r) / (1 - Math.pow(1 + r, -n)) : p / n, decimals);
  const todayIso = iso(parse(today) || parse(new Date()));
  const repaid = round2(repaidPrincipal);
  const lines = [];
  let owed = p;
  let cumulative = 0;
  for (let k = 1; k <= n; k++) {
    const interest = round(owed * r, decimals);
    const last = k === n;
    const part = last ? owed : Math.min(owed, round2(payment - interest));
    owed = round2(owed - part);
    cumulative = round2(cumulative + part);
    const due = last ? end : addMonths(start, k);
    const dueIso = iso(due);
    const status = cumulative <= repaid + 0.005 ? "PAID" : dueIso < todayIso ? "OVERDUE" : "DUE";
    lines.push({ no: k, due_on: dueIso, payment: round2(part + interest), principal: part, interest, balance_after: owed, status });
  }
  return { lines, reason: null };
}

module.exports = { buildDrawdownLines, buildRepaymentLines, buildSchedule };
