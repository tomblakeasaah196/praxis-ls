"use strict";
const service = require("./proforma.service");
const validator = require("./proforma.validator");
const { asks, idFrom, withLists } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "advance",
  module_key: "MOD-50",
  screens: [],
  reads: [
    { key: "get_advance", service: (c, p) => service.get(c, p.advance_id), schema: asks({ advance_id: idFrom("list_deposit_invoices") }), permission: { module: "MOD-50", action: "view" }, describe: "Get a customer advance by id (a row of kind ADVANCE in list_deposit_invoices). disbursement_amount, service_amount (its VAT included) and vat_amount say what it pays for, when its company counts VAT on its deposits." },
    {
      key: "get_deposit_cover", schema: withLists(validator.schemas.cover, { entity_id: "list_entities", client_id: "list_clients", dossier_id: "list_dossiers", deposit_invoice_id: "list_deposit_invoices" }), permission: { module: "MOD-50", action: "view" },
      service: (c, p) => service.preview(c, { entityId: p.entity_id, clientId: p.client_id, dossierId: p.dossier_id, amount: p.amount, entryDate: p.entry_date, depositInvoiceId: p.deposit_invoice_id, disbursementPart: p.disbursement_part }),
      describe: "What a deposit of that amount, in francs, would pay for on an operations file, before it is recorded: the disbursements still to bill first, then the services with their VAT. deposit_invoice_id names the deposit invoice it would be paid on. counted is false for a company that does not count VAT on its deposits.",
    },
  ],
  writes: [{
    key: "record_proforma_payment", service: (c, p, actor) => service.recordPayment(c, { entityId: p.entity_id, clientId: p.client_id, dossierId: p.dossier_id, amount: p.amount, accountAmount: p.account_amount, treasuryCoa: p.treasury_coa, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, depositInvoiceId: p.deposit_invoice_id, disbursementPart: p.disbursement_part, acceptOver: p.accept_over === true, actor }), schema: validator.schemas.aiPay,
    permission: { module: "MOD-50", action: "create" }, confirm: true,
    describe: "Record a customer advance paid on a proforma (Dr treasury / Cr the client's own advance account under 4191). client_id and dossier_id are required: the operations file must be that client's, in the same company of the group, because an invoice deducts only the advances of its own file. When the client has no file yet, it is opened first. deposit_invoice_id names the deposit invoice it pays (list_deposit_invoices gives those still unpaid on the file): name it when there is one, because without it a new deposit invoice is made for the money. An amount above what that deposit invoice still asks for is refused with how much is over (DEPOSIT_ABOVE_ASKED): ask the person whether the client really paid that much, and only then send accept_over true. The deposit is used at once on the file's posted invoices that still owe money, oldest first (used says which). When the company counts VAT on its deposits (VAT on Deposits on the company record), the VAT of the services it pays for is booked to 4432 the same day. It is read on the accepted quotation the deposit was asked on. On a file with none, disbursement_part says how much of the deposit pays disbursements (0 when none does), unless its deposit invoice says it already: ask the person, never guess it. KB §8.1. The advance counts at once; its receipt waits for its approver, and cannot be sent to the client before they approve it.",
  }],
};
