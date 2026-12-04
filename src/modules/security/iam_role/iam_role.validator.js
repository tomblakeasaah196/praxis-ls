/**
 * Roles (MOD-67): an ADAPTER over `@praxis/shared` access, declaring nothing
 * of its own. Was the passthrough, which is how `PATCH /roles/:id` could write
 * a role's `code` (the CEO bypass) on an `edit` grant. Strict both ways now:
 * no `code` on create (it is made from the name) and none on update (it never
 * changes), so a client sending one hears about it instead of being ignored.
 */
"use strict";
const { access } = require("@praxis/shared");
const validate = require("../../../shared/http/validate");

const schemas = { create: access.roleCreate, update: access.roleUpdate };

module.exports = {
  create: validate.body(schemas.create),
  update: validate.body(schemas.update),
  schemas,
};
