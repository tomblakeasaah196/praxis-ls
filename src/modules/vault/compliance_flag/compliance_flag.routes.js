/** Compliance Checker (MOD-65). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./compliance_flag.controller");
const validator = require("./compliance_flag.validator");
const { deprecate } = require("../../../middleware/api-version");

const MODULE = "MOD-65";
const CLIENTS = "MOD-03";
const router = express.Router();
router.use(authMiddleware);
router.get("/catalogue", requirePermission(MODULE, "view"), controller.catalogue);
router.get("/board", requirePermission(MODULE, "view"), controller.board);
router.get("/waivers", requirePermission(MODULE, "view"), controller.waivers);
router.get("/", requirePermission(MODULE, "view"), controller.list);
router.post("/run", requirePermission(MODULE, "edit"), validator.run, controller.run);
// Waive replaces Resolve: a reason is required, and the waiver keeps the flag
// closed. Resolve only stamped resolved_at, and the next sync raised it again.
router.post("/:id/waive", requirePermission(MODULE, "edit"), validator.waive, controller.waive);
// The old Resolve, kept for one window as an alias of Waive: it now needs the
// same reason, because closing a flag without one was the defect.
const resolveSunset = deprecate({
  sunset: "2027-03-31",
  replacement: "/api/tenant/compliance/:id/waive",
  reason: "Resolve is now Waive, and a reason is required.",
});
router.post("/:id/resolve", resolveSunset, requirePermission(MODULE, "edit"), validator.waive, controller.waive);
router.post("/waivers/:id/revoke", requirePermission(MODULE, "edit"), controller.revokeWaiver);
// "Received by Email" on a client's Documents tab (31/12/2026). The files are
// the client's papers, so they take the client's own grants (MOD-03), as the
// Documents tab does; who wrote and the email itself ask for Mail as well,
// which the controller reads. Match writes a document as Add Document does.
router.get("/parties/client/:partyId/email-papers", requirePermission(CLIENTS, "view"), controller.emailPapers);
router.get("/parties/client/:partyId/email-papers/:attachmentId/preview", requirePermission(CLIENTS, "view"), validator.emailPaper, controller.emailPaperPreview);
router.get("/parties/client/:partyId/email-papers/:attachmentId/download", requirePermission(CLIENTS, "view"), validator.emailPaper, controller.emailPaperDownload);
router.post("/parties/client/:partyId/email-papers/:attachmentId/match", requirePermission(CLIENTS, "create"), requirePermission(CLIENTS, "edit"), validator.emailPaper, validator.matchEmailPaper, controller.matchEmailPaper);
router.post("/parties/client/:partyId/email-papers/:attachmentId/dismiss", requirePermission(CLIENTS, "edit"), validator.emailPaper, controller.dismissEmailPaper);
// Recompute one party's flags after an upload made from the card.
router.post("/parties/:kind/:partyId/sync", requirePermission(MODULE, "edit"), controller.syncParty);
// Request by email, from a connected mailbox, and what comes back. A CLIENT is
// also asked from its own Documents tab, by whoever runs its portal (MOD-29):
// it is the grant that tab asked for before it sent an email.
const ASK_CLIENT = requireAnyPermission([[MODULE, "edit"], ["MOD-29", "edit"]]);
const asClient = (req, _res, next) => {
  req.params.kind = "client";
  next();
};
router.get("/parties/client/:partyId/request-options", ASK_CLIENT, asClient, controller.requestOptions);
router.post("/parties/client/:partyId/requests", ASK_CLIENT, asClient, validator.documentRequest, controller.request);
router.get("/parties/:kind/:partyId/request-options", requirePermission(MODULE, "edit"), controller.requestOptions);
router.post("/parties/:kind/:partyId/requests", requirePermission(MODULE, "edit"), validator.documentRequest, controller.request);
router.get("/requests/:id/chase", requirePermission(MODULE, "edit"), controller.chaseOptions);
router.post("/requests/:id/chase", requirePermission(MODULE, "edit"), validator.chase, controller.chase);
router.post("/received/:id/approve", requirePermission(MODULE, "edit"), validator.approveReceived, controller.approve);
router.post("/received/:id/send-back", requirePermission(MODULE, "edit"), validator.sendBack, controller.sendBack);

module.exports = { basePath: "/compliance", feature: null, router };
