/**
 * A client's deposit once an invoice met it, or should have (INV-29, INV-30,
 * INV-31). What an invoice took of its file's deposits was written once, when it
 * was posted, and nothing touched it again. Three things move a deposit after
 * that, and each is written here, in the books and beside the invoice
 * (invoice_advance_move, 16300):
 *
 *   it is received after the invoice      it is used on it, that day;
 *   it is reversed (the bank took it back) every invoice that used it asks for
 *                                         that money again;
 *   the invoice is credited               what the invoice no longer needs goes
 *                                         back to the deposit, for the next one.
 *
 * Money that goes back to a deposit is used at once on what the file still owes,
 * so the client is never asked for money we hold. The money of a receipt follows
 * the same rule (smart_receivables/receipt-moves.js), once the deposits have. The invoice's own paper does
 * not change: it is what the client was sent, and their statement follows.
 *
 * Every caller holds the file first (`repo.holdFile`), then its invoices, then
 * its deposits, then its receipts, always in that order.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./proforma.repo");
const events = require("./proforma.events");
const depositVat = require("./deposit-vat");
const receiptMoves = require("../smart_receivables/receipt-moves");
const invoices = require("../final_invoice/final_invoice.repo");
const journalEntry = require("../journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const numbering = require("../../../services/documents/numbering.service");
const { applyAdvances } = require("../../../services/accounting/invoicing.rules");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const cents = (n) => round(n, 2);
const latest = (...days) => days.filter(Boolean).map((d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10)).sort().pop();
/** One side of a line, whichever way the money goes. */
const side = (credit) => (credit > 0 ? { debit: 0, credit } : { debit: -credit, credit: 0 });

/**
 * The lines that take deposits off a client's debt: each leaves the account its
 * own entry put it on, so the client's advance account closes with it, and the
 * VAT already declared on it comes off the VAT the invoice charges. The other
 * way round for amounts below zero. `declared` is depositVat.declaredIn's.
 */
async function linesFor(client, { invoice, clientAccount, advances, takes, declared }) {
  const left = new Map();
  for (const take of takes) {
    const { entry_id: entryId } = advances.find((a) => a.advance_id === take.advance_id);
    const account = await partyAccounting.settlingAccount(client, { kind: "client", partyId: invoice.client_id, entryId, mirror: "ADVANCE" });
    const vats = declared.of.get(take.advance_id) || [];
    left.set(account, cents((left.get(account) || 0) + take.amount - vats.reduce((n, v) => n + v.amount, 0)));
  }
  return [
    ...[...left].filter(([, amount]) => amount !== 0).map(([account, amount]) => ({ account_code: account, ...side(-amount), dossier_id: invoice.dossier_id })),
    ...[...declared.of.values()].flat().map((v) => ({ account_code: v.account_code, ...side(-v.amount), tax_code_id: v.tax_code_id })),
    { account_code: clientAccount, ...side(cents(takes.reduce((n, t) => n + t.amount, 0))), dossier_id: invoice.dossier_id },
  ];
}

const SAID = {
  RECEIVED_LATER: { action: "deposit.used_on_invoice", description: "Customer advance used on invoice" },
  DEPOSIT_REVERSED: { action: "deposit.taken_off_invoice", description: "Reversed customer advance taken off invoice" },
  INVOICE_CREDITED: { action: "deposit.taken_off_invoice", description: "Customer advance given back by a credit note on invoice" },
};

/** The day it is written: the one asked for, or the first the books can still take. */
async function openDay(client, { entityId, day }) {
  const books = await journalEntry.dayNotOpen(client, { entityId, entryDate: day });
  return (books && books.first_open) || day;
}

/** Books what each of `takes` puts on the invoice, or takes off it, and keeps it. */
async function move(client, { invoice, takes, why, onDate, creditNoteId = null, actor = {}, ip = null }) {
  const advances = await repo.advancesOf(client, takes.map((t) => t.advance_id));
  const said = SAID[why];
  const day = await openDay(client, { entityId: invoice.entity_id, day: latest(onDate, invoice.issued_on, ...(why === "RECEIVED_LATER" ? advances.map((a) => a.received_on) : [])) });
  const clientAccount = await partyAccounting.settlingAccount(client, { kind: "client", partyId: invoice.client_id, entryId: invoice.entry_id });
  const declared = await depositVat.declaredIn(client, { advances, allocations: takes });
  const { entry } = await journalEntry.buildAndInsert(client, {
    journalCode: "OD", entityId: invoice.entity_id, entryDate: day, description: `${said.description} ${invoice.doc_number}`,
    sourceDocRef: "invoice:" + invoice.invoice_id, source: "SYSTEM_RULE",
    lines: await linesFor(client, { invoice, clientAccount, advances, takes, declared }), validate: true, actor, ip,
  });
  const by = await resolveActorId(client, actor.user_id);
  for (const { advance_id: advanceId, amount, service_amount: service = 0 } of takes) {
    const vat = (declared.of.get(advanceId) || []).reduce((n, v) => n + v.amount, 0);
    await repo.insertMove(client, {
      invoice_id: invoice.invoice_id, advance_id: advanceId, why, amount, service_amount: service, vat_amount: cents(vat),
      moved_on: day, entry_id: entry.entry_id, credit_note_id: creditNoteId, created_by: by,
    });
    await audit(client, {
      actorUserId: actor.user_id || null, action: said.action, moduleKey: events.MODULE, entityRef: "advance:" + advanceId,
      after: { invoice_id: invoice.invoice_id, doc_number: invoice.doc_number, amount: Math.abs(amount), on: day }, ip,
    });
  }
}

