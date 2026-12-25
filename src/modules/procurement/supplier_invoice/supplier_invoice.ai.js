"use strict";
const service = require("./supplier_invoice.service");
const validator = require("./supplier_invoice.validator");
module.exports = {
  entity: "supplier_invoice", module_key: "MOD-61", screens: [],
  reads: [
    { key: "list_supplier_invoices", service: service.list, permission: { module: "MOD-61", action: "view" }, describe: "List supplier invoices. Each amount is in the invoice's own currency; owed_xaf is what is still to pay in francs: add that one up, never owed across currencies." },
    { key: "get_supplier_invoice", service: service.get, permission: { module: "MOD-61", action: "view" }, describe: "Get a supplier invoice with lines." },
  ],
  writes: [
    { key: "draft_supplier_invoice", service: service.createDraft, schema: validator.schemas.create, permission: { module: "MOD-61", action: "create" }, confirm: true, describe: "Create a DRAFT supplier invoice. Each line names its charge (dictionary_item_id, which gives its account) or its account, its amount before VAT and vat_amount, the VAT printed on that line. invoice_date is the date on the supplier's invoice: always give it, an approval posts the invoice on that day." },
    { key: "update_supplier_invoice", service: (c, { supplier_invoice_id: id, lines, ...patch }, actor) => service.updateDraft(c, { supplierInvoiceId: id, patch, lines, actor }), schema: validator.schemas.aiUpdate, permission: { module: "MOD-61", action: "edit" }, confirm: true, describe: "Correct a supplier invoice that is not posted yet. Send only what changes; `lines` replaces all of its lines. Refused while its approval chain is deciding it." },
    { key: "submit_supplier_invoice", service: (c, p, actor) => service.submit(c, { supplierInvoiceId: p.supplier_invoice_id, entryDate: p.entry_date, actor }), schema: validator.schemas.aiSubmit, permission: { module: "MOD-61", action: "edit" }, confirm: true, describe: "Send a supplier invoice for approval. When an approval chain is on for supplier invoices this is the way to post one: its last approval posts it, on entry_date, or on the invoice's own date when left out. list_supplier_invoices says it in approval.by_chain." },
    { key: "match_supplier_invoice", service: (c, p, actor) => service.match(c, { supplierInvoiceId: p.supplier_invoice_id, actor }), schema: validator.schemas.aiMatch, permission: { module: "MOD-61", action: "edit" }, confirm: true, describe: "Run the three-way match (PR↔PO↔GRN↔invoice)." },
    { key: "post_supplier_invoice", service: (c, p, actor) => service.post(c, { supplierInvoiceId: p.supplier_invoice_id, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }), schema: validator.schemas.aiPost, permission: { module: "MOD-61", action: "approve" }, confirm: true, describe: "Post a supplier invoice by id to GL, when no approval chain decides it (else submit_supplier_invoice). Dr expense + VAT on the account each charge names, a charge paid for the client keeping its VAT on 4731 / Cr the supplier's own account net of the tax withheld, Cr that tax on 4474. KB §8.5." },
    { key: "reverse_supplier_invoice", service: (c, p, actor) => service.reverse(c, { supplierInvoiceId: p.supplier_invoice_id, reason: p.reason, entryDate: p.entry_date, actor }), schema: validator.schemas.aiReverse, permission: { module: "MOD-61", action: "approve" }, confirm: true, describe: "Reverse a POSTED_LOCKED or PAID supplier invoice: contra entries for the posting and any payments, status REVERSED." },
  ],
};
