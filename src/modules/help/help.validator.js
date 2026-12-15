/**
 * The Help Center's requests, validated by the shared definitions the client
 * checks before it sends (packages/shared/schemas/help.js).
 */
"use strict";
const { help: shared } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");

/** A shared schema as middleware over one part of the request. */
const check = (schema, from, into, message) => (req, _res, next) => {
  const p = schema.safeParse(req[from] || {});
  if (!p.success) return next(new AppError("VALIDATION_ERROR", message, 422, p.error.flatten().fieldErrors));
  req[into] = p.data;
  return next();
};

module.exports = {
  contents: check(shared.contentsQuery, "query", "helpQuery", "Invalid help address"),
  chapter: check(shared.chapterParams, "params", "helpParams", "Invalid help address"),
  chapterQuery: check(shared.chapterQuery, "query", "helpQuery", "Invalid help address"),
  image: check(shared.imageParams, "params", "helpParams", "Invalid help picture"),
  forScreen: check(shared.forScreenQuery, "query", "helpQuery", "Invalid screen"),
  search: check(shared.searchBody, "body", "helpSearch", "Invalid help search"),
  answer: check(shared.answerBody, "body", "helpAnswer", "Invalid help question"),
};
