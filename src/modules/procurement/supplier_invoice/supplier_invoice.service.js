/**
 * Supplier invoice (MOD-61, KB §8.5) — the finance end of procurement.
 * Lifecycle: createDraft → match (three-way PR/PO/GRN/invoice) → post
 * (Dr expense + input-VAT, Cr the supplier's own account net of WHT + Cr WHT
 * payable) → capture. Each line's VAT goes where its charge says
 * (shared/finance/input-vat), and stays with a charge paid for the client.
 * Match tolerance is a tenant business rule (settings). All SQL is in the repo.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./supplier_invoice.repo");
const events = require("./supplier_invoice.events");
const { matchThreeWay, lineHt, billVat, buildPostingLines, payState, netPayable } = require("./supplier_invoice.rules");
const grnService = require("../goods_received/goods_received.service");
const journalEntry = require("../../finance/journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const executor = require("../../../services/workflow/executor");
const decisions = require("../../../services/workflow/decisions");
/** The grant the Post route asks for (supplier_invoice.routes.js). */
const POST_ACTION = "approve";
const onApproved = require("../../../services/workflow/on-approved");
const { assertNoPendingChain } = require("../../../services/workflow/pending-guard");
const { getRule } = require("../../../shared/config/settings");
const { financeAccounts } = require("../../../shared/config/finance-accounts");
const { inputVatAccounts } = require("../../../shared/finance/input-vat");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { assertSupplierUsable } = require("../supplier-eligibility");

const ref = (id) => "supplier_invoice:" + id;

async function replaceLines(client, id, lines, decimals) {
  await repo.deleteLines(client, id);
  for (const ln of lines) {
     
    // container_type_ref_id (0663) is what makes a carrier invoice reconcilable
    // line-by-line against the rate card it was priced from.
    await repo.insertLine(client, { supplier_invoice_id: id, dictionary_item_id: ln.dictionary_item_id || null, label: ln.label || "Line", qty: ln.qty || 1, unit_price: ln.unit_price || 0, vat_amount: ln.vat_amount === null || ln.vat_amount === undefined ? null : round(ln.vat_amount, decimals), tax_code_id: ln.tax_code_id || null, container_type_ref_id: ln.container_type_ref_id || null, expense_account: ln.expense_account || null });
  }
}

/** How a charge is booked on a supplier's bill (its account, its VAT), for the form that enters one. */
async function chargeBooking(client, dictionaryItemId) {
  const booking = await repo.chargeBooking(client, dictionaryItemId);
  if (!booking) throw new AppError("NOT_FOUND", "Charge not found", 404);
  return booking;
}

/** A line that names its charge and no account takes the account of that charge's purchase rule. */
async function withAccounts(client, lines) {
  const out = [];
  for (const ln of lines) {
    if (ln.expense_account || !ln.dictionary_item_id) { out.push(ln); continue; }
    const { expense_account: account, label_en: en, label_fr: fr } = await chargeBooking(client, ln.dictionary_item_id);
    if (!account) {
      throw new AppError("NO_EXPENSE_ACCOUNT", `"${ln.label || en || fr}" names no account to record it on. Choose the account, or map a purchase rule for it in the Financial Dictionary.`, 422);
    }
    out.push({ ...ln, expense_account: account });
  }
  return out;
}

/**
 * What a forwarder buys (transport, handling, port and customs charges) is
 * followed file by file, and the ledger refuses an entry on those accounts
 * without the file. Said in words, and when the bill is entered: it came at
 * posting, as "blocked by a business rule", on a bill nobody can edit.
 */
async function assertFileNamed(client, { dossierId, lines, then }) {
  if (dossierId) return;
  const [account] = await repo.accountsNeedingFile(client, (lines || []).map((l) => l.expense_account).filter(Boolean));
  if (!account) return;
  throw new AppError(
    "DOSSIER_REQUIRED",
    `This bill needs its operations file: account ${account.code} (${account.label_en || account.label_fr}) is followed file by file. ${then}`,
    422,
    { dossier_id: ["required"] },
  );
}

