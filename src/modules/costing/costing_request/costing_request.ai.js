"use strict";
const service = require("./costing_request.service");
const validator = require("./costing_request.validator");

/**
 * Costing requests (ENG-04): Sales asks Operations to price a request; the
 * queue under Costing works it. The AI reads the queue, asks for a price and
 * works the queue under the same grants as the screens.
 */
module.exports = {
  entity: "costing_request",
  module_key: "MOD-46",
  screens: [],
  reads: [
    { key: "list_costing_requests", service: (c, p, actor) => service.list(c, p || {}, { userId: actor && actor.user_id }), permission: { module: "MOD-46", action: "view" }, describe: "The Costing Requests queue: requests Sales asked Operations to price. Filters: view (open = still to price, the default; mine = assigned to me; priced; all), q (company, request reference or title). Each row has the request (public_ref, service, route, cargo), the company, the deadline (due_at), who asked, who holds it (assigned_to_name, empty = the Operations team), the costing being priced and the status (OPEN, IN_PROGRESS, PRICED, CANCELLED). Returns rows, total and the four tiles (new, due_today, overdue, priced_this_week)." },
    { key: "get_costing_request", service: (c, p) => service.detail(c, p.costing_request_id || p.id || p), permission: { module: "MOD-46", action: "view" }, describe: "One costing request by costing_request_id, with its request, company, deadline, people, watchers and costing. file.facts is what Sales chose for the file (label and value) and replaces the request's own facts named in file.covers. documents lists the papers on the client's request by name." },
    { key: "list_lead_costing_requests", service: (c, p) => service.forLead(c, p.lead_id), permission: { module: "MOD-20", action: "view" }, describe: "Every costing asked for on one company's requests (lead_id), newest first, with where each stands." },
    { key: "who_can_price_costings", service: (c) => service.whoCanPrice(c), permission: { module: "MOD-20", action: "view" }, describe: "Who can price a costing request. officers lists the people it can be given to. When team_empty is true nobody on the Operations team can price, so a request needs a named person from officers, and can_grant names who can give someone the right." },
  ],
  writes: [
    { key: "request_costing", service: (c, p, actor) => service.create(c, { data: p, actor }), schema: validator.schemas.create, permission: { module: "MOD-20", action: "edit" }, confirm: true, describe: "Ask Operations to price a request (quote_request_id) by a deadline (due_at, a day or a day and time; a day means the end of that working day). assigned_to names an officer who may price costings; omit it to send to the Operations team (refused when nobody on the team can price: ask who_can_price_costings and name a person). watcher_ids (Also Tell) are told now and again when it is priced, by notification and by chat message. file_details carries the service type's file fields; the required ones must be filled. Refused on a won or lost request, on a request with no service, or when one is already open." },
    { key: "assign_costing_request", service: (c, p, actor) => service.assign(c, { id: p.costing_request_id, assignedTo: p.assigned_to || null, actor }), schema: validator.schemas.aiAssign, permission: { module: "MOD-46", action: "edit" }, confirm: true, describe: "Give a costing request to an officer who may price costings (assigned_to), or back to the team (null). The deadline task moves to their desk." },
    { key: "start_costing_request", service: (c, p, actor) => service.start(c, { id: p.costing_request_id, actor }), schema: validator.schemas.aiById, permission: { module: "MOD-46", action: "create" }, confirm: true, describe: "Start pricing a costing request: makes its costing (with no operations file yet) and returns costing_id. An unassigned request is taken by whoever starts it." },
    { key: "send_costing_request_to_sales", service: (c, p, actor) => service.markPriced(c, { id: p.costing_request_id, actor }), schema: validator.schemas.aiById, permission: { module: "MOD-46", action: "edit" }, confirm: true, describe: "Send a priced costing back to Sales: the request is PRICED, its deadline task done, and the person who asked, the request's owner, whoever had it to price and the watchers are told by notification and by chat message. Refused while the costing has no line." },
    { key: "remind_costing_request", service: (c, p, actor) => service.remind(c, { id: p.costing_request_id, actor }), schema: validator.schemas.aiById, permission: { module: "MOD-20", action: "edit" }, confirm: true, describe: "Remind whoever has a costing request to price (the officer it was given to, else the Operations team), by notification and by chat message from the person asking. Once every four hours per request; refused on a settled request." },
    { key: "cancel_costing_request", service: (c, p, actor) => service.cancel(c, { id: p.costing_request_id, actor }), schema: validator.schemas.aiById, permission: { module: "MOD-20", action: "edit" }, confirm: true, describe: "Withdraw a costing request that is still open or in progress." },
  ],
};
