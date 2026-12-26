/** Extra charges on a sea import (MOD-28): an estimate, with no accounting. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./extra_charge_simulation.controller");
const validator = require("./extra_charge_simulation.validator");

const MODULE = "MOD-28";
const FILES = "MOD-29";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
// The static paths come before /:id: the router cannot tell "rates" from an id.
router.get("/rates", requirePermission(MODULE, "view"), controller.rates);
// Who changes a rate is whoever a company gives Approve to on this module (owner,
// 26/12/2026). The change counts at once, and the version before is kept.
router.put("/rates/line", requirePermission(MODULE, "approve"), validator.saveLine, controller.saveLineRates);
router.put("/rates/port", requirePermission(MODULE, "approve"), validator.savePort, controller.savePortRates);
// The charges of a file are part of the file: whoever opens it reads them.
router.post("/file/:dossierId", requireAnyPermission([[FILES, "view"], [MODULE, "view"]]), validator.dossierParam, validator.tryOnFile, controller.estimateFile);
router.put("/file/:dossierId", requirePermission(FILES, "edit"), validator.dossierParam, validator.saveOnFile, controller.saveOnFile);
router.post("/preview", requirePermission(MODULE, "view"), validator.compute, controller.preview);
router.get("/:id", requirePermission(MODULE, "view"), validator.idParam, controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.compute, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.idParam, validator.compute, controller.update);

module.exports = { basePath: "/extra-charge-simulations", feature: null, router };
