/**
 * Treasury accounts (MOD-09), gated: /treasury-accounts/*, bank, cash and
 * MoMo accounts (extended in the 0519 revamp). Payment gateways used to sit
 * beside them; they were never used and were removed (owner, 10/12/2026).
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./treasury_account.controller");
const validator = require("./treasury_account.validator");
const { requireTreasuryReader } = require("./treasury_account.access");
const { validate } = require("../_shared/nested");
const { partyCommon } = require("@praxis/shared");

const MODULE = "MOD-09";

/**
 * D4 (owner, 15/12/2026): the list stays on `view` for the account pickers
 * on other screens, and answers a reader without the wider right with picker
 * columns only. Everything that shows money or papers needs `view` AND
 * (Treasury `edit` OR Journals `view`): treasury_account.access.js.
 */
const reader = [requirePermission(MODULE, "view"), requireTreasuryReader];

const treasuryRouter = express.Router();
treasuryRouter.use(authMiddleware);
treasuryRouter.get("/", requirePermission(MODULE, "view"), controller.list);
// The chip counts on the Treasury page (T-02). Declared before "/:id".
treasuryRouter.get("/summary", ...reader, controller.summary);
// Transact › Treasury › Accounts, the position board (TRX-61). Balances, so the
// D4 reader gate, as the 360. Declared before "/:id".
treasuryRouter.get("/positions", ...reader, controller.positions);
treasuryRouter.get("/:id", ...reader, controller.get);
treasuryRouter.get("/:id/360", ...reader, controller.dossier);
// The ledger lines behind the 360's movement tiles, a page at a time. Same
// gate as the 360, which already shows the account's recent lines.
treasuryRouter.get("/:id/lines", ...reader, validator.linesQuery, controller.lines);
// What an amount is on this account at the day's rate (E2E-95). It says rates
// and nothing the account holds, so it follows the screens that record money:
// payment requests, client advances, receipts, loans.
const records = ["MOD-49", "MOD-50", "MOD-52", "MOD-53"].map((m) => [m, "view"]);
treasuryRouter.get("/:id/exchange", requireAnyPermission([[MODULE, "view"], ...records]), validator.exchangeQuery, controller.exchange);
treasuryRouter.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
treasuryRouter.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
treasuryRouter.post("/:id/active",  requirePermission(MODULE, "edit"), validator.setActive, controller.setActive);
treasuryRouter.post("/:id/primary", requirePermission(MODULE, "edit"), controller.setPrimary);
treasuryRouter.post("/:id/verify",  requirePermission(MODULE, "edit"), controller.verify);
treasuryRouter.post("/:id/unverify",requirePermission(MODULE, "edit"), controller.unverify);
treasuryRouter.post("/:id/reverse-entry", requirePermission(MODULE, "approve"), validator.reverseEntry, controller.reverseEntry);
// D2: a change waiting for the Treasury chain, decided from the 360's Pending
// Approval card. The chain step's role decides (or, with no chain left, the
// `approve` grant), never the requester: _shared/actions.js makeDecide.
treasuryRouter.post("/:id/change-requests/:crid/approve", requirePermission(MODULE, "view"), validate(partyCommon.changeDecision), controller.approveChange);
treasuryRouter.post("/:id/change-requests/:crid/reject", requirePermission(MODULE, "view"), validate(partyCommon.changeDecision), controller.rejectChange);

// Documents (PR-03, Audit #1, #2)
treasuryRouter.get("/:id/documents", ...reader, controller.listDocuments);
treasuryRouter.post("/:id/documents", requirePermission(MODULE, "edit"), validator.createDocument, controller.createDocument);
treasuryRouter.delete("/:id/documents/:docId", requirePermission(MODULE, "edit"), controller.removeDocument);
treasuryRouter.post("/:id/documents/:docId/verify", requirePermission(MODULE, "edit"), controller.verifyDocument);
// The file behind a document record (meeting 5): the client uploads to the vault
// first, then links the returned vault id here.
treasuryRouter.post("/:id/documents/:docId/scan", requirePermission(MODULE, "edit"), validator.attachDocumentScan, controller.attachDocumentScan);
// Meeting 5 — the letter to the bank naming who signs, generated and filed.
treasuryRouter.post("/:id/authorisation-letter", requirePermission(MODULE, "edit"), validator.authorisationLetter, controller.authorisationLetter);

// Signatories (PR-03, Audit #3)
treasuryRouter.get("/:id/signatories", ...reader, controller.listSignatories);
treasuryRouter.post("/:id/signatories", requirePermission(MODULE, "edit"), validator.createSignatory, controller.createSignatory);
treasuryRouter.patch("/:id/signatories/:sigId", requirePermission(MODULE, "edit"), validator.updateSignatory, controller.updateSignatory);
treasuryRouter.delete("/:id/signatories/:sigId", requirePermission(MODULE, "edit"), controller.removeSignatory);

const router = express.Router();
router.use("/treasury-accounts", treasuryRouter);

module.exports = { basePath: "/", feature: null, router };
