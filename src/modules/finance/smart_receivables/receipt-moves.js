/**
 * The money of a receipt once the invoice it paid, or the bank, moves (INV-53,
 * INV-54). A receipt was set on its invoices once and nothing touched it again.
 * The same rule as a deposit's (proforma/deposit-moves.js), written here:
 *
 *   the receipt is reversed      its money never came: every invoice it paid
 *                                asks for it again (read from the entry,
 *                                shared/finance/receipts.sql), and what else we
 *                                hold for the file takes its place;
 *   its invoice is credited      what the invoice no longer needs is on the
 *                                receipt again, and the same file's invoices use
 *                                it: those that wait, then the one made again.
 *
 * Money that never was on one of the file's invoices stays by hand: a person
 * says which invoice it pays (E2E-98).
 *
 * The invoice and the receipt sit on the client's own account, so nothing is
 * posted. Only a client merged into another has the two on different accounts.
 *
 * Every caller holds the file first (`proforma.repo.holdFile`), then its
 * invoices, then its deposits, then its receipts, always in that order.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./smart_receivables.repo");
const events = require("./smart_receivables.events");
const { holdFile, invoicesOwing, settledBeyond } = require("../proforma/proforma.repo");
const journalEntry = require("../journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const numbering = require("../../../services/documents/numbering.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const ref = (id) => "payment_receipt:" + id;
const cents = (n) => round(n, 2);
/** The deposits' half of the same rule: what the file holds, whatever it came as. Asked for when it is needed, each file reads the other. */
const depositMoves = () => require("../proforma/deposit-moves");

/** The money goes from one of the client's accounts to another: nothing to write when they are the same. */
async function moveBetween(client, { receipt, entityId, from, to, amount, description, onDate, actor, ip }) {
  if (!from || from === to) return;
  await journalEntry.buildAndInsert(client, {
    journalCode: "OD", entityId, entryDate: onDate, description, sourceDocRef: ref(receipt.receipt_id), source: "SYSTEM_RULE",
    lines: [{ account_code: from, debit: amount, credit: 0 }, { account_code: to, debit: 0, credit: amount }],
    validate: true, actor, ip,
  });
}

const accountOf = (client, invoice) => partyAccounting.settlingAccount(client, { kind: "client", partyId: invoice.client_id, entryId: invoice.entry_id });

/**
 * `amount` of a receipt is about to be used on an invoice. What credit notes
 * freed on it for the invoice's own file goes first, then what nobody had placed,
 * and only then what waits for the client's other files. What goes waits no more,
 * or the file's next invoice would take money that never was the file's.
 */
async function takeFreed(client, { receipt, invoice, amount }) {
  const freed = await repo.freedOn(client, { clientId: receipt.client_id, entityId: invoice.entity_id, receiptId: receipt.receipt_id });
  if (!freed.length) return;
  const own = freed.filter((f) => f.dossier_id === invoice.dossier_id);
  const others = freed.filter((f) => f.dossier_id !== invoice.dossier_id);
  const unplaced = Math.max(freed[0].left_to_use - freed.reduce((sum, f) => sum + f.left, 0), 0);
  let open = amount;
  const take = async (from) => {
    for (const { dossier_id: dossierId, left } of from) {
      const taken = cents(Math.min(left, open));
      if (!(taken > 0)) return;
      await repo.takeReleased(client, { receiptId: receipt.receipt_id, dossierId, amount: taken });
      open = cents(open - taken);
    }
  };
  await take(own);
  open = cents(open - unplaced);
  await take(others);
}

/** Put `amount` of a posted receipt on one of the client's invoices. `onIssue`: the day it is issued, so its paper takes it off. */
async function putOn(client, { receipt, invoice, amount, onIssue = false, onDate, actor = {}, ip = null }) {
  await moveBetween(client, {
    receipt, entityId: await repo.companyOfEntry(client, receipt.entry_id), amount, onDate, actor, ip,
    from: await repo.accountOfWhatIsLeft(client, { receiptId: receipt.receipt_id, entryId: receipt.entry_id }), to: await accountOf(client, invoice),
    description: `Receipt ${receipt.doc_number || ""} used on invoice ${invoice.doc_number}`.replace("  ", " "),
  });
  await takeFreed(client, { receipt, invoice, amount });
  await repo.insertAllocation(client, { receipt_id: receipt.receipt_id, invoice_id: invoice.invoice_id, amount, on_issue: onIssue ? amount : 0 });
  const used = { invoice_id: invoice.invoice_id, amount };
  await emitEvent(client, { eventTypeKey: events.ALLOCATED, moduleKey: events.MODULE, entityRef: ref(receipt.receipt_id), actorUserId: actor.user_id || null, payload: used });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ALLOCATED, moduleKey: events.MODULE, entityRef: ref(receipt.receipt_id), after: used, ip });
}

/** What `owed` takes of the money freed on the file, the oldest receipt first: [{ receipt, amount }]. */
function shareOut(owed, freed) {
  let open = cents(owed);
  return freed.map((receipt) => {
    const amount = cents(Math.min(receipt.left, Math.max(open, 0)));
    open = cents(open - amount);
    return { receipt, amount };
  }).filter((t) => t.amount > 0);
}

/** What a draft will take of it once it is posted, for the window that posts it: `owed` is what its deposits leave to pay. */
async function foreseen(client, { clientId, dossierId, entityId, owed }) {
  if (!dossierId) return [];
  const taken = shareOut(owed, await repo.freedOn(client, { clientId, dossierId, entityId }));
  return taken.map(({ receipt, amount }) => ({ kind: "RECEIPT", receipt_id: receipt.receipt_id, number: receipt.doc_number, received_on: receipt.received_on, amount, vat: 0 }));
}

