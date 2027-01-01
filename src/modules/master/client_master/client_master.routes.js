/** Client master (MOD-03). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { mountNested, validate } = require("../_shared/nested");
const { mountSignatories } = require("../party_signatory/party_signatory.mount");
const { partyCommon } = require("@praxis/shared");
const controller = require("./client_master.controller");
const validator = require("./client_master.validator");

const MODULE = "MOD-03";
const router = express.Router();
router.use(authMiddleware);

// Smart Copy conversion — a supplier id in, a draft client out. Registered
// before the /:id family; its static prefix keeps it unambiguous either way.
router.post("/convert-from-supplier/:id", requirePermission(MODULE, "create"), controller.convert);

// Non-blocking duplicate detection (§5.1) — static prefix, before /:id.
router.post("/dedupe-check", requirePermission(MODULE, "view"), validate(partyCommon.dedupeCheck), controller.dedupeCheck);

// Who can be named account manager (PR 3, 14200) — the account manager
// picker's search, gated like naming one. Static prefix, before /:id.
// F-11: New Client offers the picker, so a role that may only CREATE a client
// (Sales) reads it too; the list is names and job titles of app users.
router.get("/account-manager-candidates", requireAnyPermission([[MODULE, "create"], [MODULE, "edit"], ["MOD-64C", "edit"]]), controller.accountManagerCandidates);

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
router.get("/:id/credit", requirePermission(MODULE, "view"), controller.creditCheck);
// The account manager (PR 3, 14200). Readable by anyone who can see the client
// or answer its messages; set by the client master's editors OR by the people
// who answer the Client inbox (MOD-64C) — sales and operations assign who looks
// after a client, and they do not hold the master's edit right. The two grants
// are equivalent in power for this one field, which is what
// requireAnyPermission asks of its members.
router.get("/:id/account-manager", requireAnyPermission([[MODULE, "view"], ["MOD-64C", "view"]]), controller.accountManager);
router.put("/:id/account-manager", requireAnyPermission([[MODULE, "edit"], ["MOD-64C", "edit"]]), validator.accountManager, controller.setAccountManager);
// Who is told about this client (tenant review 29 Sep 2026, D7): the account
// manager, the CEO-role users and the "Also notify" people — read and edited
// under the same grants as the account manager, for the same reason.
router.get("/:id/told", requireAnyPermission([[MODULE, "view"], ["MOD-64C", "view"]]), controller.told);
router.put("/:id/also-notify", requireAnyPermission([[MODULE, "edit"], ["MOD-64C", "edit"]]), validator.alsoNotify, controller.setAlsoNotify);
router.get("/:id/360", requirePermission(MODULE, "view"), controller.dossier);
router.get("/:id/aging", requirePermission(MODULE, "view"), controller.agingDetail);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
// Discard a DRAFT client with no history (meeting 6, 3.6) — the client
// master's `delete` right. Anything with history is refused ("Deactivate
// instead"); the check lets the screen say so before asking to confirm.
router.get("/:id/discard-check", requirePermission(MODULE, "delete"), controller.discardCheck);
router.delete("/:id", requirePermission(MODULE, "delete"), controller.discard);

// Block, Unblock, Verify and Merge (D1, 14/12/2026): raised by anyone with
// the register's `edit` grant; in LIVE the register's approval chain decides
// them, in TEST they apply at once. Verify is the digital-scan gate (Hard Rule 9).
router.post("/:id/block", requirePermission(MODULE, "edit"), validate(partyCommon.blockReason), controller.block);
router.post("/:id/unblock", requirePermission(MODULE, "edit"), controller.unblock);
router.put("/:id/public-reference-consent", requirePermission(MODULE, "approve"), validator.consent, controller.setPublicReferenceConsent);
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

// Nested collections: contacts, addresses, banks, documents, registrations,
// beneficial-owners under /:id/*.
mountNested(router, { kind: "client", moduleKey: MODULE, parentTable: "client_master", parentPk: "client_id" });
// Who may sign for it (SIG-23).
mountSignatories(router, { kind: "client", moduleKey: MODULE });

module.exports = { basePath: "/clients", feature: null, router };
