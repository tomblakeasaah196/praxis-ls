"use strict";
const service = require("./supplier_master.service");
const validator = require("./supplier_master.validator");
module.exports = {
  entity: "supplier_master", module_key: "MOD-04", screens: [],
  reads: [
    { key: "list_suppliers", service: service.list, permission: { module: "MOD-04", action: "view" }, describe: "List suppliers." },
    { key: "get_supplier", service: service.get, permission: { module: "MOD-04", action: "view" }, describe: "Get a supplier by id." },
  ],
  writes: [
    { key: "create_supplier", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-04", action: "create" }, confirm: true, describe: "Register a supplier (mobile money, non-resident SIT flag)." },
    { key: "update_supplier", service: (c, p, actor) => (({ supplier_id, ...patch }) => service.update(c, { id: supplier_id, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-04", action: "edit" }, confirm: true, describe: "Update a supplier by id. In LIVE a change of status, legal name or NIU/RCCM is not applied at once: it is sent to the Suppliers approval chain and the result carries pending_changes." },
  ],
};
