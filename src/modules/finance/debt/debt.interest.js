/**
 * The interest of a loan that runs, month after month (BIL-11).
 *
 * On the loan's day of each month, that month's interest enters the books and
 * is added to what is owed: borrowed, Dr interest / Cr the lender; lent, Dr the
 * borrower / Cr income. A bank loan takes each month's part of what its
 * repayment table asks; any other bears its rate on what was really owed.
 *
 * What should be in the books is always worked out again from the loan itself,
 * so a run that was missed is caught up, a run made twice adds nothing, and a
 * repayment, a rate or a table recorded late is put right by one correction,
 * never by changing an entry.
 */
"use strict";

const { loan: rules, financing } = require("@praxis/shared");
const repo = require("./debt.repo");
const entries = require("./debt.entries");
const costs = require("./debt.costs");
const { partsOf } = require("./debt.payout");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const events = require("./debt.events");
const journalEntry = require("../journal_entry/journal_entry.service");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
const sum = (rows) => clean(rows.reduce((a, r) => a + Number(r.amount), 0));
const isMonthly = (c) => c.owed && ["INTEREST", "CORRECTION"].includes(c.kind);

/** Does this loan bear interest here: its money moved, on an account of its own. */
const runs = (loan) => loan.status === "ACTIVE" && Boolean(loan.drawdown_entry_id && loan.coa_code) && financing.isMoney(loan);

/** The interest a loan has borne up to a day, one row a month: [{ on, amount }]. */
async function dueBy(client, loan, { to, decimals }) {
  const id = loan.debt_engagement_id;
  const terms = financing.termsOf(loan);
  const lines = loan.interest_on === "TABLE" ? await repo.lines(client, id) : [];
  const rows = lines.length
    ? rules.interestCalendar(terms, lines.map((l) => ({ no: l.line_no, due_on: l.due_on, principal: l.principal, interest: l.interest })), { decimals })
    : rules.interestDue(terms, {
      to, decimals, rates: await repo.rateChanges(client, id), parts: await partsOf(client, loan),
      repayments: (await repo.repayments(client, id)).filter((r) => r.status === "POSTED").map((r) => ({ on: r.paid_on, principal: r.principal_part, interest: r.interest_part })),
    }).filter((r) => !r.part);
  const byDay = new Map();
  for (const r of rows) if (r.on <= to) byDay.set(r.on, clean((byDay.get(r.on) || 0) + r.amount));
  return [...byDay].map(([on, amount]) => ({ on, amount })).sort((a, b) => (a.on < b.on ? -1 : 1));
}

/** What the books still miss: the months nobody recorded, and what puts the others right. */
async function missing(client, loan, { to, decimals }) {
  if (!runs(loan)) return { months: [], correction: 0 };
  const booked = (await repo.charges(client, loan.debt_engagement_id)).filter(isMonthly);
  const there = new Set(booked.filter((c) => c.kind === "INTEREST").map((c) => c.charged_on));
  const due = await dueBy(client, loan, { to, decimals });
  const months = due.filter((m) => !there.has(m.on) && m.amount > 0);
  return { months, correction: clean(sum(due) - sum(booked) - sum(months)) };
}

/** One charge, in the books on its own day or on the first open day after it. */
async function charge(client, loan, { kind, on, amount, by, actor }) {
  const day = await entries.bookingDay(client, { entityId: loan.entity_id, on });
  // No month is open after it either: say so in words that name the way out.
  if (!day) await journalEntry.openPeriodFor(client, { entityId: loan.entity_id, entryDate: on });
  const entry = await entries.monthInterest(client, { loan, on: day, forDay: on, amount, corrects: kind === "CORRECTION", actor });
  return repo.insertCharge(client, {
    debt_engagement_id: loan.debt_engagement_id, kind, charged_on: on, amount, owed: true, entry_id: entry.entry_id, booked_on: day, created_by: by,
  });
}

/**
 * Bring a loan's interest up to a day. Inside the caller's transaction, the
 * loan's row held. Answers the charges it made.
 */
async function bringUpTo(client, loan, { to, actor = {} }) {
  const decimals = await decimalsOf(client, loan.currency);
  const { months, correction } = await missing(client, loan, { to, decimals });
  const by = await resolveActorId(client, actor.user_id);
  const made = [];
  for (const m of months) made.push(await charge(client, loan, { kind: "INTEREST", on: m.on, amount: m.amount, by, actor }));
  if (Math.abs(correction) > 0.004) made.push(await charge(client, loan, { kind: "CORRECTION", on: to, amount: correction, by, actor }));
  if (made.length) {
    await costs.share(client, loan, { actor });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.INTEREST, moduleKey: events.MODULE, entityRef: entries.ref(loan.debt_engagement_id),
      after: { charges: made.map((c) => ({ kind: c.kind, charged_on: c.charged_on, amount: c.amount, entry_id: c.entry_id })) },
    });
  }
  return made;
}

/**
 * The last interest of a loan: what makes its last payment bring the lender's
 * account to zero, the days since its last month included. Below zero, it takes
 * back months recorded after the day it was repaid.
 */
async function lastCharge(client, loan, { on, amount, actor = {} }) {
  const taken = (await repo.charges(client, loan.debt_engagement_id)).some((c) => c.kind === "INTEREST" && c.charged_on === on);
  return charge(client, loan, { kind: amount < 0 || taken ? "CORRECTION" : "INTEREST", on, amount, by: await resolveActorId(client, actor.user_id), actor });
}

/** Take every month of interest back: the loan's own first entry is being taken back. */
async function takeBack(client, loan, { on, reason, actor = {} }) {
  const charged = (await repo.charges(client, loan.debt_engagement_id)).filter((c) => isMonthly(c) && c.entry_id);
  for (const c of charged) await journalEntry.reverseWithin(client, { entryId: c.entry_id, reason, entryDate: await on(c), actor });
  await repo.dropMonths(client, loan.debt_engagement_id);
  return charged;
}

module.exports = { runs, dueBy, missing, bringUpTo, lastCharge, takeBack };
