/**
 * One person's access (4 Dec 2026): an ADAPTER over `@praxis/shared` access,
 * declaring nothing of its own. Beside app_user.validator.js, which still owns
 * its sign-in shapes locally, because a validator that imports the shared
 * package is read as fully migrated.
 */
"use strict";
const { access } = require("@praxis/shared");
const validate = require("../../../shared/http/validate");

const schemas = { extras: access.personLevel, copy: access.copyPerson };

module.exports = {
  extras: validate.body(schemas.extras),
  copy: validate.body(schemas.copy),
  schemas,
};
