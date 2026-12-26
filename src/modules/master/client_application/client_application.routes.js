/**
 * The Account Opening Form B2B, staff side (15620): `/api/tenant/client-applications/*`.
 * Under Clients (MOD-03): reading needs `view`, a company's link and settings
 * need `edit` (creating the link also `create`, so Sales can share it), and a
 * decision is checked on the task itself in the handler, as Control ·
 * Approvals checks it.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { AppError } = require("../../../utils/errors");
const controller = require("./client_application.controller");
const v = require("./client_application.validator");

const M = "MOD-03";
const router = express.Router();
router.use(authMiddleware);

// An id that is not a UUID is a link that does not exist, not a database error.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
for (const name of ["entityId", "id", "documentId"]) {
  router.param(name, (req, res, next, value) => (UUID.test(value) ? next() : next(new AppError("NOT_FOUND", "Not found", 404))));
}

// Static prefixes first, so "forms" and "count" are never read as an id.
router.get("/forms", requirePermission(M, "view"), controller.forms);
router.post("/forms/:entityId", requireAnyPermission([[M, "create"], [M, "edit"]]), controller.ensureForm);
router.put("/forms/:entityId", requirePermission(M, "edit"), v.formSettings, controller.updateForm);
router.get("/forms/:entityId/editor", requirePermission(M, "edit"), controller.formEditor);
router.put("/forms/:entityId/layout", requirePermission(M, "edit"), v.publishForm, controller.publishForm);
router.post("/forms/:entityId/rotate", requirePermission(M, "edit"), controller.rotateLink);
router.get("/forms/:entityId/share", requireAnyPermission([[M, "create"], [M, "edit"]]), controller.shareMail);
router.get("/forms/:entityId/blank.pdf", requirePermission(M, "view"), controller.blankPdf);
router.get("/count", requirePermission(M, "view"), controller.count);

router.get("/", requirePermission(M, "view"), v.listQuery, controller.list);
router.get("/:id", requirePermission(M, "view"), controller.get);
router.get("/:id/pdf", requirePermission(M, "view"), controller.pdf);
router.get("/:id/documents/:documentId", requirePermission(M, "view"), controller.document);
// Who may decide is the task's step (its role, or the approve grant), checked in the handler.
router.post("/:id/approve", requirePermission(M, "view"), controller.approve);
router.post("/:id/reject", requirePermission(M, "view"), controller.reject);
router.post("/:id/return", requirePermission(M, "edit"), v.returnForCorrections, controller.returnForCorrections);
router.post("/:id/emails", requirePermission(M, "edit"), controller.sendEmails);

module.exports = { basePath: "/client-applications", feature: null, router };