/**
 * Use what the file holds on what its invoices still owe, the oldest first: its
 * deposits, then the money credit notes freed on its receipts. Returns what the
 * deposits paid: [{ invoice_id, doc_number, amount }].
 */
async function useOnInvoices(client, { clientId, dossierId, entityId, onDate, actor = {}, ip = null }) {
  const used = [];
  if (!clientId || !dossierId || !entityId) return used;
  const file = { clientId, dossierId, entityId };
  for (const invoice of await repo.invoicesOwing(client, file)) {
    const advances = await invoices.openAdvances(client, { ...file, forUpdate: true });
    const { allocations, applied_total: amount } = applyAdvances(Number(invoice.owed), advances, { disbursement: Number(invoice.disbursement_owed) });
    if (!allocations.length) break;
    await move(client, { invoice, takes: allocations, why: "RECEIVED_LATER", onDate, actor, ip });
    used.push({ invoice_id: invoice.invoice_id, doc_number: invoice.doc_number, amount });
  }
  await receiptMoves.useFreed(client, { ...file, onDate, actor, ip });
  return used;
}

/**
 * An entry was reversed, in Treasury, in Journals or by the assistant: when it
 * recorded a deposit, the money never came. Called by the journal itself, in the
 * same transaction and once the reversal is written, so no screen can forget it.
 */
async function entryReversed(client, { entryId, onDate, actor = {}, ip = null }) {
  const advance = await repo.advanceOfEntry(client, entryId);
  if (!advance) return;
  if (advance.corrects) {
    throw new AppError("DEPOSIT_REVERSED", "This reversal took back a client's deposit. When the money does arrive, record the deposit again.", 409);
  }
  await repo.holdFile(client, advance.dossier_id);
  const { refunded, refund_asked: asked } = await repo.depositInFull(client, advance.advance_id, { forUpdate: true });
  if (refunded > 0) throw new AppError("DEPOSIT_REFUNDED", "Money of this deposit was given back to the client, so it did arrive and cannot be reversed.", 409);
  if (asked > 0) throw new AppError("DEPOSIT_REFUND_ASKED", "A payment request asks to give this deposit back to the client. Reject that request first, then reverse the deposit.", 409);
  for (const { amount, service_amount: service, ...invoice } of await repo.takenOn(client, { advanceId: advance.advance_id })) {
    await move(client, {
      invoice, why: "DEPOSIT_REVERSED", onDate, actor, ip,
      takes: [{ advance_id: advance.advance_id, amount: -Number(amount), service_amount: -Number(service) }],
    });
  }
  // Another deposit of the file may cover what this one no longer does.
  await useOnInvoices(client, { clientId: advance.client_id, dossierId: advance.dossier_id, entityId: advance.entity_id, onDate, actor, ip });
}

/**
 * A credit note was posted: what its invoice was paid beyond what it now asks
 * goes back to the deposits that paid it, the last received first, services and
 * disbursements each as they were credited. What is over once they have it all
 * is money of a receipt, and goes back to it (INV-54).
 */
async function invoiceCredited(client, { creditNote, invoice, disbursement = 0, onDate, actor = {}, ip = null }) {
  const beyond = await repo.settledBeyond(client, invoice.invoice_id);
  if (!(beyond > 0)) return;
  const taken = await repo.takenOn(client, { invoiceId: invoice.invoice_id });
  if (taken.length) {
    const { allocations } = applyAdvances(beyond, taken, { disbursement });
    await move(client, {
      invoice: taken[0], why: "INVOICE_CREDITED", onDate, creditNoteId: creditNote.invoice_id, actor, ip,
      takes: allocations.map((t) => ({ advance_id: t.advance_id, amount: -t.amount, service_amount: -(t.service_amount || 0) })),
    });
  }
  await receiptMoves.released(client, { creditNote, invoice, onDate, actor, ip });
  await useOnInvoices(client, { clientId: invoice.client_id, dossierId: invoice.dossier_id, entityId: invoice.entity_id, onDate, actor, ip });
}

