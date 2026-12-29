/**
 * Credit note (MOD-51, KB §8) — a document that reverses (all or part of) a
 * FINAL invoice. Stored as an invoice row type='CREDIT_NOTE' linked to the
 * original via reverses_invoice_id. Lifecycle: createDraft → updateDraft (while
 * DRAFT) → post. Posting determines the lines as a sale and books the REVERSE of
 * that entry (debit/credit swapped) to the sales journal, so revenue and output
 * VAT are reduced and the customer receivable is credited. All SQL is in the repo.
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
const { lockForPost } = require("../../../services/documents/lock-document");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { withMoneyLog } = require("../../../shared/observability/money-log");
const { catalogueItems, withNature, naturesOf } = require("../../../shared/finance/billed-charges");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { vatOn } = require("../../../shared/finance/line-vat");
const { moneyText } = require("../../../shared/text/figures");

const ref = (id) => "invoice:" + id;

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
  if (cn.status !== "DRAFT") throw new AppError("LOCKED", "Only a DRAFT credit note can be edited", 422);
  await client.query("BEGIN");
  try {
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
  return {
    totals: unnamed.length ? null : determined.totals,
    line_count: econLines.length,
    missing: await missingToPost(client, cn, determined.lines),
    unnamed,
    books: await journalEntry.dayNotOpen(client, { entityId: cn.entity_id, entryDate: at }),
    credit: original && creditOn(original, determined.totals.total),
  };
}

/** Post the credit note: book the reverse of the equivalent sale, number + capture. */
/**
 * OBS L2. A credit note reduces what a client owes; a silent failure here is money the books still think is due. The two refusals above (wrong type, wrong status) now leave a record.
 */
async function post(client, opts) {
  const { creditNoteId, entryDate } = opts;
  return withMoneyLog(
    "credit_note.posted",
    (out) => ({ doc: creditNoteId, credit_note_id: creditNoteId, entry_date: entryDate, total_ttc: out ? out.total_ttc : null, doc_number: out ? out.doc_number : null }),
    () => postCore(client, opts),
  );
}

async function postCore(client, { creditNoteId, entryDate, sourceDocRef = null, actor = {}, ip = null }) {
  const cn = await repo.getInvoice(client, creditNoteId);
  if (!cn || cn.type !== "CREDIT_NOTE") throw new AppError("NOT_FOUND", "Credit note not found", 404);
  if (cn.status !== "DRAFT") throw new AppError("BAD_STATE", "Only a DRAFT credit note can be posted (was " + cn.status + ")", 422);
  // The company's day, not UTC's (DN-06).
  const date = entryDate || (await numbering.companyToday(client, cn.entity_id));
  const { saved, lines: lineRows } = await linesOn(client, cn, date);
  if (lineRows.length === 0) throw new AppError("NO_LINES", "Credit note has no lines", 422);
  const econLines = econLinesFrom(lineRows, cn.dossier_id);
  const original = cn.reverses_invoice_id ? await repo.getInvoice(client, cn.reverses_invoice_id) : null;

  await client.query("BEGIN");
  try {
    // DN-05: a second post of the same draft waits here, then is refused.
    await lockForPost(client, "invoice", creditNoteId, ["DRAFT"], "This credit note has already been posted.");
    // Held before its invoice, as everything that moves a deposit does (deposit-moves).
    if (cn.dossier_id) await holdFile(client, cn.dossier_id);
    // Kept on the line, so the paper prints the VAT the ledger takes back.
    for (const [i, l] of lineRows.entries()) {
      if (l.tax_code_id === saved[i].tax_code_id && l.vat_reason === saved[i].vat_reason) continue;
      await repo.updateLine(client, l.invoice_line_id, { tax_code_id: l.tax_code_id, vat_reason: l.vat_reason });
    }
    await assertPostable(client, cn, [], "credit note");
    const clientAccount = await partyAccounting.settlingAccount(client, { kind: "client", partyId: cn.client_id, entryId: original ? original.entry_id : null });
    const determined = await determination.resolve(client, { context: "sale", counterpartAccount: clientAccount, entryDate: date, lines: econLines });
    await assertPostable(client, cn, determined.lines, "credit note");
    if (original) await assertWithinInvoice(client, { invoiceId: original.invoice_id, total: determined.totals.total });
    // Reverse the sale entry: swap debit/credit on every determined line so
    // revenue (707/705) and output VAT (443) are debited and the client's own
    // account is credited, the mirror of the original invoice.
    const reversedLines = determined.lines.map((l) => ({
      account_code: l.account_code, debit: Number(l.credit) || 0, credit: Number(l.debit) || 0, dossier_id: l.dossier_id,
    }));
    const saleEntry = await journalEntry.buildAndInsert(client, {
      journalCode: "VT", entityId: cn.entity_id, entryDate: date,
      description: "Credit note" + (original && original.doc_number ? " for invoice " + original.doc_number : ""),
      sourceDocRef: sourceDocRef || ref(creditNoteId), source: "SYSTEM_RULE",
      lines: reversedLines, validate: true, actor, ip,
    });
    const { number } = await numbering.allocate(client, { moduleKey: events.NUMBER_KEY, entityId: cn.entity_id, date });
    const updated = await repo.updateInvoice(client, creditNoteId, {
      status: "POSTED_LOCKED", doc_number: number, entry_id: saleEntry.entry.entry_id, issued_on: date,
      service_ht: determined.totals.subtotal_ht, disbursement_total: determined.totals.disbursement_total,
      vat_total: determined.totals.tax_total, total_ttc: determined.totals.total,
    });
    // What the invoice no longer needs of the client's money goes back to their
    // deposits and receipts, so the invoice made again deducts it (INV-30, INV-54).
    if (original) await depositMoves.invoiceCredited(client, { creditNote: updated, invoice: original, disbursement: Number(determined.totals.disbursement_total), onDate: date, actor, ip });
    // The shipment it concerns, kept as it stands today like its invoice's (BIL-14).
    await shipmentDetails.snapshotOnto(client, { table: "invoice", id: creditNoteId, dossierId: cn.dossier_id });
    await documents.capture(client, { entityRef: ref(creditNoteId), docType: "CREDIT_NOTE", status: "VERIFIED" });
    await emitEvent(client, { eventTypeKey: events.POSTED, moduleKey: events.MODULE, entityRef: ref(creditNoteId), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.POSTED, moduleKey: events.MODULE, entityRef: ref(creditNoteId), after: { doc_number: number, totals: determined.totals }, ip });
    await client.query("COMMIT");
    return { credit_note: updated, entry: saleEntry.entry, doc_number: number, totals: determined.totals };
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

const list = (client, q) => repo.listCreditNotes(client, q);
async function get(client, id) {
  const cn = await repo.getCreditNote(client, id);
  if (!cn) return null;
  cn.lines = await repo.listLines(client, id);
  return cn;
}

module.exports = { createDraft, updateDraft, previewTotals, post, list, get };