async function createDraft(client, { entityId, supplierId = null, poId = null, grnId = null, dossierId = null, supplierRef = null, currency = "XAF", vatTotal = null, whtTotal = 0, invoiceDate = null, dueOn = null, lines: asked = [], actor = {} }) {
  await client.query("BEGIN");
  try {
    await assertSupplierUsable(client, supplierId, { required: true, lock: true, notBlocked: true });
    const lines = await withAccounts(client, asked);
    await assertFileNamed(client, { dossierId, lines, then: "Choose the file, then save again." });
    const decimals = await decimalsOf(client, currency);
    const si = await repo.insertSI(client, { entity_id: entityId, supplier_id: supplierId, po_id: poId, grn_id: grnId, dossier_id: dossierId, supplier_ref: supplierRef, currency, vat_total: billVat(lines, vatTotal, decimals), wht_total: round(whtTotal, decimals), invoice_date: invoiceDate, due_on: dueOn, status: "DRAFT" });
    if (lines.length) await replaceLines(client, si.supplier_invoice_id, lines, decimals);
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: ref(si.supplier_invoice_id), after: si });
    await client.query("COMMIT");
    return get(client, si.supplier_invoice_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** The day its entry takes when nobody chooses another: the date on the invoice, else the company's day (DN-06). */
const entryDay = async (client, si) => si.invoice_date || numbering.companyToday(client, si.entity_id);

async function computeMatch(client, si, lineRows) {
  const decimals = await decimalsOf(client, si.currency);
  const invoiceHt = lineRows.reduce((s, l) => s + lineHt(l, decimals), 0);
  const tolerance = await getRule(client, "procurement", "three_way_match", "tolerance_percent", 0);
  const po = si.po_id ? await repo.poFacts(client, si.po_id) : null;
  const grnExists = si.po_id ? (await repo.grnCountForPO(client, si.po_id)) > 0 : Boolean(si.grn_id);
  // All of a PO's GRN lines, not just the first note's (a PO can be received in
  // several partial deliveries, each its own GRN).
  const grns = si.po_id ? await grnService.list(client, { po_id: si.po_id }) : [];
  const grnLineRows = [];
  for (const g of grns) { (await grnService.listLines(client, g.grn_id)).forEach((l) => grnLineRows.push({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: l.received })); }
  const poLines = si.po_id ? await repo.poLineQty(client, si.po_id) : [];
  const prTotal = po && po.pr_id ? await repo.prTotal(client, po.pr_id) : null;
  return matchThreeWay({
    poTotal: (po && po.total_ttc) || 0,
    invoiceTotalHt: invoiceHt,
    grnExists,
    tolerancePercent: tolerance,
    prTotal,
    poLines,
    grnLines: grnLineRows,
    invoiceLines: lineRows.map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: l.qty || 1 })),
    poCurrency: po && po.currency ? po.currency : "XAF",
    invoiceCurrency: si.currency || "XAF",
  });
}

