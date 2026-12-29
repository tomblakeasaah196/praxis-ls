"use strict";
/** The shapes are @praxis/shared's `paperBoxes`, so the screen, the route and the AI refuse the same things. */
const { paperBoxes } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = { put: paperBoxes.put, aiPut: paperBoxes.aiPut };

const put = (req, _res, next) => {
  const p = schemas.put.safeParse(req.body);
  if (!p.success) return next(new AppError("VALIDATION_ERROR", p.error.issues[0].message, 422, p.error.flatten().fieldErrors));
  req.body = p.data;
  return next();
};

module.exports = { put, schemas };
