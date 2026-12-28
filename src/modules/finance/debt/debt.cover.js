/**
 * Is there enough on the account that pays a loan (BIL-11)?
 *
 * What the account holds by the books, against every loan payment it has to
 * make by that day, not this one alone: two instalments of the same week can
 * each be covered and the two together not.
 */
"use strict";

const { financing } = require("@praxis/shared");
const repo = require("./debt.repo");
const tables = require("./debt.table");
const fx = require("../../../shared/finance/foreign-currency");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;

/** What a loan still has to pay by a day, in its own currency. */
async function owedBy(client, loan, { by, today }) {
  if (!financing.isMoney(loan)) return 0;
  const lines = tables.standing(await repo.lines(client, loan.debt_engagement_id), { loan, today });
  return clean(lines.filter((l) => l.status !== "PAID" && l.due_on <= by).reduce((a, l) => a + l.to_pay, 0));
}

/**
 * What is missing on the account that pays `loan` for its payments up to `by`:
 * { short, currency, needed, account }, `short` 0 when there is enough. Null
 * when nothing says: money lent, no account chosen, or a currency with no rate.
 */
async function cover(client, loan, { by, today }) {
  if (loan.direction === "LENT" || !loan.treasury_account_id) return null;
  const account = await repo.treasuryAccount(client, loan.treasury_account_id);
  if (!account || !account.coa_code) return null;
  const own = await fx.rateOrNull(client, account.currency, today);
  let needed = 0;
  for (const other of await repo.paidFrom(client, loan.treasury_account_id)) {
    const amount = await owedBy(client, other, { by, today });
    if (!(amount > 0)) continue;
    const rate = other.currency === account.currency ? 1 : await fx.rateOrNull(client, other.currency, today);
    if (rate === null || (other.currency !== account.currency && !(own > 0))) return null;
    needed = clean(needed + (other.currency === account.currency ? amount : (amount * rate) / own));
  }
  const balance = await repo.balanceOf(client, account.treasury_account_id);
  return { short: Math.max(0, clean(needed - balance)), currency: account.currency, needed, account: account.label };
}

module.exports = { cover };
