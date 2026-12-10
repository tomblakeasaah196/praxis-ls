"use strict";

const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

/*
 * A mark upload is multipart: the image on `file`, and these text fields
 * beside it. `proof` arrives as a JSON string (multipart has no objects) and
 * is parsed and verified by signing-proof.fromRequest. No field names a user:
 * the person is always the session's.
 */
const proofField = z.union([z.string().min(2).max(20_000), z.record(z.unknown())]);

const setMark = z.object({
  source: z.enum(["DRAWN", "UPLOADED"]).optional(),
  proof: proofField,
  // The legacy base64 transport readUpload also accepts.
  data_url: z.string().max(8_000_000).optional(),
  original_name: z.string().max(200).optional(),
}).strict();

const removeMark = z.object({ proof: proofField }).strict();

const setSeal = z.object({
  proof: proofField,
  data_url: z.string().max(8_000_000).optional(),
  original_name: z.string().max(200).optional(),
}).strict();

// The preview carries only the picture (multipart, or a data URL), never a proof.
const previewSeal = z.object({
  data_url: z.string().max(8_000_000).optional(),
  original_name: z.string().max(200).optional(),
}).strict();

const setHolders = z.object({ user_ids: z.array(z.string().uuid()).max(500) }).strict();

const disown = z.object({}).strict();

const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
  lang: z.enum(["fr", "en"]).optional(),
});

const applyQuery = z.object({ doc_type: z.string().min(1).max(64).optional() });

const schemas = { setMark, removeMark, setSeal, previewSeal, setHolders, disown, historyQuery, applyQuery };

const body = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) {
    const unknown = p.error.issues.find((i) => i.code === "unrecognized_keys");
    if (unknown) {
      return next(new AppError(
        "SIGNER_IDENTITY_NOT_ACCEPTED",
        `Unexpected field(s): ${(unknown.keys || []).join(", ")}. Only you can change your own signature.`,
        422,
        { unexpected: unknown.keys || [] },
      ));
    }
    return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  }
  req.body = p.data;
  return next();
};

const query = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validatedQuery = p.data;
  return next();
};

module.exports = {
  setMark: body("setMark"),
  removeMark: body("removeMark"),
  setSeal: body("setSeal"),
  previewSeal: body("previewSeal"),
  setHolders: body("setHolders"),
  disown: body("disown"),
  historyQuery: query("historyQuery"),
  applyQuery: query("applyQuery"),
  schemas,
};
