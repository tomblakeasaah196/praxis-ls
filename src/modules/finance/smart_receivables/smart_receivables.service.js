/**
 * Smart Receivables (MOD-52, KB §8) — receipts, FIFO allocation, ageing, dunning.
 * Lifecycle: createDraft → post (allocate + Dr cash / Cr the client's own account
 * + capture). Ageing and reminder planning are read-only. Business rules (dunning policy, default
 * cash accounts) come from tenant settings. All SQL is in the repo.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./smart_receivables.repo");
const events = require("./smart_receivables.events");
const { ageingBuckets, planAllocation, dunningFor, daysOverdue, round2 } = require("./smart_receivables.rules");
const journalEntry = require("../journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const numbering = require("../../../services/documents/numbering.service");
const { lockForPost } = require("../../../services/documents/lock-document");
const documents = require("../../../services/documents/document.service");
const { getSetting } = require("../../../shared/config/settings");
const { accountFor } = require("../../../shared/config/finance-accounts");
const { decimalsSettling } = require("../../../shared/finance/currency-decimals");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { withMoneyLog } = require("../../../shared/observability/money-log");

const ref = (id) => "payment_receipt:" + id;
/**
 * Which settings ROLE each receipt method maps to. The values used to be raw
 * codes, three of which were "521" — a non-postable grouping (9000:77) that
 * assert_line_valid (0640:150) rejects, so posting a bank/cheque/MoMo receipt
 * failed whenever the receipt had no treasury_account_id to resolve from.
 * Mapping to roles instead keeps the method→account decision here while the
 * account NUMBERS live in ('finance','accounts').
 */
const CASH_ROLE = { CASH: "cash", MOBILE_MONEY: "treasury", BANK: "treasury", CHEQUE: "treasury" };

const nothingPaid = () => new AppError("BAD_AMOUNT", "The amount must be more than zero", 422);

