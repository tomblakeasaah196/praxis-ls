/**
 * Purge console request shapes (PRG-01 to PRG-04). Every body is `.strict()`:
 * on the routes that delete a tenant's data for good, a key nobody expected
 * stops the request rather than being ignored.
 */
"use strict";

const { z } = require("zod");
const { AppError } = require("../../../utils/errors");

const TYPE = z.enum(["dossier", "costing", "quotation", "invoice", "person"]);
const SLUG = z.string().trim().min(1).max(64).regex(/^[a-z0-9][a-z0-9-]*$/i);
/** `<type>:<uuid>` keys of children and related records the admin (un)ticked. */
const KEYS = z.array(z.string().regex(/^[a-z_]+:[0-9a-fA-F-]{36}$/)).max(500).default([]);
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const QUERY_SCHEMAS = {
  search: z.object({
    type: TYPE,
    q: z.string().trim().max(120).optional(),
    from: DAY.optional(),
    to: DAY.optional(),
  }),
  list: z.object({
    slug: SLUG.optional(),
    status: z.enum(["awaiting_ceo", "approved", "declined", "executed", "cancelled", "expired", "failed"]).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  }),
  log: z.object({
    slug: SLUG.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
  }),
};

/** Removing a person (PRG-03): per category, the colleague who takes it over, or nothing. */
const COLLEAGUE = z.string().uuid().nullable().optional();
const HANDOVER = z
  .object({ files: COLLEAGUE, tasks: COLLEAGUE, clients: COLLEAGUE, approvals: COLLEAGUE, mailbox: COLLEAGUE, documents: COLLEAGUE })
  .strict()
  .default({});

const selection = {
  type: TYPE,
  id: z.string().uuid(),
  exclude: KEYS,
  include: KEYS,
  handover: HANDOVER,
};

const BODY_SCHEMAS = {
  preview: z.object(selection).strict(),
  request: z.object({ slug: SLUG, ...selection, reason: z.string().trim().min(10).max(2000) }).strict(),
  empty: z.object({}).strict(),
  run: z
    .object({
      password: z.string().min(1).max(512),
      code: z.string().regex(/^\d{6}$/, "The code is six digits."),
      acknowledge_sent: z.boolean().optional(),
    })
    .strict(),
  // The CEO's answer on the public approval page.
  decide: z
    .object({
      decision: z.enum(["approve", "decline"]),
      name: z.string().trim().min(2).max(160),
      note: z.string().trim().max(2000).optional(),
    })
    .strict(),
  // Multipart: the file rides in req.file, these in the form fields.
  attach: z.object({ signed_by: z.string().trim().min(2).max(160) }).strict(),
};

const PARAMS = {
  slug: z.object({ slug: SLUG }),
  id: z.object({ id: z.string().uuid() }),
  file: z.object({ id: z.string().uuid(), docId: z.string().uuid() }),
  token: z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{20,100}$/) }),
};

function fail(next, message, err) {
  return next(new AppError("VALIDATION_ERROR", message, 422, err.flatten().fieldErrors));
}

const validateQuery = (key) => (req, _res, next) => {
  const parsed = QUERY_SCHEMAS[key].safeParse(req.query);
  if (!parsed.success) return fail(next, "Invalid query parameters", parsed.error);
  req.purgeQuery = parsed.data;
  return next();
};

const validateBody = (key) => (req, _res, next) => {
  const parsed = BODY_SCHEMAS[key].safeParse(req.body ?? {});
  if (!parsed.success) return fail(next, "Invalid request body", parsed.error);
  req.body = parsed.data;
  return next();
};

const validateParams = (key) => (req, _res, next) => {
  const parsed = PARAMS[key].safeParse(req.params);
  if (!parsed.success) return next(new AppError("VALIDATION_ERROR", "Invalid path", 422, parsed.error.flatten().fieldErrors));
  return next();
};

module.exports = { validateQuery, validateBody, validateParams, QUERY_SCHEMAS, BODY_SCHEMAS, PARAMS };
