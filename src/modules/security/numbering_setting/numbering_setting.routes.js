/** Numbering schemes (MOD-70) — tenant-configurable document numbering. Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./numbering_setting.controller");
const validator = require("./numbering_setting.validator");

const MODULE = "MOD-70";
const router = express.Router();
router.use(authMiddleware);
router.get("/:moduleKey", requirePermission(MODULE, "view"), controller.get);
router.put("/:moduleKey", requirePermission(MODULE, "edit"), validator.put, controller.put);
// A series' starting number (D5): MOD-70 edit, which only Super Admin holds by
// default, and only while the series has issued nothing this year.
router.put("/:moduleKey/start", requirePermission(MODULE, "edit"), validator.start, controller.setStart);
// Renumbering codes already given (NUM-02) rewrites client records, so it asks
// for the right to edit those too. Reading the list changes nothing.
router.get("/:moduleKey/renumber", requirePermission(MODULE, "edit"), requirePermission("MOD-03", "edit"), controller.renumberPreview);
router.post("/:moduleKey/renumber", requirePermission(MODULE, "edit"), requirePermission("MOD-03", "edit"), validator.renumber, controller.renumberApply);

module.exports = { basePath: "/numbering-schemes", feature: null, router };
