/**
 * Credit note (MOD-51, KB §8) — a document that reverses (all or part of) a
 * FINAL invoice. Stored as an invoice row type='CREDIT_NOTE' linked to the
 * original via reverses_invoice_id. Lifecycle: createDraft → updateDraft (while
 * DRAFT) → submit (opens its approval) → postApproved (on chain approval), or
 * post, by whoever may, in a company that asks nobody to approve one. Posting
 * determines the lines as a sale and books the REVERSE of that entry
 * (debit/credit swapped) to the sales journal, so revenue and output VAT are
 * reduced and the customer receivable is credited. All SQL is in the repo.
 *
 * It has no effect until it is approved (SIG-08, owner decision, 29/12/2026):
 * no number, nothing in the books, nothing off what the client owes. Whoever
 * approves it last signs it (vault/document_signature/approver-signs.js).
 *
 * Raised against an invoice, it is that invoice's client's and file's, and it is
 * credited to the account that invoice was posted to (E2E-77), so the client's
 * balance closes on one account even when two of their records were merged since.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./credit_note.repo");
const events = require("./credit_note.events");
const journalEntry = require("../journal_entry/journal_entry.service");
const determination = require("../../../services/accounting/determination");
const partyAccounting = require("../../master/party-accounting.service");
const { assertPostable, missingToPost, econLinesFrom, CLIENT_HEADING } = require("../final_invoice/final_invoice.service");
const depositMoves = require("../proforma/deposit-moves");
const { holdFile } = require("../proforma/proforma.repo");
const { POSTED_STATUSES } = require("../../../shared/finance/invoice-owed.sql");
const numbering = require("../../../services/documents/numbering.service");
const { lockDocument, lockForPost } = require("../../../services/documents/lock-document");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const signedPaper = require("../../vault/document_signature/signed_paper.service");
const executor = require("../../../services/workflow/executor");
const onApproved = require("../../../services/workflow/on-approved");
const { atomically } = require("../../../shared/db/tx");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { withMoneyLog } = require("../../../shared/observability/money-log");
const { catalogueItems, withNature, naturesOf } = require("../../../shared/finance/billed-charges");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { vatOn } = require("../../../shared/finance/line-vat");
const { moneyText } = require("../../../shared/text/figures");

const ref = (id) => "invoice:" + id;
/**
 * Its own name, for its approval and its signature. It is a row of `invoice`,
 * and approving an `invoice:` posts it as a sale.
 */
const paperRef = (id) => "credit_note:" + id;

/**
 * A credit takes back what was billed, so each line has the nature its invoice
 * gave that charge; on a note against no invoice, the Financial Dictionary's.
 * It stands in the family it had there too: a charge moved to another heading on
 * the invoice reads the same on the note that corrects it. And it gives back the
 * VAT that charge carried there, none when there was none.
 */
async function replaceLines(client, note, asked, { reversesInvoiceId = null } = {}) {
  const invoiceId = note.invoice_id;
  const decimals = await decimalsOf(client, note.currency);
  const original = reversesInvoiceId ? await repo.listLines(client, reversesInvoiceId) : [];
  const billed = naturesOf(original);
  const asBilled = (l) => original.find((o) => o.dictionary_item_id && String(o.dictionary_item_id) === String(l.dictionary_item_id));
  const known = withNature(asked, await catalogueItems(client, asked), (l) => billed.get(String(l.dictionary_item_id)));
  const lines = (await vatOn(client, [...known, ...original], { entityId: note.entity_id })).said(known, { follows: original });
  await repo.deleteLines(client, invoiceId);
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const amount = round(ln.amount, decimals);
    await repo.insertLine(client, {
      invoice_id: invoiceId, dictionary_item_id: ln.dictionary_item_id || null,
      label: ln.label || "Line", qty: 1, unit_price: amount, is_disbursement: ln.is_disbursement === true,
      tax_code_id: ln.tax_code_id, vat_reason: ln.vat_reason,
      container_type_ref_id: ln.container_type_ref_id || null, client_heading: (asBilled(ln) || {}).client_heading || null,
      line_ht: amount, line_no: i + 1,
    });
  }
}

/** Its stored lines, each saying its VAT as it stands on the day the note is posted. */
async function linesOn(client, note, onDate) {
  const saved = await repo.listLines(client, note.invoice_id);
  return { saved, lines: (await vatOn(client, saved, { entityId: note.entity_id, onDate })).said(saved) };
}

