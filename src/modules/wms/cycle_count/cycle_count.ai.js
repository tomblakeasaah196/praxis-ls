/** AI action manifest (AI_READINESS Rule 1) for cycle counts. */
"use strict";

const service = require("./cycle_count.service");
const validator = require("./cycle_count.validator");

module.exports = {
  entity: "cycle_count",
  module_key: "MOD-38",
  screens: ["cycle-counts"],

  reads: [
    { key: "list_cycle_counts", service: service.list, permission: { module: "MOD-38", action: "view" }, describe: "List cycle counts." },
    { key: "get_cycle_count", service: service.get, permission: { module: "MOD-38", action: "view" }, describe: "Get one cycle count by id." },
  ],

  writes: [
    {
      key: "create_cycle_count",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-38", action: "create" },
      confirm: true,
      describe: "Record a cycle count for a location with any discrepancies. Its paper then waits for its approver, and prints as not approved until they answer.",
    },
    {
      key: "update_cycle_count",
      service: (c, p, actor) => (({ cycle_count_id, ...patch }) => service.update(c, { id: cycle_count_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-38", action: "edit" },
      confirm: true,
      describe: "Update a cycle count (discrepancy, certified report). Refused while its paper waits for approval, and once it is approved.",
    },
  ],
};
