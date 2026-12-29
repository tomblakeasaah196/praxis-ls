"use strict";
const service = require("./final_invoice.service");
const files = require("./final_invoice.by-file");
const validator = require("./final_invoice.validator");
const { AppError } = require("../../../utils/errors");
module.exports = {
  entity: "final_invoice",
  module_key: "MOD-51",
  screens: [],
  reads: [
    { key: "list_final_invoices", service: service.list, permission: { module: "MOD-51", action: "view" }, describe: "List final invoices (filter status/client)." },
    { key: "get_final_invoice", service: service.get, permission: { module: "MOD-51", action: "view" }, describe: "Get a final invoice by id, with its lines." },
    { key: "list_billing_by_file", service: async (c, q) => (await files.listPaged(c, validator.schemas.byFile.parse(q || {}))).rows, permission: { module: "MOD-51", action: "view" }, describe: "What each operations file was quoted, billed (less credit notes), received (deposits and payments on its invoices) and has left to pay, in francs, VAT included, newest file first. paid_ahead is money no invoice has used. Filter by dossier_id, client_id, q (file reference or client name) or show: left (something left to pay), not_billed (no invoice yet), paid_ahead." },
  ],
  writes: [
    { key: "draft_final_invoice", service: service.createDraft, schema: validator.schemas.createDraft, permission: { module: "MOD-51", action: "create" }, confirm: true, describe: "Create a DRAFT final invoice (no GL yet). Whether a charge is a disbursement comes from the Financial Dictionary, not from the line; on one that is, supplier_vat_amount is the VAT its supplier charges for the whole line. On a service, tax_code_id is its VAT; left out, the line takes the VAT the client accepted for that charge, else the charge's own. A service with no VAT needs vat_reason, why, in at least 10 characters, before the invoice is submitted: ask for it, never invent it. Own costs and charges whose Billable is off are refused. On a file with an accepted quotation, its other invoices count too, drafts included: a charge may be billed in parts up to what the client accepted; above that the draft is refused, naming the invoices that bill it already. Say which ones; billing more takes a written reason, which a person writes on the invoice screen." },
    // §2.7 — the assistant may edit an invoice; it may NOT release the
    // pricing guard. `pricing_override` is refused rather than forwarded.
    //
    // On the HTTP route a reason is weighed with the authority of whoever
    // writes it (`approves`, final_invoice.controller.js). This surface cannot
    // express that: an AI action carries ONE flat `required_permission` and no
    // capability layer (services/ai/action-authz.js).
    //
    // Nor should it. Billing a client for more than they agreed to is
    // explained by a named person, who answers for it, a larger quantity
    // included. The refusal is explicit so the model says so plainly instead
    // of retrying.
    {
      key: "update_final_invoice",
      service: (c, p, a) => {
        if (p.pricing_override) {
          throw new AppError(
            "OVERRIDE_NOT_VIA_AI",
            "An invoice that differs from the accepted quotation cannot be saved through the assistant: a person writes the reason, on the invoice screen. Correct the lines to match the quotation, or save them there.",
            403,
          );
        }
        return service.updateDraft(c, {
          invoiceId: p.invoice_id,
          patch: { client_id: p.client_id, dossier_id: p.dossier_id },
          lines: p.lines || null,
          actor: a || {},
        });
      },
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-51", action: "edit" },
      confirm: true,
      describe:
        "Edit a DRAFT final invoice by id. Lines must match the operations file's accepted quotation, the supplier's VAT on a disbursement (supplier_vat_amount) included; a quoted disbursement may instead be billed at exactly the cost recorded on the file. What the file's other invoices bill already counts, as in draft_final_invoice. A service with no VAT needs vat_reason, as in draft_final_invoice. Billing more than was quoted, another price or something nobody quoted is not available here: a person writes the reason on the invoice screen, and for anything but a larger quantity it takes someone who approves invoices.",
    },
    { key: "submit_final_invoice", service: (c, p, actor) => service.submit(c, { invoiceId: p.invoice_id, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }), schema: validator.schemas.aiSubmit, permission: { module: "MOD-51", action: "approve" }, confirm: true, describe: "Submit a final invoice by id; auto-posts (revenue+disbursements+VAT, clears advance, numbers + captures the doc) when no workflow is bound. KB §8.3. A draft whose charge another invoice of the file bills already, beyond what the client accepted, is refused naming that invoice: say so; it can be kept with a written reason on the invoice screen. When the answer has tax_number_missing, the invoice is submitted and its client has no NIU on record: say so, and that it can be added on the client's page (declared_none: they are recorded as having none; waiting: one is waiting for approval)." },
  ],
};
