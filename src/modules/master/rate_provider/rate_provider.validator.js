"use strict";
/** The rules are `@praxis/shared` carrier: the register's form and the file's window read the same ones. */
const { z } = require("zod");
const { carrier } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = {
  create: carrier.create,
  update: carrier.update,
  fromFile: carrier.fromFile,
  // AI-facing: the provider is in the URL for the HTTP routes, but a copilot call
  // has no URL — it passes one flat object, so the id must be IN the schema.
  aiUpdate: carrier.update.extend({ rate_provider_id: z.string().guid() }),
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  // The first problem in plain words (services audit ER-14: a carrier code of
  // 21 characters read "Invalid body"); every field's messages still ride along.
  if (!p.success) return next(new AppError("VALIDATION_ERROR", p.error.issues[0]?.message || "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { create: mw("create"), update: mw("update"), fromFile: mw("fromFile"), schemas };
