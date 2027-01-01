/**
 * Deposit invoices (BIL-01, D9): the paper that asks a client for a deposit on
 * one operations file, and the deposit invoice every deposit is paid on.
 *
 *   issue      before the money, by Finance or by Sales. It takes its number and
 *              books nothing: a client who has not paid has given us nothing yet.
 *   forMoney   the one a deposit is recorded on: the one it pays, or, when the
 *              money came without one, one made at that moment. Called inside
 *              the transaction that books the money (finance/proforma).
 *   cancel     one nobody paid. It keeps its number and stays in the register.
 *
 * WHAT IT COVERS is what the file still bills of the quotation it is asked on,
 * then of its others, after the deposits already asked for: disbursements first,
 * then services with their VAT (KB §8.1). The money that comes on it pays for
 * that, in whatever order it comes. It is kept as it was that day, so the paper
 * goes on saying what was sent. The VAT itself is worked out when the money
 * arrives, never here: an unpaid deposit owes the State nothing.
 */
"use strict";

const { rounding: { round } } = require("@praxis/shared");
const repo = require("./deposit_invoice.repo");
const events = require("./deposit_invoice.events");
const files = require("../proforma/proforma.repo");
const depositVat = require("../proforma/deposit-vat");
const { FILE_NEEDED } = require("../proforma/proforma.rules");
const invoices = require("../final_invoice/final_invoice.repo");
const accountToPay = require("../../master/account-to-pay");
const shipmentDetails = require("../../operations/shipment_details/shipment_details.service");
const numbering = require("../../../services/documents/numbering.service");
const documents = require("../../../services/documents/document.service");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { BASE } = require("../../../shared/finance/foreign-currency");
const { decimalsOf } = require("../../../shared/finance/currency-decimals");
const { AppError } = require("../../../utils/errors");
const { moneyText } = require("../../../shared/text/figures");

const refOf = (id) => `deposit_invoice:${id}`;
const refused = (code, message, field, status = 422) => new AppError(code, message, status, { [field]: [message] });

/** The file it is for, whose it is and which company asks. */
async function fileOf(client, { dossierId, entityId = null }) {
  const file = dossierId ? await files.fileFor(client, dossierId) : null;
  if (!file) throw refused("DOSSIER_REQUIRED", FILE_NEEDED, "dossier_id");
  if (!file.client_id) throw refused("CLIENT_REQUIRED", `File ${file.ref} has no client yet. Choose its client on the file first, or choose another file.`, "dossier_id");
  const entity = file.entity_id || entityId;
  if (!entity) throw refused("ENTITY_REQUIRED", `File ${file.ref} names no company. Choose the company that asks for the deposit.`, "entity_id");
  return { ...file, entity_id: entity };
}

/** The quotation it is asked on: the one named, when it is this file's, else the one the client accepted. */
async function quotationOf(client, { dossierId, quotationId = null }) {
  if (quotationId && (await invoices.quotationFile(client, quotationId)) !== dossierId) {
    throw refused("QUOTATION_MISMATCH", "This quotation belongs to another file.", "quotation_id");
  }
  return invoices.acceptedQuotationFor(client, { dossierId, quotationId });
}

/** What an amount would pay for on the file, or null when no accepted quotation says it. */
async function covers(client, { dossierId, quotationId = null, entityId = null, amount, onDate = null, disbursementPart = null }) {
  const file = await fileOf(client, { dossierId, entityId });
  const quotation = await quotationOf(client, { dossierId, quotationId });
  const on = onDate || (await numbering.companyToday(client, file.entity_id));
  return depositVat.foreseen(client, {
    entityId: file.entity_id, clientId: file.client_id, dossierId, amount: round(amount, await decimalsOf(client)), onDate: on,
    quotationId: quotation && quotation.quotation_id, disbursementPart,
    asked: await repo.askedOn(client, { dossierId, entityId: file.entity_id }),
  });
}

/**
 * What the money that comes on one is for: the quotation it was asked on, and
 * what is left of the part its paper says (INV-44).
 */
async function askedFor(client, id) {
  const it = id ? await repo.get(client, id) : null;
  if (!it) return {};
  const says = it.disbursement_amount !== null;
  return { quotationId: it.quotation_id, share: says ? depositVat.leftOn({ disbursement: it.disbursement_amount, service: it.service_amount, received: it.received }) : null };
}

/** Writes one, inside the caller's transaction. */
async function write(client, { file, quotationId, amount, cover, issuedOn, actor }) {
  const { number } = await numbering.allocate(client, { moduleKey: events.NUMBER_KEY, entityId: file.entity_id, date: issuedOn });
  const made = await repo.insert(client, {
    doc_number: number, entity_id: file.entity_id, client_id: file.client_id, dossier_id: file.dossier_id, quotation_id: quotationId,
    amount, issued_on: issuedOn, created_by: await resolveActorId(client, actor.user_id),
    ...(cover ? { disbursement_amount: cover.disbursement, service_amount: cover.service, vat_counted: cover.counted } : {}),
    pay_to_account: JSON.stringify(await accountToPay.keptOnPaper(client, { entityId: file.entity_id, currency: BASE })),
  });
  // The shipment it is asked for, as it stands today (BIL-14).
  await shipmentDetails.snapshotOnto(client, { table: "deposit_invoice", id: made.deposit_invoice_id, dossierId: file.dossier_id });
  await documents.capture(client, { entityRef: refOf(made.deposit_invoice_id), docType: "DEPOSIT_INVOICE", status: "VERIFIED" });
  await audit(client, {
    actorUserId: actor.user_id || null, action: events.ISSUED, moduleKey: events.MODULE, entityRef: refOf(made.deposit_invoice_id),
    after: { doc_number: number, amount, dossier_id: file.dossier_id },
  });
  return made;
}

