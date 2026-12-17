/** Office expenses (MOD-77). Gated; feature finance.office_expenses (off by default).
 *  Read-only history since 15530 (TRX-34): an office cost is paid by a payment
 *  request, the only exit for money (BUILD_CONVENTIONS §1.1). The drafts left
 *  from before can still be corrected or deleted; nothing here posts. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./office_expense.controller");
const validator = require("./office_expense.validator");

const MODULE = "MOD-77";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/totals", requirePermission(MODULE, "view"), controller.totals);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.delete("/:id", requirePermission(MODULE, "delete"), controller.remove);

module.exports = { basePath: "/office-expenses", feature: "finance.office_expenses", router };
