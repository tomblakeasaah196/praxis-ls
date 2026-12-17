// ai:none — org scopes (branches/departments) as an access boundary. Membership decides what the caller — and therefore the AI — may read.
// search:none — scopes are the company structure, drawn and edited on People & HR › Organisation.
"use strict";
const { makeController } = require("../../../shared/crud/resource");
// Departments follow the mode since 15460 (ORG-01): the env-selected schema,
// like employees. Membership and the approval tree stay LIVE (scope.routes.js).
module.exports = makeController(require("./scope.service"), "Scope");
