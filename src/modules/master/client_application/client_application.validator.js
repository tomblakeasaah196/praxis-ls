/**
 * The staff side of the Account Opening Form (15620): an adapter over
 * `@praxis/shared` clientApplication, so the settings screen refuses exactly
 * what the API refuses.
 */
"use strict";
const { clientApplication: shared } = require("@praxis/shared");
const { body, query } = require("../../../shared/http/validate");

module.exports = {
  formSettings: body(shared.formSettings),
  publishForm: body(shared.publishForm),
  returnForCorrections: body(shared.returnForCorrections),
  listQuery: query(shared.listQuery),
};
