/** Payments › Outflows (MOD-77, was Office Expenses; Transact restructure §6,
 *  TRX-50 to TRX-56). A read-only report of money that left the company for
 *  good. There is no create: money leaves only through a payment request
 *  (BUILD_CONVENTIONS §1.1). Reclassifying a line is MOD-77 `edit`; it labels
 *  the report and never touches the ledger. Gated on finance.office_expenses,
 *  the feature MOD-77 has always been projected under. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./outflow.controller");
const validator = require("./outflow.validator");

const MODULE = "MOD-77";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), validator.listQuery, controller.list);
router.get("/summary", requirePermission(MODULE, "view"), validator.listQuery, controller.summary);
router.get("/reconciliation", requirePermission(MODULE, "view"), validator.listQuery, controller.reconciliation);
router.post("/lines/:lineKey/reclassify", requirePermission(MODULE, "edit"), validator.reclassify, controller.reclassify);

module.exports = { basePath: "/outflows", feature: "finance.office_expenses", router };
