/**
 * Smart Receivables (MOD-52, KB §8) — receipts, FIFO allocation, ageing, dunning.
 * Lifecycle: createDraft → post (allocate + Dr cash / Cr the client's own account
 * + capture) → allocate (what is left, on an invoice made afterwards). Ageing and
 * reminder planning are read-only. Business rules (dunning policy, default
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
const { lockDocument, lockForPost } = require("../../../services/documents/lock-document");
const documents = require("../../../services/documents/document.service");
const { getSetting } = require("../../../shared/config/settings");
const { atomically } = require("../../../shared/db/tx");
const { accountFor, financeAccounts } = require("../../../shared/config/finance-accounts");
const { heldIn } = require("../../../shared/finance/treasury-account");
const fx = require("../../../shared/finance/foreign-currency");
const { decimalsSettling } = require("../../../shared/finance/currency-decimals");
const { moneyText } = require("../../../shared/text/figures");
const factPapers = require("../../vault/document_signature/fact-papers");
const companyLetter = require("../../../services/documents/company-letter");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { withMoneyLog } = require("../../../shared/observability/money-log");

const ref = (id) => "payment_receipt:" + id;
const REMINDER = "DUNNING_LETTER";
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

/**
 * `amount` is what the money pays off, in francs. On an account in another
 * currency, `accountAmount` is what reached it: either gives the other at the
 * day's rate, and both are given when the client owed a sum in francs and the
 * bank credited what it did (E2E-95).
 */
