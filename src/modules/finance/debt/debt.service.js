/**
 * Project financing / debt (MOD-53, KB §11) — loans from banks/directors/third
 * parties. createEngagement records the loan; drawdown posts Dr treasury / Cr 162;
 * a repayment is paid by a payment request (Dr 162 + Dr 671 / Cr the paying
 * account) and recorded here, tracking the outstanding balance; settle closes it. Feature-gated finance.debt (off by
 * default). All SQL is in the repo.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./debt.repo");
const events = require("./debt.events");
const { buildSchedule } = require("./debt.rules");
const fx = require("../../../shared/finance/foreign-currency");
const journalEntry = require("../journal_entry/journal_entry.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { accountFor, financeAccounts } = require("../../../shared/config/finance-accounts");
const { receivingAccount, heldIn } = require("../../../shared/finance/treasury-account");
const { decimalsOf, decimalsTable } = require("../../../shared/finance/currency-decimals");

const ref = (id) => "debt_engagement:" + id;

async function createEngagement(client, { entityId, dossierId = null, lenderKind, lenderName = null, principal, currency = "XAF", interestRate = null, coaCode = "162", startedOn = null, dueOn = null, actor = {} }) {
  if (!(Number(principal) > 0)) throw new AppError("BAD_PRINCIPAL", "principal must be > 0", 422);
  const borrowed = round(principal, await decimalsOf(client, currency));
  await client.query("BEGIN");
  try {
    const row = await repo.insertEngagement(client, { entity_id: entityId, dossier_id: dossierId, lender_kind: lenderKind, lender_name: lenderName, principal: borrowed, currency, interest_rate: interestRate, coa_code: coaCode, status: "ACTIVE", started_on: startedOn, due_on: dueOn });
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.debt_engagement_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(row.debt_engagement_id), after: row });
    await client.query("COMMIT");
    return row;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Post the loan drawdown to the GL (Dr treasury / Cr loan-liability), once.
 *
 * A loan in another currency is owed at the day's rate, and its repayments
 * leave the books at those same francs (E2E-95). `accountAmount` is what
 * reached the account when the bank applied its own rate.
 */
