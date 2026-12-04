/**
 * The lean access writes (4 Dec 2026): an ADAPTER over `@praxis/shared`
 * access, declaring nothing of its own, so the role screen and the API agree
 * on what a level write is. Beside permission.validator.js rather than in it
 * because that file still owns the single-cell `grant` shape locally, and a
 * validator that imports the shared package is read as fully migrated.
 */
"use strict";
const { access } = require("@praxis/shared");
const validate = require("../../../shared/http/validate");

const schemas = { level: access.roleLevel, copy: access.copyRole };

module.exports = {
  level: validate.body(schemas.level),
  copy: validate.body(schemas.copy),
  schemas,
};
