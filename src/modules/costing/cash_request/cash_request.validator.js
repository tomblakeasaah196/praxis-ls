"use strict";
const { z } = require("zod");
const { signingProofSchema } = require("../../vault/document_signature/signing-proof.schema");
const { AppError } = require("../../../utils/errors");
const line = z.object({
  // 12771 — the worksheet round-trips the line's own id so an edit is
  // unambiguous even when its label and amount both change; absent means new.
  cash_request_line_id: z.string().guid().optional(),
  // 12771 — the BUDGET LINE this claim draws down. Required on every line of an
  // OPS request before it can be submitted (enforced in the service, so the AI
  // and the import hit the same wall as the route).
  costing_line_id: z.string().guid().optional().nullable(),
  dictionary_item_id: z.string().guid().optional().nullable(),
  label: z.string().optional(),
  // 12771 — the legacy line shape. `budget_amount` alone still works and is
  // read as 1 x that amount, so every existing caller is unaffected.
  qty: z.number().positive().optional(),
  unit_cost: z.number().nonnegative().optional(),
  budget_amount: z.number().nonnegative().optional(),
  spent_amount: z.number().nonnegative().optional(),
  is_disbursement: z.boolean().optional(),
  proof_vault_id: z.string().guid().optional().nullable(),
  // §3.5 — legacy per-line VAT % and "Just. Req?" (10746).
  vat_percent: z.number().min(0).max(100).optional().nullable(),
  justification_required: z.boolean().optional(),
  // 15530: the account a direct payment debits for this line (§2.2).
  settle_account: z.string().trim().min(1).max(20).optional().nullable(),
});
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// The OPS/OVH context fields the legacy screen carried (analysis doc §6.7):
// beneficiary, category (OPS default), cost centre + justification for OVH,
// remarks. The cross-field rules (OPS needs a dossier, OVH needs cost centre +
// justification) are enforced in the service so they hold for every caller.
const context = {
  beneficiary: z.string().optional().nullable(),
  category: z.enum(["OPS", "OVH"]).optional(),
  cost_center: z.string().optional().nullable(),
  overhead_justification: z.string().optional().nullable(),
  remarks: z.string().optional().nullable(),
  // §3.5 — how the money leaves (legacy :499); the per-method required fields
  // (:505-514) are a service rule so every caller hits the same wall.
  disbursement_method: z.enum(["CASH", "BANK", "CHEQUE", "MOMO"]).optional().nullable(),
  disbursement_details: z.record(z.string(), z.string()).optional().nullable(),
  // 12771 — an OPS request INHERITS the costing's currency (the service
  // enforces it); these are for an overhead request, which has no costing.
  currency: z.string().length(3).optional(),
  exchange_rate_to_xaf: z.number().positive().optional(),
};

