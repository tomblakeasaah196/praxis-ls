/**
 * Universal Event Engine — admin API (WORK_TO_BE_DONE.md Phase 0). The schema
 * (event_type / workflow / workflow_step / approval_task) and the emit side
 * already existed; this is the missing registration + workflow-designer surface
 * so event types can be registered and validate/approve chains built without
 * hand-editing the DB.
 *
 * Who decides what (events, chains, steps) is gated authMiddleware +
 * requirePermission('MOD-67', …), same pattern as the IAM modules (see
 * workflow.events.js for why MOD-67). The approvals themselves are not: each
 * person reads and answers their own (below). Mounted at tenant root
 * (basePath '/') with explicit sub-paths so URLs read naturally:
 *   /api/tenant/event-types           GET  list · POST register
 *   /api/tenant/workflows             GET  list · POST create
 *   /api/tenant/workflows/:id         GET  detail(+steps) · PATCH edit
 *   /api/tenant/workflows/:id/steps   GET  list · POST add
 *   /api/tenant/workflows/:id/steps/:stepId   DELETE remove
 *   /api/tenant/workflows/:id/steps   PUT  save the whole list, in order
 *   /api/tenant/workflows/:id/versions        GET  the chain's history
 *   /api/tenant/approval-chains       GET  every approvable event + its chain
 *   /api/tenant/event-types/:key/approval     PATCH  needs approval, or not
 *   /api/tenant/approvals             GET  runtime approval_task queue
 *   /api/tenant/approvals/:id/review  GET  one of them, with its paper and what changed
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { requirePermission } = require("../../middleware/rbac");
const controller = require("./workflow.controller");
const validator = require("./workflow.validator");
const { requireApprovalPermission } = require("./approval-permission");

const M = "MOD-67";
const router = express.Router();
router.use(authMiddleware);

// event_type registry
router.get("/event-types", requirePermission(M, "view"), controller.listEventTypes);
router.post("/event-types", requirePermission(M, "create"), validator.registerEventType, controller.registerEventType);
router.patch("/event-types/:key/approval", requirePermission(M, "edit"), validator.setApprovalNeeded, controller.setApprovalNeeded);
router.get("/approval-chains", requirePermission(M, "view"), controller.approvalChains);

// workflows
router.get("/workflows", requirePermission(M, "view"), controller.listWorkflows);
router.post("/workflows", requirePermission(M, "create"), validator.createWorkflow, controller.createWorkflow);
router.get("/workflows/:id", requirePermission(M, "view"), controller.getWorkflow);
router.patch("/workflows/:id", requirePermission(M, "edit"), validator.updateWorkflow, controller.updateWorkflow);

// workflow steps
router.get("/workflows/:id/steps", requirePermission(M, "view"), controller.listSteps);
router.post("/workflows/:id/steps", requirePermission(M, "edit"), validator.addStep, controller.addStep);
router.put("/workflows/:id/steps", requirePermission(M, "edit"), validator.replaceSteps, controller.replaceSteps);
router.delete("/workflows/:id/steps/:stepId", requirePermission(M, "edit"), controller.removeStep);
router.get("/workflows/:id/versions", requirePermission(M, "view"), controller.listVersions);

// approval_task runtime queue.
//
// A session opens the queue, and the rows are narrowed to what the caller can
// answer (workflow.repo `answerable`): somebody with nothing to decide gets an
// empty list. It asked for MOD-67 view until APP-52, so an accountant named as
// the first step of a chain was refused the one page that lists what waits for
// them. The menus offer it to whoever `decides` (GET /permissions/mine).
//
// Acting is gated per TASK, on the module that owns the record, rather than on
// MOD-67 (audit finding W3). See approval-permission.js.
router.get("/approvals", controller.listApprovals);
// Whoever it is for may open it, with or without the queue: a line manager
// answers from Today. The narrowing of the list is the gate (approval-review.js).
router.get("/approvals/:id/review", validator.approvalId, controller.reviewApproval);
router.post("/approvals/:id/act", requireApprovalPermission(), validator.actApproval, controller.actApproval);

module.exports = { basePath: "/", feature: null, router };
