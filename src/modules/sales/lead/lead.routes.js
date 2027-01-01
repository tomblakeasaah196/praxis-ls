"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { readerSteps } = require("../../../middleware/reader-steps");
const { remoteImageLimiter } = require("../../mail/mail/remote-image.http");
const { mountSignatories } = require("../../master/party_signatory/party_signatory.mount");
const controller = require("./lead.controller");
const validator = require("./lead.validator");
const MODULE = "MOD-20";

/**
 * Leads (MOD-20): the company row (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2).
 *
 * Working a company is `edit`: logging what happened, setting and completing
 * its next step, reopening it, making it a client. ARCHIVING it is `approve`,
 * the grant the funnel's LOST always took (API F-21): it ends the record and
 * loses every request still open on it.
 *
 * The lead's own five-step lifecycle and its `/transition` route are gone with
 * it (§4.1); a deal's stage is its request's (`/quote-requests/:id/stage`).
 */
const router = express.Router();
router.use(authMiddleware);
// The next steps Praxis writes itself, in the reader's language.
router.use(readerSteps);
router.get("/", requirePermission(MODULE, "view"), validator.list, controller.list);
// Declared before `/:id` so none is read as an id.
router.get("/duplicates", requirePermission(MODULE, "view"), validator.duplicates, controller.duplicates);
router.post("/clients/:clientId/row", requirePermission(MODULE, "edit"), controller.clientRow);
// The 360° dossier, kept next to the read it extends. `view` is the right gate:
// it aggregates records the caller can already open one screen at a time, and
// the only privileged thing on it — money — is gated separately in the
// controller on finance visibility.
router.get("/:id/360", requirePermission(MODULE, "view"), controller.dossier);
// Request Documents: the checklist and the email's words. Writing the mail is
// the composer's (MOD-72), so reading this asks only the lead's `view`.
router.get("/:id/document-request", requirePermission(MODULE, "view"), validator.documentRequest, controller.documentRequest);
// The company's emails, read by whoever may open the lead; answering is the
// mailbox's (MOD-72), which `can_open` on each conversation says.
router.get("/:id/mails", requirePermission(MODULE, "view"), validator.mails, controller.mails);
router.get("/:id/mails/attachments/:attachmentId", requirePermission(MODULE, "view"), validator.mailFile, controller.mailAttachment);
router.get("/:id/mails/messages/:messageId/remote-image", requirePermission(MODULE, "view"), remoteImageLimiter, validator.mailImage, controller.mailImage);
router.get("/:id/mails/:threadId", requirePermission(MODULE, "view"), validator.mail, controller.mail);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.post("/:id/activities", requirePermission(MODULE, "edit"), validator.activity, controller.logActivity);
router.put("/:id/next-step", requirePermission(MODULE, "edit"), validator.nextStep, controller.setNextStep);
router.post("/:id/next-step/done", requirePermission(MODULE, "edit"), validator.done, controller.done);
router.post("/:id/archive", requirePermission(MODULE, "approve"), validator.archive, controller.archive);
router.post("/:id/reopen", requirePermission(MODULE, "edit"), validator.reopen, controller.reopen);
// Making a client CREATES a client record, so it asks for the client grant too
// (USR-03, 10/12/2026): before, any lead editor could add a client without
// holding Clients create, which is how a role that is view only on clients
// still added them. An accepted quotation makes its client by itself
// (quote_request.win.js) and is not gated here: winning the deal is the act.
router.post(
  "/:id/make-client",
  requirePermission(MODULE, "edit"),
  requirePermission("MOD-03", "create"),
  validator.makeClient,
  controller.makeClient,
);
// Who may sign for it; the list moves to the client it becomes (SIG-23).
mountSignatories(router, { kind: "lead", moduleKey: MODULE });
module.exports = { basePath: "/leads", feature: null, router };
