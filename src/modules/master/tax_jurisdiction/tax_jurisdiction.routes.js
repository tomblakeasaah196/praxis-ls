/** Tax Jurisdiction + tax codes (MOD-07). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const controller = require("./tax_jurisdiction.controller");
const validator = require("./tax_jurisdiction.validator");

const MODULE = "MOD-07";
const router = express.Router();
router.use(authMiddleware);
// A quotation or costing line picks its VAT code from these two lists; see
// middleware/pick-list.js. Posting accounts and brackets stay MOD-07.
router.get("/", pickList("tax-jurisdictions"), controller.list);
// Before `/:id`, or "unmapped" is read as a jurisdiction id.
router.get("/unmapped", requirePermission(MODULE, "view"), controller.unmapped);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/codes", pickList("tax-codes"), controller.listCodes);
router.get("/:id/effective", requirePermission(MODULE, "view"), controller.effective);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.post("/:id/active", requirePermission(MODULE, "edit"), validator.setActive, controller.setActive);
router.post("/:id/codes", requirePermission(MODULE, "create"), validator.addCode, controller.addCode);
// Amend a rate (Finance-Law change): atomic expire-current + open-new. Edits an
// existing window, so it takes the "edit" grant rather than plain "create".
router.post("/:id/codes/supersede", requirePermission(MODULE, "edit"), validator.supersede, controller.supersede);
// Withdraw a version not yet in force, reopening the one before it (TX-03).
// It rewrites the series as Amend does, so it takes the same "edit" grant.
router.delete("/:id/codes/:codeId", requirePermission(MODULE, "edit"), controller.withdraw);

module.exports = { basePath: "/tax-jurisdictions", feature: null, router };
