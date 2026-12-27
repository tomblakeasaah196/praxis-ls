/** Document vault (MOD-64) — auth-gated reads + confidential download (not the
 *  public /media mount). SQL in the repo; gated per CONVENTIONS. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { AppError } = require("../../../utils/errors");
const controller = require("./document_vault.controller");
const service = require("./document_vault.service");
const { filedUnder } = require("./document_vault.filing");
const validator = require("./document_vault.validator");
const { singleFile } = require("../../../shared/http/upload.middleware");
const { deprecate } = require("../../../middleware/api-version");

const MODULE = "MOD-64";
const router = express.Router();
router.use(authMiddleware);
/**
 * SEC-M3 — authority follows the RECORD, not the screen.
 *
 * `GET /:id` and `/:id/download` required MOD-64 `view` and nothing else. The
 * vault holds contracts, payslips, ID documents and signed PDFs across HR,
 * finance and operations, so anyone granted MOD-64 for any legitimate reason —
 * an operations clerk who needs to read shipping paperwork — could enumerate
 * and download **every document in the tenant, including HR files about their
 * colleagues**. The `field_visibility` layer masks FIELDS and has no document
 * analogue; the `/media` mount is correctly gated (`shared/http/media-guard.js`)
 * and the gap was always the granularity behind it, not the mount.
 *
 * This is the same principle `document-templates` already implements via
 * `moduleKeyForDocType` (template.routes.js) and `approval_task.module_key`
 * (0488): a payslip needs the payroll grant, a purchase request needs MOD-62.
 *
 * THE DIFFERENCE, and why this could not simply reuse that middleware: there
 * the doc type is in the URL, so the module is known before any I/O. Here it is
 * a column on the row, so the record must be loaded FIRST and the grant checked
 * against what it turns out to be. That ordering is the whole implementation.
 *
 * MOD-64 still passes, deliberately. It is the vault administrator's grant, and
 * revoking that in the same change would break the people whose job is the
 * vault itself — a silent lockout dressed as a security fix. The tightening
 * that matters is that MOD-64 is no longer the ONLY way in, and no longer a
 * skeleton key for departments a holder has no grant on.
 */
function requireDocumentPermission(action) {
  return async function documentRecordRbac(req, _res, next) {
    if (!req.user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);

    // C-2: the decision itself now lives in the SERVICE
    // (`service.assertDocumentAccess`), so callers outside this router — mail's
    // attach-from-vault, principally — get the same rule instead of reaching
    // past it to a bare `service.get`. This middleware is the HTTP shape of it.
    // The CEO goes through it too: they read every document but a private one
    // (a certified conversation somebody else asked for), and only the service
    // knows which those are.
    //
    // Not found is still the controller's answer to give, with its own shape:
    // `assertDocumentAccess` returns null rather than throwing, so this
    // deliberately does NOT leak existence through the authorisation path.
    //
    // One after the other, NEVER nested: `req.tenantDb` and `req.identityDb`
    // share one connection and re-pin its search_path, so a nested pair hands
    // both callbacks the same client pinned to LIVE. In TEST the document was
    // then looked up on LIVE, was not found, and the check let the request
    // through to a controller that read it from TEST.
    const reach = await req.identityDb((identityClient) => service.readerReach(identityClient, req.user, action));
    await req.tenantDb((docClient) => service.assertDocumentReach(docClient, reach, req.params.id, req.user));
    return next();
  };
}

/**
 * Who may attach a document: whoever may work on the record it goes to
 * (document_vault.filing.js), and the vault's own `create` for anything.
 *
 * Asked twice. Before a byte of the file is read, somebody who holds none of
 * these rights is turned away. Once the body says which record the document is
 * for, the right on THAT record is the one that counts, so the first question
 * never decides anything by itself.
 *
 * The checks keep this router's own module as their tag. The rights they ask
 * for belong to other modules, and a route of the vault must not read as one of
 * theirs: with Operations switched off for a company, its screens would go on
 * being offered (shared/http/feature-modules.js).
 */
