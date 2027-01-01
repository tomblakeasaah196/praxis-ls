"use strict";
const service = require("./cash_request.service");
const validator = require("./cash_request.validator");
const { SOURCES } = require("./cash_request.sources");

/*
 * "Request payment" for each kind a source can ask for (TRX-33), each under the
 * SOURCE's grant, exactly as POST /cash-requests/from-source gates it. A loan's
 * repayment has an action of its own (debt.ai's ask_loan_repayment). One
 * action per kind rather than one with a kind field, because the AI's
 * permission is fixed per action and must match the route's.
 */
const PREPARES_ITSELF = {
  SUPPLIER_INVOICE: " A supplier invoice raises its own when it is approved, so use this only for what is left to ask, or after a refusal.",
  PAYROLL: " A payroll raises its own when it is validated, so use this only for what is left to ask, or after a refusal.",
};
const requestWrites = validator.REQUESTABLE.filter((kind) => kind !== "LOAN_REPAYMENT").map((kind) => ({
  key: "request_payment_" + kind.toLowerCase(),
  service: (c, p, actor) => service.requestPayment(c, {
    sourceKind: kind, sourceId: p.source_id, amount: p.amount ?? null,
    actor,
  }),
  schema: validator.schemas.aiRequestPayment,
  permission: { module: SOURCES[kind].module, action: SOURCES[kind].action },
  confirm: true,
  describe: `Raise a payment request for a ${SOURCES[kind].label.toLowerCase()} (source_id), for what it still owes unless an amount is given. It is submitted for validation and approval; nothing is paid until it is disbursed.${PREPARES_ITSELF[kind] || ""}`,
}));
module.exports = {
  entity: "cash_request", module_key: "MOD-49", screens: [],
  reads: [
    { key: "list_cash_requests", service: service.list, permission: { module: "MOD-49", action: "view" }, describe: "List payment requests / disbursals." },
    { key: "get_cash_request", service: service.get, permission: { module: "MOD-49", action: "view" }, describe: "Get a payment request with lines + payments." },
  ],
  writes: [
    { key: "draft_cash_request", service: (c, p, actor) => service.createDraft(c, { dossierId: p.dossier_id, costingId: p.costing_id, requestedBy: p.requested_by, lines: p.lines || [], beneficiary: p.beneficiary, category: p.category, costCenter: p.cost_center, overheadJustification: p.overhead_justification, remarks: p.remarks, isCashAdvance: p.is_cash_advance, actor }), schema: validator.schemas.create, permission: { module: "MOD-49", action: "create" }, confirm: true, describe: "Create a DRAFT payment request (OPS requests need a dossier; OVH requests need a cost centre and justification). A line may name the account it is recorded on (settle_account): one that takes entries in the chart of accounts, never a heading; most lines leave it out and take the account of their charge." },
    { key: "update_cash_request", service: (c, p, actor) => service.updateDraft(c, { id: p.cash_request_id, lines: p.lines || null, patch: { dossier_id: p.dossier_id, costing_id: p.costing_id, beneficiary: p.beneficiary, category: p.category, cost_center: p.cost_center, overhead_justification: p.overhead_justification, remarks: p.remarks }, actor }), schema: validator.schemas.aiUpdate, permission: { module: "MOD-49", action: "edit" }, confirm: true, describe: "Edit a DRAFT payment request by id. A line sent without settle_account keeps the account it had." },
    { key: "import_costing_lines", service: (c, p, actor) => service.importCostingLines(c, { id: p.cash_request_id, actor }), schema: validator.schemas.aiImportCosting, permission: { module: "MOD-49", action: "edit" }, confirm: true, describe: "Import budget lines from the payment request's linked APPROVED_LOCKED costing." },
    { key: "transition_cash_request", service: (c, p, actor) => service.transition(c, { id: p.cash_request_id, to: p.to, entityId: p.entity_id, date: p.date, reason: p.reason, overBudgetReason: p.over_budget_reason, actor }), schema: validator.schemas.aiTransition, permission: { module: "MOD-49", action: "approve" }, confirm: true, describe: "Advance a payment request by id one step along DRAFT→SUBMITTED→VALIDATED→APPROVED (REJECTED from SUBMITTED, VALIDATED or APPROVED; DRAFT reopens a rejected one); disburse/justify are separate actions. A rejection needs `reason`; a submission that claims more than the costing has left needs `over_budget_reason`. Cannot skip states. APPROVED needs the approver's own fingerprint or face on their device, so the assistant cannot approve — tell the user to open the request and tap Approve." },
    { key: "disburse_cash_request", service: (c, p, actor) => service.disburse(c, { id: p.cash_request_id, amount: p.amount === undefined ? null : p.amount, accountAmount: p.account_amount ?? null, entityId: p.entity_id || null, entryDate: p.entry_date, treasuryAccountId: p.treasury_account_id, holderUserId: p.holder_user_id, memo: p.memo || null, actor }), schema: validator.schemas.aiDisburse, permission: { module: "MOD-49", action: "disburse" }, confirm: true, describe: "Disburse an approved payment request by id from the paying account (treasury_account_id, required), in full or as one instalment. A cash advance posts Dr 5811 / Cr that account; any other request posts straight to what it settles. Refused above the account's balance. Omit amount to pay the whole outstanding balance." },
    { key: "set_cash_advance", service: (c, p, actor) => service.setCashAdvance(c, { id: p.cash_request_id, isCashAdvance: p.is_cash_advance, actor }), schema: validator.schemas.aiCashAdvance, permission: { module: "MOD-49", action: "validate" }, confirm: true, describe: "Say whether a payment request is a cash advance (money a member of staff justifies with receipts) or a direct payment. Only before approval." },
    ...requestWrites,
    { key: "justify_cash_request", service: (c, p, actor) => service.justify(c, { id: p.cash_request_id, lines: p.lines, entityId: p.entity_id, entryDate: p.entry_date, actor }), schema: validator.schemas.aiJustify, permission: { module: "MOD-49", action: "edit" }, confirm: true, describe: "Record spend, retire the linked cash advance (Dr each line's account / Cr 5811) and close the request (JUSTIFIED)." },
  ],
};
