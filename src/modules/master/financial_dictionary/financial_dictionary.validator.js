"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const { dictionaryPosting, standardList } = require("@praxis/shared");

// A posting rule and the set of them are `@praxis/shared` dictionaryPosting:
// the form, this API, the AI write and the import refuse the same things
// (services audit FD-01, FD-02, FD-13). The rest of the line's shape below is
// still local (client/scripts/check-schemas.mjs ALLOW_LOCAL_SCHEMA says why).
const rule = dictionaryPosting.postingRule;

const tier = z.object({
  service_type_id: z.string().guid(),
  service_key: z.string().nullish(),
  tier: z.enum(["BASIC", "ADVANCED", "FULL"]).default("BASIC"),
  sort_order: z.number().int().optional(),
});

// `code` is minted server-side from the direction — never accepted from the client.
const lineShape = z.object({
  label_fr: z.string().min(1),
  label_en: z.string().nullish(),
  description: z.string().nullish(),
  category: z.enum(["disbursement", "service", "overhead", "asset", "other"]),
  direction: z.enum(["REVENUE", "EXPENSE", "DISBURSEMENT", "ASSET"]),
  subcategory: z.string().nullish(),
  unit_of_measure: z.string().nullish(),
  applicability_mode: z.enum(["SERVICE_SCOPED", "ANY_OPERATIONS", "NON_OPERATIONAL"]).optional(),
  is_disbursement: z.boolean().optional(),
  is_billable: z.boolean().optional(),
  default_price: z.number().nonnegative().nullish(),
  currency: z.string().length(3).optional(),
  // The family a client document prints this line under (14130). Validated
  // against the CLIENT_HEADING registry by the service.
  client_heading_ref_id: z.string().guid().nullish(),
  shipping_line: z.string().nullish(),
  // The company's own list (Operating Standards, PROVIDER_KIND), checked by
  // the service: a kind added there is savable here (services audit FD-03).
  provider_kind: z.string().trim().min(1).max(64).nullish(),
  proof_source: z.string().nullish(),
  requires_justification: z.boolean().optional(),
  receipt_requirement: z.enum(["ALWAYS_REQUIRED", "CONDITIONALLY_REQUIRED", "NOT_REQUIRED"]).optional(),
  disbursement_vat_transparent: z.boolean().optional(),
  // FORMULA = priced by the Extra Charges Simulation module (Demurrage,
  // Storage), not by a flat rate card. Defaults to FLAT server-side.
  pricing_mode: z.enum(["FLAT", "FORMULA"]).optional(),
  is_active: z.boolean().optional(),
  posting_rules: dictionaryPosting.postingRules,
  service_tiers: z.array(tier).optional(),
  // Where the posting came from when the AI suggested it (meeting 6, F3):
  // audit only — checked strictly against the shared package's
  // dictionaryPosting.provenance by the service, never stored on the line.
  posting_suggestion: z.record(z.string(), z.any()).nullish(),
});
// A billable line carries a Sale rule (D4). On an edit the service checks the
// stored half when only one of the two is sent.
const create = lineShape.superRefine(dictionaryPosting.refineBillableSale);

// The lists the forms pick from are `@praxis/shared` standardList: the Operating
// Standards page, the pickers that add a value and this API refuse the same things.
const refCreate = standardList.create;
const refUpdate = standardList.update;

/* ── PR2: spend window, rate supersede, bulk import ─────────────────────────── */

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");

// The spend window is a QUERY, so it is validated as one — and both bounds are
// optional because `normalisePeriod` owns the default (the trailing 12 months).
// A validator that required them would push that default into every caller.
// The finder's query string. `q` is required and bounded — an unbounded term
// would let a caller push an arbitrarily long string into three trigram
// comparisons per row.
const searchQuery = z.object({
  q: z.string().min(1).max(80),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  direction: z.enum(["REVENUE", "EXPENSE", "DISBURSEMENT", "ASSET"]).optional(),
  service_type_id: z.string().guid().optional(),
  include_inactive: z.enum(["true", "false"]).optional(),
  // "true" leaves out what no client is ever billed (an own cost, a deposit,
  // Billable off): the pickers on a quotation and an invoice.
  billed: z.enum(["true", "false"]).optional(),
  // "false" lists each fulfilment mode as its own row (the service-type
  // mapping); the default shows a service once with its siblings (F2).
  group: z.enum(["true", "false"]).optional(),
});

// The line guard's lookup: the lines on a document, comma-separated.
const siblingsQuery = z.object({
  ids: z
    .string()
    .min(1)
    .max(200 * 37)
    .refine((v) => v.split(",").every((id) => /^[0-9a-f-]{36}$/i.test(id.trim())), "ids must be comma-separated uuids"),
});

