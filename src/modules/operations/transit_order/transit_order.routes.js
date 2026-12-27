/** Transit order (MOD-30). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireTransitionPermission } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./transit_order.controller");
const validator = require("./transit_order.validator");

const MODULE = "MOD-30";

/**
 * Which permission each target state needs.
 *
 * ISSUING is a `create`-class act — the clerk preparing the order sends it out,
 * and it is the moment the number is burned. SIGNING and LODGING are `edit`:
 * they record something that happened outside the system. CANCELLING an order
 * that customs may already have seen is `approve`, the strict end.
 *
 * Anything not listed falls back to `approve` (see transition-permission.js), so
 * a state added later without updating this map fails closed.
 */
const TRANSITION_ACTION = transitionActions.transitOrderTransition;

const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/summary", requirePermission(MODULE, "view"), controller.summary);
// Static before `/:id`, or "document-types" is parsed as an id.
router.get("/document-types", requirePermission(MODULE, "view"), controller.docTypes);
router.get("/currencies", requirePermission(MODULE, "view"), controller.currencies);
// A create body prefilled from the file. `create`, not `view`: it is the first
// step of raising an order, and it reads the entity's money defaults alongside
// the file — a read-only grant has no use for a draft it could not submit.
router.get("/prefill", requirePermission(MODULE, "create"), controller.prefill);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/history", requirePermission(MODULE, "view"), controller.history);

router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.patch("/:id/documents", requirePermission(MODULE, "edit"), validator.updateDocs, controller.updateDocs);

// Approved, then sent (owner decision, 23/12/2026). `create`, as issuing is: the
// person who prepares the paper is the one who asks for its approval and sends
// it out; who APPROVES it is its chain's business (Control, Approval Chains).
router.post("/:id/submit-for-approval", requirePermission(MODULE, "create"), validator.approval, controller.submitForApproval);
router.post("/:id/withdraw-approval", requirePermission(MODULE, "create"), validator.approval, controller.withdrawApproval);
// Opened again to be corrected (26/12/2026). `edit`: it is what lets it be changed, and
// it is approved again before it can leave.
router.post("/:id/unlock", requirePermission(MODULE, "edit"), validator.unlock, controller.unlock);
// It takes the client's signature out of force: `approve`, as cancelling is.
router.post("/:id/correct", requirePermission(MODULE, "approve"), validator.correct, controller.correct);
router.get("/:id/send-defaults", requirePermission(MODULE, "create"), controller.sendDefaults);
router.get("/:id/conversations", requirePermission(MODULE, "create"), controller.conversations);
router.post("/:id/send", requirePermission(MODULE, "create"), validator.send, controller.send);

// Named transitions — the shape each one actually needs, validated by name.
router.post("/:id/issue", requirePermission(MODULE, "create"), validator.issue, controller.issue);
router.post("/:id/sign", requirePermission(MODULE, "edit"), validator.sign, controller.sign);
router.post("/:id/lodge", requirePermission(MODULE, "edit"), validator.lodge, controller.lodge);
router.post("/:id/cancel", requirePermission(MODULE, "approve"), validator.cancel, controller.cancel);

// The generic envelope, for callers that drive lifecycles uniformly. Mounted
// AFTER the validator so the target state is known before it picks its gate.
router.post("/:id/transition", validator.transition, requireTransitionPermission(MODULE, TRANSITION_ACTION), controller.transition);

module.exports = { basePath: "/transit-orders", feature: null, router };
