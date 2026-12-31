/** Final invoice (MOD-51) — full lifecycle. Gated + feature accounting.core. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./final_invoice.controller");
const validator = require("./final_invoice.validator");

const MODULE = "MOD-51";

/**
 * §2.7: `pricing_override` lets an invoice bill what the accepted quotation does
 * not cover, and that is no ordinary edit. Which authority it takes depends on
 * what it explains (E2E-117), so the controller says whether the person holds
 * `approve` plus the APPROVER authority, and the service, which compares the
 * lines, refuses.
 */
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
// What each operations file was quoted, billed, received and has left: `?q=&show=&client_id=&dossier_id=`.
router.get("/by-file", requirePermission(MODULE, "view"), validator.byFile, controller.byFile);
router.get("/by-file/totals", requirePermission(MODULE, "view"), validator.byFile, controller.byFileTotals);
// What a company charges on a line whose charge names no VAT: `?entity_id=`.
router.get("/sales-vat", requirePermission(MODULE, "view"), controller.salesVat);
// What a file really paid for the charges its client pays back: `?dossier_id=&invoice_id=`.
router.get("/real-costs", requirePermission(MODULE, "view"), controller.realCosts);
// What a file's other invoices bill already, charge by charge: `?dossier_id=&invoice_id=`.
router.get("/already-billed", requirePermission(MODULE, "view"), controller.alreadyBilled);
// What a new invoice on a file starts with: the lines its client accepted, less what is billed.
router.get("/to-bill", requirePermission(MODULE, "view"), controller.toBill);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/totals", requirePermission(MODULE, "view"), controller.totals);
router.post("/", requirePermission(MODULE, "create"), validator.createDraft, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.updateDraft, controller.update);
// Submitting an invoice for approval is the author's own act, not a decision —
// requiring `approve` here meant only approvers could submit, and maker-checker
// then forbids them from approving it. See doc/PERMISSION_SWEEP_BACKLOG.md §A.
router.post("/:id/submit", requirePermission(MODULE, "edit"), validator.submit, controller.submit);

module.exports = { basePath: "/final-invoices", feature: "accounting.core", router };
