/** Office expenses (MOD-77). Gated; feature finance.office_expenses.
 *  Read-only history since 15530 (TRX-34): an office cost is paid by a payment
 *  request, the only exit for money (BUILD_CONVENTIONS §1.1). Since 15540 every
 *  row, draft or posted, is also a payment request (office_expense.cash_request_id)
 *  and Payments › Outflows reports it, so the drafts are corrected there, on
 *  their request, and nothing here writes. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./office_expense.controller");

const MODULE = "MOD-77";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/totals", requirePermission(MODULE, "view"), controller.totals);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);

module.exports = { basePath: "/office-expenses", feature: "finance.office_expenses", router };
