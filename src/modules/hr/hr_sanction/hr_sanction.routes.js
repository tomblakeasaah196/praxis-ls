/**
 * HR sanctions. Self view for the employee (their own record, once it has taken
 * effect), HR-managed otherwise (MOD-71; CEO bypasses). /mine registered before
 * /:id. A Suspension or Dismissal recorded by someone without MOD-71 `approve`
 * waits for an approver: POST /:id/approve or /:id/reject (tracker I-07).
 * A warning Praxis prepared after repeated lateness is decided with
 * POST /:id/issue or /:id/drop, by whoever may record a sanction (22 Dec 2026).
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./hr_sanction.controller");
const validator = require("./hr_sanction.validator");

const M = "MOD-71";
const router = express.Router();
router.use(authMiddleware);

router.get("/mine", controller.mine);

router.get("/", requirePermission(M, "view"), controller.list);
router.post("/", requirePermission(M, "create"), validator.create, controller.create);
router.get("/:id", requirePermission(M, "view"), controller.get);
router.patch("/:id", requirePermission(M, "edit"), validator.update, controller.update);
router.post("/:id/issue", requirePermission(M, "create"), validator.issue, controller.issue);
router.post("/:id/drop", requirePermission(M, "create"), validator.drop, controller.drop);
router.post("/:id/approve", requirePermission(M, "approve"), validator.decide, controller.approve);
router.post("/:id/reject", requirePermission(M, "approve"), validator.decide, controller.reject);
router.post("/:id/lift", requirePermission(M, "edit"), controller.lift);
router.delete("/:id", requirePermission(M, "delete"), controller.archive);

module.exports = { basePath: "/hr/sanctions", feature: null, router };
