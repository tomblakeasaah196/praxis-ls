"use strict";
const service = require("./supplier_master.service");
const validator = require("./supplier_master.validator");
module.exports = {
  entity: "supplier_master", module_key: "MOD-04", screens: [],
  reads: [
    { key: "list_suppliers", service: service.list, permission: { module: "MOD-04", action: "view" }, describe: "List suppliers." },
    { key: "get_supplier", service: service.get, permission: { module: "MOD-04", action: "view" }, describe: "Get a supplier by id." },
  ],
  // The bulk import (GET /suppliers/import/template, POST /suppliers/import/preview and
  // /import/commit, D7 14/12/2026) is deliberately NOT a tool: it reads an
  // uploaded .xlsx and the reviewer's per-row choices on a screen, neither of
  // which the assistant can hold, and it writes through the same create_supplier and
  // update_supplier services already listed here. The assistant creates or fills one
  // record at a time with those; a whole file goes through Master Data, Suppliers,
  // Import, where a person sees the preview before anything is written.
  writes: [
    { key: "create_supplier", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-04", action: "create" }, confirm: true, describe: "Register a supplier (mobile money, non-resident SIT flag)." },
    { key: "update_supplier", service: (c, p, actor) => (({ supplier_id, ...patch }) => service.update(c, { id: supplier_id, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-04", action: "edit" }, confirm: true, describe: "Update a supplier by id. In LIVE a change of status, legal name or NIU/RCCM is not applied at once: it is sent to the Suppliers approval chain and the result carries pending_changes." },
  ],
};
