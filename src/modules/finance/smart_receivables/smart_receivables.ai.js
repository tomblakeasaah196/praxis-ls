"use strict";
const service = require("./smart_receivables.service");
const validator = require("./smart_receivables.validator");
module.exports = {
  entity: "payment_receipt", module_key: "MOD-52", screens: [],
  reads: [
    { key: "list_receipts", service: service.list, permission: { module: "MOD-52", action: "view" }, describe: "List customer receipts. REVERSED: the money never arrived, so it pays no invoice." },
    { key: "get_receipt", service: service.get, permission: { module: "MOD-52", action: "view" }, describe: "Get a receipt with the invoices it pays, what is left of it, and the client's unpaid invoices it can still go to. A REVERSED one pays none: its invoices ask for the money again." },
    { key: "receivables_ageing", service: service.ageing, permission: { module: "MOD-52", action: "view" }, describe: "Ageing report (0/1-30/31-60/61-90/90+)." },
    { key: "receivables_reminders", service: service.reminders, permission: { module: "MOD-52", action: "view" }, describe: "Dunning plan for overdue invoices." },
  ],
  writes: [
    { key: "draft_receipt", service: (c, p, actor) => service.createDraft(c, { clientId: p.client_id, method: p.method, treasuryAccountId: p.treasury_account_id, amount: p.amount, accountAmount: p.account_amount, receivedOn: p.received_on, actor }), schema: validator.schemas.create, permission: { module: "MOD-52", action: "create" }, confirm: true, describe: "Record a DRAFT customer receipt. client_id is required: the money goes to that client's own account." },
    { key: "post_receipt", service: (c, p, actor) => service.post(c, { receiptId: p.receipt_id, entityId: p.entity_id, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }), schema: validator.schemas.aiPost, permission: { module: "MOD-52", action: "approve" }, confirm: true, describe: "Post a receipt by id (Dr cash / Cr the client's own account), FIFO-allocate to that client's open invoices. The date is the day it was received and the company that of the account the money landed in: give entry_date or entity_id only to say otherwise. The money counts at once; the receipt waits for its approver, and cannot be sent to the client before they approve it." },
    { key: "use_receipt_on_invoice", service: (c, p, actor) => service.allocate(c, { receiptId: p.receipt_id, invoiceId: p.invoice_id, amount: p.amount, actor }), schema: validator.schemas.aiAllocate, permission: { module: "MOD-52", action: "approve" }, confirm: true, describe: "Set what is left of a POSTED receipt against an unpaid invoice of the same client, for money received before the invoice was made. Leave amount out to use as much as both can take." },
  ],
};
