"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");
const create = z.object({
  code: z.string().min(1),
  parent_code: z.string().optional(),
  label_fr: z.string().min(1),
  label_en: z.string().optional(),
  class: z.number().int().min(1).max(9),
  normal_balance: z.enum(["D", "C"]),
  is_postable: z.boolean().optional(),
  requires_analytic: z.boolean().optional(),
  entity_id: z.string().guid().optional(),
});
/**
 * An edit may CLEAR the English label and the parent by sending `null` (an
 * absent key is "leave it alone", so an emptied box used to come back). A blank
 * is read as the same clear: `""` is not a parent account, and writing it
 * would hit the parent_code foreign key.
 */
const clearable = z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? null : v), z.string().trim().nullable().optional());
const update = z.object({
  label_fr: z.string().min(1).optional(),
  label_en: clearable,
  normal_balance: z.enum(["D", "C"]).optional(),
  is_postable: z.boolean().optional(),
  requires_analytic: z.boolean().optional(),
  is_active: z.boolean().optional(),
  parent_code: clearable,
});
// AI-facing: this module is keyed by `code`, not a uuid — so the AI supplies the
// account code (no list-read picker; it's a free-text account code).
const aiUpdate = update.extend({ code: z.string().min(1) });
const schemas = { create, update, aiUpdate };
const mw = (k) => (req, _res, next) => { const p = schemas[k].safeParse(req.body); if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors)); req.body = p.data; return next(); };
module.exports = { create: mw("create"), update: mw("update"), schemas };
