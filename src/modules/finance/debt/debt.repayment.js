/**
 * Repaying a loan (BIL-11): what is asked, how a payment is shared, and what it
 * changes, for money we pay and for money paid back to us.
 *
 * ── INTEREST FIRST ──────────────────────────────────────────────────────────
 *
 * An amount paid takes the interest owed that day, then the principal. It is
 * shared again on the day the money moves, never kept from the day it was
 * asked. Paid before its date, an instalment still carries the interest its
 * lender asks for it.
 *
 * ── THE LAST PAYMENT ────────────────────────────────────────────────────────
 *
 * It closes the loan: what it holds beyond the principal is its interest, and
 * the books are given exactly that, so the lender's account ends at zero.
 *
 * ── MORE THAN WAS DUE ───────────────────────────────────────────────────────
 *
 * It takes the interest up to that day, then lowers the principal, and the
 * payments still to come are worked out again until the lender's own table is
 * entered.
 *
 * ── PAID LATE ───────────────────────────────────────────────────────────────
 *
 * A payment is asked for with the penalties owed beside it (debt.penalty). They
 * are interest to the lender's account, and pay no line of the table.
 */
"use strict";

const { loan: rules, financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const tables = require("./debt.table");
const monthly = require("./debt.interest");
const costs = require("./debt.costs");
const penalties = require("./debt.penalty");
const { partsOf } = require("./debt.payout");
const events = require("./debt.events");
const { ref } = require("./debt.entries");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const fx = require("../../../shared/finance/foreign-currency");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { moneyText } = require("../../../shared/text/figures");
const { AppError } = require("../../../utils/errors");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
const sum = (rows, key) => clean(rows.reduce((a, r) => a + Number(r[key] || 0), 0));
const NIL = 0.004;

/** Principal still to repay, once what other payment requests already ask for is left aside. */
const principalLeft = (loan, pending) => Math.max(0, clean(Number(loan.principal) - Number(loan.principal_paid) - (pending ? pending.principal : 0)));

/** The interest and penalties owed on a day, the months still to be charged up to it included. */
async function interestOwed(client, loan, { on, decimals }) {
  const due = monthly.runs(loan) ? await monthly.dueBy(client, loan, { to: on, decimals }) : [];
  return Math.max(0, clean(sum(due, "amount") + Number(loan.penalty_charged) - Number(loan.interest_paid)));
}

/**
 * What the days since the last month's day have cost. A bank counts them on a
 * loan paid back before its time; a loan that bears whole months does not.
 */
async function runningInterest(client, loan, { on, decimals }) {
  if (!monthly.runs(loan) || ["NONE", "UPFRONT"].includes(loan.interest_method)) return 0;
  const id = loan.debt_engagement_id;
  const lines = loan.interest_on === "TABLE" ? await repo.lines(client, id) : [];
  if (lines.length) {
    const days = rules.interestCalendar(financing.termsOf(loan), lines.map((l) => ({ no: l.line_no, due_on: l.due_on, principal: l.principal, interest: l.interest })), { decimals });
    const next = days.find((d) => d.on > on);
    if (!next) return 0;
    const from = days.filter((d) => d.on <= on).reduce((a, d) => (d.on > a ? d.on : a), lastBefore(loan, next.on));
    const whole = rules.daysBetween(from, next.on);
    return from >= on || !(whole > 0) ? 0 : round((next.amount * rules.daysBetween(from, on)) / whole, decimals);
  }
  const rows = rules.interestDue(financing.termsOf(loan), {
    to: on, decimals, rates: await repo.rateChanges(client, id), parts: await partsOf(client, loan),
    repayments: (await repo.repayments(client, id)).filter((r) => r.status === "POSTED").map((r) => ({ on: r.paid_on, principal: r.principal_part, interest: r.interest_part })),
  });
  return sum(rows.filter((r) => r.part), "amount");
}

/** The month's day before this one, never before the loan itself. */
function lastBefore(loan, day) {
  const start = rules.dayOf(loan.received_on || loan.started_on);
  const back = rules.monthAfter(day, -1);
  return back > start ? back : start;
}

/** A month's interest on what is left: the most a lender can ask beyond what is already owed. */
const monthOn = (loan, { principal, decimals }) => rules.monthInterest({
  method: ["NONE", "UPFRONT"].includes(loan.interest_method) ? "NONE" : "SIMPLE", rate: rules.monthlyRate(loan.interest_rate, loan.rate_period), principal, decimals,
});

/* ── What to ask for ─────────────────────────────────────────────────────── */

/** The fee for repaying before the time agreed: on the principal that was not due yet. */
function earlyFee(loan, { principal, on, lines, decimals }) {
  const percent = Number(loan.early_fee_percent) || 0;
  if (!(percent > 0) || (loan.due_on && rules.dayOf(loan.due_on) <= on)) return 0;
  const due = clean(sum(lines.filter((l) => l.due_on <= on), "principal") - Number(loan.principal_paid));
  return round((Math.max(0, clean(principal - Math.max(0, due))) * percent) / 100, decimals);
}

/**
 * What a payment would be: an instalment of the table, everything, or an
 * amount. { principal, interest, penalty, fees, amount, total, closes, on },
 * `amount` being what goes to the lender's account and `total` the money that
 * leaves. Of the penalty, `penalty_late` is what the rate gives for paying late,
 * or the lender's own figure (`penalty` given); the rest is in the books.
 */
async function proposal(client, loan, { lineId = null, everything = false, amount = null, fees = null, penalty = null, on, today, decimals }) {
  const lines = tables.standing(await repo.lines(client, loan.debt_engagement_id), { loan, today });
  const line = lineId ? lines.find((l) => l.debt_schedule_line_id === lineId) : null;
  if (lineId && !line) throw new AppError("NOT_FOUND", "This instalment is no longer in the repayment table. Reload the page.", 404);
  if (line && line.status === "PAID") throw new AppError("ALREADY_PAID", "This instalment is already paid.", 409);
  if (line && line.status === "ASKED") throw new AppError("ALREADY_ASKED", "A payment request already asks for this instalment.", 409, { cash_request_id: line.cash_request_id });

  const pending = await repo.pendingRepayments(client, loan.debt_engagement_id);
  const day = [on, today, line ? line.due_on : ""].reduce((a, d) => (d && d > a ? d : a), "");
  const left = principalLeft(loan, pending);
  const interest = Math.max(0, clean(await interestOwed(client, loan, { on: day, decimals }) - pending.interest));
  const recorded = Math.min(interest, penalties.recorded(loan, pending));
  const last = line && !lines.some((l) => l.no > line.no && l.status !== "PAID");
  let pay;
  let charge = fees;
  if (everything) {
    pay = clean(left + interest + await runningInterest(client, loan, { on: day, decimals }));
    if (charge === null) charge = earlyFee(loan, { principal: left, on: day, lines, decimals });
  } else if (line) {
    if (amount !== null) pay = round(amount, decimals);
    else if (last) pay = clean(left + interest);
    // A table that is only our forecast says when and how much principal; the interest is what the loan really owes.
    else if (loan.interest_on !== "TABLE") pay = clean(Math.min(left, Math.max(0, clean(line.principal - Math.max(0, clean(line.paid - line.interest))))) + interest);
    else pay = clean(Math.min(line.left, clean(left + interest - recorded)) + recorded);
    if (charge === null) charge = line.fees_left;
  } else {
    pay = round(amount, decimals);
  }
  if (!(pay > 0)) throw new AppError("NOTHING_DUE", "Nothing is left to ask for on this loan: it is paid, or already asked for.", 409);
  const room = clean(left + interest + (left > 0 ? monthOn(loan, { principal: left, decimals }) : 0));
  if (pay > room + 0.005) throw overRepaid(loan, clean(left + interest));
  // A line of the lender's table is asked for as his table splits it; the day it is paid, the interest owed goes first.
  const parts = line && !last && loan.interest_on === "TABLE" && pay === clean(line.left + recorded)
    ? share(pay, { left, interest: clean(Math.max(0, clean(line.interest - line.paid)) + recorded) }) : share(pay, { left, interest });
  const owed = Math.min(recorded, parts.interest);
  // What it costs to pay it late goes with a payment of the table and with everything, never with an amount a person typed.
  const paying = line ? [line] : !everything ? [] : lines.length ? lines.filter((l) => ["LATE", "DUE"].includes(l.status)) : penalties.whole(loan, clean(left + interest - recorded), day);
  const late = paying.some((l) => l.late);
  const byRate = !late ? 0 : penalty === null ? sum(await penalties.byRate(client, loan, paying, { on: day, decimals }), "amount") : round(penalty, decimals);
  const extra = round(charge || 0, decimals);
  return {
    principal: parts.principal, interest: clean(parts.interest - owed), penalty: clean(owed + byRate), penalty_late: byRate, late,
    fees: extra, amount: clean(pay + byRate), total: clean(pay + byRate + extra), closes: pay >= clean(left + interest) - NIL && !pending.count, on: day, line: line || null,
  };
}

const overRepaid = (loan, left) => new AppError(
  "OVER_PRINCIPAL",
  left > 0 ? `Only ${moneyText(left, loan.currency)} is left to repay on this loan` : "All of this loan is already repaid, or already asked for",
  422, { left: Math.max(0, left), principal_left: Math.max(0, left) },
);

/** Interest first, then the principal; what is over the principal is interest too. */
function share(amount, { left, interest }) {
  const first = rules.splitRepayment(amount, interest).interest;
  const toInterest = Math.max(first, clean(amount - left));
  return { interest: toInterest, principal: clean(amount - toInterest) };
}

/* ── The day the money moves ─────────────────────────────────────────────── */

/**
 * Make the loan ready for a payment of `amount` made on `on`, before its entry
 * is written: its interest brought up to date, its table cut when more than was
 * due is paid, and its last interest charged when this ends it.
 * Answers how the amount is shared, and on which line of the table:
 * { principal, interest, penalty, closes, line_id, whole }, `penalty` being what
 * of the interest pays penalties and `whole` when it paid all that was due by
 * then. `asked` is what a request asks of the penalties: without one, all of them.
 */
async function prepare(client, row, { asked = null, ...o }) {
  const plan = await sharedOut(client, row, { asked, ...o });
  return { ...plan, penalty: Math.min(plan.interest, plan.closes || asked === null ? plan.recorded : asked) };
}

async function sharedOut(client, row, { amount, on, today, line = null, decimals, asked, actor = {} }) {
  const id = row.debt_engagement_id;
  if (row.status !== "ACTIVE") throw new AppError("NOT_ACTIVE", "Only a loan that is running can be repaid.", 422);
  if (on > today) throw new AppError("BAD_DATE", "A repayment is recorded once it is made. Choose today or an earlier day.", 422, { paid_on: ["Choose today or an earlier day."] });
  if (on < rules.dayOf(row.received_on || row.started_on)) throw new AppError("BAD_DATE", "This day is before the loan's money moved.", 422, { paid_on: ["Choose a day after the loan's money moved."] });
  await monthly.bringUpTo(client, row, { to: today, actor });

  const loan = await repo.get(client, id);
  const left = principalLeft(loan);
  const day = line && line.due_on > on ? line.due_on : on;
  const interest = await interestOwed(client, loan, { on: day, decimals });
  const recorded = penalties.recorded(loan);
  if (amount >= clean(left + interest) - NIL) {
    const over = clean(amount - left - interest);
    if (over > 0.005 + (left > 0 ? monthOn(loan, { principal: left, decimals }) : 0)) throw overRepaid(loan, clean(left + interest));
    const parts = share(amount, { left, interest });
    // What the lender's account still misses, or holds too much of, for this payment to bring it to zero.
    const gap = clean(Number(loan.interest_paid) + parts.interest - Number(loan.interest_charged));
    if (monthly.runs(row) && Math.abs(gap) > NIL) await monthly.lastCharge(client, row, { on, amount: gap, actor });
    return { ...parts, recorded, closes: true, line_id: line ? line.debt_schedule_line_id : null };
  }

  const lines = tables.standing(await repo.lines(client, id), { loan, today });
  const upTo = lines.filter((l) => l.due_on <= on || (line && l.no <= line.no));
  const due = Math.max(0, clean(sum(upTo, "principal") - Number(loan.principal_paid)));
  const line_id = line ? line.debt_schedule_line_id : null;
  const asIs = (parts) => ({ ...parts, recorded, closes: false, line_id, whole: amount + 0.005 >= clean(due + interest) });
  if (!lines.length || amount <= clean(due + interest) + 0.005) return asIs(share(amount, { left, interest }));

  // More than was due: the days up to today are paid for, and what is over lowers the principal.
  const next = lines.find((l) => l.due_on > on && l.status !== "PAID");
  const running = next && next.status === "ASKED" ? 0 : await runningInterest(client, loan, { on, decimals });
  const parts = share(amount, { left, interest: Math.min(clean(interest + running), clean(amount - due)) });
  const early = clean(parts.principal - due);
  if (!(early > 0.005)) return asIs(parts);
  const cut = await tables.payEarly(client, {
    loan, lines, on, principal: early, running, interest: Math.max(0, clean(amount - early - sum(upTo, "left") - Math.min(parts.interest, asked === null ? recorded : asked))), decimals,
  });
  await monthly.bringUpTo(client, row, { to: today, actor });
  return { ...parts, recorded, closes: false, whole: true, line_id: cut || line_id };
}

/** Principal and interest at zero: nothing is owed any more. */
const isClosed = (loan) => Number(loan.principal_paid) + NIL >= Number(loan.principal) && Number(loan.interest_paid) + NIL >= Number(loan.interest_charged);

/** Nothing is owed and nothing more has to leave: the loan ends. Answers whether it did. */
async function endIfPaid(client, loan, { on, actor = {} }) {
  const id = loan.debt_engagement_id;
  if (!isClosed(loan) || await repo.stillLeaving(client, id)) return false;
  const row = await repo.update(client, id, { status: "SETTLED", closed_on: on });
  await emitEvent(client, { eventTypeKey: events.SETTLED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.SETTLED, moduleKey: events.MODULE, entityRef: ref(id), before: loan, after: row });
  await costs.share(client, row, { actor });
  return true;
}

/**
 * What the books hold of a loan on its lender's or borrower's account, in its
 * own currency and in francs: every entry that touched it, so its last payment
 * takes the last franc too.
 */
async function held(client, loan) {
  if (!loan || !loan.coa_code || !loan.drawdown_entry_id) return null;
  const b = await repo.onAccount(client, loan);
  return b.own > 0 ? { ...b, paid: 0, account_code: loan.coa_code } : null;
}

/** The francs an amount takes off that account. Null for a loan in francs. */
async function francsOff(client, loan, { amount }) {
  const on = fx.isBase(loan.currency) ? null : await held(client, loan);
  return on ? fx.closing(on, { now: amount, decimals: await decimalsOf(client, fx.BASE) }) : null;
}

/**
 * The payment is in the books: keep the fact, close the loan at zero, and put
 * right what a repayment made on an earlier day changes. `plan` is what
 * `prepare` answered; `waiting` is the row of money recorded and now approved.
 */
async function record(client, { id, plan, fees = 0, on, today, entryId = null, cashRequestId = null, treasuryAccountId = null, waiting = null, actor = {} }) {
  const by = await resolveActorId(client, actor.user_id);
  const before = await repo.get(client, id);
  const line = plan.closes
    ? await tables.finish(client, before, { on, lineId: plan.line_id }) : plan.line_id;
  const facts = {
    principal_part: plan.principal, interest_part: plan.interest, penalty_part: plan.penalty || 0, fee_part: fees, amount: clean(plan.principal + plan.interest),
    paid_on: on, entry_id: entryId, treasury_account_id: treasuryAccountId, debt_schedule_line_id: line || null, status: "POSTED",
  };
  if (waiting) await repo.updateRepayment(client, waiting.debt_repayment_id, { ...facts, decided_by: by, decided_at: new Date().toISOString() });
  else await repo.insertRepayment(client, { debt_engagement_id: id, ...facts, cash_request_id: cashRequestId, created_by: by });
  if (fees > 0) {
    await repo.insertCharge(client, { debt_engagement_id: id, kind: "FEE", charged_on: on, booked_on: on, amount: fees, owed: false, entry_id: entryId, cash_request_id: cashRequestId, created_by: by });
  }

  let loan = await repo.get(client, id);
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.REPAID, moduleKey: events.MODULE, entityRef: ref(id),
    after: { principal: plan.principal, interest: plan.interest, fees, paid_on: on, entry_id: entryId },
  });
  if (await endIfPaid(client, loan, { on, actor })) return repo.get(client, id);
  // A table that only forecasts takes the interest really paid on the line this settled.
  if (line && plan.whole && loan.interest_on !== "TABLE") {
    const paid = (await repo.lines(client, id)).find((l) => l.debt_schedule_line_id === line);
    if (paid) await repo.updateLine(client, line, { interest: clean(Number(paid.paid_here) - Number(paid.principal_here)) });
  }
  loan = await repo.getForUpdate(client, id);
  if (!(await monthly.bringUpTo(client, loan, { to: today, actor })).length) await costs.share(client, loan, { actor });
  return repo.get(client, id);
}

module.exports = { proposal, prepare, record, endIfPaid, held, francsOff };
