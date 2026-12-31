"use strict";
const service = require("./smart_receivables.service");
const validator = require("./smart_receivables.validator");
const { asks, idFrom, day } = require("../../../services/ai/read-facts");
const { coverOf } = require("../../../services/ai/figures-cover");
const { companyToday } = require("../../../services/documents/numbering.service");

/** What clients owe, by how late it is, with whose it is and on which day beside it. */
async function ageing(client, p) {
  const asOf = p.as_of || (await companyToday(client));
  return {
    covers: `${p.client_id ? "one client" : "every client"}, ${await coverOf(client, { as_of: asOf })}`,
    ...(await service.ageing(client, { clientId: p.client_id, asOf })),
  };
}
module.exports = {
  entity: "payment_receipt", module_key: "MOD-52", screens: [],
  reads: [
    { key: "list_receipts", service: service.list, permission: { module: "MOD-52", action: "view" }, describe: "List customer receipts. REVERSED: the money never arrived, so it pays no invoice." },
    { key: "get_receipt", service: service.get, permission: { module: "MOD-52", action: "view" }, describe: "Get a receipt with the invoices it pays, what is left of it, and the client's unpaid invoices it can still go to. A REVERSED one pays none: its invoices ask for the money again." },
    { key: "receivables_ageing", service: ageing, schema: asks({ client_id: idFrom("list_clients").optional(), as_of: day("How things stood on that day, today when left out").optional() }), permission: { module: "MOD-52", action: "view" }, describe: "Ageing report (0/1-30/31-60/61-90/90+)." },
    { key: "receivables_reminders", service: (c, p) => service.reminders(c, { asOf: p.as_of }), schema: asks({ as_of: day("Who was late on that day, today when left out").optional() }), permission: { module: "MOD-52", action: "view" }, describe: "Reminder plan: the late invoices, and under letters whom to write to (client, company, currency, total, days late) with the last reminder written to them and where its approval stands." },
  ],
  writes: [
    { key: "draft_receipt", service: (c, p, actor) => service.createDraft(c, { clientId: p.client_id, method: p.method, treasuryAccountId: p.treasury_account_id, amount: p.amount, accountAmount: p.account_amount, receivedOn: p.received_on, actor }), schema: validator.schemas.create, permission: { module: "MOD-52", action: "create" }, confirm: true, describe: "Record a DRAFT customer receipt. client_id is required: the money goes to that client's own account." },
    { key: "post_receipt", service: (c, p, actor) => service.post(c, { receiptId: p.receipt_id, entityId: p.entity_id, entryDate: p.entry_date, sourceDocRef: p.source_doc_ref, actor }), schema: validator.schemas.aiPost, permission: { module: "MOD-52", action: "approve" }, confirm: true, describe: "Post a receipt by id (Dr cash / Cr the client's own account), FIFO-allocate to that client's open invoices. The date is the day it was received and the company that of the account the money landed in: give entry_date or entity_id only to say otherwise. The money counts at once; the receipt waits for its approver, and cannot be sent to the client before they approve it." },
    { key: "use_receipt_on_invoice", service: (c, p, actor) => service.allocate(c, { receiptId: p.receipt_id, invoiceId: p.invoice_id, amount: p.amount, actor }), schema: validator.schemas.aiAllocate, permission: { module: "MOD-52", action: "approve" }, confirm: true, describe: "Set what is left of a POSTED receipt against an unpaid invoice of the same client, for money received before the invoice was made. Leave amount out to use as much as both can take." },
    { key: "write_payment_reminder", service: (c, p, actor) => service.writeReminder(c, { clientId: p.client_id, entityId: p.entity_id, currency: p.currency, message: p.message, actor }), schema: validator.schemas.reminder, permission: { module: "MOD-52", action: "create" }, confirm: true, describe: "Write a client a payment reminder: a letter listing their late invoices with one company, in one currency (receivables_reminders gives client_id, entity_id and currency). message is optional and replaces the letter's own words. It goes to its approver and has no effect until approved; nothing is sent to the client. Refused when nothing is late, or while a reminder to them still waits." },
  ],
};
