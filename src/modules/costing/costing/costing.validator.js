"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const { signingProofSchema } = require("../../vault/document_signature/signing-proof.schema");
// Meeting 6, G2: the order this costing's client families print in, carried to
// the quotation priced from it — the shared definition the sheet uses too.
const { quotation: sharedQuotation } = require("@praxis/shared");
// `container_type_ref_id` (0663) records which box the charge was priced for.
// Nullish, not optional-only: the form clears it when the item stops varying by
// equipment, and an unlisted field is stripped here before the service sees it.
//
// `tax_code_id` is the VAT a service is SOLD at. No screen sends it any more and
// it adds nothing to a costing: the quotation reads it. Left out, the line keeps
// what it has, or takes its charge's own (service `withCompanyVat`).
//
// `upstream_vat_amount` (12766) is the VAT a SUPPLIER charges us on the line: the
// 19,250 in a 119,250 Maersk demurrage invoice. On a charge paid for the client
// it is part of the cost; on a service of ours we recover it, so it counts in the
// cash and not in the cost (16640).
// E2E-01 (test of 17/12/2026): a tax code's rate arrives from Postgres as text
// ("19.25"), and a sheet saved straight after Suggest Charges sent it on as
// text, so the save failed with "expected number, received string". The client
// now sends a number; a numeric string is still read as the number it says,
// so an older client, or any other caller, cannot fail a save the same way.
// Anything that is not a number stays a validation error.
const numeric = (schema) => z.preprocess(
  (v) => (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : v),
  schema,
);
const line = z.object({
  dictionary_item_id: z.string().guid().optional(),
  label: z.string().optional(),
  qty: numeric(z.number().positive().optional()),
  // Null or left out: nobody has priced this charge yet (15842). 0 is a price.
  unit_cost: numeric(z.number().nonnegative().nullish()),
  is_disbursement: z.boolean().optional(),
  tax_code_id: z.string().guid().optional(),
  container_type_ref_id: z.string().guid().nullish(),
  upstream_vat_amount: numeric(z.number().nonnegative().nullish()),
  // 12768: the rate that VAT is charged at. When set, the server derives the
  // amount from it; the client sends both.
  upstream_vat_rate_percent: numeric(z.number().min(0).max(100).nullish()),
  // E2E-10 (15600): WHICH code that rate came from. Two codes can share a
  // rate (TVA_EXPORT and "No VAT" are both 0%), so the rate alone reloaded
  // the wrong one. Null = "No VAT", or a free amount, or an older line.
  upstream_vat_tax_code_id: z.string().guid().nullish(),
  // 14130: this line's client family for this file, when it differs from the
  // catalogue's. Null/absent = the catalogue's heading.
  client_heading: z.string().trim().max(120).nullish(),
});
// §2.2: margin_percent is gone from both schemas — costing has no margin
// (an old client still sending it is silently stripped, not errored).
// §3.3: remarks (legacy save.php:29) + validator_id (save.php:6 — the person
// the sheet is submitted TO; the service stamps validator_assigned_at).
const create = z.object({ dossier_id: z.string().guid(), currency: z.string().length(3).optional(), exchange_rate_to_xaf: numeric(z.number().positive().optional()), remarks: z.string().max(4000).optional().nullable(), validator_id: z.string().guid().optional().nullable(), lines: z.array(line).optional() });
const update = z.object({ currency: z.string().length(3).optional(), exchange_rate_to_xaf: numeric(z.number().positive().optional()), remarks: z.string().max(4000).optional().nullable(), validator_id: z.string().guid().optional().nullable(), lines: z.array(line).optional(), family_order: sharedQuotation.familyOrder.optional().nullable() });
// E2E-02 (owner, 17/12/2026): there is no validation step any more. Both
// SUBMIT_ verbs mean "submit for approval" and put the costing into its
// approval chain; SUBMIT_VALIDATION is kept so an older client or an AI tool
// that still sends it lands in the chain too.
// REJECT sends the costing back to its author, and says why (`reason`): the
// service asks for it, so a chain's own refusal is not asked twice.
const setStatus = z.object({ to: z.enum(["SUBMIT_VALIDATION", "SUBMIT_APPROVAL", "APPROVE", "REJECT"]), proof: signingProofSchema.optional(), reason: z.string().trim().max(2000).optional() });
// The unlock loop (10718). Kept OFF `setStatus` deliberately: `to` on that
// schema names an ordinary transition and is what the RBAC middleware keys on,
// whereas these three are refused by setStatus's LOCKED guard by design. A
// separate action keeps that guard intact instead of drilling through it.
// `reason` is required for the request and ignored for the two decisions — the
// service enforces that, so a reviewer reading one file sees the whole rule.
const unlock = z.object({
  action: z.enum(["REQUEST_UNLOCK", "UNLOCK", "DENY_UNLOCK"]),
  reason: z.string().min(1).max(2000).optional(),
});

