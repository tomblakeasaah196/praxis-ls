/**
 * Proforma & customer advances (MOD-50, KB §7/§8.1). A proforma is NOT revenue;
 * a payment on it is a LIABILITY (customer advance): Dr <treasury> / Cr the
 * client's own advance account under 4191, cleared later by the final invoice
 * (E2E-77). All SQL is in proforma.repo.
 *
 * AN ADVANCE NAMES ITS FILE (E2E-79, owner's decision of 24/12/2026). An invoice
 * deducts the advances of its own file, so one recorded without a file was
 * deducted from nothing: the client paid it, then was asked for the full amount.
 *
 * EVERY DEPOSIT HAS ITS DEPOSIT INVOICE (BIL-01, finance/deposit_invoice): the
 * one it pays, or one made here for money that came without one.
 *
 * ITS VAT (BIL-03, deposit-vat.js). A company that counts it books the VAT of the
 * services the money pays for on the State's account, and the rest as above.
 *
 * WHAT BECOMES OF IT LATER is deposit-moves.js: used on the file's invoices when
 * they were posted before it, taken off them again when it is reversed or they
 * are credited, and given back to the client by a payment request.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./proforma.repo");
const events = require("./proforma.events");
const journalEntry = require("../journal_entry/journal_entry.service");
const partyAccounting = require("../../master/party-accounting.service");
const { emitEvent, audit } = require("../../../shared/events/emit");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const { AppError } = require("../../../utils/errors");
const { accountFor, financeAccounts } = require("../../../shared/config/finance-accounts");
const { receivingAccount, heldIn } = require("../../../shared/finance/treasury-account");
const fx = require("../../../shared/finance/foreign-currency");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const factPapers = require("../../vault/document_signature/fact-papers");
const { FILE_NEEDED } = require("./proforma.rules");
const depositVat = require("./deposit-vat");
const depositMoves = require("./deposit-moves");
const depositInvoices = require("../deposit_invoice/deposit_invoice.service");

const refused = (code, message) => new AppError(code, message, 422, { dossier_id: [message] });
const nothingPaid = () => new AppError("BAD_AMOUNT", "The amount must be more than zero", 422);

/** The file the money is for: this client's, and run by the company that received it. */
async function assertFile(client, { dossierId, clientId, entityId }) {
  const file = dossierId ? await repo.fileFor(client, dossierId) : null;
  if (!file) throw refused("DOSSIER_REQUIRED", FILE_NEEDED);
  if (!file.client_id) throw refused("CLIENT_REQUIRED", `File ${file.ref} has no client yet. Choose its client on the file first, or choose another file.`);
  if (file.client_id !== clientId) throw refused("CLIENT_MISMATCH", `File ${file.ref} belongs to another client. Choose one of this client's files.`);
  if (file.entity_id && file.entity_id !== entityId) {
    throw refused("ENTITY_MISMATCH", `File ${file.ref} belongs to another company of the group. Choose that company, or one of this company's files.`);
  }
}

/**
 * `amount` is the advance, in francs. On an account in another currency,
 * `accountAmount` is what reached it, and either gives the other at the day's
 * rate (E2E-95). `depositInvoiceId` is the deposit invoice it pays, and
 * `proofId` the payment the client said they made on their portal, which this
 * confirms. `acceptOver`: more than that deposit invoice asks for was received,
 * and whoever records it said so (INV-36).
 *
 * `disbursementPart` says how much of it pays disbursements, on a file with no
 * accepted quotation to read it on (INV-44).
 *
 * `used` is what it settled at once on the file's invoices already posted.
 */
