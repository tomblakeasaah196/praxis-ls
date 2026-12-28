/**
 * The repayment table a loan follows (BIL-11).
 *
 * Ours, worked out from the terms, until the bank's own is entered. The bank's
 * then wins, line by line, and each line keeps what our arithmetic gives, so a
 * difference is seen and never hidden (owner, 28/12/2026).
 *
 * A line that was paid, or that a payment request already asks for, stays as it
 * is: a corrected table replaces only what comes after.
 */
"use strict";

const { loan: rules, financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const { AppError } = require("../../../utils/errors");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The rows of `debt_schedule_line` for a loan as it stands: the bank's when given, else ours. */
function rowsFor(loan, bank, decimals) {
  const ours = rules.schedule(financing.termsOf(loan), { decimals });
  const mine = (k) => ours.lines[k] || {};
  if (bank && bank.length) {
    return bank.map((l, k) => ({
      line_no: k + 1, due_on: l.due_on,
      principal: round(l.principal, decimals), interest: round(l.interest, decimals), fees: round(l.fees, decimals),
      our_principal: mine(k).principal ?? null, our_interest: mine(k).interest ?? null,
    }));
  }
  return ours.lines.map((l) => ({
    line_no: l.no, due_on: l.due_on, principal: l.principal, interest: l.interest, fees: l.fees,
    our_principal: l.principal, our_interest: l.interest,
  }));
}

/** Work the table out again from the terms, for a loan nothing was paid on. Leaves the bank's alone. */
async function rework(client, loan, decimals) {
  if (loan.schedule_source === "BANK") return;
  await repo.setLines(client, loan.debt_engagement_id, rowsFor(loan, null, decimals));
}

/**
 * The table, each line saying where it stands: PAID, ASKED (a payment request
 * waits), LATE or DUE. A line is paid by the repayment that names it, or, when
 * none does, once what was repaid covers it, the lines filled in order.
 */
function standing(lines, { loan, today }) {
  let filled = clean(Number(loan.principal_paid) + Number(loan.interest_paid));
  const done = ["SETTLED"].includes(loan.status);
  return lines.map((l) => {
    const payment = clean(Number(l.principal) + Number(l.interest) + Number(l.fees));
    const own = clean(payment - Number(l.fees));
    const covered = own > 0 && filled + 0.004 >= own;
    filled = clean(Math.max(0, filled - own));
    let status = done || covered || l.debt_repayment_id ? "PAID" : null;
    if (!status) status = l.cash_request_id && !["REJECTED", null, undefined].includes(l.request_status) ? "ASKED" : l.due_on < today ? "LATE" : "DUE";
    return {
      debt_schedule_line_id: l.debt_schedule_line_id, no: l.line_no, due_on: l.due_on, payment,
      principal: Number(l.principal), interest: Number(l.interest), fees: Number(l.fees),
      our_principal: l.our_principal === null ? null : Number(l.our_principal),
      our_interest: l.our_interest === null ? null : Number(l.our_interest),
      status, paid_on: l.paid_on || null, cash_request_id: l.cash_request_id || null, request_number: l.request_number || null,
    };
  });
}

/** The first line that is not paid. */
const nextOf = (lines) => lines.find((l) => l.status !== "PAID") || null;

/** Follow the bank's own table: the lines still to come are replaced, and must repay exactly what is left. */
async function follow(client, { loan, lines, decimals }) {
  const now = await repo.lines(client, loan.debt_engagement_id);
  const kept = now.filter((l) => l.debt_repayment_id || (l.cash_request_id && l.request_status !== "REJECTED"));
  const keptPrincipal = clean(kept.reduce((a, l) => a + Number(l.principal), 0));
  const rows = rowsFor(loan, lines, decimals);
  const last = kept.length ? kept[kept.length - 1].due_on : null;
  rows.forEach((l, k) => {
    if (l.due_on < (k ? rows[k - 1].due_on : last || rules.dayOf(loan.received_on || loan.started_on))) {
      throw new AppError("BAD_TABLE", "The dates must follow each other.", 422, { lines: ["The dates must follow each other."] });
    }
  });
  const left = clean(Number(loan.principal) - keptPrincipal);
  const given = clean(rows.reduce((a, l) => a + l.principal, 0));
  if (Math.abs(left - given) > 0.004) {
    const said = kept.length ? "The principal of the lines still to come must add up to what is left to repay." : "The principal of all the lines must add up to the loan.";
    throw new AppError("BAD_TABLE", said, 422, { lines: [said], principal_left: left, principal_given: given });
  }
  await repo.replaceLinesAfter(client, loan.debt_engagement_id, kept.map((l) => l.debt_schedule_line_id), rows.map((l, k) => ({ ...l, line_no: kept.length + k + 1 })));
  return repo.update(client, loan.debt_engagement_id, { schedule_source: "BANK", due_on: rows.length ? rows[rows.length - 1].due_on : loan.due_on });
}

module.exports = { rowsFor, rework, standing, nextOf, follow };
