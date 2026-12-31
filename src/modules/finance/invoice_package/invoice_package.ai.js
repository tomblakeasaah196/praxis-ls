"use strict";
const { z } = require("zod");
const service = require("./invoice_package.service");
const { schemas } = require("./invoice_package.validator");
const { asks, idFrom } = require("../../../services/ai/read-facts");

const MODULE = "MOD-51";
const INVOICE = { invoice_id: z.string().guid() };

/**
 * What Praxis AI may do with an invoice's supporting bills: read them, explain a
 * charge that has none, and send them for approval. It never ticks a document
 * for a client and never sends anything to one: that is a person's press.
 */
module.exports = {
  entity: "invoice_package", module_key: MODULE, screens: [],
  reads: [
    {
      key: "get_invoice_supporting_bills", service: (c, p) => service.view(c, { invoiceId: p.invoice_id }),
      schema: asks({ invoice_id: idFrom("list_final_invoices") }),
      permission: { module: MODULE, action: "view" },
      describe: "The supporting bills of one final invoice: for each charge, what is invoiced, its bills and their amounts, whether they come to the same (state MATCHED, MISMATCH, AMOUNT_MISSING, NO_BILL, EXPLAINED, NOT_NEEDED), what blocks it, where its approval stands, and what was sent to the client and when.",
    },
  ],
  writes: [
    {
      key: "explain_invoice_charge_without_bill",
      service: (c, p, actor) => service.giveReason(c, { invoiceId: p.invoice_id, itemId: p.dictionary_item_id, reason: p.reason, actor }),
      schema: schemas.giveReason.extend(INVOICE), permission: { module: MODULE, action: "edit" }, confirm: true,
      describe: "Write why a charge of an invoice has no supporting bill (at least 10 characters). The approver and the client both read it. An empty reason takes it back.",
    },
    {
      key: "submit_invoice_supporting_bills",
      service: (c, p, actor) => service.submit(c, { invoiceId: p.invoice_id, actor }),
      schema: z.object(INVOICE).strict(), permission: { module: MODULE, action: "edit" }, confirm: true,
      describe: "Send the changed supporting bills of an approved invoice for approval on their own chain (CEO by default). A draft invoice's bills are approved with the invoice itself: submit the invoice instead.",
    },
  ],
};
