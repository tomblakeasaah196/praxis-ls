"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireTransitionPermission, requireLifecyclePermissionOnPatch } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./inbound_intake.controller");
const { singleFile } = require("../../../shared/http/upload.middleware");
const validator = require("./inbound_intake.validator");
const MODULE = "MOD-25";

/**
 * Inbound intake routes — the contact enquiry desk (F9,
 * doc/SALES_CRM_FEATURES.md), shown as General Enquiries.
 *
 * PER-STATE RBAC. Reading, answering and closing an enquiry are all `edit`, and
 * this is a deliberate departure from the F6 pattern where the state that ENDS
 * the record needs `approve`. CLOSED is not terminal here — rules.NEXT reopens
 * it to READ — so closing is a reversible tidy-up, not a decision. Requiring
 * `approve` to close a piece of junk mail would mean nobody clears the desk.
 * Anything unmapped still falls back to `approve`, so a state added later fails
 * closed.
 */
const TRANSITION_ACTION = transitionActions.inboundIntakeTransition;

const router = express.Router();
router.use(authMiddleware);

/* ─── enquiries ───────────────────────────────────────────────────────────── */

router.get("/enquiries", requirePermission(MODULE, "view"), controller.listEnquiries);
router.get("/enquiries/export.csv", requirePermission(MODULE, "view"), controller.exportCsv);
// The tile and type vocabulary the register renders, so the screen does not keep
// its own copy of the status list and drift from the one the API partitions on.
router.get("/enquiries/tiles", requirePermission(MODULE, "view"), controller.tiles);
router.get("/enquiries/:id", requirePermission(MODULE, "view"), controller.getEnquiry);
// A file a website visitor attached (14620). Served only through its message,
// so the permission that reads the message is the one that reads its files.
router.get("/enquiries/:id/attachments/:docId", requirePermission(MODULE, "view"), controller.attachment);
// Settings › Website › Messages › Send Test: a real email to the website inbox
// through the configured sender. A settings action, so the settings grant.
router.post("/website-mail/test", requirePermission("MOD-70", "edit"), controller.testWebsiteMail);

router.post("/enquiries", requirePermission(MODULE, "create"), validator.enquiry, controller.createEnquiry);
router.patch("/enquiries/:id", requirePermission(MODULE, "edit"), validator.update,
  requireLifecyclePermissionOnPatch(MODULE, TRANSITION_ACTION, { field: "status" }), controller.updateEnquiry);

// Opening the drawer marks NEW -> READ. `edit` rather than `view`: it writes.
router.post("/enquiries/:id/read", requirePermission(MODULE, "edit"), controller.markRead);
router.post("/enquiries/:id/transition", validator.transition, requireTransitionPermission(MODULE, TRANSITION_ACTION), controller.transition);
router.get("/enquiries/:id/reply-window", requirePermission(MODULE, "edit"), controller.replyWindow);
router.post("/enquiries/:id/respond", requirePermission(MODULE, "edit"), validator.respond, controller.respond);
// 14623: a file for a reply, uploaded before the reply is sent (multipart).
router.post("/enquiries/:id/reply-attachments", requirePermission(MODULE, "edit"), singleFile("file"), controller.stageReplyAttachment);
router.post("/enquiries/:id/triage", requirePermission(MODULE, "edit"), validator.triage, controller.triage);

// MOVED 2026-08-04 — audit API F-6. This mounted on "/inbound", the same
// basePath as wms/inbound. Two unrelated products shared one namespace and only
// worked because their path sets happened to be disjoint and sales was
// discovered first; the module-loader now fails at boot on any such collision.
//
// It was already observably wrong: with WMS disabled for a tenant,
// GET /inbound 403'd FEATURE_DISABLED while GET /inbound/enquiries returned 200
// on the same prefix, and the two enforced different permission modules
// (MOD-25 here, MOD-33 there) on one URL space.
//
// BREAKING: /api/tenant/inbound/enquiries* is now
//           /api/tenant/intake/enquiries*
// Client updated in the same commit (client/src/features/sales/pages.tsx).
// WMS keeps /inbound, which is the one that matches its module name.
//
// F9 KEPT THIS PREFIX rather than moving the desk to /enquiries. A second live
// URL for the same register — the old one still answering with three statuses
// and no KPI — is precisely the "two ways to compute the same thing" defect
// this build exists to remove, and a rename would have created one for as long
// as any caller lagged behind.
module.exports = { basePath: "/intake", feature: null, router };
