/**
 * Portals. Access management (grant/revoke/list) is IAM-gated (MOD-67), and the
 * client view is additionally feature-gated (portal.client, MOD-29). There are
 * two portals since SET-19 (10/12/2026): Client and Auditor. An auditor reads
 * the full Audit Log, which staff already open at Control > Audit Log, so it
 * has no staff preview here. External-user auth is a separate surface.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { requirePermission } = require("../../middleware/rbac");
const { requireFeature } = require("../../middleware/feature-gate");
const controller = require("./portal.controller");
const validator = require("./portal.validator");

const router = express.Router();
router.use(authMiddleware);

// Access management (IAM)
router.get("/access", requirePermission("MOD-67", "view"), controller.listAccess);
router.post("/access", requirePermission("MOD-67", "edit"), validator.grant, controller.grant);
router.post("/access/:id/auditor", requirePermission("MOD-67", "edit"), validator.auditor, controller.updateAuditor);
router.post("/access/:id/revoke", requirePermission("MOD-67", "edit"), controller.revoke);
// A client-team member's scope and admin flag (14150).
router.post("/access/:id/team", requirePermission("MOD-67", "edit"), validator.team, controller.setTeamRole);
router.get("/access/check", requirePermission("MOD-67", "view"), controller.check);
// Which portals are switched on (Control audit P-04, 15/12/2026): the client
// portal is off on a new company, and Portal Access offered Add Client Login,
// which the client routes then refused as switched off.
router.get("/access/portals", requirePermission("MOD-67", "view"), controller.portals);
// An auditor's conversations in Smart Comms (SET-19), read only, for the people
// who oversee auditors: Portal Access managers, and the CEO, who passes every
// check. Owner answer: "Portal Access managers too". `edit`, not `view`: what
// staff said to an auditor is for the people who decide who audits.
const auditorChat = require("./portal_auditor.controller");
router.get("/access/:id/conversations", requirePermission("MOD-67", "edit"), auditorChat.oversight);
router.get("/access/:id/conversations/:groupId/messages", requirePermission("MOD-67", "edit"), auditorChat.oversightMessages);
router.get("/access/:id/conversations/:groupId/files/:attachmentId", requirePermission("MOD-67", "edit"), auditorChat.oversightFile);

// Scoped data views
router.get("/client", requireFeature("portal.client"), requirePermission("MOD-29", "view"), controller.staffClient);
// A client's own file: visible stages, committed dates, and the assumptions
// those dates depend on.
router.get("/client/dossier/:dossierId", requireFeature("portal.client"), requirePermission("MOD-29", "view"), controller.staffClientChain);
// Meeting 5 — one issued invoice, grouped by family, for the staff preview.
router.get("/client/invoice/:invoiceId", requireFeature("portal.client"), requirePermission("MOD-29", "view"), controller.staffClientInvoice);

module.exports = { basePath: "/portals", feature: null, router };
