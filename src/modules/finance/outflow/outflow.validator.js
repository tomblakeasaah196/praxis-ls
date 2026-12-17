"use strict";
/**
 * Outflows (MOD-77): the API's adapter onto the shared shapes.
 *
 * Every rule lives in `@praxis/shared` schemas/outflow.js, which the Outflows
 * screen validates with too. This file only turns a parse failure into the 422
 * the rest of the API answers with.
 */
const { outflow } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = {
  reclassify: outflow.reclassify,
  listQuery: outflow.listQuery,
  aiList: outflow.aiList,
};

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

/** The report's filter, parsed into `req.validQuery` (Express may make `req.query` read-only). */
const qw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.query);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid query", 422, p.error.flatten().fieldErrors));
  req.validQuery = p.data;
  return next();
};

module.exports = { reclassify: mw("reclassify"), listQuery: qw("listQuery"), schemas };