async function drawdown(client, { id, entityId = null, entryDate, sourceDocRef, treasuryCoa = null, accountAmount = null, actor = {}, ip = null }) {
  const eng = await repo.getEngagement(client, id);
  if (!eng) throw new AppError("NOT_FOUND", "Debt engagement not found", 404);
  const company = entityId || eng.entity_id;
  const treasury = await receivingAccount(client, { entityId: company, code: treasuryCoa, usual: await accountFor(client, "treasury") });
  const principal = Number(eng.principal);
  await client.query("BEGIN");
  try {
    const money = await fx.exchange(client, {
      amount: principal, currency: eng.currency, accountAmount, date: entryDate,
      accountCurrency: await heldIn(client, { code: treasury, entityId: company }),
    });
    const { entry } = await journalEntry.buildAndInsert(client, {
      journalCode: "BQ", entityId: company, entryDate,
      description: "Loan drawdown " + (eng.lender_name || eng.lender_kind), sourceDocRef: sourceDocRef || ref(id), source: "SYSTEM_RULE",
      lines: fx.movement({
        lines: [{ account_code: eng.coa_code || "162", debit: 0, credit: principal }], francs: [money.asked],
        money, accountCode: treasury, into: true, accounts: await financeAccounts(client),
      }),
      validate: true, actor, ip,
    });
    const drawn = await repo.markDrawn(client, id, entry.entry_id);
    if (!drawn) throw new AppError("ALREADY_DRAWN", "The money of this loan is already in the books. To record it again, reverse that entry first.", 409);
    await audit(client, { actorUserId: actor.user_id || null, action: events.DRAWDOWN, moduleKey: events.MODULE, entityRef: ref(id), after: { entry_id: entry.entry_id } });
    await client.query("COMMIT");
    return { engagement: drawn, entry };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Record a repayment that a payment request paid (15530, TRX-33); auto-settle
 * when the principal is fully repaid.
 *
 * NO POSTING AND NO ROUTE. `repay` used to post Dr 162 + Dr 671 / Cr treasury
 * itself, so a loan instalment could leave the bank with no request (TRX-02).
 * Financing now raises a LOAN_REPAYMENT request with a Principal and an
 * Interest line; disbursing it posts those two debits against the paying
 * account under the request's name, and calls this with the request's entry.
 * Inside the caller's transaction.
 */
async function recordRepayment(client, { id, principalPart = 0, interestPart = 0, paidOn, entryId = null, actor = {} }) {
  const eng = await repo.getEngagement(client, id);
  if (!eng) throw new AppError("NOT_FOUND", "Debt engagement not found", 404);
  if (eng.status !== "ACTIVE") throw new AppError("NOT_ACTIVE", "Only an ACTIVE engagement can be repaid", 422);
  await repo.insertRepayment(client, { debt_engagement_id: id, principal_part: principalPart, interest_part: interestPart, paid_on: paidOn, entry_id: entryId });
  const totals = await repo.repaidTotals(client, id);
  let updated = eng;
  if (totals.principal >= Number(eng.principal)) updated = await repo.update(client, id, { status: "SETTLED" });
  await audit(client, { actorUserId: actor.user_id || null, action: events.REPAID, moduleKey: events.MODULE, entityRef: ref(id), after: { entry_id: entryId, totals } });
  return { engagement: updated, repaid: totals, outstanding_principal: Math.max(0, Number(eng.principal) - totals.principal) };
}

/** Edit non-GL metadata (lender/interest/dates/dossier) while ACTIVE. Principal
 *  and COA are immutable once the loan exists — they drive the posted entries. */
async function updateEngagement(client, { id, patch = {}, actor = {} }) {
  const eng = await repo.getEngagement(client, id);
  if (!eng) throw new AppError("NOT_FOUND", "Debt engagement not found", 404);
  if (eng.status !== "ACTIVE") throw new AppError("NOT_ACTIVE", "Only an ACTIVE engagement can be edited", 422);
  await client.query("BEGIN");
  try {
    const fields = {};
    for (const k of ["lender_name", "interest_rate", "due_on", "started_on", "dossier_id"]) if (patch[k] !== undefined) fields[k] = patch[k];
    const row = Object.keys(fields).length ? await repo.update(client, id, fields) : eng;
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before: eng, after: row });
    await client.query("COMMIT");
    return row;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Delete an engagement created in error — only before any repayment is recorded
 *  (a loan with activity must be settled/reversed, not deleted). */
async function removeEngagement(client, { id, actor = {} }) {
  const eng = await repo.getEngagement(client, id);
  if (!eng) throw new AppError("NOT_FOUND", "Debt engagement not found", 404);
  const totals = await repo.repaidTotals(client, id);
  if (totals.principal > 0 || totals.interest > 0) {
    throw new AppError("HAS_ACTIVITY", "Cannot delete an engagement with recorded repayments. Settle it instead", 409);
  }
  await client.query("BEGIN");
  try {
    await repo.remove(client, id);
    await audit(client, { actorUserId: actor.user_id || null, action: events.ARCHIVED, moduleKey: events.MODULE, entityRef: ref(id), before: eng });
    await client.query("COMMIT");
    return { deleted: true };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const todayIso = () => new Date().toISOString().slice(0, 10);

function scheduleOf(eng, repaidPrincipal, decimals) {
  return buildSchedule({
    principal: eng.principal, interestRate: eng.interest_rate,
    startedOn: eng.started_on, dueOn: eng.due_on, repaidPrincipal, today: todayIso(), decimals,
  });
}

async function get(client, id) {
  const eng = await repo.getEngagement(client, id);
  if (!eng) return null;
  eng.repayments = await repo.listRepayments(client, id);
  eng.repaid = await repo.repaidTotals(client, id);
  eng.outstanding_principal = Math.max(0, Number(eng.principal) - eng.repaid.principal);
  const plan = scheduleOf(eng, eng.repaid.principal, await decimalsOf(client, eng.currency));
  eng.schedule = plan.lines;
  eng.schedule_reason = plan.reason;
  return eng;
}

/**
 * Financing's KPIs (Transact restructure §7.4, bureau.lpc.cm's four): what we
 * owe (principal still to repay on active loans), what is owed to us (loans
 * the company granted, from the ledger's 27), repayments waiting for approval,
 * and the next instalment across every active loan. In the base currency; a
 * loan in a currency with no rate is left out and named.
 */
async function summary(client) {
  const active = await repo.activeWithRepaid(client);
  const decimals = await decimalsTable(client);
  let weOwe = 0;
  const unconverted = new Set();
  let next = null;
  for (const eng of active) {
    const rate = await fx.rateOrNull(client, eng.currency); // none known: the KPI names the currency it left out
    const left = Math.max(0, Number(eng.principal) - Number(eng.repaid_principal));
    if (rate === null) unconverted.add(String(eng.currency).toUpperCase());
    else weOwe += left * rate;
    const due = scheduleOf(eng, Number(eng.repaid_principal), decimals(eng.currency)).lines.find((l) => l.status !== "PAID");
    if (due && (!next || due.due_on < next.due_on)) {
      next = {
        debt_engagement_id: eng.debt_engagement_id, lender_name: eng.lender_name, lender_kind: eng.lender_kind,
        due_on: due.due_on, payment: due.payment, principal: due.principal, interest: due.interest,
        currency: eng.currency, overdue: due.status === "OVERDUE",
      };
    }
  }
  const owedToUs = await repo.lentBalance(client);
  const waiting = await repo.repaymentsAwaitingApproval(client);
  return {
    we_owe: round(weOwe, decimals("XAF")),
    owed_to_us: round2(Math.max(0, owedToUs)),
    awaiting_approval: { count: waiting.count, amount: round2(waiting.amount) },
    next_instalment: next,
    active_count: active.length,
    unconverted: [...unconverted],
  };
}

const list = (client, q) => repo.list(client, q);
module.exports = { createEngagement, drawdown, recordRepayment, updateEngagement, removeEngagement, get, list, summary };
