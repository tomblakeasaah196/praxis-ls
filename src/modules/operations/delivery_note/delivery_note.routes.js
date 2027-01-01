/** Delivery note (MOD-32). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { requireTransitionPermission } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./delivery_note.controller");
const validator = require("./delivery_note.validator");

const MODULE = "MOD-32";

/**
 * Which permission each target state needs.
 *
 * ISSUING burns the number and sends goods out — a `create`-class act.
 * DELIVERED is `edit`: it records something that happened at a gate, and the
 * person keying it in is usually not the person who raised the note.
 * CANCELLING a note a client may already hold is `approve`.
 *
 * Anything not listed falls back to `approve` (transition-permission.js), so a
 * state added later without updating this map fails closed.
 */
const TRANSITION_ACTION = transitionActions.deliveryNoteTransition;

const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/summary", requirePermission(MODULE, "view"), controller.summary);
// Static before `/:id`, or "available-containers" is parsed as an id.
router.get("/available-containers", requirePermission(MODULE, "view"), controller.availableContainers);
// How much of a file has been delivered. Static, before `/:id`.
router.get("/progress", requirePermission(MODULE, "view"), controller.progress);
// The file's signed notes in one list, once no container is left (DEL-10).
router.get("/file-summary", requirePermission(MODULE, "view"), controller.fileSummary);
// A create body prefilled from the file, and what that file captures. The form
// reads it to raise a note and to correct one, so it is for whoever may do
// either (`approve` corrects a signed one). Not `view`: a read-only grant has no
// use for a draft it could not submit.
router.get("/prefill", requireAnyPermission([[MODULE, "create"], [MODULE, "edit"], [MODULE, "approve"]]), controller.prefill);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/history", requirePermission(MODULE, "view"), controller.history);

router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);

// Approved, then sent (owner decision, 23/12/2026). `create`, as issuing is: the
// person who prepares the paper is the one who asks for its approval and sends
// it out; who APPROVES it is its chain's business (Control, Approval Chains).
router.post("/:id/submit-for-approval", requirePermission(MODULE, "create"), validator.approval, controller.submitForApproval);
router.post("/:id/withdraw-approval", requirePermission(MODULE, "create"), validator.approval, controller.withdrawApproval);
// Approved, it is locked; opening it again is a correction, so it is `edit`. Its
// new approval is the check on it.
router.post("/:id/unlock", requirePermission(MODULE, "edit"), validator.unlock, controller.unlock);
// Lets it leave before the steps of its file are done, with a reason. The grant is
// the approver's; the service asks for the CEO on top of it.
router.post("/:id/let-through", requirePermission(MODULE, "approve"), validator.letThrough, controller.letThrough);
router.get("/:id/send-defaults", requirePermission(MODULE, "create"), controller.sendDefaults);
router.get("/:id/conversations", requirePermission(MODULE, "create"), controller.conversations);
router.post("/:id/send", requirePermission(MODULE, "create"), validator.send, controller.send);

// Named transitions — the shape each one actually needs, validated by name.
router.post("/:id/issue", requirePermission(MODULE, "create"), validator.issue, controller.issue);
router.post("/:id/deliver", requirePermission(MODULE, "edit"), validator.deliver, controller.deliver);
// The copy that comes back after the goods did: the same act, finished later.
router.post("/:id/signed-copy", requirePermission(MODULE, "edit"), validator.signedCopy, controller.signedCopy);
router.post("/:id/cancel", requirePermission(MODULE, "approve"), validator.cancel, controller.cancel);
// Correcting a signed note takes the client's signature out of force: `approve`, as cancelling is.
router.post("/:id/correct", requirePermission(MODULE, "approve"), validator.correct, controller.correct);

// The generic envelope. Mounted AFTER the validator so the target state is
// known before it picks its gate.
router.post("/:id/transition", validator.transition, requireTransitionPermission(MODULE, TRANSITION_ACTION), controller.transition);

module.exports = { basePath: "/delivery-notes", feature: null, router };
