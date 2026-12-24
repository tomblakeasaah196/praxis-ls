"use strict";
/**
 * The shapes are @praxis/shared's `numbering`, so the screen, this route, the
 * general settings API and the AI refuse the same things (DN-07). A refusal
 * names the field (DN-16): "Invalid body" told nobody what to fix.
 */
const { numbering } = require("@praxis/shared");
const { AppError } = require("../../../utils/errors");

const schemas = { put: numbering.put, aiPut: numbering.aiPut, start: numbering.start, renumber: numbering.renumber };

/** Field errors keyed by the field the screen draws (`code`, not `scheme.code`). */
function fieldErrors(error) {
  const out = {};
  for (const issue of error.issues) {
    const path = issue.path.filter((p) => p !== "scheme");
    const key = path.length ? String(path[0]) : "_";
    (out[key] = out[key] || []).push(issue.message);
  }
  return out;
}

const mw = (k) => (req, _res, next) => {
  const p = schemas[k].safeParse(req.body);
  if (!p.success) {
    const fields = fieldErrors(p.error);
    const first = Object.values(fields)[0];
    return next(new AppError("VALIDATION_ERROR", (first && first[0]) || "Check the highlighted fields.", 422, fields));
  }
  req.body = p.data;
  return next();
};

module.exports = { put: mw("put"), start: mw("start"), renumber: mw("renumber"), schemas, fieldErrors };
