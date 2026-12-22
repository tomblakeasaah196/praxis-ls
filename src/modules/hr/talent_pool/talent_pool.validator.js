"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const create = z.object({
  applicant_id: z.string().guid().optional(),
  full_name: z.string().trim().min(1).max(200),
  email: z.string().trim().email().max(200).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  job_title: z.string().trim().max(200).nullable().optional(),
  skills: z.string().max(2000).nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
});
const update = create.partial();
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ talent_pool_id: z.string().guid() });
const schemas = { create, update, aiUpdate };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { create: mw("create"), update: mw("update"), schemas };
