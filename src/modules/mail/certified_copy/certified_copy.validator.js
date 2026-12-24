/** Certified copies: the shared schemas, as route middleware. */
"use strict";

const { mailCopy } = require("@praxis/shared");
const { body } = require("../../../shared/http/validate");

module.exports = { issue: body(mailCopy.issue), withdraw: body(mailCopy.withdraw) };
