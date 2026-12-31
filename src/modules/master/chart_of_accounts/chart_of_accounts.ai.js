"use strict";
const service = require("./chart_of_accounts.service");
const validator = require("./chart_of_accounts.validator");
const { asks, word, flag, oneOf } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "chart_of_accounts", module_key: "MOD-06", screens: [],
  reads: [
    { key: "list_accounts", service: service.list, schema: asks({
        class: oneOf(["1", "2", "3", "4", "5", "6", "7", "8", "9"], "One class of the chart").optional(),
        parent_code: word("The accounts right under this one, by its code").optional(),
        postable: flag("Only the accounts an entry can be written on").optional(),
        starts: word("The accounts whose code begins with these digits").optional(),
        q: word("Part of a code or a name").optional(),
      }), permission: { module: "MOD-06", action: "view" }, describe: "List chart-of-accounts (filter class/postable/parent)." },
    { key: "get_account", service: (c, p) => service.get(c, p.code), schema: asks({ code: word("The account's code", { from: "list_accounts" }) }), permission: { module: "MOD-06", action: "view" }, describe: "Get an account by code." },
  ],
  writes: [
    { key: "create_account", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-06", action: "create" }, confirm: true, describe: "Add a tenant sub-account (class-consistent; leaf becomes postable)." },
    { key: "update_account", service: (c, p, actor) => (({ code, ...patch }) => service.update(c, { code, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-06", action: "edit" }, confirm: true, describe: "Edit an account by its code (statutory rows: labels/flags only)." },
  ],
};
