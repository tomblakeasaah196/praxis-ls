"use strict";
const { z } = require("zod");
const { billWithoutOrder } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
// `vat_amount` is the VAT printed on that line; `vat_total` their sum, or the one
// VAT of a bill that does not say it by line. A line that names its charge may
// leave its account out: the charge's purchase rule gives it.
const line = z.object({ dictionary_item_id: z.string().guid().optional().nullable(), label: z.string().optional(), qty: z.number().positive().optional(), unit_price: z.number().nonnegative(), vat_amount: z.number().nonnegative().nullish(), tax_code_id: z.string().guid().optional().nullable(), container_type_ref_id: z.string().guid().nullish(), expense_account: z.string().min(1).nullish(), costing_line_id: z.string().guid().nullish(), not_budgeted: z.boolean().optional() })
  .refine((l) => l.expense_account || l.dictionary_item_id, { path: ["expense_account"], message: "Choose the charge, or the account it is recorded on." });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** Its purchase order, or why it has none: one of the two is asked by the service, with the day it is due (BIL-06). */
const basis = { po_id: z.string().guid().nullish(), no_po_reason: z.enum(billWithoutOrder.CODES).nullish(), no_po_note: z.string().trim().max(200).nullish() };
/** Its number looks like one entered already, and somebody said it is another paper (INV-57). */
const alike = z.boolean().optional();
/** What a draft may change. Left out, it stays; null clears it. */
const changes = {
  ...basis, accept_alike: alike, currency: z.string().length(3).optional(),
  entity_id: z.string().guid().optional(), supplier_id: z.string().guid().optional(), dossier_id: z.string().guid().nullish(), supplier_ref: z.string().nullish(),
  vat_total: z.number().nonnegative().optional(), wht_total: z.number().nonnegative().optional(),
  invoice_date: day.optional(), due_on: day.nullish(), lines: z.array(line).min(1).optional(),
};
const schemas = {
  create: z.object({
    entity_id: z.string().guid(), supplier_id: z.string().guid().optional().nullable(), ...basis, accept_alike: alike, grn_id: z.string().guid().optional().nullable(),
    dossier_id: z.string().guid().optional().nullable(), supplier_ref: z.string().optional(), currency: z.string().length(3).optional(),
    vat_total: z.number().nonnegative().optional(), wht_total: z.number().nonnegative().optional(),
    // The date on the supplier's invoice: the day its approval posts it on (15805).
    invoice_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), due_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), lines: z.array(line).min(1),
  }),
  post: z.object({ entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source_doc_ref: z.string().min(1).optional() }),
  // AI-facing: supplier_invoice_id in the payload → list_supplier_invoices picker.
  aiPost: z.object({ supplier_invoice_id: z.string().guid(), entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), source_doc_ref: z.string().min(1).optional() }),
  // 10721: reverse a posted/paid invoice — contra entries for the posting and
  // any payments, status REVERSED.
  reverse: z.object({ reason: z.string().optional(), entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
  aiReverse: z.object({ supplier_invoice_id: z.string().guid(), reason: z.string().optional(), entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }),
  update: z.object(changes),
  aiUpdate: z.object({ supplier_invoice_id: z.string().guid(), ...changes }),
  // `entry_date`: the day it goes into the books once approved; left out, the date on it.
  submit: z.object({ entry_date: day.optional() }),
  aiSubmit: z.object({ supplier_invoice_id: z.string().guid(), entry_date: day.optional() }),
  // Why it goes back to whoever entered it.
  refuse: z.object({ reason: z.string().trim().min(1, "Say why this invoice is refused.").max(500) }),
  budgetLines: z.object({ dossier_id: z.string().guid(), except_bill: z.string().guid().optional() }),
  match: z.object({}).strict(),
  // AI-facing: the invoice is in the URL for HTTP, in the payload for the copilot.
  aiMatch: z.object({ supplier_invoice_id: z.string().guid() }),
};
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data; return next();
};
const budgetLines = (req, _res, next) => {
  const p = schemas.budgetLines.safeParse(req.query);
  return next(p.success ? undefined : new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
};
module.exports = { budgetLines, create: mw("create"), update: mw("update"), submit: mw("submit"), refuse: mw("refuse"), post: mw("post"), match: mw("match"), reverse: mw("reverse"), schemas };
