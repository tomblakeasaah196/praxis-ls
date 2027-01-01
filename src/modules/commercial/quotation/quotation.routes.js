/** Quotation (MOD-27). Gated; feature commercial.quotation. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireTransitionPermission } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const { singleFile } = require("../../../shared/http/upload.middleware");
const controller = require("./quotation.controller");
const validator = require("./quotation.validator");

const MODULE = "MOD-27";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
// "Create quotation" on a costing (meeting 6, G1). Declared before "/:id" so
// "from-costing" never parses as a quotation id. The preview writes nothing —
// it is what the button's dialog shows (the prices, the own-cost floor, the
// requests it could answer); the POST is the one click.
router.get("/from-costing/:costingId", requirePermission(MODULE, "view"), validator.costingParam, controller.fromCostingPreview);
router.post("/from-costing/:costingId", requirePermission(MODULE, "create"), validator.costingParam, validator.fromCosting, controller.fromCosting);
// The template library (lean revamp §3.5). Declared before "/:id" so
// "templates" never parses as a quotation id. Reading is `view`; changing the
// defaults every new quotation starts from is `edit`.
router.get("/templates", requirePermission(MODULE, "view"), controller.templates);
router.post("/templates", requirePermission(MODULE, "edit"), validator.template, controller.createTemplate);
router.get("/templates/:templateId", requirePermission(MODULE, "view"), controller.template);
router.patch("/templates/:templateId", requirePermission(MODULE, "edit"), validator.templatePatch, controller.updateTemplate);
router.get("/templates/:templateId/preview", requirePermission(MODULE, "view"), validator.renderQuery, controller.previewTemplate);
// Quotation Settings (owner, 17/12/2026): the standard terms a new quotation
// starts with, in English and French. Declared before "/:id" so "settings"
// never parses as a quotation id. Anyone who may open quotations reads them;
// only an approver changes them.
router.get("/settings", requirePermission(MODULE, "view"), controller.settings);
router.put("/settings", requirePermission(MODULE, "approve"), validator.settings, controller.saveSettings);
// The reasons a client declines for, in both languages (the same list the link offers).
router.get("/decline-reasons", requirePermission(MODULE, "view"), controller.declineReasons);
// Sales & CRM, Margins: totals over many quotations. Refused to a role that does
// not see margins (the controller). Before /:id, so "margins" is never read as one.
router.get("/margins", requirePermission(MODULE, "view"), validator.marginsQuery, controller.margins);
// Why clients refuse our quotations, counted over 3, 6, 12 or 24 months (QUO-12).
router.get("/refusals", requirePermission(MODULE, "view"), validator.refusalsQuery, controller.refusals);
// Billing, Pro Formas: the accepted ones. Before /:id, so "pro-formas" is never read as one.
router.get("/pro-formas", requirePermission(MODULE, "view"), validator.proFormasQuery, controller.proFormas);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
// The one render: preview (HTML) and the PDF, as Full or Extract, EN or FR.
router.get("/:id/preview", requirePermission(MODULE, "view"), validator.renderQuery, controller.preview);
// The worksheet before it is saved, as it would print. It keeps nothing, but it
// shows what only someone who may change the draft can be typing: `edit`.
router.post("/:id/preview", requirePermission(MODULE, "edit"), validator.unsavedPreview, controller.unsavedPreview);
router.get("/:id/pdf", requirePermission(MODULE, "view"), validator.renderQuery, controller.pdf);
router.get("/:id/views", requirePermission(MODULE, "view"), controller.views);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
// Sending your own quotation out is not a decision; accepting or rejecting one
// is. See shared/http/transition-permission.js.
const TRANSITION_ACTION = transitionActions.quotationTransition;

router.post("/:id/transition", validator.transition, requireTransitionPermission(MODULE, TRANSITION_ACTION), controller.transition);
router.post("/:id/accept", requirePermission(MODULE, "approve"), validator.accept, controller.accept);
// What proves it (QUO-8): the emails that may hold the client's yes, and the
// copy or the order they sent. Whoever records the acceptance adds its proof.
router.get("/:id/acceptance-emails", requirePermission(MODULE, "approve"), controller.acceptanceEmails);
router.post("/:id/acceptance-file", requirePermission(MODULE, "approve"), singleFile("file"), validator.acceptanceFile, controller.acceptanceFile);
// Decline with a reason, recorded by staff: the grant the REJECTED step takes.
router.post("/:id/decline", requirePermission(MODULE, TRANSITION_ACTION.REJECTED), validator.decline, controller.decline);
// Send (§3.4) is sending your own quotation out: the grant the SENT step takes.
router.get("/:id/send-defaults", requirePermission(MODULE, TRANSITION_ACTION.SENT), controller.sendDefaults);
router.get("/:id/conversations", requirePermission(MODULE, TRANSITION_ACTION.SENT), controller.conversations);
router.post("/:id/send", requirePermission(MODULE, TRANSITION_ACTION.SENT), validator.send, controller.send);
router.post("/:id/share", requirePermission(MODULE, "edit"), validator.share, controller.share);
router.post("/:id/share/revoke", requirePermission(MODULE, "edit"), validator.revoke, controller.revokeShare);
// Send for approval (the Quotation chain, CEO first) and take it back to
// change it: both are Sales working on their own draft, so `edit`.
router.post("/:id/submit-for-approval", requirePermission(MODULE, "edit"), validator.submitForApproval, controller.submitForApproval);
router.post("/:id/withdraw-approval", requirePermission(MODULE, "edit"), validator.approval, controller.withdrawApproval);
// Revise makes a new quotation (version + 1), so it takes `create`.
router.post("/:id/revise", requirePermission(MODULE, "create"), validator.revise, controller.revise);
router.post("/:id/draft-sections", requirePermission(MODULE, "edit"), validator.draftSections, controller.draftSections);
// What the pro forma of an accepted quotation asks for (BIL-01). It books nothing
// and sends nothing: Sales preparing the paper, so `edit`.
router.put("/:id/deposit", requirePermission(MODULE, "edit"), validator.askDeposit, controller.askDeposit);
// ACCEPTED → a final-invoice DRAFT (meeting 6, G4). A client accepting in the
// portal never converts; this is the team's step afterwards. `edit`, the grant
// the CONVERTED transition already takes above.
router.post("/:id/convert", requirePermission(MODULE, "edit"), validator.convert, controller.convert);

module.exports = { basePath: "/quotations", feature: "commercial.quotation", router };
