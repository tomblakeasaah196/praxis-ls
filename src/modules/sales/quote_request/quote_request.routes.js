"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireTransitionPermission } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./quote_request.controller");
const validator = require("./quote_request.validator");
const MODULE = "MOD-20";

/**
 * Quote request routes (MOD-20) — the request, which since the Sales lean
 * revamp is also the deal (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2).
 *
 * The old intake transitions (`POST /:id/transition`, RECEIVED to
 * CLOSED_NO_ACTION) went in PR 7 with the `status` column they moved; the
 * stage bar below is the request's only lifecycle.
 *
 * Per-stage RBAC. Anything unmapped falls back to `approve` so a stage added
 * later fails closed, the same pattern lead.routes.js uses.
 */

/**
 * The deal's stage bar (lean revamp PR 2): a working stage is `edit`; LOST ends
 * the deal and takes `approve`, as closing an intake always did. Mark Won is
 * `approve` too, on its own route: it opens the operations file.
 */
const STAGE_ACTION = transitionActions.quoteRequestStage;

const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/export.csv", requirePermission(MODULE, "view"), controller.exportCsv);
// The tile vocabulary (one per stage), so a screen does not keep its own copy
// of the stage list and drift from the one the API partitions on.
router.get("/tiles", requirePermission(MODULE, "view"), controller.tiles);
// Which client a requester's address belongs to (meeting 6, owner decision
// Q5) — the form's and the email conversion's one-tap suggestion. Declared
// before `/:id` so it is never read as an id.
router.get("/client-match", requirePermission(MODULE, "view"), validator.clientMatch, controller.clientMatch);
// The services a request can name — the desk's picker, each with its card,
// flow and Incoterms (14300).
router.get("/services", requirePermission(MODULE, "view"), controller.services);
// The 360° dossier — the request's full logistics scope, its attachments and
// the lead it sits on, in one call. Same gate as the plain read; money is gated
// separately on finance visibility.
router.get("/:id/360", requirePermission(MODULE, "view"), controller.dossier);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.post("/:id/stage", validator.moveStage, requireTransitionPermission(MODULE, STAGE_ACTION, { field: "stage" }), controller.moveStage);
router.post("/:id/mark-won", requirePermission(MODULE, "approve"), validator.markWon, controller.markWon);
// The deal is already won here, so this decides nothing: it finishes the win, for
// a request whose file was refused (E2E-42). Hence `edit`, not `approve`.
router.post("/:id/open-file", requirePermission(MODULE, "edit"), validator.openFile, controller.openFile);

// Attachments
router.get("/:id/attachments", requirePermission(MODULE, "view"), controller.listAttachments);
router.post("/:id/attachments", requirePermission(MODULE, "edit"), validator.attachment, controller.addAttachment);
router.delete("/:id/attachments/:attachmentId", requirePermission(MODULE, "edit"), controller.removeAttachment);
// A file a client sent in their portal chat, filed on one of their requests.
router.post("/:id/attachments/from-chat", requirePermission(MODULE, "edit"), validator.fromChat, controller.fileFromChat);
// Files the company sent by mail, on threads bound to its lead or this request
// (Request Documents): listed with what is already filed, and filed in one tap.
// Reading them is the mail's own visibility rule, applied per caller.
router.get("/:id/mail-files", requirePermission(MODULE, "view"), controller.mailFiles);
router.post("/:id/attachments/from-mail", requirePermission(MODULE, "edit"), validator.fromMail, controller.fileFromMail);

module.exports = { basePath: "/quote-requests", feature: null, router };
