/**
 * Document-template routes. Two different audiences share this router, and
 * conflating them was a bug:
 *
 *   · the template STUDIO — list templates, read/save the per-(docType, entity)
 *     config. That is tenant configuration and stays gated on MOD-70 (Settings).
 *
 *   · the document VIEWER — `DocumentPage` (the View button on every finance,
 *     procurement, HR, fleet, WMS and operations record) renders through
 *     `POST /:docType/preview`, and Download PDF through `/generate`. These are
 *     ordinary users reading their own records.
 *
 * Everything was on MOD-70 because the router began life as the Studio. The
 * consequence: opening a purchase request you had just created required the
 * Settings permission, so every non-administrator got "You don't have
 * permission to do this" on their own document, with no way to fix it from
 * their side. Session 16 rolled the View button out across ~20 screens, which
 * multiplied the blast radius.
 *
 * Reading or generating a document now follows the module that OWNS that doc
 * type (`document_vault.types.moduleKeyForDocType`) — a purchase request
 * needs MOD-62 view, an invoice MOD-51 view. Same principle as
 * approval_task.module_key (0488): authority follows the record, not the screen
 * the code happens to live behind.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { AppError } = require("../../../utils/errors");
const identityCache = require("../../../shared/cache/identity-cache");
const { moduleKeyForDocType, alsoReadDocType } = require("../../vault/document_vault/document_vault.types");
const controller = require("./template.controller");
const validator = require("./template.validator");

const M = "MOD-70";
const router = express.Router();
router.use(authMiddleware);

/**
 * Gate on the module that owns `:docType`, resolved per request.
 * `requirePermission` binds its module at mount time, which can't work here
 * because the module depends on the URL. Mirrors it otherwise, CEO bypass
 * included.
 *
 * A REAL RECORD NEEDS THE OWNING MODULE'S GRANT (DT-02). MOD-70 used to pass
 * every one of these routes, so anyone holding Settings view could open the
 * Studio and preview a payslip or an employment contract of a real person.
 * The Studio grant now buys the SAMPLE only: `studio: true` lets MOD-70 in,
 * and `req.docAccess.owning` says whether the caller may see real records, which
 * the handlers below check before they load one.
 */
async function holds(req, moduleKey, column) {
  const roleIds = req.user.role_ids || [];
  return req.identityDb(async (c) => {
    const grants = await identityCache.getGrants(c, { role_ids: roleIds, module: moduleKey });
    return grants.some((g) => g[column] === true);
  });
}

function requireDocTypePermission(action, { studio = false } = {}) {
  return async function docTypeRbac(req, _res, next) {
    if (!req.user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
    if (req.user.is_ceo) {
      req.docAccess = { owning: true };
      return next();
    }
    const owningKey = moduleKeyForDocType(req.params.docType);
    const column = action === "edit" ? "can_update" : "can_read";
    let owning = await holds(req, owningKey, column);
    for (const other of alsoReadDocType(req.params.docType)) owning = owning || (await holds(req, other, column));
    const allowed = owning || (studio && owningKey !== M && (await holds(req, M, "can_read")));
    if (!allowed) {
      throw new AppError(
        "PERMISSION_DENIED",
        `No permission to ${action === "edit" ? "generate" : "view"} ${req.params.docType} documents (needs ${owningKey})`,
        403,
      );
    }
    req.docAccess = { owning };
    return next();
  };
}

/**
 * A contract states the person's pay, so a real one is refused to a reader who
 * may not see salaries on Staff (PEO-07, owner decision 22/12/2026), on every
 * route that shows, prints, sends or attaches it. The Studio's sample is not a
 * person's and stays open. The person reads their own in My HR. A payslip is
 * the same confidence, and follows the same setting (PAY-58, 23/12/2026).
 */
async function requirePayInSight(req, _res, next) {
  const { docType } = req.params;
  if (docType !== "EMPLOYMENT_CONTRACT" && docType !== "PAYSLIP") return next();
  if (!req.params.id && !(req.body && req.body.record_id)) return next();
  if (docType === "PAYSLIP") await require("../../hr/payroll/payroll.pay").assertSeesPayslips(req);
  else await require("../../hr/hr_contract/hr_contract.pay").assertSeesPay(req);
  return next();
}

/** A record named in the body needs the owning module, whatever let the caller in. */
function requireRecordAccess(req, _res, next) {
  if (req.body && req.body.record_id && !(req.docAccess && req.docAccess.owning)) {
    return next(new AppError(
      "PERMISSION_DENIED",
      `Real ${req.params.docType} records need ${moduleKeyForDocType(req.params.docType)}; the Studio previews sample data`,
      403,
    ));
  }
  return next();
}

// ── What each kind of paper may be printed in (LAN-01). ──────────────────────
// Every screen that offers a language asks this first, whoever is reading: two
// letters per document type, nothing of any record, so no module's grant.
router.get("/languages", controller.languages);

// ── Studio: tenant configuration. Settings permission, unchanged. ────────────
router.get("/", requirePermission(M, "view"), controller.list);
router.get("/:docType/config", requirePermission(M, "view"), controller.getConfig);
router.put("/:docType/config", requirePermission(M, "edit"), validator.setConfig, controller.setConfig);
// The Studio's own PDF: rendered from what the preview shows and never stored
// (DT-01, DT-09). A sample comes out watermarked SAMPLE.
router.post("/:docType/studio-pdf", requireDocTypePermission("view", { studio: true }), validator.preview, requireRecordAccess, requirePayInSight, controller.studioPdf);

// ── Viewer: reading and producing a document of a given type. ────────────────
// `records` feeds the Studio's preview picker and lists real records, so it
// answers empty for a caller who holds only the Studio grant.
router.get("/:docType/records", requireDocTypePermission("view", { studio: true }), controller.records);
router.post("/:docType/preview", requireDocTypePermission("view", { studio: true }), validator.preview, requireRecordAccess, requirePayInSight, controller.preview);
router.post("/:docType/generate", requireDocTypePermission("edit"), validator.preview, requirePayInSight, controller.generate);
router.post("/:docType/:id/send", requireDocTypePermission("edit"), validator.sendDoc, requirePayInSight, controller.send);
// The document View page: the PDF as it prints (kept nowhere), and what goes
// beside it. A real record, so the owning module's grant, never the Studio's.
router.get("/:docType/:id/view", requireDocTypePermission("view"), validator.view, requirePayInSight, controller.view);
router.get("/:docType/:id/pdf", requireDocTypePermission("view"), validator.view, requirePayInSight, controller.pdf);
// Opens the composer on a document: renders and vaults the PDF, then returns the
// address, subject and body to open on. `edit`, because it produces an artifact.
router.post("/:docType/:id/compose", requireDocTypePermission("edit"), validator.composePrefill, requirePayInSight, controller.composePrefill);
// The paper of something that has already happened, sent to its approver (SIG-08).
router.post("/:docType/:id/ask-approval", requireDocTypePermission("edit"), validator.view, controller.askApproval);

// Exported for the test that pins the gate.
router.requireDocTypePermission = requireDocTypePermission;
router.requireRecordAccess = requireRecordAccess;
router.requirePayInSight = requirePayInSight;

module.exports = { basePath: "/document-templates", feature: null, router };
