/** Purchase request (MOD-62). Gated; feature procurement.core. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
// API F-21: this file reimplemented requireTransitionPermission locally —
// same behaviour, duplicated. Uses the shared helper now.
const { requireTransitionPermission } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./purchase_request.controller");
const validator = require("./purchase_request.validator");

const MODULE = "MOD-62";
const router = express.Router();
router.use(authMiddleware);

/**
 * Which permission each transition needs.
 *
 * The whole route used to require `approve`, so the person who raised a request
 * could not SUBMIT it — but submitting is the requester advancing their own
 * draft, not a decision. That was already wrong; maker-checker made it
 * self-defeating: only an approver could submit, and maker-checker then forbids
 * that same person from approving what they submitted, so no request could ever
 * get through.
 *
 *   SUBMITTED  → edit     the requester sends their draft on
 *   ORDERED    → edit     procurement converts it to a PO
 *   APPROVED   → approve  a real decision
 *   DRAFT      → approve  also a decision: refused, it goes back to be corrected
 */
const TRANSITION_ACTION = transitionActions.purchaseRequestTransition;


// My Requests (TRX-72): the person signed in asks for a purchase and follows
// what they asked for, with no MOD-62 grant. Asking is not deciding: these read
// and write only the caller's own requests (the session decides whose, never a
// parameter), and a requester writes a draft again and sends it, no more. Before
// "/:id" so "mine" is not read as an id.
router.get("/mine", controller.listMine);
router.get("/mine/:id", controller.getMine);
router.post("/mine", validator.mineCreate, controller.createMine);
router.patch("/mine/:id", validator.mineUpdate, controller.updateMine);
router.post("/mine/:id/submit", controller.submitMine);

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
// Validator runs FIRST so `to` is checked against the enum before it selects a
// permission — otherwise an unrecognised value would choose its own gate.
router.post("/:id/transition", validator.transition, requireTransitionPermission(MODULE, TRANSITION_ACTION), controller.transition);

module.exports = { basePath: "/purchase-requests", feature: null, router };