const ATTACH = {
  vault: requirePermission(MODULE, "create"),
  cost: requireAnyPermission([[MODULE, "create"], ["MOD-76", "edit"]]),
  file: requireAnyPermission([[MODULE, "create"], ["MOD-29", "edit"]]),
};
const mayAttachSomething = requireAnyPermission([[MODULE, "create"], ["MOD-76", "edit"], ["MOD-29", "edit"]]);
const ofTheVault = (check) => Object.assign(check, { moduleKey: MODULE });
const attachingRbacCheck = ofTheVault(function attachingRbacCheck(req, res, next) {
  return mayAttachSomething(req, res, next);
});
const recordRbacCheck = ofTheVault(async function recordRbacCheck(req, res, next) {
  const under = await req.tenantDb((c) => filedUnder(c, req.body));
  return ATTACH[under](req, res, next);
});

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/tiles", requirePermission(MODULE, "view"), controller.tiles);
// Who opened, downloaded, uploaded or archived what: the vault administrators,
// MOD-64 approve (DOC-06: edit is the grant everyone holds to upload).
router.get("/activity", requirePermission(MODULE, "approve"), controller.activity);
router.get("/:id/activity", requirePermission(MODULE, "view"), requireDocumentPermission("view"), controller.docActivity);
router.get("/types", requirePermission(MODULE, "view"), controller.types);
router.get("/:id/versions", requirePermission(MODULE, "view"), requireDocumentPermission("view"), controller.versions);
router.get("/:id", requirePermission(MODULE, "view"), requireDocumentPermission("view"), controller.get);
router.get("/:id/download", requirePermission(MODULE, "view"), requireDocumentPermission("view"), controller.download);
// The preview window (DOC-05): the same two checks as download, because a
// preview IS the file. An Office file comes back as a PDF converted here.
router.get("/:id/preview", requirePermission(MODULE, "view"), requireDocumentPermission("view"), controller.preview);
// Writes: upload a document and soft-delete (archive).
//
// `singleFile` must run BEFORE the validator: multipart bodies are parsed by
// multer, and until it has run req.body is empty for those requests. It is a
// no-op for a JSON request, so the legacy base64 transport is untouched.
router.post("/", attachingRbacCheck, singleFile("file"), validator.create, recordRbacCheck, controller.create);
// Archiving a file asks the same of the person as changing it: they must be
// able to reach it through its record, not only hold the vault's delete grant.
// Remove (10/12/2026): Archive is gone; every removal goes to the Trash. The
// grant is checked per document by the controller (delete on MOD-64, or on
// MOD-03 / MOD-04 for client and supplier documents), so a route-level
// `delete` on MOD-64 would wrongly refuse a client manager.
router.post("/remove", requirePermission(MODULE, "view"), validator.remove, controller.remove);
// The old Archive route, kept for a PWA tab still running a build from before
// 10/12/2026 whose Archive button calls it. It does what Remove does for that
// one document, never the old archive, so an old tab gets today's behaviour.
const archiveSunset = deprecate({
  sunset: "2027-01-09",
  replacement: "POST /api/tenant/documents/remove",
  reason: "Archive was replaced by Remove, which sends a document to the 30-day Trash.",
});
router.delete("/:id", requirePermission(MODULE, "view"), archiveSunset, controller.removeOne);
// The Library Trash (DOC-15). Restore: whoever may remove that kind of
// document, checked in the controller from the row. Delete for good: Full on
// the vault (owner answer 6, 10/12/2026).
router.post("/:id/restore", requirePermission(MODULE, "view"), requireDocumentPermission("view"), controller.restore);
router.delete("/:id/forever", requirePermission(MODULE, "delete"), requireDocumentPermission("view"), controller.destroy);

module.exports = { basePath: "/documents", feature: null, router };
