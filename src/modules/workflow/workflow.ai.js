"use strict";
const service = require("./workflow.service");
const validator = require("./workflow.validator");
const { asks, idFrom } = require("../../services/ai/read-facts");
module.exports = {
  entity: "workflow", module_key: "MOD-67", screens: ["workflows", "approvals"],
  reads: [
    { key: "list_event_types", service: (c, p) => service.listEventTypes(c, p), permission: { module: "MOD-67", action: "view" }, describe: "List registered event types (approvable ones can bind a workflow)." },
    { key: "list_approval_chains", service: (c) => service.approvalChains(c), permission: { module: "MOD-67", action: "view" }, describe: "Every approvable event with its approval chain: the steps in order (a role, or the requester's line manager), whether it is on, and events marked as needing no approval." },
    { key: "list_workflows", service: (c, p) => service.listWorkflows(c, p), permission: { module: "MOD-67", action: "view" }, describe: "List approval chains with their step counts." },
    { key: "get_workflow", service: (c, p) => service.getWorkflow(c, p.id || p.workflow_id || p), permission: { module: "MOD-67", action: "view" }, describe: "Get an approval chain with its steps (the tenant's approval hierarchy)." },
    { key: "list_workflow_versions", service: (c, p) => service.listVersions(c, p.workflow_id), schema: asks({ workflow_id: idFrom("list_workflows") }), permission: { module: "MOD-67", action: "view" }, describe: "The saved versions of one approval chain, newest first: who changed it, when, and the steps each version had." },
    { key: "list_approvals", service: (c, p) => service.listApprovals(c, p), permission: { module: "MOD-67", action: "view" }, describe: "Runtime approval-task queue." },
  ],
  writes: [
    { key: "create_workflow", service: (c, p, actor) => service.createWorkflow(c, { data: p, actor }), schema: validator.schemas.createWorkflow, permission: { module: "MOD-67", action: "create" }, confirm: true, describe: "Create an approval chain bound to an approvable event type." },
    { key: "add_workflow_step", service: (c, p, actor) => service.addStep(c, { workflowId: p.workflow_id, data: p, actor }), schema: validator.schemas.aiAddStep, permission: { module: "MOD-67", action: "edit" }, confirm: true, describe: "Add one step to an approval chain: a role or the requester's line manager. A step number already used moves the later steps down." },
    { key: "save_workflow_steps", service: (c, p, actor) => service.replaceSteps(c, { workflowId: p.workflow_id, steps: p.steps, note: p.change_note || null, actor }), schema: validator.schemas.aiReplaceSteps, permission: { module: "MOD-67", action: "edit" }, confirm: true, describe: "Save an approval chain's whole list of steps in order (reorder, edit, add or remove at once). Keep each existing step's workflow_step_id." },
    { key: "set_event_approval_needed", service: (c, p, actor) => service.setApprovalNeeded(c, { key: p.event_type_key, needed: p.approval_needed, actor }), schema: validator.schemas.aiSetApprovalNeeded, permission: { module: "MOD-67", action: "edit" }, confirm: true, describe: "Mark an approvable event as needing approval or not. Turning approval off also turns its chain off." },
    { key: "act_approval", service: (c, p, actor) => service.actApproval(c, { approvalTaskId: p.approval_task_id, action: p.action, note: p.note, actor }), schema: validator.schemas.aiActApproval, permission: { module: "MOD-67", action: "approve" }, confirm: true, describe: "Validate, approve or reject an approval task. A rejection needs a reason in note. The last approval of a paper the company signs (an invoice, a quotation, a transit order, a purchase order or request) signs it, so the person gives it themselves in Approvals." },
  ],
};
