/**
 * Treasury transfers (MOD-82, Transact restructure §7.2): moving the
 * company's own money between its accounts. Bank to cash vault, bank to bank,
 * cash box to a bank deposit, a mobile money sweep.
 *
 *   DRAFT → SUBMITTED → APPROVED → IN_TRANSIT → RECEIVED
 *   REJECTED reopens to DRAFT; CANCELLED from DRAFT, SUBMITTED or APPROVED.
 *
 * ── WHO DECIDES ─────────────────────────────────────────────────────────────
 *
 * Submitting opens the chain bound to `treasury_transfer.submitted`, or, with
 * none bound, puts the decision on the Approvals list for Transfers approvers
 * (MOD-82 approve). Whoever raised the transfer never approves it, the CEO
 * included (§7.2): money moving between the company's own accounts is where a
 * single person could otherwise park it somewhere only they can reach.
 *
 * ── WHAT POSTS ──────────────────────────────────────────────────────────────
 *
 * Sending: Dr 585 / Cr source. Receiving: Dr target / Cr 585, and an exchange
 * difference on 676 or 776 (rules.js has the arithmetic). Both under
 * 'treasury_transfer:<id>', which the one-exit trigger admits only for moves
 * inside class 5 (15530, widened for 676 by 15550).
 *
 * What a transfer LOSES leaves the company, so it leaves through the one exit
 * (BUILD_CONVENTIONS §1.1): the bank's fee is a payment request recorded after
 * the fact when the transfer is sent (Dr 631 / Cr source once Finance
 * approves it), and a shortfall the custodian counts on a cash box receipt is
 * another (Dr 658 / Cr the box). Neither posts here.
 */
"use strict";

