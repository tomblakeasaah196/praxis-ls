"use strict";
const service = require("./client_master.service");
const validator = require("./client_master.validator");
const accountManager = require("./account_manager.service");
const { asks, idFrom, amount, word } = require("../../../services/ai/read-facts");
module.exports = {
  entity: "client_master",
  module_key: "MOD-03",
  screens: [],
  reads: [
    { key: "list_clients", service: service.list, permission: { module: "MOD-03", action: "view" }, describe: "List clients." },
    { key: "get_client", service: service.get, permission: { module: "MOD-03", action: "view" }, describe: "Get a client by id." },
    { key: "client_credit_check", service: (c, p) => service.creditCheck(c, { clientId: p.client_id, additionalAmount: p.additional_amount || 0 }), schema: asks({ client_id: idFrom("list_clients"), additional_amount: amount("A further amount they ask for on credit, to see whether it still fits").optional() }), permission: { module: "MOD-03", action: "view" }, describe: "KYC + credit availability for a client." },
    { key: "find_account_manager_candidates", service: (c, p) => accountManager.candidates(c, { q: p.q || "", limit: p.limit }), schema: asks({ q: word("Part of a name, everyone when left out").optional() }), permission: { module: "MOD-03", action: "edit" }, describe: "People who can be named a client's account manager — staff with an active login — searched by name or job title (q). Returns each one's account_user_id, the user_id set_client_account_manager takes." },
    { key: "get_client_told_list", service: (c, p) => accountManager.told(c, { clientId: p && typeof p === "object" ? p.client_id : p }), permission: { module: "MOD-03", action: "view" }, describe: "Who is told about a client's activity (messages, documents, payment claims, quote requests): its account manager, the CEO-role users and the 'Also notify' people, each with whether they can still be reached, and whether alerts fall back to the Client inbox team because no reachable account manager is named." },
    { key: "get_client_account_manager", service: (c, id) => accountManager.get(c, { clientId: id && typeof id === "object" ? id.client_id : id }), permission: { module: "MOD-03", action: "view" }, describe: "Who looks after a client (their account manager): name, job title, and whether they can still be reached. The client's portal messages reach this person first." },
  ],
  // The bulk import (GET /clients/import/template, POST /clients/import/preview and
  // /import/commit, D7 14/12/2026) is deliberately NOT a tool: it reads an
  // uploaded .xlsx and the reviewer's per-row choices on a screen, neither of
  // which the assistant can hold, and it writes through the same create_client and
  // update_client services already listed here. The assistant creates or fills one
  // record at a time with those; a whole file goes through Master Data, Clients,
  // Import, where a person sees the preview before anything is written.
  // Discarding a draft client (DELETE /clients/:id, meeting 6, 3.6) is
  // deliberately absent: the assistant may not delete a client.
  writes: [
    { key: "create_client", service: service.create, schema: validator.schemas.create, permission: { module: "MOD-03", action: "create" }, confirm: true, describe: "Register a new client (KYC, credit limit, payment terms). relationship_manager_user_id names its account manager and also_notify_user_ids the extra people told about it (logins from find_account_manager_candidates)." },
    { key: "update_client", service: (c, p, actor) => (({ client_id, ...patch }) => service.update(c, { id: client_id, patch, actor }))(p), schema: validator.schemas.aiUpdate, permission: { module: "MOD-03", action: "edit" }, confirm: true, describe: "Update a client by id. In LIVE a change of status, legal name, credit limit or NIU/RCCM is not applied at once: it is sent to the Clients approval chain and the result carries pending_changes." },
    { key: "set_client_also_notify", service: (c, p, actor) => accountManager.setAlsoNotify(c, { clientId: p.client_id, userIds: p.user_ids, actor }), schema: validator.schemas.aiAlsoNotify, permission: { module: "MOD-03", action: "edit" }, confirm: true, describe: "Set the 'Also notify' people for a client — extra staff (user_ids = their logins, from find_account_manager_candidates' account_user_id; [] clears) told in-app, by push and by email about the client's messages, documents, payment claims and quote requests, beside the account manager and the CEO-role users. Replaces the whole list." },
    { key: "set_client_account_manager", service: (c, p, actor) => accountManager.set(c, { clientId: p.client_id, userId: p.user_id, actor }), schema: validator.schemas.aiAccountManager, permission: { module: "MOD-03", action: "edit" }, confirm: true, describe: "Name the account manager who looks after a client (user_id = their login, which must be active), or clear it with null. They are told, and the client's portal messages reach them first." },
  ],
};
