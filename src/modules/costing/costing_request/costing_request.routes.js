/**
 * Costing requests (ENG-04). Two grants, as the service's header says:
 *
 *   Sales     ask for a price on a request, withdraw it, read where it stands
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
// Both sides choose who prices: Sales when they ask, Operations when they hand
// a request on. Operations was offered the choice and refused the names.
router.get("/officers", requireAnyPermission([[SALES, "view"], [COSTING, "edit"]]), controller.officers);
router.get("/for-lead/:leadId", requirePermission(SALES, "view"), controller.forLead);
router.post("/", requirePermission(SALES, "edit"), validator.create, controller.create);
router.post("/:id/cancel", requirePermission(SALES, "edit"), controller.cancel);

// Operations' side: the queue.
router.get("/kpis", requirePermission(COSTING, "view"), controller.kpis);
router.get("/", requirePermission(COSTING, "view"), validator.listQuery, controller.list);
router.get("/:id", requirePermission(COSTING, "view"), controller.get);
router.post("/:id/assign", requirePermission(COSTING, "edit"), validator.assign, controller.assign);
router.post("/:id/start", requirePermission(COSTING, "create"), controller.start);
router.post("/:id/priced", requirePermission(COSTING, "edit"), controller.priced);

module.exports = { basePath: "/costing-requests", feature: "costing", router };
