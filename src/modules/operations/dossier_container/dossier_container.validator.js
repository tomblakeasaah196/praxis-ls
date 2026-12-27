"use strict";
const { fileContainers } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

/** The rules are the shared schema's: the Containers window refuses the same. */
const schemas = { replace: fileContainers.replace, addNumber: fileContainers.addNumber };
const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", "Invalid body", 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { replace: mw("replace"), addNumber: mw("addNumber"), schemas };
