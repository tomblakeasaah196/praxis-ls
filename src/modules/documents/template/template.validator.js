"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const setConfig = z.object({
  entity_id: z.string().guid().nullish(),
  config: z.record(z.string(), z.any()).optional(),
});
/**
 * The language ONE render comes out in, chosen by the operator at print time.
 *
 * An enum, not a free string: it lands in `cfg.language`, which themes the
 * whole stylesheet, and the two supported document languages are the two the
 * templates carry copy for. Optional — omitted means "use what the tenant
 * configured for this doc type".
 */
const docLanguage = z.enum(["fr", "en"]).nullish();

const preview = z.object({
  entity_id: z.string().guid().nullish(),
  record_id: z.string().guid().nullish(),
  config: z.record(z.string(), z.any()).optional(),
  language: docLanguage,
  // The Studio's pages on screen: the tenant's own watermark shows there, where
  // a file made from a sample is marked SAMPLE.
  on_screen: z.boolean().optional(),
});
const sendDoc = z.object({
  to: z.string().email(),
  subject: z.string().optional(),
  entity_id: z.string().guid().nullish(),
  language: docLanguage,
});
/* Opening the composer. The record is the URL's `:id`, so the body carries only
   the two things the operator chose: which entity issues it, and the language
   the sheet and its covering email both come out in. */
const composePrefill = z.object({
  entity_id: z.string().guid().nullish(),
  language: docLanguage,
});
// AI-facing: the doc type is in the URL for the HTTP routes, but a copilot call
// has no URL — it passes one flat object, so it must be IN the schema.
const docType = z.string().min(1).max(64);
const aiGetConfig = z.object({ doc_type: docType, entity_id: z.string().guid().nullish() });
const aiSetConfig = setConfig.extend({ doc_type: docType });

/* The View page: the record is the URL's `:id`, the language the one the
   reader picked (none means the document's own). Query, not body: both reads
   are GETs, so a link to the page and its file stay plain URLs. */
const viewParams = z.object({ id: z.string().guid() }).passthrough();
const viewQuery = z.object({ language: docLanguage });

const schemas = { setConfig, preview, sendDoc, composePrefill, aiGetConfig, aiSetConfig, viewParams, viewQuery };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** The View page's two reads: a record id in the path, a language in the query. */
const view = (req, _res, next) => {
  const params = schemas.viewParams.safeParse(req.params);
  if (!params.success) return next(new AppError("VALIDATION_ERROR", "Invalid document id", 422, params.error.flatten().fieldErrors));
  const query = schemas.viewQuery.safeParse(req.query || {});
  if (!query.success) return next(new AppError("VALIDATION_ERROR", "Invalid language", 422, query.error.flatten().fieldErrors));
  req.viewQuery = query.data;
  return next();
};

module.exports = {
  setConfig: mw("setConfig"), preview: mw("preview"), sendDoc: mw("sendDoc"),
  composePrefill: mw("composePrefill"), view, schemas,
};