async function recordPayment(client, opts) {
  const {
    entityId, clientId = null, dossierId = null, depositInvoiceId = null, proofId = null, disbursementPart = null,
    treasuryCoa = null, accountAmount = null, acceptOver = false,
    entryDate, sourceDocRef, actor = {}, ip = null,
  } = opts;
  if (!(Number(opts.amount ?? accountAmount) > 0)) throw nothingPaid();
  partyAccounting.assertParty("client", clientId);
  await assertFile(client, { dossierId, clientId, entityId });

  const treasury = await receivingAccount(client, { entityId, code: treasuryCoa, usual: await accountFor(client, "treasury") });
  const held = await heldIn(client, { code: treasury, entityId });
  // Rounded once, here, so the entry and the advance carry the same francs.
  const amount = round(opts.amount ?? (await fx.inFrancs(client, accountAmount, held, entryDate)), await decimalsOf(client));
  if (!(amount > 0)) throw nothingPaid();
  const money = await fx.exchange(client, { amount, currency: fx.BASE, accountCurrency: held, accountAmount, date: entryDate });

  await client.query("BEGIN");
  try {
    // Named apart from the advance row below: the same name in this block
    // shadowed it, and the journal line read it before it existed (a
    // ReferenceError on every advance, found with DN-04).
    await repo.holdFile(client, dossierId);
    const advanceCoa = await partyAccounting.advanceAccount(client, { kind: "client", partyId: clientId });
    const cover = await depositVat.coverFor(client, {
      entityId, clientId, dossierId, amount, onDate: entryDate, disbursementPart, ...(await depositInvoices.askedFor(client, depositInvoiceId)),
    });
    const deposit = await depositInvoices.forMoney(client, { id: depositInvoiceId, entityId, clientId, dossierId, amount, cover, onDate: entryDate, acceptOver, actor });
    const { entry } = await journalEntry.buildAndInsert(client, {
      journalCode: "BQ", entityId, entryDate,
      description: "Customer advance received (proforma)", sourceDocRef, source: "SYSTEM_RULE",
      lines: fx.movement({
        lines: depositVat.creditLines(cover, { amount, advanceCoa, dossierId }),
        money, accountCode: treasury, into: true, tags: { dossier_id: dossierId }, accounts: await financeAccounts(client),
      }),
      validate: true, actor, ip,
    });
    // DN-04: the advance keeps the number it took (uq_advance_doc_number).
    const { number } = await numbering.allocate(client, { moduleKey: events.MODULE, entityId, date: entryDate });
    const advance = await repo.insertAdvance(client, { client_id: clientId, dossier_id: dossierId, amount, account_amount: fx.isBase(held) ? null : money.account_amount, received_on: entryDate, entry_id: entry.entry_id, doc_number: number, deposit_invoice_id: deposit.deposit_invoice_id, ...(cover ? { disbursement_amount: cover.disbursement, service_amount: cover.service, vat_amount: cover.vat } : {}) });
    // The shipment it was given for, as it stands today (BIL-14).
    await shipmentDetails.snapshotOnto(client, { table: "advance", id: advance.advance_id, dossierId });
    await documents.capture(client, { entityRef: "advance:" + advance.advance_id, docType: "PROFORMA_ADVANCE", status: "VERIFIED" });
    await emitEvent(client, { eventTypeKey: events.PAID, moduleKey: events.MODULE, entityRef: "advance:" + advance.advance_id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.PAID, moduleKey: events.MODULE, entityRef: "advance:" + advance.advance_id, after: advance, ip });
    await factPapers.ask(client, { docType: "PROFORMA_ADVANCE", id: advance.advance_id, actor });
    if (proofId) await require("../../portal/portal_client.service").proofRecorded(client, { proofId, clientId, advanceId: advance.advance_id, actor });
    // The file's invoices may be out already: they ask for this much less (INV-31).
    const used = await depositMoves.useOnInvoices(client, { clientId, dossierId, entityId, onDate: entryDate, actor, ip });
    await client.query("COMMIT");
    return { entry, advance, deposit_invoice: { deposit_invoice_id: deposit.deposit_invoice_id, doc_number: deposit.doc_number }, used };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

/**
 * What a deposit would pay for, before it is recorded: { counted: false } for a
 * company that does not count VAT on its deposits, else its disbursements, its
 * services with their VAT, that VAT, and what is beyond the file's quotations.
 */
async function preview(client, { entityId, clientId, dossierId, amount, entryDate, depositInvoiceId = null, disbursementPart = null }) {
  await assertFile(client, { dossierId, clientId, entityId });
  const cover = await depositVat.coverFor(client, {
    entityId, clientId, dossierId, amount: round(amount, await decimalsOf(client)), onDate: entryDate, disbursementPart,
    ...(await depositInvoices.askedFor(client, depositInvoiceId)),
  });
  if (!cover) return { counted: false };
  const { disbursement, service, vat, beyond } = cover;
  return { counted: true, disbursement, service, vat, beyond };
}

const get = (client, id) => repo.getAdvance(client, id);
/** One page of advances plus the filter total, for `X-Total-Count`. */
const listPaged = (client, q) => repo.listAdvances(client, q);

/** Bare array — kept for non-HTTP callers that expect a list, not an envelope. */
const list = async (client, q) => (await repo.listAdvances(client, q)).rows;

const listProformas = (client, q) => repo.listProformas(client, q);

module.exports = { recordPayment, preview, get, list, listPaged, listProformas };
