"use strict";
const service = require("./purchase_order.service");
const validator = require("./purchase_order.validator");
module.exports = {
  entity: "purchase_order", module_key: "MOD-60", screens: [],
  reads: [
    { key: "list_purchase_orders", service: service.list, permission: { module: "MOD-60", action: "view" }, describe: "List purchase orders. Each amount is in the order's own currency; total_ttc_xaf is its total in francs at the rate of its day, null when its currency has no rate: add that one up, never total_ttc across currencies." },
    { key: "get_purchase_order", service: service.get, permission: { module: "MOD-60", action: "view" }, describe: "Get a purchase order with items." },
  ],
  writes: [
    { key: "draft_purchase_order", service: service.createDraft, schema: validator.schemas.create, permission: { module: "MOD-60", action: "create" }, confirm: true, describe: "Create a DRAFT purchase order." },
    { key: "update_purchase_order", service: (c, p, actor) => service.updateDraft(c, { poId: p.purchase_order_id, items: p.items || null, patch: { supplier_id: p.supplier_id, dossier_id: p.dossier_id, expense_category: p.expense_category, currency: p.currency, delivery_on: p.delivery_on, delivery_location: p.delivery_location, payment_means: p.payment_means, pay_days: p.pay_days, bank_block: p.bank_block, air_rate: p.air_rate, adv_paid: p.adv_paid, terms: p.terms, remarks: p.remarks }, actor }), schema: validator.schemas.aiUpdate, permission: { module: "MOD-60", action: "edit" }, confirm: true, describe: "Edit a DRAFT purchase order by id." },
    { key: "transition_purchase_order", service: (c, p, actor) => service.transition(c, { poId: p.purchase_order_id, to: p.to, entityId: p.entity_id, date: p.date, actor }), schema: validator.schemas.aiTransition, permission: { module: "MOD-60", action: "approve" }, confirm: true, describe: "Advance a PO by id one step along DRAFT→ISSUED_LOCKED→APPROVED_LOCKED→RECEIVED→CLOSED (CANCELLED from DRAFT or ISSUED_LOCKED). Cannot skip states; numbers on issue." },
    { key: "pay_purchase_order", service: (c, p, actor) => service.pay(c, { poId: p.purchase_order_id, amount: p.amount, paidOn: p.paid_on, treasuryAccountId: p.treasury_account_id, note: p.note, actor }), schema: validator.schemas.aiPay, permission: { module: "MOD-60", action: "approve" }, confirm: true, describe: "Pay a PO directly (legacy po_mark_paid): records the payment and derives PARTIAL/PAID (CLOSED if already received). Amount defaults to the outstanding balance. No GL post — supplier invoices are the accounting path." },
    { key: "unlock_purchase_order", service: (c, p, actor) => service.unlockTransition(c, { poId: p.purchase_order_id, action: p.action, reason: p.reason, actor }), schema: validator.schemas.aiUnlock, permission: { module: "MOD-60", action: "approve" }, confirm: true, describe: "Reopen an APPROVED_LOCKED PO: REQUEST_UNLOCK (needs a reason), then UNLOCK (returns it to DRAFT) or DENY_UNLOCK. Refused if a supplier invoice against the PO has reached the ledger." },
  ],
};
