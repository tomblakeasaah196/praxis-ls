"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const HOW_MUCH = "Enter the amount received.";
const schemas = {
  create: z.object({
    // Whose money it is: the amount goes to that client's own account.
    client_id: z.string().guid(),
    method: z.enum(["BANK", "CASH", "MOBILE_MONEY", "CHEQUE"]).optional(),
    treasury_account_id: z.string().guid().optional().nullable(),
    // What it pays off, in francs, and what reached an account held in another
    // currency (E2E-95). Either is enough: the day's rate gives the other.
    amount: z.number().positive().optional(),
    account_amount: z.number().positive().optional(),
    received_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).refine((v) => v.amount !== undefined || v.account_amount !== undefined, { message: HOW_MUCH, path: ["amount"] }),
  // The account the money landed in says the company, and the receipt the day.
  post: z.object({
    entity_id: z.string().guid().optional(),
    entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    source_doc_ref: z.string().min(1).optional(),
  }),
  // What a posted receipt has left, on an invoice of the same client. No amount: as much as both can take.
  allocate: z.object({
    invoice_id: z.string().guid(),
    amount: z.number().positive().optional(),
  }),
  // One letter: a client, the company that invoiced them, one currency. No message: the letter's own words.
  reminder: z.object({
    client_id: z.string().guid(),
    entity_id: z.string().guid(),
    currency: z.string().trim().length(3).toUpperCase().optional(),
    message: z.string().trim().max(2000, "Keep the message under 2,000 characters.").optional().nullable(),
  }),
  // AI-facing: receipt_id in the payload → list_receipts picker.
  aiPost: z.object({
    receipt_id: z.string().guid(),
    entity_id: z.string().guid().optional(),
    entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    source_doc_ref: z.string().min(1).optional(),
  }),
  aiAllocate: z.object({
    receipt_id: z.string().guid(),
    invoice_id: z.string().guid(),
    amount: z.number().positive().optional(),
  }),
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { create: mw("create"), post: mw("post"), allocate: mw("allocate"), reminder: mw("reminder"), schemas };
