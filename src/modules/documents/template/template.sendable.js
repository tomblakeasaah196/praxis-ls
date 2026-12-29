/**
 * Whether a document may be emailed as it stands (OPS-10, 27/12/2026).
 *
 * ONE RULE, THREE READERS: Send, the composer's prefill, and the document's
 * page, which offers no Send when this says no and shows why. The page used to
 * decide for itself, from a draft flag most papers do not carry, so a cancelled
 * delivery note could be emailed to the client from there while its own page
 * refused.
 *
 * A paper with a Send of its own answers for itself (`refusal`, beside that
 * Send), so there is one sentence for one reason wherever it is read. A draft of
 * one is not sent from here at all: its own Send gives it its number.
 *
 * What can still change, or be refused, is not sent either: a payslip whose
 * payroll is not validated (PAY-42), an invoice, a credit note or a receipt not
 * posted yet, a letter not approved yet, or a purchase order not issued yet, which has no number (E2E-92,
 * E2E-114). Nor is a paper its approver has not approved yet (SIG-08): a receipt
 * is printed with a mark until then, and leaves the company once it is approved.
 */
"use strict";

const { AppError } = require("../../../utils/errors");

// Read when used: each of them reads the template service, which reads this.
const OWN_SEND = {
  TRANSIT_ORDER: () => require("../../operations/transit_order/transit_order.send"),
  DELIVERY_NOTE: () => require("../../operations/delivery_note/delivery_note.send"),
  QUOTATION: () => require("../../commercial/quotation/quotation.send"),
};

const UNSENT_WHILE_DRAFT = {
  PAYSLIP: ["PAYSLIP_NOT_ISSUED", "This payslip is a draft until its payroll is validated. It cannot be sent yet."],
  FINAL_INVOICE: ["INVOICE_NOT_ISSUED", "This invoice is a draft until it is approved and posted. It cannot be sent yet."],
  CREDIT_NOTE: ["CREDIT_NOTE_NOT_ISSUED", "This credit note is a draft until it is approved and posted. It cannot be sent yet."],
  PAYMENT_RECEIPT: ["RECEIPT_NOT_ISSUED", "This receipt is a draft until it is posted. It cannot be sent yet."],
  DUNNING_LETTER: ["REMINDER_NOT_ISSUED", "This reminder has no effect until it is approved. It cannot be sent yet."],
  BANK_AUTHORISATION: ["LETTER_NOT_ISSUED", "This letter has no effect until it is approved. It cannot be sent yet."],
  PURCHASE_ORDER: ["ORDER_NOT_ISSUED", "This purchase order is a draft until it is issued. It cannot be sent yet."],
};

/** Why it may not be sent, as the error Send answers with, or null. `rec` is the loaded record. */
async function refusal(client, { docType, recordId, rec }) {
  if (OWN_SEND[docType]) return OWN_SEND[docType]().refusal(client, recordId);
  if (docType === "DEPOSIT_INVOICE" && rec && rec.data && rec.data.cancelled) {
    return new AppError("DEPOSIT_CANCELLED", "This deposit invoice was cancelled, so it cannot be sent.", 422, { status: "CANCELLED" });
  }
  const unsent = UNSENT_WHILE_DRAFT[docType];
  if (unsent && rec && rec.data && rec.data.draft) return new AppError(unsent[0], unsent[1], 422, { status: "DRAFT" });
  return require("../../vault/document_signature/fact-papers").refusal(rec && rec.data && rec.data.approval);
}

async function assertSendable(client, args) {
  const no = await refusal(client, args);
  if (no) throw no;
}

module.exports = { refusal, assertSendable };