/**
 * Whose credit note this is, and for which operations file. One raised against
 * an invoice is that invoice's, whatever else was sent: it corrects what that
 * client was billed on that file. For another client it would leave one balance
 * too high and the other too low.
 */
async function partiesOf(client, { reversesInvoiceId, clientId, dossierId }) {
  if (!reversesInvoiceId) return { client_id: clientId || null, dossier_id: dossierId || null };
  const orig = await repo.getInvoice(client, reversesInvoiceId);
  if (!orig) throw new AppError("NOT_FOUND", "Original invoice not found", 404);
  if (orig.type !== "FINAL") throw new AppError("BAD_ORIGINAL", "A credit note can only reverse a FINAL invoice", 422);
  if (!POSTED_STATUSES.includes(orig.status)) {
    throw new AppError("BAD_ORIGINAL", "This invoice is not posted yet, so there is nothing to credit. Edit the invoice itself.", 422);
  }
  if (clientId && orig.client_id && clientId !== orig.client_id) {
    throw new AppError("CLIENT_MISMATCH", "This invoice belongs to another client. Choose one of this client's invoices.", 422);
  }
  return { client_id: orig.client_id || clientId || null, dossier_id: orig.dossier_id || dossierId || null };
}

async function createDraft(client, opts) {
  const { entityId, clientId = null, dossierId = null, reversesInvoiceId = null, lines = [], actor = {} } = opts;
  await client.query("BEGIN");
  try {
    const parties = await partiesOf(client, { reversesInvoiceId, clientId, dossierId });
    const cn = await repo.insertInvoice(client, {
      entity_id: entityId, ...parties, type: "CREDIT_NOTE",
      status: "DRAFT", reverses_invoice_id: reversesInvoiceId, issued_by: await resolveActorId(client, actor.user_id),
    });
    if (lines.length) await replaceLines(client, cn, lines, { reversesInvoiceId });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DRAFTED, moduleKey: events.MODULE, entityRef: ref(cn.invoice_id), after: cn });
    await client.query("COMMIT");
    return get(client, cn.invoice_id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

async function updateDraft(client, { creditNoteId, patch = {}, lines = null, actor = {} }) {
  const cn = await repo.getInvoice(client, creditNoteId);
  if (!cn || cn.type !== "CREDIT_NOTE") throw new AppError("NOT_FOUND", "Credit note not found", 404);
  const assertStillDraft = (row) => {
    if (row.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT credit note can be edited", 422);
  };
  assertStillDraft(cn);
  await signedPaper.assertEditable(client, "CREDIT_NOTE", creditNoteId);
  await client.query("BEGIN");
  try {
    // Submitted in between, it stays what its approver is reading.
    assertStillDraft(await lockDocument(client, "invoice", creditNoteId));
    const fields = {};
    for (const k of ["client_id", "dossier_id", "reverses_invoice_id"]) if (patch[k] !== undefined) fields[k] = patch[k];
    if (Object.keys(fields).length) {
      const next = { ...cn, ...fields };
      // A client is only held against the invoice when this very edit names one:
      // choosing another invoice moves the note to that invoice's client.
      Object.assign(fields, await partiesOf(client, {
        reversesInvoiceId: next.reverses_invoice_id,
        clientId: patch.client_id || (next.reverses_invoice_id ? null : next.client_id),
        dossierId: next.dossier_id,
      }));
    }
    if (Object.keys(fields).length) await repo.updateInvoice(client, creditNoteId, fields);
    if (Array.isArray(lines)) await replaceLines(client, cn, lines, { reversesInvoiceId: { ...cn, ...fields }.reverses_invoice_id });
    await audit(client, { actorUserId: actor.user_id || null, action: "credit_note.updated", moduleKey: events.MODULE, entityRef: ref(creditNoteId), after: fields });
    await client.query("COMMIT");
    return get(client, creditNoteId);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** What a note of `total` leaves of its invoice to credit: what it was issued for, less the notes already posted. */
function creditOn(inv, total) {
  const open = Math.max(round(Number(inv.total_ttc) - Number(inv.credited), 2), 0);
  return { number: inv.doc_number, currency: inv.currency || "XAF", total, open, above: total > open + 0.005 };
}

/**
 * An invoice is never credited above what it was issued for, the credit notes
 * already posted against it included: beyond that there is nothing left to take
 * back, and the client's account would owe them money nobody received.
 */
async function assertWithinInvoice(client, { invoiceId, total }) {
  const inv = await repo.creditedOf(client, invoiceId, { lock: true });
  if (!inv) return;
  const { open, above, ...credit } = creditOn(inv, total);
  if (!above) return;
  const say = (n) => moneyText(n, inv.currency);
  const number = inv.doc_number || "this invoice";
  throw new AppError(
    "CREDIT_ABOVE_INVOICE",
    open > 0
      ? `This credit note comes to ${say(total)} with its VAT, and only ${say(open)} of ${number} is left to credit. Lower its lines, then post it.`
      : `${number} is already credited in full, so nothing is left to credit.`,
    422,
    { credit: { ...credit, open } },
  );
}

/**
 * What posting a draft would write, for the window that posts it (E2E-100): its
 * totals, what is left to credit on its invoice, what it still needs, and why
 * the books cannot take its date. The window showed none of it, so a note above
 * its invoice or dated in a closed month was only refused after the click.
 */
async function previewTotals(client, { creditNoteId, entryDate = null }) {
  const cn = await repo.getInvoice(client, creditNoteId);
  if (!cn || cn.type !== "CREDIT_NOTE") throw new AppError("NOT_FOUND", "Credit note not found", 404);
  const at = entryDate || (await numbering.companyToday(client, cn.entity_id));
  const econLines = econLinesFrom((await linesOn(client, cn, at)).lines, cn.dossier_id);
  const unnamed = determination.withoutCharge(econLines);
  const determined = econLines.length && !unnamed.length
    ? await determination.resolve(client, { context: "sale", counterpartAccount: CLIENT_HEADING, entryDate: at, lines: econLines })
    : { lines: [], totals: { subtotal_ht: 0, disbursement_total: 0, tax_total: 0, total: 0 } };
  const original = cn.reverses_invoice_id ? await repo.creditedOf(client, cn.reverses_invoice_id) : null;
  const decides = await executor.chainDecides(client, events.SUBMITTED);
  return {
    // Whether it goes to an approver or straight into the books: which of the two the window offers.
    needs_approval: decides(determined.totals.total),
    totals: unnamed.length ? null : determined.totals,
    line_count: econLines.length,
    missing: await missingToPost(client, cn, determined.lines),
    unnamed,
    books: await journalEntry.dayNotOpen(client, { entityId: cn.entity_id, entryDate: at }),
    credit: original && creditOn(original, determined.totals.total),
  };
}

/** The note, its lines as they are taxed on that day, and the invoice it takes back from. */
async function toPost(client, { creditNoteId, entryDate }) {
  const cn = await repo.getInvoice(client, creditNoteId);
  if (!cn || cn.type !== "CREDIT_NOTE") throw new AppError("NOT_FOUND", "Credit note not found", 404);
  // The company's day, not UTC's (DN-06).
  const date = entryDate || (await numbering.companyToday(client, cn.entity_id));
  const { saved, lines } = await linesOn(client, cn, date);
  if (lines.length === 0) throw new AppError("NO_LINES", "Credit note has no lines", 422);
  const original = cn.reverses_invoice_id ? await repo.getInvoice(client, cn.reverses_invoice_id) : null;
  return { cn, date, saved, lines, original };
}

/** What it comes to, or why it cannot be posted. Asked when it is submitted, and again when it is posted. */
async function determine(client, { cn, date, lines, original }, account) {
  await assertPostable(client, cn, [], "credit note");
  const counterpartAccount = await account();
  const determined = await determination.resolve(client, { context: "sale", counterpartAccount, entryDate: date, lines: econLinesFrom(lines, cn.dossier_id) });
  await assertPostable(client, cn, determined.lines, "credit note");
  if (original) await assertWithinInvoice(client, { invoiceId: original.invoice_id, total: determined.totals.total });
  return determined;
}

/** Kept on the line, so the paper prints the VAT the ledger takes back. */
async function keepVat(client, { saved, lines }) {
  for (const [i, l] of lines.entries()) {
    if (l.tax_code_id === saved[i].tax_code_id && l.vat_reason === saved[i].vat_reason) continue;
    await repo.updateLine(client, l.invoice_line_id, { tax_code_id: l.tax_code_id, vat_reason: l.vat_reason });
  }
}

/** Held before its invoice, as everything that moves a deposit does (deposit-moves). */
const holdItsFile = (client, { cn }) => (cn.dossier_id ? holdFile(client, cn.dossier_id) : null);

/** In the caller's transaction, on a note it has locked, with its file held. */
async function postCore(client, note, { sourceDocRef = null, actor = {}, ip = null }) {
  const { cn, date, original } = note;
  const id = cn.invoice_id;
  await keepVat(client, note);
  const determined = await determine(client, note, () =>
    partyAccounting.settlingAccount(client, { kind: "client", partyId: cn.client_id, entryId: original ? original.entry_id : null }));
  // Reverse the sale entry: swap debit/credit on every determined line so
  // revenue (707/705) and output VAT (443) are debited and the client's own
  // account is credited, the mirror of the original invoice.
  const reversedLines = determined.lines.map((l) => ({
    account_code: l.account_code, debit: Number(l.credit) || 0, credit: Number(l.debit) || 0, dossier_id: l.dossier_id,
  }));
  const saleEntry = await journalEntry.buildAndInsert(client, {
    journalCode: "VT", entityId: cn.entity_id, entryDate: date,
    description: "Credit note" + (original && original.doc_number ? " for invoice " + original.doc_number : ""),
    sourceDocRef: sourceDocRef || ref(id), source: "SYSTEM_RULE",
    lines: reversedLines, validate: true, actor, ip,
  });
  const { number } = await numbering.allocate(client, { moduleKey: events.NUMBER_KEY, entityId: cn.entity_id, date });
  const updated = await repo.updateInvoice(client, id, {
    status: "POSTED_LOCKED", doc_number: number, entry_id: saleEntry.entry.entry_id, issued_on: date,
    service_ht: determined.totals.subtotal_ht, disbursement_total: determined.totals.disbursement_total,
    vat_total: determined.totals.tax_total, total_ttc: determined.totals.total,
  });
  // What the invoice no longer needs of the client's money goes back to their
  // deposits and receipts, so the invoice made again deducts it (INV-30, INV-54).
  if (original) await depositMoves.invoiceCredited(client, { creditNote: updated, invoice: original, disbursement: Number(determined.totals.disbursement_total), onDate: date, actor, ip });
  // The shipment it concerns, kept as it stands today like its invoice's (BIL-14).
  await shipmentDetails.snapshotOnto(client, { table: "invoice", id, dossierId: cn.dossier_id });
  await documents.capture(client, { entityRef: ref(id), docType: "CREDIT_NOTE", status: "VERIFIED" });
  await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(id), actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(id), after: { doc_number: number, totals: determined.totals }, ip });
  return { credit_note: updated, entry: saleEntry.entry, doc_number: number, totals: determined.totals };
}

/** One submitted says so: its approver posts it. */
function assertDraft(cn) {
  if (cn.status === "DRAFT") return;
  if (cn.status === "SUBMITTED_FOR_APPROVAL") throw new AppError("AWAITING_APPROVAL", "This credit note is waiting for approval. It is posted when it is approved.", 409);
  throw new AppError("BAD_STATE", "Only a DRAFT credit note can be posted (was " + cn.status + ")", 422);
}

/**
 * Post it by hand: only where no approval chain decides it. With one, posting
 * would be one person doing what the chain asks of several.
 */
async function postByHand(client, { creditNoteId, entryDate, sourceDocRef = null, actor = {}, ip = null }) {
  const note = await toPost(client, { creditNoteId, entryDate });
  assertDraft(note.cn);
  return atomically(client, async () => {
    // DN-05: a second post of the same draft waits here, then is refused.
    await lockForPost(client, "invoice", creditNoteId, ["DRAFT"], "This credit note has already been posted.");
    await holdItsFile(client, note);
    const { totals } = await determine(client, note, async () => CLIENT_HEADING);
    const decides = await executor.chainDecides(client, events.SUBMITTED);
    if (decides(totals.total)) {
      throw new AppError("NEEDS_APPROVAL", "A credit note goes to its approver before it is posted. Submit it for approval.", 409);
    }
    return postCore(client, note, { sourceDocRef, actor, ip });
  });
}

/**
 * Send it for approval. Everything posting would refuse is refused here, before
 * anybody is asked: it is above its invoice, its month is closed, a charge has
 * no sale rule. `entryDate` is the note's own date: it stays on it while
 * somebody approves it, as an invoice's does (E2E-88).
 */
async function submit(client, { creditNoteId, entryDate = null, actor = {}, ip = null }) {
  const note = await toPost(client, { creditNoteId, entryDate });
  assertDraft(note.cn);
  await journalEntry.openPeriodFor(client, { entityId: note.cn.entity_id, entryDate: note.date });
  return atomically(client, async () => {
    await lockForPost(client, "invoice", creditNoteId, ["DRAFT"], "This credit note has already been submitted.");
    await keepVat(client, note);
    const { totals } = await determine(client, note, async () => CLIENT_HEADING);
    await repo.updateInvoice(client, creditNoteId, { status: "SUBMITTED_FOR_APPROVAL", issued_on: note.date });
    const approval = await executor.start(client, {
      eventTypeKey: events.SUBMITTED, entityRef: paperRef(creditNoteId), amountXaf: totals.total, actorUserId: actor.user_id || null,
    });
    // Switched off since the window opened: posting it is for whoever may approve.
    if (approval.autoApproved) {
      throw new AppError("NOBODY_APPROVES", "Nobody is asked to approve credit notes in this company, so somebody who approves invoices posts it.", 409);
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.SUBMITTED, moduleKey: events.MODULE, entityRef: ref(creditNoteId), after: { total: totals.total, issued_on: note.date }, ip });
    return { credit_note: await get(client, creditNoteId), approval };
  });
}

/** Its chain approved it: posted, in the transaction of the decision. Null when there is nothing to post. */
async function postApprovedCore(client, { id, actor = {} }) {
  const row = await lockDocument(client, "invoice", id);
  if (row.type !== "CREDIT_NOTE" || row.status === "POSTED_LOCKED" || row.doc_number) return null;
  const note = await toPost(client, { creditNoteId: id, entryDate: row.issued_on });
  await holdItsFile(client, note);
  return postCore(client, note, { sourceDocRef: "approval:" + id, actor });
}

/** Refused: a draft again, to be corrected and submitted again, as an invoice is. It keeps its date. */
async function rejectedByChain(client, { id, actor = {} }) {
  const cn = await lockDocument(client, "invoice", id);
  if (cn.type !== "CREDIT_NOTE" || cn.status !== "SUBMITTED_FOR_APPROVAL") return null;
  const updated = await repo.updateInvoice(client, id, { status: "DRAFT" });
  await audit(client, { actorUserId: actor.user_id || null, action: events.REJECTED, moduleKey: events.MODULE, entityRef: ref(id), before: { status: cn.status }, after: { status: "DRAFT" } });
  return updated;
}

/**
 * OBS L2. A credit note reduces what a client owes; a silent failure here is
 * money the books still think is due. Whoever posts it, one record of it.
 */
const logged = (creditNoteId, entryDate, run) => withMoneyLog(
  "credit_note.posted",
  (out) => ({ doc: creditNoteId, credit_note_id: creditNoteId, entry_date: entryDate, total_ttc: out ? out.total_ttc : null, doc_number: out ? out.doc_number : null }),
  run,
);
const post = (client, opts) => logged(opts.creditNoteId, opts.entryDate, () => postByHand(client, opts));
const postApproved = (client, opts) => logged(opts.id, null, () => postApprovedCore(client, opts));

// `atomic`: the decision, the posting and the signature are one. A posting the
// ledger refuses leaves the note waiting, with the reason on its approver's screen.
onApproved.register("credit_note", (client, { id, actor }) => postApproved(client, { id, actor }), { atomic: true });
onApproved.registerReject("credit_note", (client, { id, actor }) => rejectedByChain(client, { id, actor: actor || {} }));

const list = (client, q) => repo.listCreditNotes(client, q);
async function get(client, id) {
  const cn = await repo.getCreditNote(client, id);
  if (!cn) return null;
  cn.lines = await repo.listLines(client, id);
  return cn;
}

module.exports = { createDraft, updateDraft, previewTotals, submit, post, postApproved, list, get };