const { treasuryTransfer: shared } = require("@praxis/shared");
const repo = require("./treasury_transfer.repo");
const rules = require("./treasury_transfer.rules");
const events = require("./treasury_transfer.events");
const numbering = require("../../../services/documents/numbering.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { financeAccounts } = require("../../../shared/config/finance-accounts");
const currencySvc = require("../../master/currency/currency.service");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const { rounding: { round } } = require("@praxis/shared");
const { decimalsOf, decimalsTable, decimalsSettling } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "treasury_transfer:" + id;
const today = () => new Date().toISOString().slice(0, 10);

/** The treasury journal: the one a payment and a cash advance post in. */
async function treasuryJournal(client) {
  const regie = require("../../costing/regie/regie.service");
  return (await regie.policy(client)).journals.issue;
}

/** One account the transfer moves money through, refused when it cannot. */
async function usableAccount(client, id, end) {
  const a = await repo.account(client, id);
  if (!a) throw new AppError("NOT_FOUND", `The ${end} account was not found`, 404);
  if (a.is_active === false) throw new AppError("ACCOUNT_INACTIVE", `${a.label} is closed`, 422);
  if (!a.coa_code) throw new AppError("NO_LEDGER_ACCOUNT", `${a.label} has no ledger account. Set one in Master Data first.`, 422);
  return a;
}

/**
 * A currency's rate to the base currency on a day. A fixed parity is the law;
 * otherwise the rate on file. Missing is a refusal, never 1: a transfer valued
 * at the wrong rate books a false gain or loss.
 */
async function rateToBase(client, code, date) {
  const c = String(code || "XAF").toUpperCase();
  if (c === "XAF") return 1;
  const fixed = currencySvc.parityToXaf(c, null);
  if (fixed !== null) return fixed;
  try {
    const hit = await currencySvc.rateFor(client, { base: c, quote: "XAF", date });
    const r = Number(hit && hit.rate);
    if (Number.isFinite(r) && r > 0) return r;
  } catch (err) {
    if (!err || err.code !== "NO_FX_RATE") throw err;
  }
  throw new AppError("FX_RATE_MISSING", `There is no ${c} rate for ${date}. Add it in Master Data › Currencies first.`, 422, { currency: c, date });
}

/** The draft's fields, checked against both accounts. */
async function shape(client, data) {
  const source = await usableAccount(client, data.source_account_id, "source");
  const target = await usableAccount(client, data.target_account_id, "target");
  if (source.treasury_account_id === target.treasury_account_id) {
    throw new AppError("SAME_ACCOUNT", "Pick two different accounts", 422);
  }
  if (source.entity_id !== target.entity_id) {
    throw new AppError("TWO_COMPANIES", "Both accounts must belong to the same company. Money between two companies is a loan or a payment, not a transfer.", 422);
  }
  const decimals = await decimalsTable(client);
  const amounts = rules.resolveAmounts({
    amount: data.amount, currency: source.currency, targetCurrency: target.currency,
    targetAmount: data.target_amount, exchangeRate: data.exchange_rate, decimals,
  });
  return {
    source, target,
    fields: {
      entity_id: source.entity_id,
      source_account_id: source.treasury_account_id,
      target_account_id: target.treasury_account_id,
      currency: source.currency || "XAF",
      target_currency: target.currency || "XAF",
      ...amounts,
      fee_amount: round(data.fee_amount, decimals(source.currency)),
      purpose: data.purpose === undefined ? null : data.purpose,
      planned_on: data.planned_on || null,
    },
  };
}

/** The warnings a screen shows beside the action: the target's float. */
function warningsFor(t, target) {
  const w = rules.floatWarning({ kind: target.kind, floatLimit: target.float_limit, balance: target.balance, incoming: t.target_amount });
  return w ? [w] : [];
}

async function get(client, id) {
  const t = await repo.get(client, id);
  if (!t) return null;
  const target = await repo.account(client, t.target_account_id);
  t.warnings = target && ["DRAFT", "SUBMITTED", "APPROVED", "IN_TRANSIT"].includes(t.status) ? warningsFor(t, target) : [];
  return t;
}

async function list(client, q = {}) {
  const statuses = q.status ? [q.status] : (q.view ? shared.VIEW_STATUSES[q.view] : null);
  const out = await repo.list(client, {
    statuses, accountId: q.account_id || null, q: q.q || null,
    limit: q.limit || 50, offset: q.offset || 0,
  });
  return { ...out, tiles: await repo.kpis(client) };
}

const kpis = (client) => repo.kpis(client);

/** Raise a DRAFT. */
async function create(client, { data, actor = {} }) {
  const { fields } = await shape(client, data);
  await client.query("BEGIN");
  try {
    const row = await repo.insert(client, { ...fields, status: "DRAFT", created_by: await resolveActorId(client, actor.user_id) });
    await emitEvent(client, { eventTypeKey: events.DRAFTED, moduleKey: events.MODULE, entityRef: ref(row.treasury_transfer_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DRAFTED, moduleKey: events.MODULE, entityRef: ref(row.treasury_transfer_id), after: row });
    await client.query("COMMIT");
    return get(client, row.treasury_transfer_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Edit a DRAFT. */
async function update(client, { id, data, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    if (t.status !== "DRAFT") throw new AppError("NOT_DRAFT", "Only a draft transfer can be edited", 409);
    const merged = {
      source_account_id: t.source_account_id, target_account_id: t.target_account_id, amount: t.amount,
      target_amount: t.target_amount, exchange_rate: t.exchange_rate, fee_amount: t.fee_amount,
      purpose: t.purpose, planned_on: t.planned_on, ...data,
    };
    // A changed amount or account re-derives what arrives, unless it was given.
    if (data.amount !== undefined || data.source_account_id !== undefined || data.target_account_id !== undefined) {
      if (data.target_amount === undefined) merged.target_amount = null;
      if (data.exchange_rate === undefined && data.target_amount === undefined) merged.exchange_rate = t.currency === t.target_currency ? null : t.exchange_rate;
    }
    const { fields } = await shape(client, merged);
    const updated = await repo.update(client, id, fields);
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: ref(id), before: t, after: updated });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** DRAFT → SUBMITTED: numbered, and on its way to a checker. */
async function submit(client, { id, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    rules.assertMove(t.status, "SUBMITTED");
    const fields = { status: "SUBMITTED", submitted_by: await resolveActorId(client, actor.user_id), submitted_at: new Date().toISOString() };
    if (!t.doc_number) fields.doc_number = (await numbering.allocate(client, { moduleKey: events.MODULE, entityId: t.entity_id, date: today() })).number;
    const updated = await repo.update(client, id, fields);
    await executor.start(client, {
      eventTypeKey: events.SUBMITTED, entityRef: ref(id),
      amountXaf: round(Number(t.amount) * (await rateToBase(client, t.currency, today())), await decimalsOf(client)),
      actorUserId: actor.user_id || null,
      fallback: { moduleKey: events.MODULE, action: "approve", label: "Treasury transfer" },
    });
    await emitEvent(client, { eventTypeKey: events.SUBMITTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.SUBMITTED, moduleKey: events.MODULE, entityRef: ref(id), before: t, after: updated });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Maker and checker differ, the CEO included (§7.2). The maker is whoever
 * raised the draft, else whoever submitted it.
 */
function assertChecker(t, actor) {
  const maker = t.created_by || t.submitted_by;
  if (maker && actor && actor.user_id && String(maker) === String(actor.user_id)) {
    throw new AppError("SELF_APPROVAL", "You raised this transfer, so someone else must approve it.", 403);
  }
}

/** SUBMITTED → APPROVED, with the source's balance checked as it stands now. */
async function approve(client, { id, actor = {}, viaChain = false }) {
  await assertNoPendingChain(client, ref(id), { viaChain, what: "transfer" });
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    rules.assertMove(t.status, "APPROVED");
    assertChecker(t, actor);
    const source = await usableAccount(client, t.source_account_id, "source");
    rules.assertFunds({ balance: source.balance, amount: t.amount, fee: t.fee_amount, label: source.label });
    const updated = await repo.update(client, id, {
      status: "APPROVED", approved_by: await resolveActorId(client, actor.user_id), approved_at: new Date().toISOString(),
    });
    if (!viaChain) await decisions.settle(client, ref(id), { approved: true, actor });
    await emitEvent(client, { eventTypeKey: events.APPROVED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.APPROVED, moduleKey: events.MODULE, entityRef: ref(id), before: t, after: updated });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** SUBMITTED → REJECTED, with the reason the maker needs. */
async function reject(client, { id, reason, actor = {}, viaChain = false }) {
  if (!String(reason || "").trim()) throw new AppError("REJECTION_REASON_REQUIRED", "Say why this transfer is rejected", 422);
  await assertNoPendingChain(client, ref(id), { viaChain, what: "transfer" });
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    rules.assertMove(t.status, "REJECTED");
    if (!viaChain) assertChecker(t, actor);
    const updated = await repo.update(client, id, {
      status: "REJECTED", rejected_by: await resolveActorId(client, actor.user_id),
      rejected_at: new Date().toISOString(), rejection_reason: String(reason).trim(),
    });
    if (!viaChain) await decisions.settle(client, ref(id), { approved: false, actor, note: reason });
    await emitEvent(client, { eventTypeKey: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id), before: t, after: updated });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** REJECTED → DRAFT: back on the maker's desk. The rejection stays as the reason why. */
async function reopen(client, { id, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    rules.assertMove(t.status, "DRAFT");
    const updated = await repo.update(client, id, { status: "DRAFT", approved_by: null, approved_at: null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REOPENED, moduleKey: events.MODULE, entityRef: ref(id), before: t, after: updated });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** DRAFT, SUBMITTED or APPROVED → CANCELLED. Nothing has moved, so nothing posts. */
async function cancel(client, { id, reason = null, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    rules.assertMove(t.status, "CANCELLED");
    const updated = await repo.update(client, id, {
      status: "CANCELLED", cancelled_by: await resolveActorId(client, actor.user_id),
      cancelled_at: new Date().toISOString(), cancel_reason: reason ? String(reason).trim() : null,
    });
    if (t.status === "SUBMITTED") {
      await decisions.cancel(client, ref(id), "Closed because the transfer was cancelled.");
    }
    await emitEvent(client, { eventTypeKey: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CANCELLED, moduleKey: events.MODULE, entityRef: ref(id), before: t, after: updated });
    await client.query("COMMIT");
    return get(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * APPROVED → IN_TRANSIT, inside the caller's transaction: Dr 585 / Cr source,
 * and the bank's fee recorded as a payment request after the fact.
 */
async function sendWithin(client, t, { sentOn, actor }) {
  rules.assertMove(t.status, "IN_TRANSIT");
  const source = await usableAccount(client, t.source_account_id, "source");
  rules.assertFunds({ balance: source.balance, amount: t.amount, fee: t.fee_amount, label: source.label });
  const accts = await financeAccounts(client);
  const rate = await rateToBase(client, t.currency, sentOn);
  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: await treasuryJournal(client), entityId: t.entity_id, entryDate: sentOn,
    description: `Transfer ${t.doc_number || ""} sent from ${source.label}`.replace("  ", " "),
    sourceDocRef: ref(t.treasury_transfer_id), source: "SYSTEM_RULE",
    lines: rules.sendLegs({ amount: t.amount, sourceCoa: source.coa_code, currency: t.currency, rateToBase: rate, transitCoa: accts.in_transit, decimals: await decimalsOf(client) }),
    validate: true, actor,
  });
  let feeRequestId = t.fee_request_id;
  if (Number(t.fee_amount) > 0 && !feeRequestId) {
    const cashRequests = require("../../costing/cash_request/cash_request.service");
    const fee = await cashRequests.recordLoss(client, {
      sourceKind: "TREASURY_TRANSFER", sourceId: t.treasury_transfer_id, treasuryAccountId: source.treasury_account_id,
      amount: t.fee_amount, paidOn: sentOn, settleAccount: accts.bank_charges,
      label: `Bank fee on transfer ${t.doc_number || ""}`.trim(), costCenter: "Treasury",
      justification: `Charged by the bank on transfer ${t.doc_number || ""} from ${source.label}`.trim(),
      beneficiary: source.label, actor, inTransaction: true,
    });
    feeRequestId = fee.cash_request_id;
  }
  const updated = await repo.update(client, t.treasury_transfer_id, {
    status: "IN_TRANSIT", sent_on: sentOn, send_entry_id: entry.entry_id, sent_rate_to_xaf: rate,
    sent_by: await resolveActorId(client, actor.user_id), fee_request_id: feeRequestId,
  });
  await emitEvent(client, { eventTypeKey: events.SENT, moduleKey: events.MODULE, entityRef: ref(t.treasury_transfer_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.SENT, moduleKey: events.MODULE, entityRef: ref(t.treasury_transfer_id), before: t, after: updated });
  return updated;
}

/**
 * IN_TRANSIT → RECEIVED, inside the caller's transaction: Dr target / Cr 585,
 * the exchange difference, and for a cash box the custodian's count.
 */
async function receiveWithin(client, t, { receivedOn, countedAmount = null, countNote = null, actor }) {
  rules.assertMove(t.status, "RECEIVED");
  const target = await usableAccount(client, t.target_account_id, "target");
  let count = null;
  if (target.kind === "CASH") {
    // A cash box receipt is confirmed by its custodian with a count (§7.2).
    if (target.custodian_user_id && actor.user_id && String(target.custodian_user_id) !== String(actor.user_id)) {
      throw new AppError("CUSTODIAN_REQUIRED", `Only the custodian of ${target.label} can confirm what arrived in it`, 403);
    }
    count = rules.countOutcome({
      targetAmount: t.target_amount, counted: countedAmount, note: countNote,
      decimals: await decimalsSettling(client, t.target_currency, t.target_amount),
    });
  }
  const accts = await financeAccounts(client);
  const rate = await rateToBase(client, t.target_currency, receivedOn);
  const transit = await repo.transitValue(client, t.send_entry_id, accts.in_transit);
  const { legs } = rules.receiveLegs({
    targetAmount: t.target_amount, targetCoa: target.coa_code, targetCurrency: t.target_currency,
    rateToBase: rate, transitValue: transit, transitCoa: accts.in_transit, decimals: await decimalsOf(client),
    fxLoss: accts.fx_loss, fxGain: accts.fx_gain,
  });
  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: await treasuryJournal(client), entityId: t.entity_id, entryDate: receivedOn,
    description: `Transfer ${t.doc_number || ""} received in ${target.label}`.replace("  ", " "),
    sourceDocRef: ref(t.treasury_transfer_id), source: "SYSTEM_RULE",
    lines: legs, validate: true, actor,
  });
  // The shortfall is part of the custodian's count: it left the box between
  // the bank and the count, so it leaves the books through a payment request.
  let shortfallId = t.shortfall_request_id;
  if (count && count.shortfall > 0 && !shortfallId) {
    const cashRequests = require("../../costing/cash_request/cash_request.service");
    const short = await cashRequests.recordLoss(client, {
      sourceKind: "TREASURY_TRANSFER", sourceId: t.treasury_transfer_id, treasuryAccountId: target.treasury_account_id,
      amount: count.shortfall, paidOn: receivedOn, settleAccount: accts.cash_shortage,
      label: `Cash short on transfer ${t.doc_number || ""}`.trim(), costCenter: "Treasury",
      justification: String(countNote || "").trim(), beneficiary: target.label, actor, inTransaction: true,
    });
    shortfallId = short.cash_request_id;
  }
  const updated = await repo.update(client, t.treasury_transfer_id, {
    status: "RECEIVED", received_on: receivedOn, receive_entry_id: entry.entry_id, received_rate_to_xaf: rate,
    received_by: await resolveActorId(client, actor.user_id),
    counted_amount: count ? count.counted : null, count_note: countNote ? String(countNote).trim() : null,
    shortfall_request_id: shortfallId,
  });
  await emitEvent(client, { eventTypeKey: events.RECEIVED, moduleKey: events.MODULE, entityRef: ref(t.treasury_transfer_id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.RECEIVED, moduleKey: events.MODULE, entityRef: ref(t.treasury_transfer_id), before: t, after: updated });
  return updated;
}

/** Send: the money leaves the source. */
async function send(client, { id, sentOn = null, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    await sendWithin(client, t, { sentOn: sentOn || today(), actor });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }
  return get(client, id);
}

/** Receive: the money has arrived (a cash box: counted by its custodian). */
async function receive(client, { id, receivedOn = null, countedAmount = null, countNote = null, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    if (receivedOn && t.sent_on && receivedOn < String(t.sent_on instanceof Date ? t.sent_on.toISOString() : t.sent_on).slice(0, 10)) {
      throw new AppError("RECEIVED_BEFORE_SENT", "Money cannot arrive before it was sent", 422);
    }
    await receiveWithin(client, t, { receivedOn: receivedOn || today(), countedAmount, countNote, actor });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }
  return get(client, id);
}

/** Between two bank accounts on one day: both legs at once, still through 585 (§7.2). */
async function sendAndReceive(client, { id, on = null, actor = {} }) {
  const day = on || today();
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    const s = await repo.account(client, t.source_account_id);
    const g = await repo.account(client, t.target_account_id);
    rules.assertSameDayPair(s && s.kind, g && g.kind);
    const sent = await sendWithin(client, t, { sentOn: day, actor });
    await receiveWithin(client, sent, { receivedOn: day, actor });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }
  return get(client, id);
}

/** Tie a slip already in the vault to the transfer. */
async function attachSlip(client, { id, vaultId, actor = {} }) {
  await client.query("BEGIN");
  try {
    const t = await repo.getForUpdate(client, id);
    if (!t) throw new AppError("NOT_FOUND", "Transfer not found", 404);
    if (t.status === "CANCELLED") throw new AppError("CANCELLED", "This transfer is cancelled", 409);
    const ids = Array.from(new Set([...(t.slip_vault_ids || []), vaultId]));
    await repo.update(client, id, { slip_vault_ids: ids });
    await audit(client, { actorUserId: actor.user_id || null, action: events.SLIP_ATTACHED, moduleKey: events.MODULE, entityRef: ref(id), after: { vault_id: vaultId } });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }
  return get(client, id);
}

/** The accounts a transfer may move between, with balance and float, as the board reads them. */
async function accounts(client) {
  const treasury360 = require("../../master/treasury-360.service");
  const board = await treasury360.positions(client);
  return board.accounts.filter((a) => a.coa_code).map((a) => ({
    treasury_account_id: a.treasury_account_id, label: a.label, kind: a.kind, currency: a.currency,
    balance: a.balance, float_limit: a.float_limit, is_primary: a.is_primary,
  }));
}

/* A cleared chain approves; a chain that rejects rejects, with its note. */
onApproved.register("treasury_transfer", async (client, { id, actor }) => {
  const t = await repo.get(client, id);
  if (!t || t.status !== "SUBMITTED") return t;
  return approve(client, { id, actor: actor || {}, viaChain: true });
});
onApproved.registerReject("treasury_transfer", async (client, { id, entityRef, actor }) => {
  const t = await repo.get(client, id);
  if (!t || t.status !== "SUBMITTED") return t;
  const note = await repo.lastRejectionNote(client, entityRef);
  return reject(client, { id, reason: note || "Rejected in the approval chain", actor: actor || {}, viaChain: true });
});

module.exports = {
  get, list, kpis, create, update, submit, approve, reject, reopen, cancel, send, receive, sendAndReceive, attachSlip, accounts,
};