// "Lines to pair": link this line to another of the same service, or confirm
// it stands alone. Exactly one of the two.
const siblingLinkShape = z.object({
  link_to: z.string().guid().nullish(),
  stands_alone: z.boolean().optional(),
});
const oneOfLinkOrAlone = [
  (v) => (v.stands_alone === true) !== Boolean(v.link_to),
  { message: "Send either link_to or stands_alone: true" },
];
const siblingLink = siblingLinkShape.refine(...oneOfLinkOrAlone);
const aiSiblingLink = siblingLinkShape.extend({ dictionary_item_id: z.string().guid() }).refine(...oneOfLinkOrAlone);

const spendQuery = z.object({
  from: day.optional(),
  to: day.optional(),
  // One operations file only (meeting 5). Absent = every file.
  dossier_id: z.string().guid().optional(),
  include_documents: z.enum(["true", "false"]).optional(),
});

// One page of the documents behind a Spend tile — the Spend tab's own window
// and file filter, one lens (or every lens), a page.
const spendDocsQuery = spendQuery.omit({ include_documents: true }).extend({
  lens: z.enum(["estimated", "committed", "actual"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

// One page of a usage drill-in (the 360's tiles). 100 is the page ceiling —
// the dialog asks for 20; a larger page is for a caller that knows why.
const usageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
const USAGE_KINDS = ["costings", "cash_requests", "invoices", "purchase_orders", "rates"];

// A line's rate (supersede / apply to all carriers) is shared with the rate
// dialog — see financial_dictionary.rate.validator.js (meeting 6, F4).

// Uploads ride the same base64 data-URL convention as the document vault, so
// there is one upload shape in the product and no multipart middleware to add.
const importUpload = z.object({
  file: z.string().min(1),
  filename: z.string().optional(),
});

// A staging row on its way back for commit. `raw` is the ORIGINAL cell values,
// deliberately — commit re-validates from raw rather than trusting the client's
// normalised `data`, so a tampered or stale payload cannot bypass the rules.
const importRow = z.object({
  row: z.number().int().optional(),
  raw: z.record(z.string(), z.any()),
  data: z.record(z.string(), z.any()).optional(),
  reasons: z.array(z.string()).optional(),
  // The AI-suggested posting the person accepted in the preview (meeting 6,
  // F8). Re-checked against the tenant's accounts by the service.
  accept_posting: z
    .object({
      rules: z.array(rule).min(1).max(3),
      provenance: z.record(z.string(), z.any()).nullish(),
    })
    .nullish(),
});
const importCommit = z.object({ rows: z.array(importRow).min(1).max(2000) });
const importErrors = z.object({
  rows: z.array(z.object({ row: z.number().int().optional(), reasons: z.array(z.string()).default([]), raw: z.record(z.string(), z.any()) })).min(1).max(2000),
});

// An item's price is its standard expense rate (14120), set through the rate
// endpoints; an edit cannot carry one. Stripped rather than refused so an old
// form that still sends the field does not fail the whole save.
const update = lineShape.omit({ default_price: true }).partial().superRefine(dictionaryPosting.refineBillableSale);
// AI-facing: the item is in the URL for HTTP, in the payload for the copilot.
const aiUpdate = lineShape.omit({ default_price: true }).partial()
  .extend({ dictionary_item_id: z.string().guid() })
  .superRefine(dictionaryPosting.refineBillableSale);
const schemas = {
  create, update, aiUpdate, refCreate, refUpdate,
  searchQuery, spendQuery, spendDocsQuery, usageQuery, importUpload, importCommit, importErrors,
  siblingsQuery, siblingLink, aiSiblingLink,
};

/** Query-string validator — same shape as `mw`, but reads req.query. */
const qmw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.query = { ...req.query, ...p.data };
  return next();
};
/** `:kind` is one of the five tiles; anything else is a route that does not
 *  exist, so 404 rather than 422. Then the page, as a query. */
const usage = (req, res, next) => {
  if (!USAGE_KINDS.includes(req.params.kind)) {
    return next(new AppError("NOT_FOUND", "Unknown usage list", 404));
  }
  return qmw("usageQuery")(req, res, next);
};
// The posting rules' own messages are product copy (a person reads them on the
// form and in the AI's answer), so one of them is the refusal's message rather
// than "Invalid body". So are those of a list's value.
const RULE_COPY = new Set([
  ...Object.values(dictionaryPosting.RULE_MESSAGES).filter((m) => typeof m === "string"),
  "Enter the French name.", "Type a code.", "A code has at most 64 characters.",
]);
const ruleMessage = (error) => {
  const hit = error.issues.find((i) => i.code === "custom" || RULE_COPY.has(i.message));
  return hit ? hit.message : null;
};
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", ruleMessage(p.error) || "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};
module.exports = {
  create: mw("create"), update: mw("update"), refCreate: mw("refCreate"), refUpdate: mw("refUpdate"),
  searchQuery: qmw("searchQuery"),
  siblingsQuery: qmw("siblingsQuery"),
  siblingLink: mw("siblingLink"),
  spendQuery: qmw("spendQuery"),
  spendDocsQuery: qmw("spendDocsQuery"),
  usageQuery: usage,
  importUpload: mw("importUpload"),
  importCommit: mw("importCommit"),
  importErrors: mw("importErrors"),
  schemas,
};
