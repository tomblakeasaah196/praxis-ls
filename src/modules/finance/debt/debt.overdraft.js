/**
 * What an overdraft has cost, by our books (BIL-11): the days its account ended
 * below zero this month and the two before, how deep, and the interest they
 * bear. The bank takes that interest itself, a month or a quarter at once: this
 * is the figure to hold against its statement. Nothing is posted from here.
 */
"use strict";

const { loan: rules } = require("@praxis/shared");
const repo = require("./debt.repo");

const MONTHS_BACK = 2;
const firstOf = (day) => `${day.slice(0, 7)}-01`;

/** { balance, over, months: [{ from, to, days, deepest, interest }] }: `over` is what goes past the limit today. */
async function standing(client, loan, { rates, today, decimals }) {
  if (!loan.treasury_account_id) return null;
  const began = rules.dayOf(loan.started_on);
  const last = loan.closed_on ? rules.dayOf(loan.closed_on) : today;
  const earliest = rules.monthAfter(firstOf(today), -MONTHS_BACK);
  const from = began > earliest ? began : earliest;
  if (from > last) return null;
  const all = await repo.dailyBalances(client, loan.treasury_account_id, { from, to: last });
  const terms = { rate: loan.interest_method === "NONE" ? 0 : Number(loan.interest_rate), rate_period: loan.rate_period, day_basis: loan.day_basis, decimals };
  // Each day at the rate of that day. A change of rate starts on its own day.
  const rateOn = (day) => (rates || []).filter((r) => rules.dayOf(r.from_on) <= day).reduce((_, r) => Number(r.rate), terms.rate);
  const byMonth = new Map();
  for (const d of all) byMonth.set(firstOf(d.on), [...(byMonth.get(firstOf(d.on)) || []), d]);
  const months = [...byMonth.values()].reverse().map((days) => ({
    from: days[0].on, to: days[days.length - 1].on,
    days: days.filter((d) => d.balance < 0).length,
    deepest: Math.max(0, ...days.map((d) => -d.balance)),
    interest: rules.overdraftInterest(days.map((d) => ({ from: d.on, to: rules.addDays(d.on, 1), balance: d.balance, rate: rateOn(d.on) })), terms),
  }));
  const balance = all[all.length - 1].balance;
  return { balance, over: Math.max(0, -balance - Number(loan.principal)), months };
}

module.exports = { standing };
