/** Rate providers (MOD-10) — carriers and rate authorities. Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const controller = require("./rate_provider.controller");
const validator = require("./rate_provider.validator");

const MODULE = "MOD-10";
const router = express.Router();
router.use(authMiddleware);
// An operation file picks its carrier from this list; see middleware/pick-list.js.
router.get("/", pickList("rate-providers"), controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);

module.exports = { basePath: "/rate-providers", feature: null, router };
