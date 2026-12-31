/** AI action manifest (AI_READINESS Rule 1) for vehicle compliance. */
"use strict";

const service = require("./vehicle_compliance.service");
const validator = require("./vehicle_compliance.validator");
const { asks, amount } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "vehicle_compliance",
  module_key: "MOD-40",
  screens: ["vehicle-compliance"],

  reads: [
    { key: "list_compliance", service: service.list, permission: { module: "MOD-40", action: "view" }, describe: "List vehicle compliance records (insurance, visite technique) with alert level." },
    { key: "get_compliance", service: service.get, permission: { module: "MOD-40", action: "view" }, describe: "Get one compliance record by id." },
    { key: "compliance_expiring", service: service.expiring, schema: asks({ days: amount("Within how many days, 30 when left out").optional() }), permission: { module: "MOD-40", action: "view" }, describe: "Preview compliance records expiring within N days (no alerts fired)." },
  ],

  writes: [
    {
      key: "create_compliance",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-40", action: "create" },
      confirm: true,
      describe: "Record a vehicle compliance document with an expiry date.",
    },
    {
      key: "update_compliance",
      service: (c, p, actor) => (({ compliance_id, ...patch }) => service.update(c, { id: compliance_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-40", action: "edit" },
      confirm: true,
      describe: "Update a compliance record (kind, expiry, attached document).",
    },
  ],
};