async function createDraft(client, { clientId = null, method = "BANK", treasuryAccountId = null, amount: typed, receivedOn, actor = {} }) {
  if (!(Number(typed) > 0)) throw nothingPaid();
  partyAccounting.assertParty("client", clientId);
  const owed = await repo.openInvoices(client, { clientId });
  const amount = round(typed, await decimalsSettling(client, null, owed.map((i) => i.outstanding)));
  if (!(amount > 0)) throw nothingPaid();
  await client.query("BEGIN");
  try {
    const receipt = await repo.insertReceipt(client, {
      client_id: clientId, method, treasury_account_id: treasuryAccountId, amount,
      received_on: receivedOn || new Date().toISOString().slice(0, 10), status: "DRAFT",
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(receipt.receipt_id), after: receipt });
    await client.query("COMMIT");
    return get(client, receipt.receipt_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

async function cashCoaFor(client, receipt) {
  if (receipt.treasury_account_id) {
    const coa = await repo.treasuryCoa(client, receipt.treasury_account_id);
    if (coa) return coa;
  }
  return accountFor(client, CASH_ROLE[receipt.method] || "treasury");
}

/**
 * What the receipt credits (E2E-77). The money paid for an invoice goes to the
 * account that invoice was posted to, so the two close each other; what is left
 * over stays on the client's own account, in their favour.
 */
async function creditLines(client, { clientId, plan, invoices }) {
  const byAccount = new Map();
  const credit = (account, amount) => byAccount.set(account, round2((byAccount.get(account) || 0) + amount));
  const entryOf = new Map(invoices.map((i) => [i.invoice_id, i.entry_id]));
  for (const alloc of plan.allocations) {
    credit(await partyAccounting.settlingAccount(client, { kind: "client", partyId: clientId, entryId: entryOf.get(alloc.invoice_id) }), alloc.amount);
  }
  if (plan.unapplied > 0) credit(await partyAccounting.ownAccount(client, { kind: "client", partyId: clientId }), plan.unapplied);
  return [...byAccount].map(([account, amount]) => ({ account_code: account, debit: 0, credit: amount }));
}

/** Post a DRAFT receipt: FIFO-allocate, Dr cash / Cr the client's account (full amount), capture. */
/**
 * OBS L2. Cash arriving is the event a finance team reconciles against a bank statement. It was invisible.
 */
async function post(client, opts) {
  const { receiptId, entityId, entryDate } = opts;
  return withMoneyLog(
    "receipt.posted",
    (out) => ({ doc: receiptId, receipt_id: receiptId, entity_id: entityId, entry_date: entryDate, entry_id: out && out.entry ? out.entry.entry_id : null }),
    () => postCore(client, opts),
  );
}

async function postCore(client, { receiptId, entityId, entryDate, sourceDocRef, actor = {}, ip = null }) {
  const receipt = await repo.getReceipt(client, receiptId);
  if (!receipt) throw new AppError("NOT_FOUND", "Receipt not found", 404);
  if (receipt.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT receipt can be posted", 422);

  await client.query("BEGIN");
  try {
    // DN-05: a second post of the same draft waits here, then is refused.
    await lockForPost(client, "payment_receipt", receiptId, ["DRAFT"], "This receipt has already been posted.");
    // A receipt that named nobody was offered every client's invoices, and paid
    // the oldest ones, whoever owed them.
    if (!receipt.client_id) {
      throw new AppError("CLIENT_REQUIRED", "This receipt names no client. Record it again and choose who paid.", 422);
    }
    // DATA 5.3: LOCK the open invoices before planning the allocation. This is
    // the only caller that WRITES allocations; the read-only callers below
    // deliberately do not lock. Two concurrent receipts for one client used to
    // both see the same open invoices, both FIFO-allocate, and both commit —
    // over-allocating an invoice past its value, which makes `outstanding`
    // negative and then hides the invoice from ageing and dunning entirely,
    // because openInvoices filters `outstanding > 0`.
    const openInv = await repo.openInvoices(client, { clientId: receipt.client_id, forUpdate: true });
    const plan = planAllocation(receipt.amount, openInv);
    const cashCoa = await cashCoaFor(client, receipt);

    const { entry } = await journalEntry.buildAndInsert(client, {
      journalCode: "BQ", entityId, entryDate,
      description: "Customer receipt", sourceDocRef: sourceDocRef || ref(receiptId), source: "SYSTEM_RULE",
      lines: [
        { account_code: cashCoa, debit: Number(receipt.amount), credit: 0 },
        ...(await creditLines(client, { clientId: receipt.client_id, plan, invoices: openInv })),
      ],
      validate: true, actor, ip,
    });

    for (const alloc of plan.allocations) {
       
      await repo.insertAllocation(client, { receipt_id: receiptId, invoice_id: alloc.invoice_id, amount: alloc.amount });
    }
    const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId, date: entryDate });
    // DN-04: the receipt keeps the number it took (uq_payment_receipt_doc_number).
    const updated = await repo.updateReceipt(client, receiptId, { status: "POSTED_LOCKED", entry_id: entry.entry_id, doc_number: number });
    await documents.capture(client, { entityRef: ref(receiptId), docType: "PAYMENT_RECEIPT", status: "VERIFIED" });
    await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(receiptId), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(receiptId), after: { entry_id: entry.entry_id, doc_number: number, plan } });
    await client.query("COMMIT");
    return { receipt: updated, entry, doc_number: number, allocation: plan };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Ageing report — outstanding open invoices bucketed by overdue age. */
async function ageing(client, { clientId = null, asOf = null } = {}) {
  const at = asOf || new Date().toISOString().slice(0, 10);
  const open = await repo.openInvoices(client, { clientId });
  const items = open.map((i) => ({ outstanding: i.outstanding, due_on: i.payment_due_on }));
  return { ...ageingBuckets(items, at), open_count: open.length };
}

/**
 * Overdue detail — the invoice-level companion to `ageing`.
 *
 * Both read the SAME `repo.openInvoices` rows (`outstanding` is what each still
 * owes, invoice-owed.sql), so the total returned here is reconcilable with the
 * ageing report's past-due buckets by construction: this total equals
 * d1_30 + d31_60 + d61_90 + d90_plus for the same `asOf`. That's the point —
 * the Control Tower card and its drill-down were previously computed from two
 * different sources (ageing vs raw invoices) and could disagree on screen.
 */
async function overdue(client, { clientId = null, asOf = null } = {}) {
  const at = asOf || new Date().toISOString().slice(0, 10);
  const open = await repo.openInvoices(client, { clientId });
  const invoices = open
    .filter((i) => i.payment_due_on && daysOverdue(i.payment_due_on, at) > 0)
    .map((i) => ({
      invoice_id: i.invoice_id,
      doc_number: i.doc_number,
      client_id: i.client_id,
      total_ttc: Number(i.total_ttc) || 0,
      allocated: Number(i.allocated) || 0,
      outstanding: Number(i.outstanding) || 0,
      payment_due_on: i.payment_due_on,
      days_overdue: daysOverdue(i.payment_due_on, at),
    }))
    .sort((a, b) => b.days_overdue - a.days_overdue);
  // Sum in minor units so repeated float addition can't drift the total away
  // from the ageing report's (which buckets in cents for the same reason).
  const totalMinor = invoices.reduce((s, i) => s + Math.round(i.outstanding * 100), 0);
  return {
    as_of: at,
    total: Math.round(totalMinor) / 100,
    count: invoices.length,
    clients: new Set(invoices.map((i) => i.client_id)).size,
    invoices,
  };
}

/** Reminder plan — which overdue invoices need dunning, at what level. */
async function reminders(client, { asOf = null } = {}) {
  const at = asOf || new Date().toISOString().slice(0, 10);
  const policy = (await getSetting(client, "finance", "receivables_dunning", null)) || [];
  const open = await repo.openInvoices(client, { clientId: null });
  const due = [];
  for (const inv of open) {
    const od = daysOverdue(inv.payment_due_on, at);
    if (od <= 0) continue;
    const step = dunningFor(od, Array.isArray(policy) ? policy : policy.steps || []);
    if (step) due.push({ invoice_id: inv.invoice_id, doc_number: inv.doc_number, client_id: inv.client_id, outstanding: inv.outstanding, days_overdue: od, ...step });
  }
  return { as_of: at, count: due.length, reminders: due };
}

async function get(client, id) {
  const receipt = await repo.getReceipt(client, id);
  if (!receipt) return null;
  receipt.allocations = await repo.allocationsForReceipt(client, id);
  return receipt;
}

/** One page of receipts plus the filter total, for `X-Total-Count`. */
const listPaged = (client, q) =>
  repo.listReceipts(client, { clientId: q.client_id, limit: q.limit, offset: q.offset, q: q.q, month: q.month });

/** Bare array — kept for non-HTTP callers that expect a list, not an envelope. */
const list = async (client, q) => (await listPaged(client, q)).rows;

module.exports = { createDraft, post, ageing, overdue, reminders, get, list, listPaged };
