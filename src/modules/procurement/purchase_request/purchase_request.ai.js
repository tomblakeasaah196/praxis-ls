"use strict";
const service = require("./purchase_request.service");
const page = require("./purchase_request.page");
const { scopedList, scopeIdsFor, callerId } = require("../../../services/ai/caller-scope");
const validator = require("./purchase_request.validator");
module.exports = {
  entity: "purchase_request", module_key: "MOD-62", screens: [],
  reads: [
    { key: "list_purchase_requests", service: scopedList(service.list), permission: { module: "MOD-62", action: "view" }, describe: "List purchase requests, each with the orders made from it (orders) and how much of it they cover (order_state: NONE, PART or ALL)." },
    { key: "get_purchase_request", service: async (c, id, caller) => page.get(c, id, { scopeIds: await scopeIdsFor(c, caller), userId: callerId(caller) }), permission: { module: "MOD-62", action: "view" }, describe: "Get a purchase request by id, with its orders and its lines: asked (qty), ordered, and still to_order. refusal says who refused one that is a draft again, and why." },
  ],
  writes: [
    { key: "create_purchase_request", service: (c, p, actor) => service.createDraft(c, { requestedBy: p.requested_by, department: p.department, scopeId: p.scope_id, justification: p.justification, lines: p.lines, actor }), schema: validator.schemas.create, permission: { module: "MOD-62", action: "create" }, confirm: true, describe: "Create a DRAFT purchase requisition." },
    { key: "update_purchase_request", service: async (c, p, actor) => service.updateDraft(c, { id: p.purchase_request_id, patch: { department: p.department, scope_id: p.scope_id, justification: p.justification }, lines: p.lines, actor, scopeIds: await scopeIdsFor(c, actor) }), schema: validator.schemas.aiUpdate, permission: { module: "MOD-62", action: "edit" }, confirm: true, describe: "Edit a DRAFT purchase request by id: a new one, or one that was refused and is to be corrected. The lines given replace all the lines it had." },
    { key: "transition_purchase_request", service: (c, p, actor) => service.transition(c, { id: p.purchase_request_id, to: p.to, reason: p.reason, entityId: p.entity_id, date: p.date, actor }), schema: validator.schemas.aiTransition, permission: { module: "MOD-62", action: "approve" }, confirm: true, describe: "Advance a purchase request by id one step along DRAFT→SUBMITTED→APPROVED→ORDERED. DRAFT refuses one that is SUBMITTED, and needs a reason: it is corrected and sent again. Cannot skip states. It takes its number when it is approved, and keeps it for life. It becomes ORDERED by itself once its orders cover all of it; set it by hand only when nothing more of it will be ordered. Approving one signs it, so the person approves it themselves, in Approvals." },
  ],
};
