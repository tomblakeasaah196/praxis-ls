/** AI action manifest (AI_READINESS Rule 1) for the talent pool. */
"use strict";

const service = require("./talent_pool.service");
const validator = require("./talent_pool.validator");

module.exports = {
  entity: "talent_pool",
  module_key: "MOD-19",
  screens: ["recruitment"],

  reads: [
    { key: "list_talent", service: service.list, permission: { module: "MOD-19", action: "view" }, describe: "List talent-pool candidates." },
    { key: "get_talent", service: service.get, permission: { module: "MOD-19", action: "view" }, describe: "Get one talent-pool entry by id." },
  ],

  writes: [
    {
      key: "create_talent",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-19", action: "create" },
      confirm: true,
      describe: "Add a candidate to the talent pool.",
    },
    {
      key: "update_talent",
      service: (c, p, actor) => (({ talent_pool_id, ...patch }) => service.update(c, { id: talent_pool_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-19", action: "edit" },
      confirm: true,
      describe: "Update a talent-pool entry (name, email, phone, job title, skills, notes).",
    },
  ],
};