async function createDraft(client, { clientId = null, method = "BANK", treasuryAccountId = null, amount: typed = null, accountAmount = null, receivedOn, actor = {} }) {
  if (!(Number(typed ?? accountAmount) > 0)) throw nothingPaid();
  partyAccounting.assertParty("client", clientId);
  const owed = await repo.openInvoices(client, { clientId });
  const account = treasuryAccountId ? await repo.treasuryAccount(client, treasuryAccountId) : null;
  const day = receivedOn || (await numbering.companyToday(client, account && account.entity_id));
  const held = account && account.currency;
  const amount = round(typed ?? (await fx.inFrancs(client, accountAmount, held, day)), await decimalsSettling(client, null, owed.map((i) => i.outstanding)));
  if (!(amount > 0)) throw nothingPaid();
  const money = await fx.exchange(client, { amount, currency: fx.BASE, accountCurrency: held, accountAmount, date: day });
  await client.query("BEGIN");
  try {
    const receipt = await repo.insertReceipt(client, {
      client_id: clientId, method, treasury_account_id: treasuryAccountId, amount,
      account_amount: fx.isBase(held) ? null : money.account_amount,
      received_on: day, status: "DRAFT",
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(receipt.receipt_id), after: receipt });
    await client.query("COMMIT");
    return get(client, receipt.receipt_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Whose books a receipt goes into. The account the money landed in belongs to
 * one company, so nobody is asked (E2E-99); cash that names no till is the only
 * company's, or that of the one who posts it.
 */
async function companyPaid(client, { account, entityId }) {
  if (account && entityId && entityId !== account.entity_id) {
    throw new AppError("ENTITY_MISMATCH", "This money landed on another company's account. Post the receipt in that company's books.", 422);
  }
  const found = (account && account.entity_id) || entityId || (await repo.onlyCompany(client));
  if (!found) throw new AppError("ENTITY_REQUIRED", CHOOSE_COMPANY, 422, { entity_id: [CHOOSE_COMPANY] });
  return found;
}
const CHOOSE_COMPANY = "Choose the company that received the money.";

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
  const { receiptId } = opts;
  return withMoneyLog(
    "receipt.posted",
    (out) => {
      const { entry_id: entryId = null, entity_id: entityId = opts.entityId, entry_date: entryDate = opts.entryDate } = (out && out.entry) || {};
      return { doc: receiptId, receipt_id: receiptId, entity_id: entityId, entry_date: entryDate, entry_id: entryId };
    },
    () => postCore(client, opts),
  );
}

/** `entityId` and `entryDate` need no answer: the account says the company, and the receipt the day (E2E-99). */
async function postCore(client, { receiptId, entityId: named = null, entryDate: chosen = null, sourceDocRef, actor = {}, ip = null }) {
  const receipt = await repo.getReceipt(client, receiptId);
  if (!receipt) throw new AppError("NOT_FOUND", "Receipt not found", 404);
  if (receipt.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT receipt can be posted", 422);
  const account = receipt.treasury_account_id ? await repo.treasuryAccount(client, receipt.treasury_account_id) : null;
  const entityId = await companyPaid(client, { account, entityId: named });
  const entryDate = chosen || receipt.received_on;

  await client.query("BEGIN");
  try {
    // DN-05: a second post of the same draft waits here, then is refused.
    await lockForPost(client, "payment_receipt", receiptId, ["DRAFT"], "This receipt has already been posted.");
    // A receipt that named nobody was offered every client's invoices, and paid
    // the oldest ones, whoever owed them.
    if (!receipt.client_id) {
      throw new AppError("CLIENT_REQUIRED", "This receipt names no client. Record it again and choose who paid.", 422);
    }
    // DATA 5.3: LOCK the open invoices before planning the allocation. Posting
    // and `allocate` WRITE allocations; the read-only callers below
    // deliberately do not lock. Two concurrent receipts for one client used to
    // both see the same open invoices, both FIFO-allocate, and both commit —
    // over-allocating an invoice past its value, which makes `outstanding`
    // negative and then hides the invoice from ageing and dunning entirely,
    // because openInvoices filters `outstanding > 0`.
    const openInv = await repo.openInvoices(client, { clientId: receipt.client_id, entityId, forUpdate: true });
    const plan = planAllocation(receipt.amount, openInv);
    const cashCoa = account ? account.coa_code : await accountFor(client, CASH_ROLE[receipt.method] || "treasury");
    const money = await fx.exchange(client, {
      amount: receipt.amount, currency: fx.BASE, accountAmount: receipt.account_amount, date: entryDate,
      accountCurrency: account ? account.currency : await heldIn(client, { code: cashCoa, entityId }),
    });

    const { entry } = await journalEntry.buildAndInsert(client, {
      journalCode: "BQ", entityId, entryDate,
      description: "Customer receipt", sourceDocRef: sourceDocRef || ref(receiptId), source: "SYSTEM_RULE",
      lines: fx.movement({
        lines: await creditLines(client, { clientId: receipt.client_id, plan, invoices: openInv }),
        money, accountCode: cashCoa, into: true, accounts: await financeAccounts(client),
      }),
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
    await factPapers.ask(client, { docType: "PAYMENT_RECEIPT", id: receiptId, actor });
    await client.query("COMMIT");
    return { receipt: updated, entry, doc_number: number, allocation: plan };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Money received before its invoice was made: what a posted receipt has left is
 * set against one of the client's invoices (E2E-98). `amount` is as much as both
 * can take when nobody says.
 *
 * It sits on the client's own account already, and so does the invoice, so
 * nothing is posted. Only a client merged into another has the two on different
 * accounts: the money then moves to the invoice's, and both close.
 */
async function allocate(client, { receiptId, invoiceId, amount: typed = null, actor = {}, ip = null }) {
  return atomically(client, async () => {
    const receipt = await lockDocument(client, "payment_receipt", receiptId);
    if (receipt.status !== "POSTED_LOCKED") throw new AppError("RECEIPT_NOT_POSTED", "Post this receipt first. What it has left can then be used on an invoice.", 422);
    const { left_to_use: left } = await repo.receiptInFull(client, receiptId);
    if (!(left > 0)) throw new AppError("RECEIPT_USED_UP", "Nothing is left on this receipt: all of it is on invoices already.", 422);
    const entityId = await repo.companyOfEntry(client, receipt.entry_id);
    const open = await repo.openInvoices(client, { clientId: receipt.client_id, entityId, forUpdate: true });
    const invoice = open.find((i) => i.invoice_id === invoiceId);
    if (!invoice) throw new AppError("INVOICE_NOT_OPEN", CHOOSE_INVOICE, 422, { invoice_id: [CHOOSE_INVOICE] });

    const owed = Number(invoice.outstanding);
    const amount = typed === null || typed === undefined ? Math.min(left, owed) : round(typed, await decimalsSettling(client, null, [left, owed]));
    if (!(amount > 0)) throw nothingPaid();
    if (amount > left) throw new AppError("ALLOCATION_TOO_HIGH", `Only ${moneyText(left)} is left on this receipt.`, 422);
    if (amount > owed) throw new AppError("ALLOCATION_TOO_HIGH", `Only ${moneyText(owed)} is still to pay on ${invoice.doc_number}.`, 422);

    const from = await repo.accountOfWhatIsLeft(client, { receiptId, entryId: receipt.entry_id });
    const to = await partyAccounting.settlingAccount(client, { kind: "client", partyId: receipt.client_id, entryId: invoice.entry_id });
    if (from && from !== to) {
      await journalEntry.buildAndInsert(client, {
        journalCode: "OD", entityId, entryDate: await numbering.companyToday(client, entityId),
        description: `Receipt ${receipt.doc_number || ""} used on invoice ${invoice.doc_number}`.replace("  ", " "), sourceDocRef: ref(receiptId), source: "SYSTEM_RULE",
        lines: [{ account_code: from, debit: amount, credit: 0 }, { account_code: to, debit: 0, credit: amount }],
        validate: true, actor, ip,
      });
    }
    await repo.insertAllocation(client, { receipt_id: receiptId, invoice_id: invoiceId, amount });
    const used = { invoice_id: invoiceId, amount };
    await emitEvent(client, { eventTypeKey: events.ALLOCATED, moduleKey: events.MODULE, entityRef: ref(receiptId), actorUserId: actor.user_id || null, payload: used });
    await audit(client, { actorUserId: actor.user_id || null, action: events.ALLOCATED, moduleKey: events.MODULE, entityRef: ref(receiptId), after: used });
    return get(client, receiptId);
  });
}
const CHOOSE_INVOICE = "Choose an unpaid invoice of the client who paid.";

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

/**
 * What is late by the end of that day, with the step of the company's reminder
 * policy it has reached. A company that set none is reminded of every invoice
 * from its first day late.
 */
async function lateInvoices(client, { clientId = null, entityId = null, asOf }) {
  const policy = (await getSetting(client, "finance", "receivables_dunning", null)) || [];
  const steps = Array.isArray(policy) ? policy : policy.steps || [];
  const late = [];
  for (const inv of await repo.openInvoices(client, { clientId, entityId })) {
    const days = daysOverdue(inv.payment_due_on, asOf);
    const step = days > 0 && (steps.length ? dunningFor(days, steps) : { level: 1, template: null, min_days: 1 });
    if (step) late.push({ ...inv, currency: inv.currency || fx.BASE, days_overdue: days, ...step });
  }
  return late;
}

/**
 * Reminder plan: which late invoices need a reminder, at what level, and by
 * `letters` whom to write to: one letter for a client, from the company that
 * invoiced them, in one currency, with the last one written to them.
 */
async function reminders(client, { asOf = null } = {}) {
  const at = asOf || (await numbering.companyToday(client));
  const late = await lateInvoices(client, { asOf: at });
  const clients = [...new Set(late.map((i) => i.client_id))];
  const [names, last] = [await repo.clientNames(client, clients), await companyLetter.latest(client, REMINDER, "client_id", clients)];
  const due = late.map(({ invoice_id, doc_number, client_id, outstanding, days_overdue, level, template, min_days }) => (
    { invoice_id, doc_number, client_id, client_name: names.get(client_id) || null, outstanding, days_overdue, level, template, min_days }));
  const letters = new Map();
  for (const inv of late) {
    const key = companyLetter.keyOf({ about_id: inv.client_id, entity_id: inv.entity_id, currency: inv.currency });
    const one = letters.get(key) || {
      client_id: inv.client_id, client_name: names.get(inv.client_id) || null, entity_id: inv.entity_id, currency: inv.currency,
      invoices: [], days_late: 0, total: 0, letter: last.get(key) || null,
    };
    one.invoices.push({ invoice_id: inv.invoice_id, doc_number: inv.doc_number, days_late: inv.days_overdue, amount: Number(inv.outstanding) });
    letters.set(key, { ...one, days_late: Math.max(one.days_late, inv.days_overdue), total: round2(one.total + Number(inv.outstanding)) });
  }
  return { as_of: at, count: due.length, reminders: due, letters: [...letters.values()].sort((x, y) => y.days_late - x.days_late) };
}

/**
 * Write a client a reminder of what is late (SIG-08): the invoices as they stand
 * today, and `message` where the letter's own words should be the company's. It
 * goes to its approver; nothing is sent to the client from here.
 */
async function writeReminder(client, { clientId, entityId, currency = null, message = null, actor = {} }) {
  const to = await repo.addressee(client, clientId);
  if (!to) throw new AppError("NOT_FOUND", "Client not found", 404);
  const unit = currency || fx.BASE;
  const late = (await lateInvoices(client, { clientId, entityId, asOf: await numbering.companyToday(client, entityId) })).filter((i) => i.currency === unit);
  if (!late.length) throw new AppError("NOTHING_LATE", "This client has no late invoice, so there is nothing to remind them of.", 409);
  const total = round2(late.reduce((sum, i) => sum + Number(i.outstanding), 0));
  return companyLetter.write(client, {
    kind: REMINDER, entityId, about: { client_id: clientId }, actor, amount: unit === fx.BASE ? total : null,
    content: {
      client: to.name,
      client_lines: [to.address, to.niu && `NIU ${to.niu}`, to.rccm && `RCCM ${to.rccm}`].filter(Boolean),
      body: message || null, currency: unit, total,
      invoices: late.map((i) => ({ invoice_id: i.invoice_id, ref: i.doc_number, date: i.invoice_date, days_late: i.days_overdue, amount: Number(i.outstanding) })),
    },
  });
}

// A client who paid while the letter waited is not asked for the money again.
companyLetter.whenIssued(REMINDER, { check: async (client, letter) => {
  const open = await repo.openInvoices(client, { clientId: letter.client_id, entityId: letter.entity_id });
  const owed = new Map(open.map((i) => [i.invoice_id, round2(Number(i.outstanding))]));
  if (letter.content.invoices.some((i) => owed.get(i.invoice_id) !== round2(i.amount))) {
    throw new AppError("REMINDER_OUT_OF_DATE", "Something was paid or credited on these invoices since this reminder was written. Reject it and write a new one.", 409);
  }
} });

/** A receipt with the invoices it paid and, while something is left of it, those it can still go to. */
async function get(client, id) {
  const receipt = await repo.receiptInFull(client, id);
  if (!receipt) return null;
  receipt.allocations = await repo.allocationsForReceipt(client, id);
  receipt.open_invoices = [];
  if (receipt.left_to_use > 0) {
    const open = await repo.openInvoices(client, { clientId: receipt.client_id, entityId: await repo.companyOfEntry(client, receipt.entry_id) });
    receipt.open_invoices = open.map(({ invoice_id, doc_number, invoice_date, outstanding }) => ({ invoice_id, doc_number, invoice_date, outstanding }));
  }
  return receipt;
}

/** One page of receipts plus the filter total, for `X-Total-Count`. */
const listPaged = (client, q) =>
  repo.listReceipts(client, { clientId: q.client_id, limit: q.limit, offset: q.offset, q: q.q, month: q.month });

/** Bare array — kept for non-HTTP callers that expect a list, not an envelope. */
const list = async (client, q) => (await listPaged(client, q)).rows;

module.exports = { createDraft, post, allocate, ageing, overdue, reminders, writeReminder, get, list, listPaged };
