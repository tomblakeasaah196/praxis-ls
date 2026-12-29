/**
 * What paying late costs (BIL-11, INV-38).
 *
 * A penalty is owed on the lender's account like interest, beside the repayment
 * table. Two of them go with a payment:
 *
 *   recorded   one a person recorded and another approved: in the books, and
 *              owed until a payment takes it
 *   by rate    the one the rate agreed gives for a payment that is late. It is
 *              asked for with that payment, kept with its request, and enters
 *              the books the day it is paid. The lender's own figure may take
 *              its place
 *
 * The same days are never charged twice: a penalty said for a late payment, by
 * a person or by a request, stands for the days up to its own.
 */
"use strict";

const { loan: rules } = require("@praxis/shared");
const repo = require("./debt.repo");
const entries = require("./debt.entries");
const events = require("./debt.events");
const { audit } = require("../../../shared/events/emit");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/** The penalties in the books that no payment took, and none asks for. */
const recorded = (loan, pending) => Math.max(0, clean(Number(loan.penalty_charged) - Number(loan.penalty_paid) - (pending ? pending.penalty : 0)));

/** What was already said of paying late: [{ on, requestId }], from the books, the requests and what waits for approval. */
async function said(client, id) {
  return [
    ...(await repo.charges(client, id)).filter((c) => c.kind === "PENALTY").map((c) => ({ on: c.charged_on, requestId: c.cash_request_id })),
    ...(await repo.changes(client, id)).filter((c) => c.kind === "PENALTY" && c.status === "PENDING").map((c) => ({ on: c.on_day, requestId: null })),
  ];
}

/** A loan with no table, its last day passed: all of it is one late payment. */
const whole = (loan, left, on) => {
  const due = rules.dayOf(loan.due_on);
  return due && due < on && left > 0 ? [{ due_on: due, left, late: true, cash_request_id: null, debt_schedule_line_id: null }] : [];
};

/**
 * What the rate agreed gives on a day for each of these lines that is late:
 * [{ line, days, amount }]. Counted from the day it was due, or from the last
 * day a penalty was already said for.
 */
async function byRate(client, loan, lines, { on, decimals }) {
  const late = loan.status === "ACTIVE" && Number(loan.penalty_rate) > 0 ? lines.filter((l) => l.left > 0 && l.due_on < on) : [];
  if (!late.length) return [];
  const id = loan.debt_engagement_id;
  const before = await said(client, id);
  const paid = await repo.repayments(client, id);
  // One that a request asked for is about the line that request pays.
  const about = (s, l) => !s.requestId || l.cash_request_id === s.requestId
    || paid.some((r) => r.cash_request_id === s.requestId && r.debt_schedule_line_id === l.debt_schedule_line_id);
  return late.map((line) => {
    const from = before.filter((s) => about(s, line)).reduce((a, s) => (s.on > a ? s.on : a), line.due_on);
    const days = Math.max(0, rules.daysBetween(from, on));
    return { line, days, amount: rules.latePenalty({ amount: line.left, rate: loan.penalty_rate, days, decimals }) };
  }).filter((r) => r.amount > 0);
}

/** Keep the penalty a request asks for beside it, until it is paid or refused. */
const ask = (client, loan, { amount, on, cashRequestId, by }) => repo.insertCharge(client, {
  debt_engagement_id: loan.debt_engagement_id, kind: "PENALTY", charged_on: on, amount, owed: true, cash_request_id: cashRequestId, created_by: by,
});

/** The request is being paid: the penalty it asked for enters the books that day, before the payment that takes it. */
async function enter(client, loan, { cashRequestId, on, actor }) {
  const charge = (await repo.charges(client, loan.debt_engagement_id)).find((c) => c.kind === "PENALTY" && c.cash_request_id === cashRequestId && !c.entry_id);
  if (!charge) return;
  const amount = Number(charge.amount);
  const entry = await entries.penalty(client, { loan, on, amount, actor });
  await repo.updateCharge(client, charge.debt_charge_id, { entry_id: entry.entry_id, charged_on: on, booked_on: on });
  await audit(client, { actorUserId: actor.user_id || null, action: events.PENALTY, moduleKey: events.MODULE, entityRef: entries.ref(loan.debt_engagement_id), after: { amount, charged_on: on, cash_request_id: cashRequestId } });
}

module.exports = { recorded, whole, byRate, ask, enter };
