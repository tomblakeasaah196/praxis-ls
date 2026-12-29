/**
 * The repayment table a loan follows (BIL-11).
 *
 * Ours, worked out from the terms, until the bank's own is entered. The bank's
 * then wins, line by line, and each line keeps what our arithmetic gives, so a
 * difference is seen and never hidden (owner, 28/12/2026).
 *
 * A line that was paid, or that a payment request already asks for, stays as it
 * is: a corrected table replaces only the others.
 */
"use strict";

const { loan: rules, financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const { AppError } = require("../../../utils/errors");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/**
 * The rows of `debt_schedule_line` for a loan as it stands: the bank's when
 * given, else ours. `after` lines stand before them, and ours say nothing once
 * more than was due was paid (`known` false).
 */
function rowsFor(loan, bank, decimals, { after = 0, known = true } = {}) {
  const ours = rules.schedule(financing.termsOf(loan), { decimals });
  const byDay = new Map(ours.lines.map((l) => [l.due_on, l]));
  const mine = (k) => (known && (byDay.get(bank[k].due_on) || ours.lines[k + after])) || {};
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
 * More of a loan we grant has left (INV-37): the table repays what has left so
 * far. While nothing is repaid ours is worked out again; else, and for one that
 * was entered, the lines still to come take it in proportion, their dates kept.
 */
async function leftSoFar(client, loan, decimals) {
  const id = loan.debt_engagement_id;
  const lines = await repo.lines(client, id);
  if (!lines.length) return;
  const now = standing(lines, { loan: await repo.get(client, id), today: rules.dayOf(loan.received_on) });
  if (loan.schedule_source !== "BANK" && !now.some((l) => l.paid > 0 || l.status === "PAID")) {
    await rework(client, loan, decimals);
    return;
  }
  const free = now.filter((l) => l.status !== "PAID");
  const left = Math.max(0, clean(Number(loan.principal) - now.filter((l) => l.status === "PAID").reduce((a, l) => a + l.principal, 0)));
  const was = clean(free.reduce((a, l) => a + l.principal, 0));
  if (!free.length || !(was > 0)) {
    if (left > 0) await repo.insertLine(client, { debt_engagement_id: id, line_no: now.length + 1, due_on: rules.dayOf(loan.due_on) || now[now.length - 1].due_on, principal: left, interest: 0, fees: 0, our_principal: null, our_interest: null });
    await repo.renumber(client, id);
    return;
  }
  const parts = rules.shareOut(left, free.map((l) => l.principal), decimals);
  for (const [k, l] of free.entries()) {
    await repo.updateLine(client, l.debt_schedule_line_id, { principal: parts[k], interest: round((l.interest * left) / was, decimals), our_principal: null, our_interest: null });
  }
}

/**
 * The table, each line saying where it stands: PAID, ASKED (a payment request
 * waits), LATE or DUE, what was paid on it and what is left (`to_pay`, its fees
 * included). `late` is past its day and not paid, asked for or not.
 *
 * A repayment that names a line pays that line. What it holds beyond it, and
 * what names none, fills the lines in order.
 */
function standing(lines, { loan, today }) {
  const done = loan.status === "SETTLED";
  const own = (l) => clean(Number(l.principal) + Number(l.interest));
  const named = lines.map((l) => {
    const paid = Number(l.paid_here || 0);
    const principal = Number(l.principal);
    // Its principal is all there: the interest was less than the table forecast.
    const whole = l.debt_repayment_id && (paid + 0.004 >= own(l) || (principal > 0 && Number(l.principal_here || 0) + 0.004 >= principal));
    return { paid: Math.min(paid, own(l)), whole: Boolean(whole) };
  });
  // A penalty paid is paid beside the table: it fills none of its lines.
  let rest = Math.max(0, clean(Number(loan.principal_paid) + Number(loan.interest_paid) - Number(loan.penalty_paid || 0) - named.reduce((a, n) => a + n.paid, 0)));
  return lines.map((l, k) => {
    const mine = own(l);
    const fees = Number(l.fees);
    const taken = named[k].whole ? 0 : Math.min(rest, clean(mine - named[k].paid));
    rest = clean(rest - taken);
    const paid = clean(named[k].paid + taken);
    const covered = mine > 0 ? paid + 0.004 >= mine : Boolean(l.debt_repayment_id);
    let status = done || covered || named[k].whole ? "PAID" : null;
    if (!status) status = l.cash_request_id && !["REJECTED", "DISBURSED", "CLOSED_SHORT", "JUSTIFIED", null, undefined].includes(l.request_status) ? "ASKED" : l.due_on < today ? "LATE" : "DUE";
    const feesLeft = status === "PAID" ? 0 : Math.max(0, clean(fees - Number(l.fees_here || 0)));
    return {
      debt_schedule_line_id: l.debt_schedule_line_id, no: l.line_no, due_on: l.due_on, payment: clean(mine + fees),
      principal: Number(l.principal), interest: Number(l.interest), fees,
      our_principal: l.our_principal === null ? null : Number(l.our_principal),
      our_interest: l.our_interest === null ? null : Number(l.our_interest),
      status, paid: status === "PAID" ? mine : paid, left: status === "PAID" ? 0 : clean(mine - paid), fees_left: feesLeft,
      to_pay: status === "PAID" ? 0 : clean(mine - paid + feesLeft), late: status !== "PAID" && l.due_on < today,
      paid_on: l.paid_on || null, cash_request_id: l.cash_request_id || null, request_number: l.request_number || null, request_status: l.request_status || null,
    };
  });
}

/** The first line that is not paid. */
const nextOf = (lines) => lines.find((l) => l.status !== "PAID") || null;

/**
 * Follow the bank's own table: the lines nobody paid or asked for are replaced,
 * and must repay exactly what the others leave.
 */
async function follow(client, { loan, lines, decimals }) {
  const id = loan.debt_engagement_id;
  const now = standing(await repo.lines(client, id), { loan: await repo.get(client, id), today: rules.dayOf(loan.started_on) });
  const kept = now.filter((l) => ["PAID", "ASKED"].includes(l.status) || l.paid > 0);
  const replaced = now.filter((l) => !kept.includes(l));
  const rows = rowsFor(loan, lines, decimals, { after: kept.length, known: replaced.some((l) => l.our_principal !== null) });
  const start = rules.dayOf(loan.received_on || loan.started_on);
  if (rows.some((l, k) => l.due_on < (k ? rows[k - 1].due_on : start))) {
    throw new AppError("BAD_TABLE", "The dates must follow each other.", 422, { lines: ["The dates must follow each other."] });
  }
  const left = clean(Number(loan.principal) - kept.reduce((a, l) => a + l.principal, 0));
  const given = clean(rows.reduce((a, l) => a + l.principal, 0));
  if (Math.abs(left - given) > 0.004) {
    const said = kept.length ? "The principal of the lines still to come must add up to what is left to repay." : "The principal of all the lines must add up to the loan.";
    throw new AppError("BAD_TABLE", said, 422, { lines: [said], principal_left: left, principal_given: given });
  }
  await repo.replaceLinesBut(client, id, kept.map((l) => l.debt_schedule_line_id), rows.map((l, k) => ({ ...l, line_no: now.length + k + 1 })));
  await repo.renumber(client, id);
  const last = [...kept, ...rows].reduce((a, l) => (l.due_on > a ? l.due_on : a), "");
  return repo.update(client, id, { schedule_source: "BANK", due_on: last || loan.due_on });
}

/** What a table bears before each of its lines, the principal still to come. */
const owedBefore = (rows) => rows.map((_, k) => clean(rows.slice(k).reduce((a, l) => a + Number(l.principal), 0)));

/**
 * More than was due came in on `on`: that day takes a line of its own, paid,
 * and the lines still to come are lowered with it, their dates kept. The
 * principal is taken off each in proportion, and the interest follows what is
 * still owed before it. Lines already asked for stay as they were asked.
 * Answers the new line, or null when no line is left to lower.
 */
async function payEarly(client, { loan, lines, on, principal, interest, running, decimals }) {
  const id = loan.debt_engagement_id;
  const free = lines.filter((l) => l.due_on > on && ["DUE", "LATE"].includes(l.status) && !(l.paid > 0));
  if (!free.length) return null;
  const follows = loan.interest_on === "TABLE";
  // Of the interest of the line this day falls in, what is borne already goes with this payment.
  const first = lines.find((l) => l.due_on > on);
  const already = follows && first && first.no === free[0].no
    ? clean(rules.interestCalendar(financing.termsOf(loan), lines, { decimals }).filter((d) => d.line === first.no && d.on <= on).reduce((a, d) => a + d.amount, 0) + running) : 0;

  const was = owedBefore(free);
  const parts = rules.shareOut(Math.max(0, clean(was[0] - principal)), free.map((l) => l.principal), decimals);
  const now = owedBefore(parts.map((p) => ({ principal: p })));
  const row = await repo.insertLine(client, {
    debt_engagement_id: id, line_no: lines.length + 1, due_on: on, principal, interest: follows ? already : interest, fees: 0, our_principal: null, our_interest: null,
  });
  for (const [k, l] of free.entries()) {
    const bears = Math.max(0, clean(l.interest - (k === 0 ? already : 0)));
    await repo.updateLine(client, l.debt_schedule_line_id, {
      principal: parts[k], interest: was[k] > 0 ? round((bears * now[k]) / was[k], decimals) : bears, our_principal: null, our_interest: null,
    });
  }
  await repo.renumber(client, id);
  await repo.update(client, id, { schedule_source: "OURS" });
  return row.debt_schedule_line_id;
}

/**
 * The loan was repaid before its time: what was still to come becomes one line,
 * on the day that ended it, for the principal and the interest really borne.
 * Answers the line the last payment is on.
 */
async function finish(client, loan, { on, lineId = null }) {
  const id = loan.debt_engagement_id;
  const lines = await repo.lines(client, id);
  const later = lines.filter((l) => l.due_on > on && !l.debt_repayment_id && l.debt_schedule_line_id !== lineId);
  if (!later.length) return lineId;
  const kept = lines.filter((l) => !later.includes(l));
  await repo.replaceLinesBut(client, id, kept.map((l) => l.debt_schedule_line_id), []);
  const rest = (key, total) => Math.max(0, clean(total - kept.reduce((a, l) => a + Number(l[key]), 0)));
  const principal = rest("principal", loan.principal);
  const interest = rest("interest", clean(Number(loan.interest_charged) - Number(loan.penalty_charged || 0)));
  if (!(principal + interest > 0)) return lineId;
  const row = await repo.insertLine(client, {
    debt_engagement_id: id, line_no: kept.reduce((a, l) => Math.max(a, l.line_no), 0) + 1, due_on: on, principal, interest, fees: 0, our_principal: null, our_interest: null,
  });
  return lineId || row.debt_schedule_line_id;
}

module.exports = { rowsFor, rework, leftSoFar, standing, nextOf, follow, payEarly, finish };
