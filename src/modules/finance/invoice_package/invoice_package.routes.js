/**
 * The supporting bills of a final invoice, and the package the client is sent
 * (BIL-05). Part of issuing one, so it takes the same rights: MOD-51, view to
 * read it and edit to prepare, submit and send it. Approving is its chain's.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { singleFile } = require("../../../shared/http/upload.middleware");
const controller = require("./invoice_package.controller");
const validator = require("./invoice_package.validator");

const MODULE = "MOD-51";
const VIEW = requirePermission(MODULE, "view");
const EDIT = requirePermission(MODULE, "edit");

const router = express.Router();
router.use(authMiddleware);
// Whether a file can be invoiced yet, and why not: `?dossier_id=`.
router.get("/file-ready", VIEW, controller.fileReady);
// `:id` is the invoice's own id.
router.get("/:id", VIEW, controller.get);
// Opens every ticked document and says which ones cannot be read.
router.get("/:id/check", VIEW, controller.check);
router.get("/:id/pdf", VIEW, controller.preview);
router.get("/:id/documents", EDIT, controller.documents);
router.post("/:id/bills", EDIT, validator.addBill, controller.addBill);
// The body is parsed by the upload, so it comes before the validator.
router.post("/:id/bills/upload", EDIT, singleFile("file"), validator.uploadBill, controller.uploadBill);
router.patch("/:id/bills/:docId", EDIT, validator.changeBill, controller.changeBill);
router.delete("/:id/bills/:docId", EDIT, validator.removeBill, controller.removeBill);
router.put("/:id/reasons", EDIT, validator.giveReason, controller.giveReason);
router.post("/:id/submit", EDIT, validator.nothing, controller.submit);
router.post("/:id/withdraw", EDIT, validator.nothing, controller.withdraw);
router.get("/:id/send", EDIT, controller.sendDefaults);
router.get("/:id/conversations", EDIT, controller.conversations);
router.post("/:id/send", EDIT, validator.send, controller.send);
router.get("/:id/sent/:sendId", VIEW, controller.sentFile);

module.exports = { basePath: "/invoice-packages", feature: "accounting.core", router };
