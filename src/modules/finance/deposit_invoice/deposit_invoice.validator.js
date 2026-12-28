"use strict";
const { depositInvoice: shared } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = { issue: shared.issue, cancel: shared.cancel, covers: shared.covers, list: shared.list, aiCancel: shared.aiCancel };
const mw = (k, from = "body") => (req, _res, next) => {
  const p = schemas[k].safeParse(req[from] || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", from === "query" ? "Invalid query" : "Invalid body", 422, p.error.flatten().fieldErrors));
  req[from] = p.data;
  return next();
};
module.exports = { issue: mw("issue"), cancel: mw("cancel"), covers: mw("covers", "query"), list: mw("list", "query"), schemas };
