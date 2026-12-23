"use strict";
const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const create = z.object({
  role_title: z.string().min(1),
  incumbent_id: z.string().guid().optional(),
  successor_id: z.string().guid().optional(),
  readiness: z.string().optional(),
  notes: z.string().optional(),
});
// An edit can empty a box: no successor yet, no note any more.
const update = z.object({
  role_title: z.string().min(1).optional(),
  incumbent_id: z.string().guid().nullable().optional(),
  successor_id: z.string().guid().nullable().optional(),
  readiness: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
});
// AI-facing: the record id travels IN the payload — the copilot has no route param.
const aiUpdate = update.extend({ succession_plan_id: z.string().guid() });
const schemas = { create, update, aiUpdate };

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { create: mw("create"), update: mw("update"), schemas };
