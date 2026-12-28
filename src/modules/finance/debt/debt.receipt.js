/**
 * What a loan is repaid with besides a payment request (BIL-11): the money a
 * borrower pays back to us, and a debt that ends without money, set against an
 * account a person names (a discounted bill its client paid to the bank, a
 * current account, a debt given up).
 *
 * One person records it, another approves it, and only then does it enter the
 * books, shared as it stands that day: interest first, then principal. Until
 * then it is spoken for, so it is not asked for twice.
 */
"use strict";

const { financing, rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const events = require("./debt.events");
const accounts = require("./debt.accounts");
const entries = require("./debt.entries");
const costs = require("./debt.costs");
const repayments = require("./debt.repayment");
const fx = require("../../../shared/finance/foreign-currency");
const numbering = require("../../../services/documents/numbering.service");
const decisions = require("../../../services/workflow/decisions");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");

const same = (a, b) => Boolean(a && b) && String(a).toLowerCase() === String(b).toLowerCase();
const ref = (id) => "debt_repayment:" + id;
const no = (field, message, code = "VALIDATION_ERROR") => new AppError(code, message, 422, { [field]: [message] });

async function held(client, id) {
  const loan = await repo.getForUpdate(client, id);
  if (!loan) throw new AppError("NOT_FOUND", "Loan not found", 404);
  return loan;
}

function assertRuns(loan) {
  if (loan.status !== "ACTIVE" || !financing.isMoney(loan) || !loan.coa_code) throw new AppError("NOT_ACTIVE", "Only a loan that is running can be repaid.", 409);
}

/** The account a debt is set against: it takes entries, and it is neither the loan's own nor one that holds money. */
async function against(client, loan, code) {
  const account = await accounts.usable(client, code);
  if (account === loan.coa_code) throw no("counterpart_account", "This is the loan's own account. Choose the one it is settled against.");
  if (account.startsWith("5")) throw no("counterpart_account", "This account holds money. Record the payment itself instead.");
  return account;
}

/** Record it: it waits for somebody else's approval. */
async function record(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    assertRuns(loan);
    if (data.treasury_account_id && loan.direction !== "LENT") throw new AppError("BAD_STATE", "Money we repay leaves by a payment request.", 409);
    const today = await numbering.companyToday(client, loan.entity_id);
    if (data.paid_on > today) throw no("paid_on", "Choose today or an earlier day.");
    const decimals = await decimalsOf(client, loan.currency);
    const amount = round(data.amount, decimals);
    const treasury = data.treasury_account_id ? await accounts.ourAccount(client, { id: data.treasury_account_id, entityId: loan.entity_id }) : null;
    const counterpart = treasury ? null : await against(client, loan, data.counterpart_account);
    // Refuses more than is owed, what already waits left aside.
    await repayments.proposal(client, await repo.get(client, id), { amount, on: data.paid_on, today, decimals });
    const by = await resolveActorId(client, actor.user_id);
    const row = await repo.insertRepayment(client, {
      debt_engagement_id: id, status: "PENDING", amount, principal_part: 0, interest_part: 0, paid_on: data.paid_on,
      treasury_account_id: treasury ? treasury.treasury_account_id : null, account_amount: treasury ? data.account_amount ?? null : null, counterpart_account: counterpart, note: data.note, created_by: by,
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.BACK, moduleKey: events.MODULE, entityRef: entries.ref(id), after: { amount, paid_on: data.paid_on } });
    await decisions.open(client, {
      entityRef: ref(row.debt_repayment_id), moduleKey: events.MODULE, action: "approve",
      label: treasury ? "Loan repayment received" : "Loan settled without money",
      requestedBy: actor.user_id || null, amountXaf: await fx.francsOrNull(client, amount, loan.currency, data.paid_on),
      url: `/treasury/financing/${id}?tab=payments`,
    });
    return row;
  });
}

/** The recorded money, held with its loan, still waiting. */
async function waiting(client, { id, repaymentId }) {
  const loan = await held(client, id);
  const row = await repo.repaymentForUpdate(client, repaymentId);
  if (!row || row.debt_engagement_id !== id) throw new AppError("NOT_FOUND", "This repayment is no longer on the loan. Reload the page.", 404);
  if (row.status !== "PENDING") throw new AppError("BAD_STATE", "This repayment is already decided.", 409);
  return { loan, row };
}

