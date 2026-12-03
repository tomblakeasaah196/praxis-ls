/**
 * Monitoring request shapes. A window is one of four names, and a target is
 * bounded: a 0% disk alert or a 100,000 ms response target is a typo, and a
 * typo here silences an alert.
 */
"use strict";

const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const pct = z.coerce.number().min(1).max(100);

const QUERY_SCHEMAS = {
  performance: z.object({
    window: z.enum(["hour", "day", "week", "month"]).optional(),
  }),
};

const BODY_SCHEMAS = {
  targets: z
    .object({
      availability_pct: z.coerce.number().min(90).max(100).optional(),
      response_p95_ms: z.coerce.number().int().min(50).max(30_000).optional(),
      error_pct: z.coerce.number().min(0).max(50).optional(),
      disk_warn_pct: pct.optional(),
      disk_down_pct: pct.optional(),
      memory_warn_pct: pct.optional(),
      memory_down_pct: pct.optional(),
      cpu_warn_pct: pct.optional(),
      cpu_down_pct: pct.optional(),
    })
    .strict(),
  testAlert: z.object({}).strict(),
};

function fail(next, message, err) {
  return next(new AppError("VALIDATION_ERROR", message, 422, err.flatten().fieldErrors));
}

const validateQuery = (key) => (req, _res, next) => {
  const parsed = QUERY_SCHEMAS[key].safeParse(req.query);
  if (!parsed.success) return fail(next, "Invalid query parameters", parsed.error);
  Object.assign(req.query, parsed.data);
  return next();
};

const validateBody = (key) => (req, _res, next) => {
  const parsed = BODY_SCHEMAS[key].safeParse(req.body ?? {});
  if (!parsed.success) return fail(next, "Invalid request body", parsed.error);
  req.body = parsed.data;
  return next();
};

module.exports = { validateQuery, validateBody, QUERY_SCHEMAS, BODY_SCHEMAS };
