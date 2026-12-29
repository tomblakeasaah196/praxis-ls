/** Credit note (MOD-51) — reverses a FINAL invoice. Gated + feature accounting.core. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./credit_note.controller");
const validator = require("./credit_note.validator");

const MODULE = "MOD-51";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/totals", requirePermission(MODULE, "view"), controller.totals);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
// Whoever writes one sends it for approval; `approve` posts it by hand, where no chain decides it.
router.post("/:id/submit", requirePermission(MODULE, "edit"), validator.submit, controller.submit);
router.post("/:id/post", requirePermission(MODULE, "approve"), validator.post, controller.post);

module.exports = { basePath: "/credit-notes", feature: "accounting.core", router };