/** Approved by somebody else: it enters the books and lowers what is owed. */
async function approve(client, { id, repaymentId, actor = {} }) {
  return atomically(client, async () => {
    const { loan, row } = await waiting(client, { id, repaymentId });
    if (same(row.created_by, actor.user_id)) throw new AppError("SELF_APPROVAL", "You recorded this repayment, so someone else must approve it.", 403);
    assertRuns(loan);
    const today = await numbering.companyToday(client, loan.entity_id);
    const decimals = await decimalsOf(client, loan.currency);
    const amount = Number(row.amount);
    const plan = await repayments.prepare(client, loan, { amount, on: row.paid_on, today, decimals, actor });
    const francs = await repayments.francsOff(client, loan, { amount });
    const entry = row.treasury_account_id
      ? await entries.paidBack(client, { loan, treasury: await accounts.ourAccount(client, { id: row.treasury_account_id, entityId: loan.entity_id }), on: row.paid_on, amount, francs, accountAmount: row.account_amount === null ? null : Number(row.account_amount), actor })
      : await entries.setAgainst(client, { loan, account: await against(client, loan, row.counterpart_account), on: row.paid_on, amount, francs, actor });
    await repayments.record(client, { id, plan, on: row.paid_on, today, entryId: entry.entry_id, treasuryAccountId: row.treasury_account_id, waiting: row, actor });
    await decisions.settle(client, ref(repaymentId), { approved: true, actor });
    return row;
  });
}

const refuse = async (client, { id, row, note, actor }) => {
  await repo.updateRepayment(client, row.debt_repayment_id, {
    status: "REJECTED", decision_note: note, decided_by: await resolveActorId(client, actor.user_id), decided_at: new Date().toISOString(),
  });
  await audit(client, { actorUserId: actor.user_id || null, action: events.BACK_REFUSED, moduleKey: events.MODULE, entityRef: entries.ref(id), after: { amount: row.amount, decision_note: note } });
};

async function reject(client, { id, repaymentId, note, actor = {} }) {
  return atomically(client, async () => {
    const { row } = await waiting(client, { id, repaymentId });
    if (same(row.created_by, actor.user_id)) throw new AppError("SELF_APPROVAL", "You recorded this repayment, so someone else must decide it. You can take it back instead.", 403);
    const said = String(note).trim();
    await refuse(client, { id, row, note: said, actor });
    await decisions.settle(client, ref(repaymentId), { approved: false, actor, note: said });
    return row;
  });
}

/** Taken back by whoever recorded it, before anybody decided. */
async function withdraw(client, { id, repaymentId, actor = {} }) {
  return atomically(client, async () => {
    const { row } = await waiting(client, { id, repaymentId });
    if (row.created_by && !same(row.created_by, actor.user_id)) throw new AppError("NOT_YOURS", "Only the person who recorded it can take it back.", 403);
    await refuse(client, { id, row, note: "Taken back by the person who recorded it", actor });
    await decisions.cancel(client, ref(repaymentId), "Closed because it was taken back.");
    return row;
  });
}

/** What the lender asks for paying late, or what we ask of a borrower: added to what is owed. */
async function penalty(client, { id, data, actor = {} }) {
  return atomically(client, async () => {
    const loan = await held(client, id);
    assertRuns(loan);
    if (data.charged_on > await numbering.companyToday(client, loan.entity_id)) throw no("charged_on", "Choose today or an earlier day.");
    const amount = round(data.amount, await decimalsOf(client, loan.currency));
    const entry = await entries.penalty(client, { loan, on: data.charged_on, amount, actor });
    await repo.insertCharge(client, {
      debt_engagement_id: id, kind: data.kind, charged_on: data.charged_on, booked_on: data.charged_on, amount, owed: true, note: data.note,
      entry_id: entry.entry_id, created_by: await resolveActorId(client, actor.user_id),
    });
    await costs.share(client, loan, { actor });
    await audit(client, { actorUserId: actor.user_id || null, action: events.PENALTY, moduleKey: events.MODULE, entityRef: entries.ref(id), after: { amount, charged_on: data.charged_on, decision_note: data.note } });
  });
}

module.exports = { record, approve, reject, withdraw, penalty };
