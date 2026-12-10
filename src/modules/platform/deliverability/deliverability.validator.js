/**
 * Email Deliverability request shapes. A slug is a database name and a domain
 * is a hostname; anything else in the path is a typo or a probe.
 */
"use strict";

const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const slug = z.string().regex(/^[a-z0-9][a-z0-9_-]{1,62}$/, "invalid tenant slug");
const domain = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/, "invalid domain");

const QUERY_SCHEMAS = {
  history: z.object({ limit: z.coerce.number().int().min(1).max(200).optional() }),
};

const PARAM_SCHEMAS = {
  slug: z.object({ slug }),
  domain: z.object({ slug, domain }),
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

const validateParams = (key) => (req, _res, next) => {
  const parsed = PARAM_SCHEMAS[key].safeParse(req.params);
  if (!parsed.success) return fail(next, "Invalid path parameters", parsed.error);
  return next();
};

module.exports = { validateQuery, validateParams, QUERY_SCHEMAS, PARAM_SCHEMAS };
