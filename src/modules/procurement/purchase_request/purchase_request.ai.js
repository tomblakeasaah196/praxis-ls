"use strict";
const service = require("./purchase_request.service");
const { scopedList } = require("../../../services/ai/caller-scope");
const validator = require("./purchase_request.validator");
module.exports = {
  entity: "purchase_request", module_key: "MOD-62", screens: [],
  reads: [
    { key: "list_purchase_requests", service: scopedList(service.list), permission: { module: "MOD-62", action: "view" }, describe: "List purchase requests." },
    { key: "get_purchase_request", service: service.get, permission: { module: "MOD-62", action: "view" }, describe: "Get a purchase request by id." },
  ],
  writes: [
    { key: "create_purchase_request", service: (c, p, actor) => service.createDraft(c, { requestedBy: p.requested_by, department: p.department, scopeId: p.scope_id, justification: p.justification, lines: p.lines, actor }), schema: validator.schemas.create, permission: { module: "MOD-62", action: "create" }, confirm: true, describe: "Create a DRAFT purchase requisition." },
    { key: "transition_purchase_request", service: (c, p, actor) => service.transition(c, { id: p.purchase_request_id, to: p.to, entityId: p.entity_id, date: p.date, actor }), schema: validator.schemas.aiTransition, permission: { module: "MOD-62", action: "approve" }, confirm: true, describe: "Advance a purchase request by id one step along DRAFT→SUBMITTED→APPROVED→ORDERED (REJECTED from SUBMITTED). Cannot skip states; numbers on submission. Approving one signs it, so the person approves it themselves, in Approvals." },
  ],
};
