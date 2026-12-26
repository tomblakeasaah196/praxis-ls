"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const { FILE_NEEDED } = require("./proforma.rules");
const pay = z.object({
  entity_id: z.string().guid(),
  // Whose advance it is: it is held on that client's own account.
  client_id: z.string().guid(),
  // What it is for: an invoice deducts the advances of its own file (E2E-79).
  dossier_id: z.string({ error: FILE_NEEDED }).guid(FILE_NEEDED),
  // The advance, in francs, and what reached an account held in another
  // currency (E2E-95). Either is enough: the day's rate gives the other.
  amount: z.number().positive().optional(),
  account_amount: z.number().positive().optional(),
  treasury_coa: z.string().optional(),
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  source_doc_ref: z.string().min(1),
}).refine((v) => v.amount !== undefined || v.account_amount !== undefined, { message: "Enter the amount received.", path: ["amount"] });
const schemas = { pay };
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};
module.exports = { pay: mw("pay"), schemas };
