/** Supplier / partner master (MOD-04). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { mountNested, validate } = require("../_shared/nested");
const { partyCommon } = require("@praxis/shared");
const controller = require("./supplier_master.controller");
const validator = require("./supplier_master.validator");

const MODULE = "MOD-04";
const router = express.Router();
router.use(authMiddleware);

// Smart Copy conversion — a client id in, a draft supplier out.
router.post("/convert-from-client/:id", requirePermission(MODULE, "create"), controller.convert);

// Non-blocking duplicate detection (§5.1) — static prefix, before /:id.
router.post("/dedupe-check", requirePermission(MODULE, "view"), validate(partyCommon.dedupeCheck), controller.dedupeCheck);

// Bulk import from the Excel template (D7, 14/12/2026). Static prefix, before
// /:id, so "import" is never read as an id. The template needs `create`. The
// preview writes nothing but still needs `create` AND `edit`: a matched row
// fills the empty fields of a record on file, and a role that could not make
// that change has no business reading what it would change. Commit needs both
// because one file creates and fills.
router.get("/import/template", requirePermission(MODULE, "create"), controller.importTemplate);
router.post("/import/preview", requirePermission(MODULE, "create"), requirePermission(MODULE, "edit"), validate(partyCommon.importUpload), controller.importPreview);
router.post("/import/commit", requirePermission(MODULE, "create"), requirePermission(MODULE, "edit"), validate(partyCommon.importCommit), controller.importCommit);

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/360", requirePermission(MODULE, "view"), controller.dossier);
router.get("/:id/aging", requirePermission(MODULE, "view"), controller.agingDetail);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
// Discard a DRAFT supplier with no history (A-06), as a client draft is
// discarded: the register's `delete` right; the check lets the screen say
// "Deactivate instead" before asking to confirm.
router.get("/:id/discard-check", requirePermission(MODULE, "delete"), controller.discardCheck);
router.delete("/:id", requirePermission(MODULE, "delete"), controller.discard);

// Manual hard block (reason required); verify doubles as AVL-approval and is the
// digital-scan gate (Hard Rule 9).
router.post("/:id/block", requirePermission(MODULE, "edit"), validate(partyCommon.blockReason), controller.block);
router.post("/:id/unblock", requirePermission(MODULE, "edit"), controller.unblock);
router.post("/:id/verify", requirePermission(MODULE, "edit"), controller.verify);

// Governed merge (§5.2): raised with `edit`; in LIVE the register's chain decides it
// change request; in TEST/sandbox it merges directly. Preview is read-only.
router.post("/:id/merge-preview", requirePermission(MODULE, "view"), validate(partyCommon.mergeRequest), controller.mergePreview);
router.post("/:id/merge", requirePermission(MODULE, "edit"), validate(partyCommon.mergeRequest), controller.merge);
// Copy chosen sections from a converted party's linked origin (§6).
router.post("/:id/copy-from-origin", requirePermission(MODULE, "edit"), validate(partyCommon.cloneFromOrigin), controller.cloneFromOrigin);
// Decisions from the 360's Pending Approval card (D1). Who may decide is the
// chain's step (its role, or the approve grant), checked in the handler on the
// task itself, exactly as Control · Approvals checks it.
router.post("/:id/change-requests/:crid/approve", requirePermission(MODULE, "view"), validate(partyCommon.changeDecision), controller.approveChange);
router.post("/:id/change-requests/:crid/reject", requirePermission(MODULE, "view"), validate(partyCommon.changeDecision), controller.rejectChange);
// Masked-bank reveal (§3.5) — finance/CEO enforced in the handler; audited.
router.post("/:id/banks/:bankId/reveal", requirePermission(MODULE, "view"), controller.revealBank);

// Nested collections under /:id/*.
mountNested(router, { kind: "supplier", moduleKey: MODULE, parentTable: "supplier_master", parentPk: "supplier_id" });

module.exports = { basePath: "/suppliers", feature: null, router };
