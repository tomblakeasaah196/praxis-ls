"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const { FILE_NEEDED } = require("./proforma.rules");
const payment = z.object({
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
  // The deposit invoice it pays (BIL-01). Without one, one is made for it.
  deposit_invoice_id: z.string().guid().nullish(),
  // The payment the client said they made on their portal, confirmed by this.
  payment_proof_id: z.string().guid().nullish(),
  // How much of it pays disbursements, on a file with no accepted quotation (INV-44). In francs.
  disbursement_part: z.number().nonnegative().optional(),
  // More came than that deposit invoice still asks for, and it was checked (INV-36).
  accept_over: z.boolean().optional(),
});
const withAmount = (schema) => schema.refine((v) => v.amount !== undefined || v.account_amount !== undefined, { message: "Enter the amount received.", path: ["amount"] });
const pay = withAmount(payment);
// Confirming a client's own payment is done on the screen, where its proof is read.
const aiPay = withAmount(payment.omit({ payment_proof_id: true }));
/** What a deposit would pay for, before it is recorded (BIL-03). In francs. */
const cover = z.object({
  entity_id: z.string().guid(),
  client_id: z.string().guid(),
  dossier_id: z.string({ error: FILE_NEEDED }).guid(FILE_NEEDED),
  amount: z.coerce.number().positive(),
  entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deposit_invoice_id: z.string().guid().optional(),
  disbursement_part: z.coerce.number().nonnegative().optional(),
});
const schemas = { pay, aiPay, cover };
const mw = (k, from = "body") => (req, _res, next) => {
  const p = schemas[k].safeParse(req[from]);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", from === "query" ? "Invalid query" : "Invalid body", 422, p.error.flatten().fieldErrors));
  req[from] = p.data;
  return next();
};
module.exports = { pay: mw("pay"), cover: mw("cover", "query"), schemas };