/**
 * Use the money credit notes freed on a file on what its invoices still owe, the
 * oldest first. `issuing` is the invoice being issued now, whose paper takes it off.
 */
async function useFreed(client, { clientId, dossierId, entityId, issuing = null, onDate, actor = {}, ip = null }) {
  if (!dossierId) return;
  const file = { clientId, dossierId, entityId };
  if (!(await repo.freedOn(client, file)).length) return;
  for (const invoice of await invoicesOwing(client, file)) {
    const taken = shareOut(Number(invoice.owed), await repo.freedOn(client, { ...file, forUpdate: true }));
    if (!taken.length) break;
    for (const { receipt, amount } of taken) await putOn(client, { receipt, invoice, amount, onIssue: invoice.invoice_id === issuing, onDate, actor, ip });
  }
}

/**
 * A credit note was posted and the deposits have their part back: what its
 * invoice is still paid beyond what it asks is on the receipts again, the last
 * received first.
 */
async function released(client, { creditNote, invoice, onDate, actor = {}, ip = null }) {
  let beyond = await settledBeyond(client, invoice.invoice_id);
  if (!(beyond > 0)) return;
  const account = await accountOf(client, invoice);
  for (const paid of await repo.paying(client, invoice.invoice_id)) {
    const amount = cents(Math.min(paid.amount, beyond));
    if (!(amount > 0)) break;
    const receipt = await repo.getReceipt(client, paid.receipt_id);
    // Moved to this invoice's account when it was used on it: back to the receipt's own.
    const own = await repo.accountsCredited(client, receipt.entry_id);
    if (!own.includes(account)) {
      await moveBetween(client, {
        receipt, entityId: invoice.entity_id, from: account, to: own[0] || account, amount, onDate, actor, ip,
        description: `Receipt ${receipt.doc_number || ""} given back by a credit note on invoice ${invoice.doc_number}`.replace("  ", " "),
      });
    }
    await repo.release(client, { allocationId: paid.allocation_id, amount });
    await audit(client, {
      actorUserId: actor.user_id || null, action: "receipt.released", moduleKey: events.MODULE, entityRef: ref(receipt.receipt_id),
      after: { invoice_id: invoice.invoice_id, doc_number: invoice.doc_number, credit_note_id: creditNote.invoice_id, amount }, ip,
    });
    beyond = cents(beyond - amount);
  }
}

/**
 * An entry was reversed, in Treasury, in Journals or by the assistant: when it
 * recorded a receipt, the money never came. Called by the journal itself, in the
 * same transaction and once the reversal is written, so every invoice it paid
 * asks for that money already.
 */
async function entryReversed(client, { entryId, onDate, actor = {}, ip = null }) {
  const receipt = await repo.receiptOfEntry(client, entryId);
  if (!receipt) return;
  if (receipt.corrects) {
    throw new AppError("RECEIPT_REVERSED", "This reversal took back a client's receipt. When the money does arrive, record the receipt again.", 409);
  }
  const files = await repo.filesPaidBy(client, receipt.receipt_id);
  for (const file of files) await holdFile(client, file.dossier_id);
  const invoices = await repo.holdReceipt(client, receipt.receipt_id);
  const { paid, asked } = await repo.refundsBeyond(client, { clientId: receipt.client_id, entityId: receipt.entity_id });
  if (paid > 0) throw new AppError("RECEIPT_REFUNDED", "Money of this receipt was given back to the client, so it did arrive and cannot be reversed.", 409);
  if (asked > 0) throw new AppError("RECEIPT_REFUND_ASKED", "A payment request asks to give money of this receipt back to the client. Reject that request first, then reverse the receipt.", 409);
  // What had gone to the account of an invoice goes back with the receipt.
  for (const move of await repo.movesOf(client, { receiptId: receipt.receipt_id, sourceDocRef: ref(receipt.receipt_id) })) {
    await journalEntry.reverseWithin(client, { entryId: move, reason: `Receipt ${receipt.doc_number || ""} was reversed`.replace("  ", " "), entryDate: onDate, actor, ip });
  }
  await audit(client, { actorUserId: actor.user_id || null, action: "receipt.reversed", moduleKey: events.MODULE, entityRef: ref(receipt.receipt_id), partOf: invoices.map((id) => `invoice:${id}`), after: { on: onDate }, ip });
  // A deposit nobody needed, or money another credit note freed, may cover what this one no longer does.
  for (const file of files) {
    await depositMoves().useOnInvoices(client, { clientId: file.client_id, dossierId: file.dossier_id, entityId: file.entity_id, onDate, actor, ip });
  }
}

/* ── The refund of a credit note: the payment request's side (cash_request.sources) ── */

/** Just before the money leaves: an invoice made at the same moment may have used it, or the bank taken it back. */
async function beforeRefund(client, note) {
  if (!note.reverses_invoice_id) return;
  if (note.dossier_id) await holdFile(client, note.dossier_id);
  const { asked } = await repo.refundsBeyond(client, { clientId: note.client_id, entityId: note.entity_id });
  if (asked > 0) {
    throw new AppError("REFUND_USED", "The client's money was used on another invoice since this refund was asked for. Reject this request, and ask again for what is left.", 409);
  }
}

/** The refund was refused, closed before it was all paid, or its payment came back: the file's unpaid invoices use the money first. */
async function refundReleased(client, note, { onDate = null, actor = {}, ip = null } = {}) {
  if (!note.dossier_id) return;
  await holdFile(client, note.dossier_id);
  await depositMoves().useOnInvoices(client, {
    clientId: note.client_id, dossierId: note.dossier_id, entityId: note.entity_id,
    onDate: onDate || (await numbering.companyToday(client, note.entity_id)), actor, ip,
  });
}

module.exports = { putOn, foreseen, useFreed, released, entryReversed, beforeRefund, refundReleased };
