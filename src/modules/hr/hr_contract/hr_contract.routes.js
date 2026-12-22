/** HR contract routes — RBAC-gated (MOD-12) + feature "hr".
 * Lifecycle: DRAFT → ISSUED → SIGNED → ENDED via POST /:id/status. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireTransitionPermission, requireLifecyclePermissionOnPatch } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./hr_contract.controller");
const validator = require("./hr_contract.validator");
const { deprecate } = require("../../../middleware/api-version");

const M = "MOD-12";
/**
 * API F-21. This lifecycle was gated by ONE flat permission for every target
 * state, so advancing a record and ending it required the same grant — and an
 * administrator reading the permission matrix could not tell which was which.
 * Advancing is `edit`; a decision that ends the record, or that is irreversible
 * outside the system, is `approve`. Anything not listed falls back to `approve`
 * so a state added later fails closed.
 */
const TRANSITION_ACTION = transitionActions.contractStatus;

const router = express.Router();
router.use(authMiddleware);

// Self-service — the caller's own contracts (My HR). No MOD grant: ownership
// is checked against the caller's employee record on every one.
router.get("/mine", controller.mine);
router.get("/mine/:id", controller.mineOne);
router.get("/mine/:id/pdf", controller.minePdf);
/* The person signs their own contract (14830). Confirmed by their passkey,
 * password or an emailed code (signing-proof), which the validator keeps. */
router.post("/mine/:id/sign", validator.sign, controller.mineSign);

/* Contracts › Configure (14830): the tenant's own wording for each kind and
 * language, and the defaults the fields fall back to. Reading is `view`, so an
 * HR officer can see the wording they are drafting with. Changing it is
 * `approve`: it rewrites every contract drafted from now on, which is a
 * decision about the company's legal text, not an edit to a record. The
 * preview writes nothing and is `view`. Declared before `/:id`. */
router.get("/templates", requirePermission(M, "view"), controller.templates);
router.get("/templates/:kind/:language", requirePermission(M, "view"), controller.template);
router.post("/templates/:kind/:language/preview", requirePermission(M, "view"), validator.templatePreview, controller.templatePreview);
router.post("/templates/:kind/:language/preview/pdf", requirePermission(M, "view"), validator.templatePreview, controller.templatePreviewPdf);
router.put("/templates/:kind/:language", requirePermission(M, "approve"), validator.template, controller.saveTemplate);
router.delete("/templates/:kind/:language", requirePermission(M, "approve"), controller.restoreTemplate);
router.get("/config", requirePermission(M, "view"), controller.config);
router.put("/config", requirePermission(M, "approve"), validator.config, controller.saveConfig);

/* What lapses soon. `view`: knowing that six contracts expire this month is
 * ordinary management information, and gating it harder would mean the person
 * who has to act on it cannot see it. Declared before `/:id`. */
router.get("/lapsing", requirePermission(M, "view"), controller.lapsing);

router.get("/", requirePermission(M, "view"), controller.list);
router.post("/", requirePermission(M, "create"), validator.create, controller.create);
router.get("/:id", requirePermission(M, "view"), controller.get);
// API F-17: `update: create.partial()` makes the lifecycle field patchable, so
// PATCH was a second, cheaper route to the same state change. The service
// refuses it now (PEO-19): the gate alone still skipped the freeze and the
// number. The gate stays, so a caller without the grant learns nothing more.
router.patch("/:id", requirePermission(M, "edit"), validator.update,
  requireLifecyclePermissionOnPatch(M, TRANSITION_ACTION, { field: "status" }), controller.update);
// Validator FIRST, so the target state is checked against the enum before it
// selects its own gate.
router.post("/:id/status", validator.status, requireTransitionPermission(M, TRANSITION_ACTION, { field: "status" }), controller.setStatus);
/* Everything the editor opens on, and the live preview of its unsaved state.
 * Both `view`: they write nothing. The preview's body is the editor's
 * state, validated to the same shape a PATCH carries.
 *
 * There is deliberately no `/render` here. The document-template system
 * renders and sends EMPLOYMENT_CONTRACT through the tenant's own letterhead
 * (`POST /document-templates/EMPLOYMENT_CONTRACT/generate`), with the seals and
 * the verify block every other issued document gets; the preview goes through
 * that same service, so the page shown and the PDF printed cannot differ. */
router.get("/:id/workspace", requirePermission(M, "view"), controller.workspace);
router.post("/:id/preview", requirePermission(M, "view"), validator.preview, controller.preview);
router.post("/:id/preview/pdf", requirePermission(M, "view"), validator.preview, controller.previewPdf);
/* Retired with 14830: the review of terms as they stand. The preview returns
 * the same review with the page, so the editor no longer asks for it on its
 * own. Kept, deprecated, so a tab still running an older bundle keeps its
 * review panel until it reloads; same `{ review }` shape, now read from the
 * engine, so the two cannot disagree. */
const reviewSunset = deprecate({
  sunset: "2027-03-31",
  replacement: "/api/tenant/contracts/:id/preview",
  reason: "The contract review is returned with the live preview since 14830.",
});
router.post("/:id/review", requirePermission(M, "view"), reviewSunset, validator.preview, controller.reviewTerms);
/* DRAFTING is `edit`, not `create`: it writes one field of an existing DRAFT
 * and the service refuses anything past that state. It spends a model call
 * against the tenant's AI budget, which is why it is not `view`. */
router.post("/:id/draft", requirePermission(M, "edit"), validator.draft, controller.draftFor);
/* The Company's signature (14830). `approve`: signing binds the company, the
 * same grant the SIGNED transition is gated on. */
router.post("/:id/sign", requirePermission(M, "approve"), validator.sign, controller.signForCompany);
/* The person signs from a link in their email, with no account needed
 * (EMP-04). `edit`: HR sends it from the contract without Signature Requests
 * rights; the company has signed by then (the service refuses otherwise). */
router.get("/:id/send-to-sign", requirePermission(M, "edit"), controller.sendOptions);
router.post("/:id/send-to-sign", requirePermission(M, "edit"), validator.sendToSign, controller.sendToSign);
/* The renewal chain, the employee's other contracts and the signatures, in one
 * read. `view` — it is the page's own furniture. */
router.get("/:id/dossier", requirePermission(M, "view"), controller.dossier);
/* Renewal (10708): creates a NEW DRAFT contract that supersedes this one —
 * `create`, not `edit`, because it is the birth of a record, not a change to
 * one. The renewed contract's own lifecycle gates then apply as usual. */
router.post("/:id/renew", requirePermission(M, "create"), validator.renew, controller.renewFor);

// A draft, and only a draft (the service refuses the rest).
router.delete("/:id", requirePermission(M, "delete"), controller.archive);

module.exports = { basePath: "/contracts", feature: null, router };
