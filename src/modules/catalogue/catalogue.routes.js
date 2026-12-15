/**
 * GET /api/tenant/catalogue/modules — the full module catalogue (MOD-xx + name +
 * group), read from the platform db. Feeds the permission grant-matrix. Gated:
 * authMiddleware + MOD-67 (IAM) view.
 *
 * GET /api/tenant/catalogue/status — the same modules with whether each is on
 * for this company: the Settings › Module Catalogue screen. Gated MOD-70 view,
 * the key its tab is registered under (screen-registry.json), so a role that
 * opens the tab can read what it shows (audit MC-06).
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { requirePermission } = require("../../middleware/rbac");
const controller = require("./catalogue.controller");

const router = express.Router();
router.use(authMiddleware);
router.get("/modules", requirePermission("MOD-67", "view"), controller.listModules);
router.get("/status", requirePermission("MOD-70", "view"), controller.listStatus);

module.exports = { basePath: "/catalogue", feature: null, router };