/** The kinds a source's own "Request payment" may raise (TRX-33). */
const REQUESTABLE = ["SUPPLIER_INVOICE", "PURCHASE_ORDER", "PAYROLL", "SALARY_ADVANCE", "LOAN_REPAYMENT", "LOAN_ADVANCE", "TAX", "CLIENT_REFUND", "DEPOSIT_REFUND", "ASSET_PURCHASE"];
const requestPayment = z.object({
  source_kind: z.enum(REQUESTABLE),
  source_id: z.string().guid(),
  // Defaults to what the source still owes. A loan instalment names its two
  // parts instead.
  amount: z.number().positive().optional(),
  principal_part: z.number().nonnegative().optional(),
  interest_part: z.number().nonnegative().optional(),
});
const schemas = {
  // `requested_by` lets Finance raise a request on someone's behalf (TRX-37);
  // `is_cash_advance` defaults by kind (TRX-31).
  create: z.object({ dossier_id: z.string().guid().optional().nullable(), costing_id: z.string().guid().optional().nullable(), requested_by: z.string().guid().optional().nullable(), lines: z.array(line).optional(), is_cash_advance: z.boolean().optional(), ...context }),
  requestPayment,
  aiRequestPayment: requestPayment,
  cashAdvance: z.object({ is_cash_advance: z.boolean() }),
  aiCashAdvance: z.object({ cash_request_id: z.string().guid(), is_cash_advance: z.boolean() }),
  afterTheFact: z.object({ settle_account: z.string().trim().min(1).max(20).optional(), label: z.string().max(200).optional() }),
  update: z.object({ lines: z.array(line), ...context }),
  // 12771 — DRAFT reopens a rejected request (the legacy allowed it and we did
  // not). `reason` is REQUIRED for REJECTED and `over_budget_reason` when a
  // submission claims more than the budget has left; both are enforced in the
  // service, where the ledger is in hand.
  transition: z.object({
    to: z.enum(["SUBMITTED", "VALIDATED", "APPROVED", "REJECTED", "DRAFT"]),
    entity_id: z.string().guid().optional().nullable(),
    date: d.optional(),
    reason: z.string().max(2000).optional(),
    over_budget_reason: z.string().max(2000).optional(),
    proof: signingProofSchema.optional(),
  }),
  closeBalance: z.object({ reason: z.string().trim().min(1).max(2000) }),
  acknowledge: z.object({
    ack_kind: z.enum(["IN_APP", "WET_SCAN"]).optional(),
    received_by: z.string().guid().optional().nullable(),
  }),
  importCosting: z.object({}).strict(),
  // AI-facing: cash_request_id in the payload → list_cash_requests picker.
  aiUpdate: z.object({ cash_request_id: z.string().guid(), lines: z.array(line), ...context }),
  aiImportCosting: z.object({ cash_request_id: z.string().guid() }),
  aiTransition: z.object({ cash_request_id: z.string().guid(), to: z.enum(["SUBMITTED", "VALIDATED", "APPROVED", "REJECTED", "DRAFT"]), entity_id: z.string().guid().optional().nullable(), date: d.optional(), reason: z.string().max(2000).optional(), over_budget_reason: z.string().max(2000).optional() }),
  // The AI adapter passes its payload straight through, so a write action MUST
  // carry the entity id in its own schema. `disburse` did not: the manifest
  // used the bare `disburse` schema and called `service.disburse(c, payload)`,
  // which arrives with `id: undefined` and 404s on every attempt. Pre-existing;
  // fixed alongside 10719 rather than left as an action that cannot work.
  aiDisburse: z.object({ cash_request_id: z.string().guid(), amount: z.number().positive().optional(), account_amount: z.number().positive().optional(), entity_id: z.string().guid().optional(), entry_date: d, treasury_account_id: z.string().guid(), holder_user_id: z.string().guid().optional().nullable(), memo: z.string().max(500).optional() }),
  aiJustify: z.object({ cash_request_id: z.string().guid(), lines: z.array(line), entity_id: z.string().guid().optional(), entry_date: d.optional() }),
  // `amount` is OPTIONAL and defaults server-side to the whole outstanding
  // balance, so a single full payment stays a body without an amount. Positive
  // when present: a zero or negative instalment is not a disbursement (10719).
  //
  // 15530 (TRX-01, TRX-32): the PAYING ACCOUNT is required, and it alone
  // decides the credit. `treasury_coa` and `source_doc_ref` are gone: a typed
  // ledger code is how a payment out of the cash box used to leave the bank in
  // the books, and the posting is always made under the request's own name.
  //
  // `account_amount` (E2E-95): what left the paying account, in its own
  // currency, when the bank applied another rate than the day's.
  disburse: z.object({ amount: z.number().positive().optional(), account_amount: z.number().positive().optional(), entity_id: z.string().guid().optional(), entry_date: d, treasury_account_id: z.string().guid(), holder_user_id: z.string().guid().optional().nullable(), memo: z.string().max(500).optional() }),
  // entity_id / entry_date are needed because justify now RETIRES the linked
  // régie advance in the same transaction, and that posting needs an entity and
  // a date. Both optional: entity_id falls back to the one stored on the advance
  // (10717), entry_date to today.
  justify: z.object({ lines: z.array(line), entity_id: z.string().guid().optional(), entry_date: d.optional() }),
  // 15570: Finance confirms a submitted justification (the date and entity it
  // posts under are Finance's), or sends it back with a reason.
  confirmJustification: z.object({ entity_id: z.string().guid().optional(), entry_date: d.optional() }),
  returnJustification: z.object({ reason: z.string().trim().min(1).max(2000) }),
};
/*
 * My Requests (TRX-70 to TRX-73): the same shapes, narrowed to what a person
 * may say about their own request. Who asks is the session, never a field;
 * whether it is a cash advance is Finance's call (TRX-31); the costing follows
 * the file. A requester only submits, or reopens what came back rejected.
 */
schemas.mineCreate = schemas.create.omit({ requested_by: true, is_cash_advance: true, costing_id: true });
schemas.mineUpdate = schemas.update;
/*
 * 15570: what a requester submits for Finance to check. Only how much each
 * approved line spent and its receipt: no date, no entity, no new lines. The
 * posting's date and entity are Finance's, chosen when they confirm.
 */
schemas.mineJustify = z.object({
  lines: z.array(z.object({
    cash_request_line_id: z.string().guid(),
    spent_amount: z.number().min(0),
    proof_vault_id: z.string().guid().optional().nullable(),
  }).strict()).min(1),
}).strict();
schemas.mineReceipt = z.object({}).strict();
schemas.mineTransition = schemas.transition
  .pick({ entity_id: true, date: true, over_budget_reason: true })
  .extend({ to: z.enum(["SUBMITTED", "DRAFT"]) });
schemas.mineAcknowledge = z.object({}).strict();
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data; return next();
};
module.exports = {
  create: mw("create"), update: mw("update"), transition: mw("transition"),
  disburse: mw("disburse"), justify: mw("justify"), importCosting: mw("importCosting"),
  closeBalance: mw("closeBalance"), acknowledge: mw("acknowledge"),
  requestPayment: mw("requestPayment"), cashAdvance: mw("cashAdvance"), afterTheFact: mw("afterTheFact"),
  mineCreate: mw("mineCreate"), mineUpdate: mw("mineUpdate"), mineTransition: mw("mineTransition"),
  mineAcknowledge: mw("mineAcknowledge"),
  mineJustify: mw("mineJustify"), mineReceipt: mw("mineReceipt"),
  confirmJustification: mw("confirmJustification"), returnJustification: mw("returnJustification"),
  REQUESTABLE,
  schemas,
};