/* ── Given back to the client: the payment request's side (cash_request.sources) ── */

/** The deposit a refund is asked on, refused when the bank took it back. */
async function refundable(client, id, { forUpdate = false } = {}) {
  const deposit = await repo.depositInFull(client, id, { forUpdate });
  if (!deposit) throw new AppError("NOT_FOUND", "Deposit not found", 404);
  if (!deposit.stands) throw new AppError("DEPOSIT_REVERSED", "This deposit was reversed: its money never arrived, so there is nothing to give back.", 409);
  return deposit;
}

/** Just before the money leaves: an invoice posted at the same moment may have used it. */
async function beforeRefund(client, id) {
  const deposit = await refundable(client, id, { forUpdate: true });
  if (cents(Number(deposit.amount) - Number(deposit.applied_amount) - deposit.refund_asked) < 0) {
    throw new AppError("DEPOSIT_USED", "An invoice has used this deposit since its refund was asked for. Reject this request, and ask again for what is left of the deposit.", 409);
  }
  return deposit;
}

/**
 * Of `refunded` given back to the client in all, what came out of the part that
 * pays for services: what pays for nothing yet goes first, then the services,
 * then the disbursements.
 */
function servicesIn(deposit, refunded) {
  const held = Number(deposit.amount) - Number(deposit.applied_amount);
  const services = Math.min(Math.max(Number(deposit.service_amount) - Number(deposit.service_applied), 0), held);
  const beyond = Math.min(held - services, Math.max(Number(deposit.amount) - Number(deposit.disbursement_amount) - Number(deposit.service_amount), 0));
  return cents(Math.min(services, Math.max(refunded - beyond, 0)));
}

/**
 * The VAT follows a refund, paid or come back. What was declared on the part
 * that paid for services comes off the State's account with it, since that
 * service was never paid for in the end, and is due again when the money is
 * ours to hold again. `refunded` is all that was given back of the deposit now.
 */
async function vatFollows(client, { deposit, refunded, onDate, actor, ip }) {
  const service = cents(servicesIn(deposit, refunded) - Number(deposit.service_refunded));
  if (!service) return;
  const { of, total } = await depositVat.declaredIn(client, { advances: [deposit], allocations: [{ advance_id: deposit.advance_id, service_amount: service }] });
  if (total) {
    const account = await partyAccounting.settlingAccount(client, { kind: "client", partyId: deposit.client_id, entryId: deposit.entry_id, mirror: "ADVANCE" });
    await journalEntry.buildAndInsert(client, {
      journalCode: "OD", entityId: deposit.entity_id, entryDate: onDate, sourceDocRef: "advance:" + deposit.advance_id, source: "SYSTEM_RULE",
      description: `VAT of the ${total > 0 ? "refunded customer advance" : "reversed refund of customer advance"} ${deposit.number}`,
      lines: [
        ...of.get(deposit.advance_id).map((v) => ({ account_code: v.account_code, ...side(-v.amount), tax_code_id: v.tax_code_id })),
        { account_code: account, ...side(total), dossier_id: deposit.dossier_id },
      ],
      validate: true, actor, ip,
    });
  }
  await repo.refundServices(client, deposit.advance_id, service);
}

/** It was paid back: `deposit` is as it stood just before. */
const refundPaid = (client, { deposit, amount, onDate, actor = {}, ip = null }) =>
  vatFollows(client, { deposit, refunded: cents(deposit.refunded + amount), onDate, actor, ip });

/** The payment of a refund was reversed: the money is the client's deposit again, and what the file still owes uses it (INV-55). */
async function refundReversed(client, { id, onDate, actor = {}, ip = null }) {
  const { client_id: clientId, dossier_id: dossierId } = await repo.getAdvance(client, id);
  await repo.holdFile(client, dossierId);
  const deposit = await repo.depositInFull(client, id, { forUpdate: true });
  await vatFollows(client, { deposit, refunded: deposit.refunded, onDate, actor, ip });
  await useOnInvoices(client, { clientId, dossierId, entityId: deposit.entity_id, onDate, actor, ip });
}

/** The refund was refused, or closed before it was all paid: what it kept back is free for the file's invoices again. */
async function refundReleased(client, { id, actor = {} }) {
  const deposit = await repo.depositInFull(client, id);
  if (!deposit || !deposit.stands) return;
  await repo.holdFile(client, deposit.dossier_id);
  const onDate = await numbering.companyToday(client, deposit.entity_id);
  await useOnInvoices(client, { clientId: deposit.client_id, dossierId: deposit.dossier_id, entityId: deposit.entity_id, onDate, actor });
}

module.exports = { linesFor, useOnInvoices, entryReversed, invoiceCredited, refundable, beforeRefund, refundPaid, refundReversed, refundReleased };
