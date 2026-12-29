/**
 * The money of a loan we grant, as it leaves (BIL-11).
 *
 * It leaves by a payment request, which a cashier may pay in several parts
 * (INV-37). The loan runs from the first of them, and it is a loan of what has
 * really left: `principal` is what went out so far, with the share of the fee
 * kept back that goes with it, and `agreed_principal` keeps what was approved.
 * Each part bears its interest from its own day. A request closed before it was
 * all paid leaves a loan of what was paid, which is repaid like any other.
 *
 * Paid at once, none of this shows: the loan is what was approved.
 */
"use strict";

const { loan: rules, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const tables = require("./debt.table");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");

const clean = (n) => Math.round(Number(n || 0) * 100) / 100;
const sum = (rows) => clean(rows.reduce((a, r) => a + Number(r.amount), 0));
const NIL = 0.004;

/** What is kept back from a loan, each fee at its own figure when the bank kept another. */
function keptFees(fees, given, loan, decimals) {
  const typed = new Map((given || []).map((g) => [g.debt_fee_id, Number(g.amount)]));
  return fees.filter((f) => f.taken === "WITHHELD").map((f) => ({
    debt_fee_id: f.debt_fee_id,
    amount: typed.has(f.debt_fee_id) ? round(typed.get(f.debt_fee_id), decimals) : rules.feeAmount(f, { principal: Number(loan.principal), limit: Number(loan.line_limit || loan.principal), decimals }),
  })).filter((f) => f.amount > 0);
}

/** What was approved, the fees kept back from it, and what leaves our account for it. */
async function agreedOn(client, loan) {
  const decimals = await decimalsOf(client, loan.currency);
  const agreed = Number(loan.agreed_principal || loan.principal);
  const kept = keptFees(await repo.fees(client, loan.debt_engagement_id), null, { ...loan, principal: agreed }, decimals);
  return { agreed, kept, net: rules.moneyReceived(agreed, kept.map((f) => f.amount)), decimals };
}

/** What a loan we grant pays out: the loan, less the fee we keep back. */
const toPayOut = async (client, loan) => (await agreedOn(client, loan)).net;

/** The loan once `out` has left: each fee's share of it, and what the borrower owes. All of it once all has left. */
function owedFor(out, { agreed, kept, net, decimals }) {
  if (out + NIL >= net) return { kept, principal: agreed };
  const share = kept.map((f) => ({ ...f, amount: round((f.amount * out) / net, decimals) }));
  return { kept: share, principal: clean(out + sum(share)) };
}

/**
 * The parts a loan left in, one row a day: [{ on, principal }]. None when it
 * left at once, or came in: it is then owed whole from its first day.
 */
async function partsOf(client, loan) {
  if (loan.direction !== "LENT" || !loan.agreed_principal) return [];
  const terms = await agreedOn(client, loan);
  const out = [];
  let gone = 0;
  let owed = 0;
  for (const p of await repo.payouts(client, loan.debt_engagement_id)) {
    gone = clean(gone + Number(p.amount));
    const { principal } = owedFor(gone, terms);
    const last = out[out.length - 1];
    if (last && last.on === p.paid_on) last.principal = clean(last.principal + principal - owed);
    else out.push({ on: p.paid_on, principal: clean(principal - owed) });
    owed = principal;
  }
  return out;
}

/**
 * A part of it, or all of it, has just been paid. Answers the loan's row as it
 * now stands and the fees this part kept back: { row, fees, first }.
 */
async function partLeft(client, loan, { entryId, treasuryAccountId }) {
  const id = loan.debt_engagement_id;
  const terms = await agreedOn(client, loan);
  const payouts = await repo.payouts(client, id);
  const owed = owedFor(sum(payouts), terms);
  const before = (await repo.charges(client, id)).filter((c) => c.kind === "FEE" && c.debt_fee_id);
  const fees = owed.kept
    .map((f) => ({ ...f, amount: clean(f.amount - sum(before.filter((c) => c.debt_fee_id === f.debt_fee_id))) }))
    .filter((f) => f.amount > 0);
  const first = loan.status === "APPROVED";
  const atOnce = payouts.length === 1 && owed.principal === terms.agreed;
  const row = await repo.update(client, id, {
    status: "ACTIVE", principal: owed.principal, agreed_principal: atOnce ? null : terms.agreed, received_on: payouts[0].paid_on,
    // A table's interest is worked out for a loan that left whole: this one bears it on what has left.
    interest_on: new Set(payouts.map((p) => p.paid_on)).size > 1 ? "BALANCE" : loan.interest_on,
    ...(first ? { drawdown_entry_id: entryId, treasury_account_id: treasuryAccountId || loan.treasury_account_id } : {}),
  });
  if (!atOnce || rules.dayOf(loan.started_on) !== payouts[0].paid_on) await tables.leftSoFar(client, row, terms.decimals);
  return { row, fees, first };
}

module.exports = { keptFees, toPayOut, partsOf, partLeft };
