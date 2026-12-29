/** Carriers and rate authorities: a list of Operating Standards (MOD-84). Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { pickList } = require("../../../middleware/pick-list");
const controller = require("./rate_provider.controller");
const validator = require("./rate_provider.validator");

const { MODULE } = require("./rate_provider.events");
const FILES = "MOD-29";
const router = express.Router();
router.use(authMiddleware);
// An operation file picks its carrier from this list; see middleware/pick-list.js.
router.get("/", pickList("rate-providers"), controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
// A file names a haulier nobody has added: whoever fills the file in adds it, by
// name and kind (owner, 23/12/2026). The rest of the register is Operating Standards'.
router.post("/from-file", requireAnyPermission([[FILES, "create"], [FILES, "edit"]]), validator.fromFile, controller.createFromFile);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);

module.exports = { basePath: "/rate-providers", feature: null, router };
