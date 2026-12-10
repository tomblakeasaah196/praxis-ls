"use strict";
const { z } = require("zod");
const { passthrough } = require("../../../shared/http/validate");
const { AppError } = require("../../../utils/errors");
const { AREA_KEYS } = require("./document_vault.library");

/**
 * Tags arrive as a list (JSON) or as one comma-separated field (multipart,
 * where every part is a string). Either way: trimmed, unique, at most 20.
 */
const tagList = z
  .union([z.array(z.string().max(40)).max(20), z.string().max(800)])
  .transform((v) => [...new Set((Array.isArray(v) ? v : v.split(",")).map((t) => t.trim()).filter(Boolean))].slice(0, 20));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "A date is YYYY-MM-DD");

const schemas = {
  create: z.object({
    // Optional because this route now takes multipart too, where the bytes
    // arrive as a file part rather than as a body field. Exactly one of the two
    // must be present, and the service is what enforces that (it is the only
    // layer that can see both req.file and req.body).
    data_url: z.string().min(1).optional().nullable(),
    doc_type: z.string().max(64).optional().nullable(),
    entity_ref: z.string().max(200).optional().nullable(),
    file_context: z.enum(["OPS", "OVH"]).optional().nullable(),
    folder_ref: z.string().max(200).optional().nullable(),
    dossier_id: z.string().guid().optional().nullable(),
    // 0669 — the typed filing an operations upload carries. The reference is
    // what reports group by; `doc_type` (text) is derived from it server-side so
    // the two cannot disagree.
    doc_type_ref_id: z.string().guid().optional().nullable(),
    client_id: z.string().guid().optional().nullable(),
    // What the person called the file. `storage_path` is a random key, so
    // without this the vault cannot answer "where is the one I uploaded".
    original_name: z.string().max(255).optional().nullable(),
    // 14980 — a file filed on the library itself, belonging to no record:
    // what it is, which part of the business reads it, words to find it by,
    // when it stops being valid, and the file it is a new version of.
    title: z.string().trim().max(200).optional().nullable(),
    area: z.enum(AREA_KEYS).optional().nullable(),
    tags: tagList.optional().nullable(),
    expires_on: isoDate.optional().nullable(),
    replaces_doc_id: z.string().guid().optional().nullable(),
  }),
  // AI-facing: the document is in the URL for the HTTP routes, but a copilot
  // call has no URL — it passes one flat object, so the id must be IN the schema.
  // Remove from the Library (10/12/2026): one or several, at most 100 at once.
  remove: z.object({ ids: z.array(z.string().guid()).min(1).max(100) }),
  aiRemove: z.object({ document_vault_id: z.string().guid() }),
};
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body ?? {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data; return next();
};
module.exports = { ...passthrough, create: mw("create"), remove: mw("remove"), schemas };
