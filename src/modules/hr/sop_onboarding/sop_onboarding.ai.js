/** AI action manifest (AI_READINESS Rule 1) for SOP documents. */
"use strict";

const service = require("./sop_onboarding.service");
const validator = require("./sop_onboarding.validator");

module.exports = {
  entity: "sop_onboarding",
  module_key: "MOD-16",
  screens: ["training"],

  reads: [
    { key: "list_sops", service: service.list, permission: { module: "MOD-16", action: "view" }, describe: "List standard operating procedure documents." },
    { key: "get_sop", service: service.get, permission: { module: "MOD-16", action: "view" }, describe: "Get one SOP document by id." },
  ],

  writes: [
    {
      key: "create_sop",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-16", action: "create" },
      confirm: true,
      describe: "Register an SOP document (title, category, version).",
    },
    {
      key: "update_sop",
      service: (c, p, actor) => (({ sop_document_id, ...patch }) => service.update(c, { id: sop_document_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-16", action: "edit" },
      confirm: true,
      describe: "Update an SOP document (version bump, activation).",
    },
  ],
};
