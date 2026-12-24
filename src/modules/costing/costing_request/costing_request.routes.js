/**
 * Costing requests (ENG-04). Two grants, as the service's header says:
 *
 *   Sales     ask for a price on a request, withdraw it, remind whoever has
 *             it to price, read where it stands
 *             (MOD-20, the grant that works the request on its lead)
 *   Costing   the queue: read it, assign, start pricing, send back (MOD-46)
 *
 * Literal segments are declared before "/:id" so they never parse as an id.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./costing_request.controller");
const validator = require("./costing_request.validator");

const SALES = "MOD-20";
const COSTING = "MOD-46";
const router = express.Router();
router.use(authMiddleware);

// Sales' side.
router.get("/file-form", requirePermission(SALES, "view"), controller.fileForm);
router.get("/who-can-price", requirePermission(SALES, "view"), controller.whoCanPrice);
// Both sides read this list: Sales pick a person, and the queue's Assigned To
// is Operations', who do not have Leads.
router.get("/officers", requireAnyPermission([[SALES, "view"], [COSTING, "view"]]), controller.officers);
router.get("/for-lead/:leadId", requirePermission(SALES, "view"), controller.forLead);
router.post("/", requirePermission(SALES, "edit"), validator.create, controller.create);
router.post("/:id/cancel", requirePermission(SALES, "edit"), controller.cancel);
router.post("/:id/remind", requirePermission(SALES, "edit"), controller.remind);

// Operations' side: the queue.
router.get("/kpis", requirePermission(COSTING, "view"), controller.kpis);
router.get("/", requirePermission(COSTING, "view"), validator.listQuery, controller.list);
router.get("/:id", requirePermission(COSTING, "view"), controller.get);
// The papers on the client's request, for the people pricing it: they do not
// have Leads, whose papers these are in the vault. Only a document filed on
// this request is served (service `assertDocument`).
router.get("/:id/documents/:docId/preview", requirePermission(COSTING, "view"), controller.documentPreview);
router.get("/:id/documents/:docId/download", requirePermission(COSTING, "view"), controller.documentDownload);
router.post("/:id/assign", requirePermission(COSTING, "edit"), validator.assign, controller.assign);
router.post("/:id/start", requirePermission(COSTING, "create"), controller.start);
router.post("/:id/priced", requirePermission(COSTING, "edit"), controller.priced);

module.exports = { basePath: "/costing-requests", feature: "costing", router };