/** Run the three-way match and record MATCHED (or return reasons). */
async function match(client, { supplierInvoiceId, actor = {} }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  if (si.status !== "DRAFT") throw new AppError("BAD_STATE", "Only a DRAFT supplier invoice can be matched", 422);
  const lineRows = await repo.listLines(client, supplierInvoiceId);
  const result = await computeMatch(client, si, lineRows);
  await client.query("BEGIN");
  try {
    if (result.matched) {
      await repo.update(client, supplierInvoiceId, { status: "MATCHED" });
      const grns = si.po_id ? await grnService.list(client, { po_id: si.po_id }) : [];
      for (const g of grns) {   await grnService.markMatched(client, g.grn_id, true); }
      // Open the tenant's configurable approval chain on a clean match (bound to
      // supplier_invoice.matched). No workflow bound → autoApproved and the
      // explicit Post step stays available (see the note on W8 below).
      const started = await executor.start(client, {
        eventTypeKey: "supplier_invoice.matched", entityRef: ref(supplierInvoiceId), amountXaf: result.invoice_total === null || result.invoice_total === undefined ? null : Number(result.invoice_total), actorUserId: actor.user_id || null,
        // No chain: Post on the invoice decides it, on the list meanwhile.
        fallback: { moduleKey: events.MODULE, action: POST_ACTION, label: "Supplier invoice approval" },
      });
      // Its approval will post it on its own date: if the books cannot take that
      // day, the person who sends it is told, not the one who approves it (E2E-88).
      if (!started.autoApproved) await journalEntry.openPeriodFor(client, { entityId: si.entity_id, entryDate: await entryDay(client, si) });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.MATCHED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: result });
    await client.query("COMMIT");
    return { supplier_invoice_id: supplierInvoiceId, ...result };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** Post a MATCHED supplier invoice to the GL and capture the document. `entryDate` left out is the invoice's own date. */
async function post(client, { supplierInvoiceId, entryDate: chosen = null, sourceDocRef, actor = {}, ip = null, viaChain = false }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  if (!["MATCHED", "DRAFT"].includes(si.status)) throw new AppError("BAD_STATE", "Supplier invoice must be MATCHED to post", 422);
  // Posting IS the approval outcome here, so posting directly while a chain is
  // live would skip it (W4). Before BEGIN so the refusal doesn't open and roll
  // back a transaction.
  await assertNoPendingChain(client, ref(supplierInvoiceId), { viaChain, what: "supplier invoice" });
  const lineRows = await repo.listLines(client, supplierInvoiceId);
  const entryDate = chosen || (await entryDay(client, si));

  await client.query("BEGIN");
  try {
    // Re-check under lock immediately before the first payable/GL side effect.
    // Verification can be revoked after capture or matching.
    await assertSupplierUsable(client, si.supplier_id, { required: true, lock: true });
    await assertFileNamed(client, { dossierId: si.dossier_id, lines: lineRows, then: "Enter the bill again with its file." });
    const supplierAccount = await partyAccounting.ownAccount(client, { kind: "supplier", partyId: si.supplier_id });
    const accounts = await financeAccounts(client);
    const built = buildPostingLines({
      lines: lineRows, vatTotal: si.vat_total, whtTotal: si.wht_total, dossierId: si.dossier_id, supplierAccount,
      vatAccounts: await inputVatAccounts(client, lineRows, { onDate: entryDate }),
      whtAccount: accounts.tax_withheld, disbursementAccount: accounts.disbursement, decimals: await decimalsOf(client, si.currency),
    });
    const { entry } = await journalEntry.buildAndInsert(client, {
      journalCode: "AC", entityId: si.entity_id, entryDate,
      description: "Supplier invoice " + (si.supplier_ref || si.supplier_invoice_id), sourceDocRef: sourceDocRef || ref(supplierInvoiceId), source: "SYSTEM_RULE",
      lines: built.lines, validate: true, actor, ip,
    });
    const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId: si.entity_id, date: entryDate });
    const updated = await repo.update(client, supplierInvoiceId, { status: "POSTED_LOCKED", doc_number: number, entry_id: entry.entry_id, ...built.totals });
    // What we owe them starts here. It was only worked out at the first payment,
    // so their page said nothing was owed until part of it had been paid.
    await repo.refreshSupplierCache(client, si.supplier_id);
    await documents.capture(client, { entityRef: ref(supplierInvoiceId), docType: "SUPPLIER_INVOICE", status: "VERIFIED" });
    await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), actorUserId: actor.user_id || null });
    // Posting is the approval outcome: off the list, and the requester told
    // (by the chain already, when one decided it).
    await decisions.settle(client, ref(supplierInvoiceId), { approved: true, actor, notifyRequester: !viaChain });
    await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: { doc_number: number, entry_id: entry.entry_id, totals: built } });
    await client.query("COMMIT");
    return { supplier_invoice: updated, entry, doc_number: number, totals: built };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/**
 * Record that a payment request paid this invoice (15530, TRX-33).
 *
 * THIS NO LONGER POSTS, AND NO ROUTE REACHES IT. `pay` used to credit the
 * bank itself (Dr supplier / Cr treasury), which made a supplier invoice one of
 * eight doors money could leave by (TRX-02). Now Payables raises a payment
 * request; when that request is disbursed it posts Dr the supplier's own
 * account / Cr the paying account under its own name, and calls this to write
 * the payment row, move `amount_paid` and the status, and refresh the
 * supplier's payables. The entry it records is the REQUEST's entry, so the
 * invoice's history and the ledger point at the same posting.
 *
 * Inside the caller's transaction: the request's disbursement and this row
 * commit together or not at all.
 */
async function recordPayment(client, { supplierInvoiceId, amount, paidOn, entryId, treasuryAccountId = null, note = null, actor = {} }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  if (si.status !== "POSTED_LOCKED") {
    throw new AppError("BAD_STATE", `Only a posted supplier invoice can be paid (is ${si.status})`, 422);
  }
  const due = netPayable(si);
  const paidSoFar = await repo.paymentsTotal(client, supplierInvoiceId);
  const payAmt = Math.round(Number(amount) * 100) / 100;
  if (!(payAmt > 0)) throw new AppError("BAD_AMOUNT", "payment amount must be > 0", 422);
  const nextStatus = payState(due, paidSoFar + payAmt);

  const payment = await repo.insertPayment(client, {
    supplier_invoice_id: supplierInvoiceId,
    treasury_account_id: treasuryAccountId,
    amount: payAmt,
    paid_on: paidOn,
    entry_id: entryId,
    note,
    created_by: await resolveActorId(client, actor.user_id),
  });
  // Recompute from the children (Landing A's rule) and derive the status.
  const paidNow = await repo.paymentsTotal(client, supplierInvoiceId);
  const updated = await repo.update(client, supplierInvoiceId, { amount_paid: paidNow, status: nextStatus });
  await repo.refreshSupplierCache(client, si.supplier_id);
  await emitEvent(client, { eventTypeKey: "supplier_invoice.paid", moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), actorUserId: actor.user_id || null, payload: { amount: payAmt, amount_paid: paidNow, status: nextStatus } });
  await audit(client, { actorUserId: actor.user_id || null, action: "supplier_invoice.paid", moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), after: { amount: payAmt, amount_paid: paidNow, status: nextStatus, entry_id: entryId } });
  return { supplier_invoice: updated, payment, amount_paid: paidNow, status: nextStatus, outstanding: Math.round((due - paidNow) * 100) / 100 };
}

