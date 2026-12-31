/** AI action manifest (AI_READINESS Rule 1) for driver licences. */
"use strict";

const service = require("./driver.service");
const validator = require("./driver.validator");
const { asks, amount } = require("../../../services/ai/read-facts");

module.exports = {
  entity: "driver",
  module_key: "MOD-44",
  screens: ["drivers"],

  reads: [
    { key: "list_drivers", service: service.list, permission: { module: "MOD-44", action: "view" }, describe: "List driver licences with expiry alert level." },
    { key: "get_driver", service: service.get, permission: { module: "MOD-44", action: "view" }, describe: "Get one driver licence by id." },
    { key: "drivers_expiring", service: service.expiring, schema: asks({ days: amount("Within how many days, 30 when left out").optional() }), permission: { module: "MOD-44", action: "view" }, describe: "Preview driver licences expiring within N days." },
  ],

  writes: [
    {
      key: "create_driver",
      service: (c, p, actor) => service.create(c, { data: p, actor }),
      schema: validator.schemas.create,
      permission: { module: "MOD-44", action: "create" },
      confirm: true,
      describe: "Register a driver licence for an employee (class, number, expiry).",
    },
    {
      key: "update_driver",
      service: (c, p, actor) => (({ driver_license_id, ...patch }) => service.update(c, { id: driver_license_id, patch, actor }))(p),
      schema: validator.schemas.aiUpdate,
      permission: { module: "MOD-44", action: "edit" },
      confirm: true,
      describe: "Update a driver licence (class, expiry, certification).",
    },
  ],
};
