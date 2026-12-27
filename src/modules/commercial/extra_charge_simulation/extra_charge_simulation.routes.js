/** Extra charges on a sea import (MOD-28): an estimate, with no accounting. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./extra_charge_simulation.controller");
const validator = require("./extra_charge_simulation.validator");

const MODULE = "MOD-28";
const FILES = "MOD-29";
const COSTINGS = "MOD-46";
const QUOTATIONS = "MOD-27";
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
// Its costing: read before it is changed, and changed by whoever edits costings.
router.get("/file/:dossierId/costing", requirePermission(COSTINGS, "view"), validator.dossierParam, controller.costingPreview);
router.post("/file/:dossierId/costing", requirePermission(COSTINGS, "edit"), validator.dossierParam, validator.updateCosting, controller.updateCosting);
// On a quotation: one of a file, or one priced before there is a file. The
// controller asks for create or edit, whichever it is.
router.post("/file/:dossierId/quotation", requireAnyPermission([[FILES, "view"], [MODULE, "view"]]), requireAnyPermission([[QUOTATIONS, "create"], [QUOTATIONS, "edit"]]), validator.dossierParam, validator.quoteFile, controller.quoteFile);
router.post("/quotation", requirePermission(MODULE, "view"), requireAnyPermission([[QUOTATIONS, "create"], [QUOTATIONS, "edit"]]), validator.quote, controller.quote);
router.post("/preview", requirePermission(MODULE, "view"), validator.compute, controller.preview);
router.get("/:id", requirePermission(MODULE, "view"), validator.idParam, controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.compute, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.idParam, validator.compute, controller.update);

module.exports = { basePath: "/extra-charge-simulations", feature: null, router };