/** Ask a client for a deposit. */
async function issue(client, { dossierId, quotationId = null, entityId = null, amount, disbursementPart = null, issuedOn = null, actor = {} }) {
  const file = await fileOf(client, { dossierId, entityId });
  const asked = round(amount, await decimalsOf(client));
  if (!(asked > 0)) throw refused("BAD_AMOUNT", "The amount must be more than zero", "amount");
  return atomically(client, async () => {
    // Two asked for together must not both start from the same place.
    await files.holdFile(client, dossierId);
    const quotation = await quotationOf(client, { dossierId, quotationId });
    const on = issuedOn || (await numbering.companyToday(client, file.entity_id));
    const cover = await covers(client, { dossierId, quotationId, entityId: file.entity_id, amount: asked, onDate: on, disbursementPart });
    const made = await write(client, { file, quotationId: quotation ? quotation.quotation_id : null, amount: asked, cover, issuedOn: on, actor });
    return repo.get(client, made.deposit_invoice_id);
  });
}

/**
 * The deposit invoice this money is paid on. Named, it is the same client's,
 * file's and company's, not cancelled and not paid already. Not named, it is
 * made for what came. `cover` is what the money pays for when its VAT is
 * counted; `foreseen`, what it pays for when it is not.
 *
 * More than is left on it is refused with how much is over, until whoever
 * records it says it is right (`acceptOver`): a figure typed twice too big went
 * into the books without a word (INV-36).
 */
async function forMoney(client, { id = null, entityId, clientId, dossierId, amount, cover, onDate, acceptOver = false, actor = {} }) {
  if (id) {
    const it = await repo.get(client, id, { forUpdate: true });
    if (!it) throw refused("NOT_FOUND", "Deposit invoice not found", "deposit_invoice_id", 404);
    if (it.client_id !== clientId || it.dossier_id !== dossierId || it.entity_id !== entityId) {
      throw refused("DEPOSIT_MISMATCH", `Deposit invoice ${it.doc_number} is for another client, file or company. Choose one of this file's.`, "deposit_invoice_id");
    }
    if (it.status === "CANCELLED") throw refused("DEPOSIT_CANCELLED", `Deposit invoice ${it.doc_number} was cancelled. Record the money without it, and a new one is made.`, "deposit_invoice_id", 409);
    if (it.status === "PAID") throw refused("DEPOSIT_PAID", `Deposit invoice ${it.doc_number} is paid already. Record the money without it, and a new one is made.`, "deposit_invoice_id", 409);
    const left = round(it.amount - it.received, 2);
    const over = round(amount - left, 2);
    if (over > 0 && !acceptOver) {
      throw new AppError("DEPOSIT_ABOVE_ASKED",
        `Deposit invoice ${it.doc_number} still asks for ${moneyText(left)}, and ${moneyText(amount)} is ${moneyText(over)} more. Check the amount, or confirm that the client paid it.`,
        409, { doc_number: it.doc_number, asked: it.amount, left, amount, over });
    }
    return it;
  }
  const file = await fileOf(client, { dossierId, entityId });
  const quotation = await quotationOf(client, { dossierId });
  const covered = cover ? { ...cover, counted: true } : await depositVat.foreseen(client, { entityId, clientId, dossierId, amount, onDate });
  return write(client, { file: { ...file, entity_id: entityId }, quotationId: quotation ? quotation.quotation_id : null, amount, cover: covered, issuedOn: onDate, actor });
}

/** Withdraw one nobody paid. Its number is not used again. */
async function cancel(client, { id, reason, actor = {} }) {
  return atomically(client, async () => {
    const it = await repo.get(client, id, { forUpdate: true });
    if (!it) throw new AppError("NOT_FOUND", "Deposit invoice not found", 404);
    if (it.status === "CANCELLED") throw new AppError("ALREADY_CANCELLED", "This deposit invoice is cancelled already.", 409);
    if (it.received > 0) throw new AppError("DEPOSIT_PAID", "Money is recorded on this deposit invoice, so it cannot be cancelled.", 409);
    await repo.update(client, id, { cancelled_at: new Date(), cancelled_by: await resolveActorId(client, actor.user_id), cancel_reason: reason });
    await audit(client, {
      actorUserId: actor.user_id || null, action: events.CANCELLED, moduleKey: events.MODULE, entityRef: refOf(id),
      before: { status: it.status, doc_number: it.doc_number }, after: { status: "CANCELLED", reason },
    });
    return repo.get(client, id);
  });
}

async function get(client, id) {
  const it = await repo.get(client, id);
  return it && { ...it, payments: await repo.paymentsOn(client, id) };
}

/**
 * Where a deposit stands, for the page of its paper: what came on it, what
 * invoices took off, and what can still be given back. Asked by its deposit
 * invoice or by the receipt of a deposit recorded on it.
 */
async function standing(client, id) {
  const it = await repo.standing(client, id);
  if (!it) return null;
  return { ...it, payments: it.kind === "DEPOSIT_INVOICE" ? await repo.paymentsOn(client, it.id) : [] };
}

const listPaged = (client, q) => repo.list(client, q);
/** The rows alone, for a caller that expects a list. */
const list = async (client, q) => (await repo.list(client, q)).rows;
const totals = (client) => repo.totals(client);

module.exports = { issue, askedFor, forMoney, cancel, covers, get, standing, list, listPaged, totals };
