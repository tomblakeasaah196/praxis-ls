/**
 * The payment requests of a loan we took (BIL-11): an instalment, an amount,
 * all of it, or a fee paid apart.
 *
 * Money leaves only by a payment request that a person approved and another
 * said was paid (BUILD_CONVENTIONS §1.1). What this adds is that nobody has to
 * think of asking: two days before a payment is due, and before the weekend
 * when that falls on one, its request is raised and waits for approval (owner,
 * 28/12/2026). When the bank takes the money by itself, somebody confirms the
 * day and the account; nothing is marked paid by itself.
 */
"use strict";

const { loan: rules, financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const events = require("./debt.events");
const accounts = require("./debt.accounts");
const tables = require("./debt.table");
const monthly = require("./debt.interest");
const costs = require("./debt.costs");
const repayments = require("./debt.repayment");
const penalties = require("./debt.penalty");
const { ref } = require("./debt.entries");
const numbering = require("../../../services/documents/numbering.service");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { dayFirst } = require("../../../shared/date/day-first");
const { AppError } = require("../../../utils/errors");

/** A payment is asked for this many days before it is due. */
const DAYS_AHEAD = 2;
/** What fell due longer ago than this is asked for by a person, not by itself. */
const DAYS_BEHIND = 7;

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
const cashRequests = () => require("../../costing/cash_request/cash_request.service");
const today = (client, loan) => numbering.companyToday(client, loan.entity_id);
/** A request that still counts: refused, it asks for nothing. */
const alive = (status) => Boolean(status) && status !== "REJECTED";

async function held(client, id) {
  const loan = await repo.getForUpdate(client, id);
  if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
  return loan;
}

/* ── What the payment request asks the loan (cash_request.sources) ───────── */

/** What a request asks for, by what it names of the loan: an instalment, an amount, or everything. */
async function worked(client, loan, part) {
  return repayments.proposal(client, loan, {
    lineId: part.line_id || null, everything: part.everything === true, amount: part.amount ?? null, fees: part.fees ?? null, penalty: part.penalty ?? null,
    on: part.on || null, today: await today(client, loan), decimals: await decimalsOf(client, loan.currency),
  });
}

/** The lines of a repayment's request: principal, interest and penalty on the lender's own account, its fees as a cost. */
async function repaymentLines(client, row, part) {
  const loan = await repo.get(client, row.debt_engagement_id);
  const p = await worked(client, loan, part);
  const lender = await accounts.usable(client, row.coa_code);
  const lines = [
    { label: "Principal", budget_amount: p.principal, settle_account: lender },
    { label: "Interest", budget_amount: p.interest, settle_account: lender },
    { label: "Penalty", budget_amount: p.penalty, settle_account: lender },
  ];
  if (p.fees > 0) lines.push({ label: "Fees", budget_amount: p.fees, settle_account: await accounts.usableRole(client, "bank_charges") });
  const of = [loan.doc_number, p.line ? `instalment of ${dayFirst(p.line.due_on)}` : part.everything ? "repaid in full" : ""].filter(Boolean).join(", ");
  return { total: p.total, lines: lines.filter((l) => l.budget_amount > 0), label: `Loan repayment ${loan.lender_name}${of ? ` (${of})` : ""}` };
}

/** Before a repayment is written in the books: the loan's own entries that must come first. */
async function beforePaid(client, { id, cashRequestId, amount, on, actor }) {
  const row = await held(client, id);
  if (!monthly.runs(row) && row.status === "ACTIVE") return null;
  const day = await today(client, row);
  await penalties.enter(client, row, { cashRequestId, on, actor });
  const line = tables.standing(await repo.lines(client, id), { loan: await repo.get(client, id), today: day }).find((l) => l.cash_request_id === cashRequestId) || null;
  return repayments.prepare(client, row, { amount, on, today: day, line, asked: await repo.penaltyAsked(client, cashRequestId), decimals: await decimalsOf(client, row.currency), actor });
}

/** A repayment was paid: `plan` is what `beforePaid` answered, or its two parts as they were asked. */
async function repaid(client, { id, plan, principal = 0, interest = 0, fees = 0, on, entryId, cashRequestId, treasuryAccountId, actor }) {
  const row = await held(client, id);
  if (row.status !== "ACTIVE") throw new AppError("NOT_ACTIVE", "Only a loan that is running can be repaid.", 422);
  return repayments.record(client, {
    id, plan: plan || { principal, interest, closes: false, line_id: null, whole: false }, fees, on, today: await today(client, row), entryId, cashRequestId, treasuryAccountId, actor,
  });
}

/* ── Asking ──────────────────────────────────────────────────────────────── */

const log = (client, id, after, actor) => audit(client, {
  actorUserId: actor.user_id || null, action: events.ASKED, moduleKey: events.MODULE, entityRef: ref(id), after,
});

/** What a payment would be, before it is asked for: read by the window that asks. */
async function proposal(client, { id, lineId = null, everything = false, amount = null, penalty = null, on = null }) {
  const loan = await repo.get(client, id);
  if (!loan) return null;
  assertRepaid(loan);
  const p = await worked(client, loan, { line_id: lineId, everything, amount, penalty, on });
  return { ...p, line: undefined, currency: loan.currency };
}

function assertRepaid(loan) {
  if (loan.status !== "ACTIVE" || !financing.isMoney(loan)) throw new AppError("NOT_ACTIVE", "Only a loan that is running can be repaid.", 409);
  if (loan.direction === "LENT") throw new AppError("BAD_STATE", "A loan we granted is repaid to us, so it asks for no payment.", 409);
}

/** Raise the payment request of an instalment, an amount, or everything left. Inside the caller's transaction. */
async function askWithin(client, loan, { part, actor }) {
  assertRepaid(loan);
  const id = loan.debt_engagement_id;
  const { penalty_late: late, on } = await worked(client, await repo.get(client, id), part);
  const cr = await cashRequests().requestPayment(client, { sourceKind: "LOAN_REPAYMENT", sourceId: id, part, actor, inTransaction: true });
  if (late > 0) await penalties.ask(client, loan, { amount: late, on, cashRequestId: cr.cash_request_id, by: await resolveActorId(client, actor.user_id) });
  if (part.line_id) await repo.updateLine(client, part.line_id, { cash_request_id: cr.cash_request_id });
  await log(client, id, { cash_request_id: cr.cash_request_id, doc_number: cr.doc_number, amount: cr.amount }, actor);
  return cr;
}

const ask = (client, { id, data, actor = {} }) => atomically(client, async () => askWithin(client, await held(client, id), { part: data, actor }));

/* ── Fees paid apart ─────────────────────────────────────────────────────── */

/** The days a fee falls due, up to `to`, and the one after. */
function feeDays(fee, loan, { to }) {
  const start = rules.dayOf(loan.received_on || loan.started_on);
  const step = rules.EVERY[fee.every] || 0;
  const given = rules.dayOf(fee.first_due_on);
  if (!step) return [given || start];
  // Counted from one day, so a loan of the 31st is asked on the last day of each month.
  const dayNo = (k) => (given ? rules.monthAfter(given, k * step) : rules.monthAfter(start, (k + 1) * step));
  const end = loan.closed_on || loan.due_on ? rules.dayOf(loan.closed_on || loan.due_on) : null;
  const out = [];
  for (let k = 0; k < rules.MAX_INSTALMENTS; k += 1) {
    const day = dayNo(k);
    if (end && day > end) break;
    if (day >= start) out.push(day);
    if (day > to) break;
  }
  return out;
}

/** What a fee comes to on a day: a commission on what a credit line has left is for the days since the last one. */
async function feeAmount(client, loan, fee, { dueOn, decimals }) {
  const limit = Number(loan.principal);
  const unused = fee.basis === "UNUSED" ? Math.max(0, clean(limit - await repo.drawnOn(client, loan.debt_engagement_id))) : 0;
  const step = rules.EVERY[fee.every] || 0;
  const start = rules.dayOf(loan.received_on || loan.started_on);
  const since = step ? rules.monthAfter(dueOn, -step) : start;
  const days = fee.basis === "UNUSED" ? rules.daysBetween(since > start ? since : start, dueOn) : null;
  return rules.feeAmount(fee, { principal: limit, limit, unused, days: days === null ? null : Math.max(0, days), decimals });
}

/** Each payment of the fees paid apart, past and next, and where it stands: PAID, ASKED, LATE or DUE. */
async function feesDue(client, loan, { today: day, to = day, decimals }) {
  const fees = (await repo.fees(client, loan.debt_engagement_id)).filter((f) => f.taken === "APART");
  if (!fees.length || loan.direction === "LENT" || !["ACTIVE", "SETTLED"].includes(loan.status)) return [];
  const known = new Map((await repo.feePayments(client, loan.debt_engagement_id)).map((c) => [`${c.debt_fee_id}:${c.charged_on}`, c]));
  const out = [];
  for (const f of fees) {
    for (const dueOn of feeDays(f, loan, { to })) {
      const there = known.get(`${f.debt_fee_id}:${dueOn}`) || null;
      if (!there && loan.status === "SETTLED") continue;
      const asked = there && alive(there.request_status) ? there : null;
      out.push({
        debt_fee_id: f.debt_fee_id, kind: f.kind, label: f.label, due_on: dueOn,
        amount: there ? Number(there.amount) : await feeAmount(client, loan, f, { dueOn, decimals }),
        status: there && there.entry_id ? "PAID" : asked ? "ASKED" : dueOn < day ? "LATE" : "DUE",
        debt_charge_id: there ? there.debt_charge_id : null,
        cash_request_id: asked ? asked.cash_request_id : null, request_number: asked ? asked.request_number : null, request_status: asked ? asked.request_status : null,
      });
    }
  }
  return out.sort((a, b) => (a.due_on < b.due_on ? -1 : 1));
}

/** Raise the payment request of one payment of a fee. Inside the caller's transaction. */
async function askFeeWithin(client, loan, { feeId, dueOn, amount = null, actor }) {
  const id = loan.debt_engagement_id;
  const decimals = await decimalsOf(client, loan.currency);
  const due = (await feesDue(client, loan, { today: await today(client, loan), decimals })).find((f) => f.debt_fee_id === feeId && f.due_on === dueOn);
  if (!due) throw new AppError("NOT_FOUND", "This fee is not due on that day. Reload the page.", 404);
  if (["PAID", "ASKED"].includes(due.status)) throw new AppError("ALREADY_ASKED", due.status === "PAID" ? "This fee is already paid." : "A payment request already asks for this fee.", 409, { cash_request_id: due.cash_request_id });
  const given = amount === null ? due.amount : round(amount, decimals);
  if (!(given > 0)) throw new AppError("BAD_AMOUNT", "Enter the amount of the fee.", 422, { amount: ["Enter the amount of the fee."] });
  const charge = due.debt_charge_id
    ? await repo.updateCharge(client, due.debt_charge_id, { amount: given, cash_request_id: null })
    : await repo.insertCharge(client, {
      debt_engagement_id: id, kind: "FEE", charged_on: dueOn, amount: given, owed: false, debt_fee_id: feeId, created_by: await resolveActorId(client, actor.user_id),
    });
  const cr = await cashRequests().requestPayment(client, { sourceKind: "LOAN_FEE", sourceId: id, part: { charge_id: charge.debt_charge_id }, actor, inTransaction: true });
  await repo.updateCharge(client, charge.debt_charge_id, { cash_request_id: cr.cash_request_id });
  await log(client, id, { cash_request_id: cr.cash_request_id, doc_number: cr.doc_number, amount: cr.amount }, actor);
  return cr;
}

const askFee = (client, { id, data, actor = {} }) => atomically(client, async () => askFeeWithin(client, await held(client, id), {
  feeId: data.debt_fee_id, dueOn: data.due_on, amount: data.amount ?? null, actor,
}));

/** The line of a fee's request, as its source describes it. */
async function feeLine(client, row, part) {
  const charge = (await repo.feePayments(client, row.debt_engagement_id)).find((c) => c.debt_charge_id === part.charge_id);
  if (!charge) throw new AppError("NOT_FOUND", "This fee is no longer on the loan. Reload the page.", 404);
  const name = charge.fee_label || financing.FEE_KINDS[charge.fee_kind].en;
  return {
    total: Number(charge.amount), label: `${name} ${row.lender_name} (${[row.doc_number, dayFirst(charge.charged_on)].filter(Boolean).join(", ")})`,
    lines: [{ label: name, budget_amount: Number(charge.amount), settle_account: await accounts.usableRole(client, "bank_charges") }],
  };
}

/** A fee's request was paid in full: it is a cost of the loan, shared by its files. */
async function feePaid(client, { cashRequestId, id, on, entryId, actor }) {
  const row = await held(client, id);
  const charge = (await repo.feePayments(client, id)).find((c) => c.cash_request_id === cashRequestId);
  if (!charge) return null;
  await repo.updateCharge(client, charge.debt_charge_id, { entry_id: entryId, booked_on: on });
  await costs.share(client, row, { actor });
  return charge;
}

/* ── By itself, two days before ──────────────────────────────────────────── */

/** The last working day on or before a day: nobody approves on a Sunday. */
function workingDay(day) {
  const n = new Date(`${day}T00:00:00Z`).getUTCDay();
  return n === 0 ? rules.addDays(day, -2) : n === 6 ? rules.addDays(day, -1) : day;
}

/** The day a payment's request is raised. */
const askOn = (dueOn) => workingDay(rules.addDays(dueOn, -DAYS_AHEAD));
const isTime = (dueOn, day) => askOn(dueOn) <= day && dueOn >= rules.addDays(day, -DAYS_BEHIND);

/**
 * Raise what is about to fall due on one loan, each in its own transaction.
 * Asked once: refused, it is a person who asks again. Answers how many.
 */
async function prepareDue(client, id, { today: day }) {
  const loan = await repo.get(client, id);
  if (!loan || loan.status !== "ACTIVE" || loan.direction === "LENT") return 0;
  const actor = { user_id: loan.created_by };
  const decimals = await decimalsOf(client, loan.currency);
  const tasks = [];
  if (financing.isMoney(loan)) {
    const lines = tables.standing(await repo.lines(client, id), { loan, today: day });
    for (const l of lines) {
      if (["DUE", "LATE"].includes(l.status) && !l.cash_request_id && isTime(l.due_on, day)) {
        tasks.push((row) => askWithin(client, row, { part: { line_id: l.debt_schedule_line_id }, actor }));
      }
    }
    // A loan with a last day and no table: all of it, that day.
    const end = rules.dayOf(loan.due_on);
    if (!lines.length && end && isTime(end, day) && !(await repo.pendingRepayments(client, id)).count) {
      tasks.push(async (row) => ((await repo.claimReminder(client, id, `ASKED:${end}`, 0)) ? askWithin(client, row, { part: { everything: true, on: end }, actor }) : null));
    }
  }
  for (const f of await feesDue(client, loan, { today: rules.addDays(day, DAYS_AHEAD + 2), decimals })) {
    if (!f.debt_charge_id && isTime(f.due_on, day)) tasks.push((row) => askFeeWithin(client, row, { feeId: f.debt_fee_id, dueOn: f.due_on, actor }));
  }
  let raised = 0;
  for (const task of tasks) raised += (await atomically(client, async () => task(await held(client, id)))) ? 1 : 0;
  return raised;
}

/* ── The bank took it by itself ──────────────────────────────────────────── */

/** An approved request of this loan, that the bank has already paid itself: the day, the account, and how much. */
async function bankTook(client, { id, requestId, data, actor = {} }) {
  const loan = await repo.get(client, id);
  if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
  const cr = (await repo.requests(client, id)).find((r) => r.cash_request_id === requestId);
  if (!cr) throw new AppError("NOT_FOUND", "This payment request is not on this loan.", 404);
  if (["SUBMITTED", "VALIDATED", "DRAFT"].includes(cr.status)) throw new AppError("NOT_APPROVED", "This payment request is not approved yet. Have it approved, then confirm what the bank took.", 409);
  if (!["APPROVED", "PARTIALLY_DISBURSED"].includes(cr.status)) throw new AppError("BAD_STATE", "This payment request is already paid or closed.", 409);
  const left = clean(Number(cr.amount) - Number(cr.disbursed_amount || 0));
  if (data.amount && Number(data.amount) > left + 0.005) {
    const said = "The bank took more than was approved. Confirm the approved amount, then ask for the rest.";
    throw new AppError("OVER_APPROVED", said, 422, { amount: [said], left });
  }
  if (data.paid_on > await today(client, loan)) throw new AppError("BAD_DATE", "Choose today or an earlier day.", 422, { paid_on: ["Choose today or an earlier day."] });
  await accounts.ourAccount(client, { id: data.treasury_account_id, entityId: loan.entity_id });
  // It is a fact: an account the bank left below zero does not make it untrue.
  return cashRequests().disburse(client, {
    id: requestId, amount: data.amount ?? null, accountAmount: data.account_amount ?? null, entryDate: data.paid_on,
    treasuryAccountId: data.treasury_account_id, entityId: loan.entity_id, actor, afterTheFact: true,
  });
}

/** A request was refused: the penalty it asked for is not charged. */
const released = (client, { cashRequestId }) => repo.dropAskedPenalty(client, cashRequestId);

module.exports = {
  released, DAYS_AHEAD, askOn, feeDays, repaymentLines, beforePaid, repaid, feeLine, feePaid, proposal, ask, askFee, feesDue, prepareDue, bankTook,
};
