"use strict";
const { z } = require("zod");
const { quotation: shared } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");
const { WINDOWS, DEFAULT_WINDOW, STATUSES } = require("./quotation.margins");
const line = z.object({ dictionary_item_id: z.string().guid().optional().nullable(), label: z.string().optional(), qty: z.number().positive().optional(), unit_price: z.number().nonnegative().optional(), unit_cost: z.number().nonnegative().nullish(), supplier_vat_amount: z.number().nonnegative().nullish(), is_disbursement: z.boolean().optional(), tax_code_id: z.string().guid().optional().nullable(), vat_reason: z.string().trim().max(500).nullish(), container_type_ref_id: z.string().guid().nullish(), client_heading: z.string().trim().max(120).nullish() });
const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
// Meeting 6, PR 4: the request a quotation answers, and the order its families
// print in — `familyOrder` is the shared definition the staff screens use too.
// Lean revamp PR 4: the one document's fields (lead_id, title, language, the
// Full/Extract switch, the template) and its sections, all from @praxis/shared.
// `opportunity_id` is still accepted, to find the request an old opportunity
// became; it is never stored (quotation.service PATCHABLE).
const linkage = { quote_request_id: z.string().guid().optional().nullable(), family_order: shared.familyOrder.optional().nullable(), ...shared.documentFields, sections: shared.sections.optional() };
const header = { client_id: z.string().guid().optional().nullable(), dossier_id: z.string().guid().optional().nullable(), costing_id: z.string().guid().optional().nullable(), opportunity_id: z.string().guid().optional().nullable(), currency: z.string().length(3).optional(), quote_model: z.enum(["HT_ON_TOP", "TTC"]).optional(), margin_percent: z.number().optional().nullable(), valid_until: d.optional().nullable(), lines: z.array(line).optional(), ...linkage };
const schemas = {
  create: z.object({ entity_id: z.string().guid().optional().nullable(), ...header }),
  update: z.object({ entity_id: z.string().guid().optional().nullable(), ...header }),
  // What the worksheet saves, before it is saved: its lines and how its families print.
  unsavedPreview: z.object({ lines: z.array(line), family_order: linkage.family_order, family_billing: shared.documentFields.family_billing, family_prices: shared.documentFields.family_prices, family_units: shared.documentFields.family_units, language: z.enum(shared.LANGUAGES).default("EN") }).strict(),
  transition: z.object({ to: z.enum(["SENT", "REJECTED", "EXPIRED"]), entity_id: z.string().guid().optional().nullable() }),
  // Record Acceptance (lean revamp §3.4): optionally who at the client said yes.
  accept: shared.recordAcceptance,
  // Its proof, when that is a file: which of the two it is rides with it.
  acceptanceFile: z.object({ how: z.enum(["SIGNED_COPY", "PURCHASE_ORDER"]) }),
  // The deposit its pro forma asks for (BIL-01).
  askDeposit: shared.askDeposit,
  aiAskDeposit: shared.aiAskDeposit,
  // ACCEPTED → invoice draft takes nothing from the body: the lines are the
  // quotation's own. Strict, so a stray key is refused rather than ignored.
  convert: z.object({}).strict(),
  // "Create quotation" on a costing (G1) — the shared definition.
  fromCosting: shared.fromCosting,
  send: shared.send,
  decline: shared.decline,
  share: shared.share,
  revise: shared.revise,
  revoke: z.object({}).strict(),
  draftSections: shared.draftSections,
  template: shared.template,
  templatePatch: shared.templatePatch,
  // AI-facing: quotation_id in the payload (REST uses the URL). Maps to a
  // list_quotations picker in the copilot form.
  aiTransition: z.object({ quotation_id: z.string().guid(), to: z.enum(["SENT", "REJECTED", "EXPIRED"]), entity_id: z.string().guid().optional().nullable() }),
  aiAccept: shared.aiRecordAcceptance,
  aiConvert: z.object({ quotation_id: z.string().guid() }),
  // The assistant writes to one address from the company's own: it chooses neither a mailbox nor a conversation.
  aiSend: shared.send.omit({ bcc: true, from_connection_id: true, conversation_id: true }).extend({ quotation_id: z.string().guid() }),
  aiRevise: z.object({ quotation_id: z.string().guid() }),
  aiDecline: shared.decline.extend({ quotation_id: z.string().guid() }),
  aiDraftSections: shared.draftSections.extend({ quotation_id: z.string().guid() }),
  aiUpdateText: z.object({ quotation_id: z.string().guid(), notes: shared.documentFields.notes, terms: shared.documentFields.terms, payment_terms_days: shared.documentFields.payment_terms_days, family_billing: shared.documentFields.family_billing, language: z.enum(shared.LANGUAGES).optional(), title: z.string().trim().max(200).nullable().optional() }).strict(),
  // AI-facing: the costing in the payload (REST uses the URL).
  aiFromCosting: shared.fromCosting.extend({ costing_id: z.string().guid() }),
  aiFromCostingPreview: z.object({ costing_id: z.string().guid() }),
  costingParam: z.object({ costingId: z.string().guid() }),
  // Quotation Settings (owner, 17/12/2026): the standard terms, English and French.
  settings: shared.termsSettings,
  // Withdraw takes nothing from the body; sending for approval takes the reason
  // a quotation at or below cost needs, whether it needs it is the service's to say.
  approval: z.object({}).strict(),
  submitForApproval: shared.submitForApproval,
  aiApproval: z.object({ quotation_id: z.string().guid() }),
  aiSubmitForApproval: shared.submitForApproval.extend({ quotation_id: z.string().guid() }),
  proFormasQuery: shared.proFormasQuery,
  marginsQuery: z.object({
    months: z.coerce.number().int().refine((n) => WINDOWS.includes(n), `one of ${WINDOWS.join(", ")}`).default(DEFAULT_WINDOW),
    status: z.enum(STATUSES).optional(),
    currency: z.string().trim().toUpperCase().length(3).optional(),
  }).strict(),
  refusalsQuery: z.object({
    months: z.coerce.number().int().refine((n) => WINDOWS.includes(n), `one of ${WINDOWS.join(", ")}`).default(DEFAULT_WINDOW),
  }).strict(),
  render: z.object({ output: z.enum(shared.OUTPUTS).optional(), language: z.enum(["EN", "FR"]).optional() }),
};
const mw = (k) => (req, _res, next) => { const p = schemas[k].safeParse(req.body); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors)); req.body = p.data; return next(); };
const costingParam = (req, _res, next) => { const p = schemas.costingParam.safeParse(req.params); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid costing id", 422, p.error.flatten().fieldErrors)); return next(); };
/** The search and the page of Billing, Pro Formas. */
const proFormasQuery = (req, _res, next) => {
  const p = schemas.proFormasQuery.safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};
/** ?months=3|6|12|24&status=&currency= on Margins. */
const marginsQuery = (req, _res, next) => {
  const p = schemas.marginsQuery.safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid period, status or currency", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};
/** The months the refusals are counted over. */
const refusalsQuery = (req, _res, next) => {
  const p = schemas.refusalsQuery.safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};
/** ?output=FULL|EXTRACT&language=EN|FR on the preview and the PDF. */
const renderQuery = (req, _res, next) => {
  const q = { output: req.query.output ? String(req.query.output).toUpperCase() : undefined, language: req.query.language ? String(req.query.language).toUpperCase().slice(0, 2) : undefined };
  const p = schemas.render.safeParse(q);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid output or language", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};
module.exports = {
  create: mw("create"), update: mw("update"), unsavedPreview: mw("unsavedPreview"), transition: mw("transition"), accept: mw("accept"), acceptanceFile: mw("acceptanceFile"), askDeposit: mw("askDeposit"), convert: mw("convert"), fromCosting: mw("fromCosting"),
  send: mw("send"), decline: mw("decline"), share: mw("share"), revise: mw("revise"), revoke: mw("revoke"), draftSections: mw("draftSections"),
  template: mw("template"), templatePatch: mw("templatePatch"), settings: mw("settings"), approval: mw("approval"), submitForApproval: mw("submitForApproval"), costingParam, renderQuery, marginsQuery, refusalsQuery, proFormasQuery, schemas,
};