/**
 * Reverse a posted supplier invoice (10721) — the REVERSED state, listed in
 * the CHECK since 0342, finally has a writer.
 *
 * FROM POSTED_LOCKED: reverses the posting entry (Dr expense+VAT / Cr
 * supplier) with a contra entry via journal_entry.reverseWithin: the same
 * accounts, the other way round, so a supplier merged since is unwound on the
 * account the bill used. `reverse` would commit this transaction half way.
 *
 * FROM PAID: additionally reverses every payment's entry (Dr the supplier / Cr
 * treasury), so a paid invoice can be fully unwound — the user's decision of
 * 2026-08-18. The payment ROWS are kept as the audit trail and `amount_paid`
 * stays derived from them (the invariant is never broken); the ledger is what
 * gets the contra entries, and the payables cache drops the invoice because
 * REVERSED is excluded from it.
 */
async function reverse(client, { supplierInvoiceId, reason = null, entryDate = null, actor = {}, ip = null }) {
  const si = await repo.getSI(client, supplierInvoiceId);
  if (!si) throw new AppError("NOT_FOUND", "Supplier invoice not found", 404);
  if (!["POSTED_LOCKED", "PAID"].includes(si.status)) {
    throw new AppError("BAD_STATE", `Only a POSTED_LOCKED or PAID supplier invoice can be reversed (is ${si.status})`, 422);
  }
  // Reversing is the most consequential thing done to a closed record — the
  // approval chain must not be mid-flight (journal_entry.reverse has the same
  // caution, OBS L2).
  await assertNoPendingChain(client, ref(supplierInvoiceId), { viaChain: false, what: "supplier invoice" });
  const date = entryDate || (await numbering.companyToday(client, si.entity_id));

  await client.query("BEGIN");
  try {
    // 1. The posting entry itself (Dr expense + VAT / Cr supplier + WHT).
    if (si.entry_id) {
      await journalEntry.reverseWithin(client, { entryId: si.entry_id, reason: reason || ("Reversed supplier invoice " + (si.doc_number || si.supplier_ref || supplierInvoiceId)), entryDate: date, actor, ip });
    }
    // 2. If money moved, each payment's entry too — the full unwind.
    const payments = await repo.listPayments(client, supplierInvoiceId);
    for (const p of payments) {
      if (p.entry_id) {
        /// eslint-disable-next-line no-await-in-loop
        await journalEntry.reverseWithin(client, { entryId: p.entry_id, reason: reason || ("Reversed payment of supplier invoice " + (si.doc_number || supplierInvoiceId)), entryDate: date, actor, ip });
      }
    }
    const updated = await repo.update(client, supplierInvoiceId, {
      status: "REVERSED",
      reversed_at: new Date().toISOString(),
      reversed_by: await resolveActorId(client, actor.user_id),
      reversal_reason: reason || null,
    });
    await repo.refreshSupplierCache(client, si.supplier_id);
    await emitEvent(client, { eventTypeKey: events.REVERSED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), actorUserId: actor.user_id || null, payload: { reason, reversed_entry: si.entry_id, payments_reversed: payments.filter((p) => p.entry_id).length } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REVERSED, moduleKey: events.MODULE, entityRef: ref(supplierInvoiceId), before: si, after: updated });
    await client.query("COMMIT");
    return updated;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

async function get(client, id) {
  const si = await repo.getSI(client, id);
  if (!si) return null;
  si.lines = await repo.listLines(client, id);
  si.payments = await repo.listPayments(client, id);
  return si;
}
const list = (client, q) => repo.listSI(client, q);

// A cleared approval chain posts the matched supplier invoice, on its own date (BUILD_CONVENTIONS §2/§5).
onApproved.register("supplier_invoice", (client, { id, actor }) =>
  post(client, { supplierInvoiceId: id, sourceDocRef: "approval:" + id, actor: actor || {}, viaChain: true }));

module.exports = { createDraft, match, post, recordPayment, reverse, get, list, chargeBooking };
