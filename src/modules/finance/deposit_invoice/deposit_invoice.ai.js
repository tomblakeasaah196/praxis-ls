"use strict";
const service = require("./deposit_invoice.service");
const { schemas } = require("./deposit_invoice.validator");
const { withLists } = require("../../../services/ai/read-facts");

const VIEW = { module: "MOD-50", action: "view" };
module.exports = {
  entity: "deposit_invoice",
  module_key: "MOD-50",
  screens: [],
  reads: [
    {
      key: "list_deposit_invoices", service: (c, q) => service.list(c, q), schema: withLists(schemas.list, { client_id: "list_clients", dossier_id: "list_dossiers", quotation_id: "list_quotations" }), permission: VIEW,
      describe: "The deposits asked from clients and received: number, client, file, amount in francs, what was received, what the next invoice can still deduct (left_to_deduct), what a refund asked for keeps (kept_for_refund), and its status (UNPAID, PART_PAID, PAID, CANCELLED). Filter by status, client_id, dossier_id, quotation_id or a text. A row of kind ADVANCE is a deposit recorded before deposit invoices existed.",
    },
    { key: "get_deposit_invoice", service: service.get, permission: VIEW, describe: "One deposit invoice by id, with what it covers and the money recorded on it." },
  ],
  writes: [
    {
      key: "issue_deposit_invoice", schema: schemas.issue, permission: { module: "MOD-50", action: "create" }, confirm: true,
      service: (c, p, actor) => service.issue(c, { dossierId: p.dossier_id, quotationId: p.quotation_id, entityId: p.entity_id, amount: p.amount, disbursementPart: p.disbursement_part, issuedOn: p.issued_on, actor }),
      describe: "Ask a client for a deposit on one operations file, before the money: it takes a number of the DI series and books nothing. The client and the company are the file's. amount is in francs. When the file has several accepted quotations, quotation_id names the one it is asked on. When the file has none and its company counts VAT on deposits, disbursement_part says how much of the amount pays disbursements (0 when none does): ask the person, never guess it. It is not sent to the client by itself. When the money arrives, record it with record_proforma_payment and this deposit_invoice_id.",
    },
    {
      key: "cancel_deposit_invoice", schema: schemas.aiCancel, permission: { module: "MOD-50", action: "edit" }, confirm: true,
      service: (c, p, actor) => service.cancel(c, { id: p.deposit_invoice_id, reason: p.reason, actor }),
      describe: "Cancel a deposit invoice nobody paid, with the reason. It keeps its number. One with money recorded on it is refused.",
    },
  ],
};
