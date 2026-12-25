"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * `dossier_id` is required for a RECEIPT and meaningless for a CASH_RETURN, so
 * the rule is per-kind and lives here as a refinement rather than as a table
 * CHECK — a two-column conditional CHECK is harder to read, and 4731's
 * `requires_analytic` flag makes the database refuse the posting anyway.
 *
 * Proof is NOT required here even though the KB demands it: whether an
 * undocumented receipt is refused is `finance.regie.require_proof_for_receipt`,
 * a tenant setting the service reads. Hardcoding it in the schema would take
 * that decision away from the tenant and duplicate the check.
 */
const retire = z
  .object({
    // CASH_RETURN goes through /return-cash, which names the box (15530).
    kind: z.enum(["RECEIPT", "WRITE_OFF"]),
    dossier_id: z.string().guid().optional(),
    amount: z.number().positive(),
    proof_vault_id: z.string().guid().optional(),
    memo: z.string().max(2000).optional(),
    entity_id: z.string().guid().optional(),
    entry_date: DATE.optional(),
  })
  .refine((v) => v.kind !== "RECEIPT" || !!v.dossier_id, {
    message: "A receipt must be tagged to an operations file",
    path: ["dossier_id"],
  });

const queryAdvance = z.object({ reason: z.string().min(1).max(2000) });

const writeOff = z.object({
  amount: z.number().positive().optional(), // defaults to the whole open balance
  memo: z.string().max(2000).optional(),
  entity_id: z.string().guid().optional(),
  entry_date: DATE.optional(),
});

const unage = z.object({
  reason: z.string().max(2000).optional(),
  entry_date: DATE.optional(),
});

// No source_doc_ref (15530): every posting here is made under the advance's
// own name, which is what the one-exit trigger reads.
const ageDue = z.object({
  entity_id: z.string().guid().optional(), // now stored on the advance (10717)
  entry_date: DATE,
});

/** Return unspent cash (TRX-42): how much, and the cash box it goes into. */
const returnCash = z.object({
  amount: z.number().positive(),
  // What was counted into the box, in its own currency, when that is not the advance's (E2E-95).
  account_amount: z.number().positive().optional(),
  treasury_account_id: z.string().guid(),
  entry_date: DATE.optional(),
  memo: z.string().max(2000).optional(),
});
const aiReturnCash = returnCash.extend({ regie_advance_id: z.string().guid() });

/**
 * AI-surface schemas. The HTTP routes take the advance in the URL
 * (`/regie/:id/retire`), but an assistant call has no URL — it passes one flat
 * object — so each write action needs the id IN the schema. Same convention as
 * `debt.validator.aiDrawdown` (which carries `debt_id`).
 */
const aiRetire = z
  .object({
    regie_advance_id: z.string().guid(),
    // CASH_RETURN goes through /return-cash, which names the box (15530).
    kind: z.enum(["RECEIPT", "WRITE_OFF"]),
    dossier_id: z.string().guid().optional(),
    amount: z.number().positive(),
    proof_vault_id: z.string().guid().optional(),
    memo: z.string().max(2000).optional(),
    entity_id: z.string().guid().optional(),
    entry_date: DATE.optional(),
  })
  .refine((v) => v.kind !== "RECEIPT" || !!v.dossier_id, {
    message: "A receipt must be tagged to an operations file",
    path: ["dossier_id"],
  });

const aiQuery = z.object({
  regie_advance_id: z.string().guid(),
  reason: z.string().min(1).max(2000),
});

const aiWriteOff = z.object({
  regie_advance_id: z.string().guid(),
  amount: z.number().positive().optional(),
  memo: z.string().max(2000).optional(),
  entity_id: z.string().guid().optional(),
  entry_date: DATE.optional(),
});

const aiUnage = z.object({
  regie_advance_id: z.string().guid(),
  reason: z.string().max(2000).optional(),
  entry_date: DATE.optional(),
});

/*
 * The holder's proof upload (My Requests, TRX-72): a multipart form whose only
 * text field is the file the receipt belongs to. The file itself is read by
 * the upload middleware; nothing else in the form may reach the vault.
 */
const mineProof = z
  .object({ dossier_id: z.union([z.string().guid(), z.literal("")]).optional() })
  .strict();

/*
 * 15570: what the holder declares against their own advance. Per kind: a
 * receipt names its file and the receipt filed on the advance; returned cash
 * names its box. No date and no entity: the posting is Finance's, when it
 * confirms.
 */
const mineClaim = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("RECEIPT"),
    amount: z.number().positive(),
    dossier_id: z.string().guid(),
    proof_vault_id: z.string().guid(),
    memo: z.string().max(2000).optional(),
  }).strict(),
  z.object({
    kind: z.literal("CASH_RETURN"),
    amount: z.number().positive(),
    treasury_account_id: z.string().guid(),
    memo: z.string().max(2000).optional(),
  }).strict(),
]);
const confirmClaim = z.object({ entry_date: DATE.optional(), account_amount: z.number().positive().optional() }).strict();
const returnClaim = z.object({ reason: z.string().trim().min(1).max(2000) }).strict();

const schemas = {
  mineClaim, confirmClaim, returnClaim,
  retire, query: queryAdvance, mineProof, writeOff, unage, ageDue, returnCash,
  aiRetire, aiQuery, aiWriteOff, aiUnage, aiReturnCash,
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = {
  mineClaim: mw("mineClaim"),
  confirmClaim: mw("confirmClaim"),
  returnClaim: mw("returnClaim"),
  returnCash: mw("returnCash"),
  retire: mw("retire"),
  mineProof: mw("mineProof"),
  query: mw("query"),
  writeOff: mw("writeOff"),
  unage: mw("unage"),
  ageDue: mw("ageDue"),
  schemas,
};
