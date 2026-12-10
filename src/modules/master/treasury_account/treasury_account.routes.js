/**
 * Treasury accounts (MOD-09), gated: /treasury-accounts/*, bank, cash and
 * MoMo accounts (extended in the 0519 revamp). Payment gateways used to sit
 * beside them; they were never used and were removed (owner, 10/12/2026).
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./treasury_account.controller");
const validator = require("./treasury_account.validator");

const MODULE = "MOD-09";

const treasuryRouter = express.Router();
treasuryRouter.use(authMiddleware);
treasuryRouter.get("/", requirePermission(MODULE, "view"), controller.list);
treasuryRouter.get("/:id", requirePermission(MODULE, "view"), controller.get);
treasuryRouter.get("/:id/360", requirePermission(MODULE, "view"), controller.dossier);
// The ledger lines behind the 360's movement tiles, a page at a time. Same
// gate as the 360, which already shows the account's recent lines.
treasuryRouter.get("/:id/lines", requirePermission(MODULE, "view"), validator.linesQuery, controller.lines);
treasuryRouter.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
treasuryRouter.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
treasuryRouter.post("/:id/active",  requirePermission(MODULE, "edit"), validator.setActive, controller.setActive);
treasuryRouter.post("/:id/primary", requirePermission(MODULE, "edit"), controller.setPrimary);
treasuryRouter.post("/:id/verify",  requirePermission(MODULE, "edit"), controller.verify);
treasuryRouter.post("/:id/unverify",requirePermission(MODULE, "edit"), controller.unverify);
treasuryRouter.post("/:id/reverse-entry", requirePermission(MODULE, "approve"), validator.reverseEntry, controller.reverseEntry);

// Documents (PR-03, Audit #1, #2)
treasuryRouter.get("/:id/documents", requirePermission(MODULE, "view"), controller.listDocuments);
treasuryRouter.post("/:id/documents", requirePermission(MODULE, "edit"), validator.createDocument, controller.createDocument);
treasuryRouter.delete("/:id/documents/:docId", requirePermission(MODULE, "edit"), controller.removeDocument);
treasuryRouter.post("/:id/documents/:docId/verify", requirePermission(MODULE, "edit"), controller.verifyDocument);
// The file behind a document record (meeting 5): the client uploads to the vault
// first, then links the returned vault id here.
treasuryRouter.post("/:id/documents/:docId/scan", requirePermission(MODULE, "edit"), validator.attachDocumentScan, controller.attachDocumentScan);
// Meeting 5 — the letter to the bank naming who signs, generated and filed.
treasuryRouter.post("/:id/authorisation-letter", requirePermission(MODULE, "edit"), validator.authorisationLetter, controller.authorisationLetter);

// Signatories (PR-03, Audit #3)
treasuryRouter.get("/:id/signatories", requirePermission(MODULE, "view"), controller.listSignatories);
treasuryRouter.post("/:id/signatories", requirePermission(MODULE, "edit"), validator.createSignatory, controller.createSignatory);
treasuryRouter.patch("/:id/signatories/:sigId", requirePermission(MODULE, "edit"), validator.updateSignatory, controller.updateSignatory);
treasuryRouter.delete("/:id/signatories/:sigId", requirePermission(MODULE, "edit"), controller.removeSignatory);

const router = express.Router();
router.use("/treasury-accounts", treasuryRouter);

module.exports = { basePath: "/", feature: null, router };