/**
 * The registry filter (12766). Mirrors legacy's list.php:20-90 — a text search
 * across the reference / file / client, a status, and a date window — with the
 * period expressed as explicit bounds rather than legacy's named periods, so
 * "last quarter" is the caller's arithmetic and not a switch statement in SQL
 * that has to be extended every time somebody wants a new range.
 */
const listQuery = z.object({
  dossier_id: z.string().guid().optional(),
  status: z.enum([
    "DRAFT", "SUBMITTED_FOR_VALIDATION", "SUBMITTED_FOR_APPROVAL",
    "APPROVED_LOCKED", "UNLOCK_REQUESTED", "REJECTED",
    // Not a status of its own: a draft an approver sent back.
    "SENT_BACK",
  ]).optional(),
  currency: z.string().length(3).optional(),
  q: z.string().min(1).max(120).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
  offset: z.coerce.number().int().nonnegative().optional(),
}).passthrough();

/**
 * Suggest (12766). `tier` is nested — ADVANCED yields BASIC + ADVANCED — and
 * defaults to FULL so the picker can show every band and let a person untick,
 * which is what the tiers are FOR. Defaulting to BASIC would hide the long tail
 * behind a control most people never find.
 */
// The sheet a suggestion is priced INTO: its currency and its one rate to XAF.
// Omitted → prices come back in the rate card's own currency, unconverted.
const sheetCurrency = {
  currency: z.string().length(3).optional(),
  exchange_rate_to_xaf: z.coerce.number().positive().optional(),
};
// ENG-04: a sheet priced for a request before any file suggests from the
// request's service instead; one of the two is needed.
const suggestQuery = z.object({
  dossier_id: z.string().guid().optional(),
  quote_request_id: z.string().guid().optional(),
  tier: z.enum(["BASIC", "ADVANCED", "FULL"]).optional(),
  on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ...sheetCurrency,
}).refine((q) => q.dossier_id || q.quote_request_id, { message: "dossier_id or quote_request_id is required", path: ["dossier_id"] });
const fxQuery = z.object({
  currency: z.string().length(3),
  on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// One hand-picked line, priced (meeting 5). dossier_id is optional: a sheet
// drafted before it is linked to a file prices from the item's own rates.
const priceLineQuery = z.object({
  dictionary_item_id: z.string().guid(),
  dossier_id: z.string().guid().optional(),
  container_type_ref_id: z.string().guid().optional(),
  on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ...sheetCurrency,
});

/**
 * The budget ledger's one option (12771).
 *
 * `for_cash_request` leaves that request out of every total, which is the
 * difference between "how much was available to me" and "how much is left
 * now". A worksheet asks the first; the registry asks the second.
 */
const budgetQuery = z.object({
  for_cash_request: z.string().guid().optional(),
});

// 12774 — the costing gate for one operations file. Required, not optional:
// this endpoint answers "what is THIS file's budget doing", and without a file
// there is no question.
const gateQuery = z.object({
  dossier_id: z.string().guid(),
});

// AI-facing: costing_id in the payload → list_costings picker.
const aiUpdate = update.extend({ costing_id: z.string().guid() });
const aiSetStatus = setStatus.extend({ costing_id: z.string().guid() });
const aiUnlock = unlock.extend({ costing_id: z.string().guid() });
const schemas = { create, update, setStatus, unlock, listQuery, suggestQuery, priceLineQuery, fxQuery, budgetQuery, gateQuery, aiUpdate, aiSetStatus, aiUnlock };
const mw = (k) => (req, _res, next) => { const p = schemas[k].safeParse(req.body); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors)); req.body = p.data; return next(); };
/** Query-string variant: parses `req.query`, which Express makes read-only on
 *  some versions, so the parsed result is stashed rather than reassigned. */
const qw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validQuery = p.data;
  return next();
};
module.exports = {
  create: mw("create"), update: mw("update"), setStatus: mw("setStatus"), unlock: mw("unlock"),
  listQuery: qw("listQuery"), suggestQuery: qw("suggestQuery"), priceLineQuery: qw("priceLineQuery"), fxQuery: qw("fxQuery"), budgetQuery: qw("budgetQuery"),
  gateQuery: qw("gateQuery"),
  schemas,
};
