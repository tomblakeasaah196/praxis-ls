"use strict";
/**
 * Loans (MOD-53): the API's adapter onto the shared shapes.
 *
 * Every rule lives in `@praxis/shared` schemas/financing.js, which the
 * Financing screens validate with too. This file only turns a parse failure
 * into the 422 the rest of the API answers with.
 */
const { financing } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = {
  create: financing.create,
  details: financing.details,
  reason: financing.reason,
  receive: financing.receive,
  close: financing.close,
  table: financing.table,
  files: financing.files,
  reminders: financing.reminders,
  partyUpdate: financing.partyUpdate,
  listQuery: financing.listQuery,
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** The list's filter, parsed into `req.validQuery` (Express may make `req.query` read-only). */
const qw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validQuery = p.data;
  return next();
};

module.exports = {
  create: mw("create"), details: mw("details"), reason: mw("reason"), receive: mw("receive"), close: mw("close"),
  table: mw("table"), files: mw("files"), reminders: mw("reminders"), partyUpdate: mw("partyUpdate"),
  listQuery: qw("listQuery"), schemas,
};
