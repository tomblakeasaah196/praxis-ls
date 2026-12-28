/** Proforma & customer advances (MOD-50). Gated + feature accounting.core. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./proforma.controller");
const validator = require("./proforma.validator");

const MODULE = "MOD-50";
/** Confirming what a client says they paid is Receivables' own right, whichever window does it. */
const confirms = requirePermission("MOD-52", "create");
const mayConfirmProof = (req, res, next) => (req.body.payment_proof_id ? confirms(req, res, next) : next());

const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.proformas);
router.get("/advances", requirePermission(MODULE, "view"), controller.list);
router.get("/deposit-cover", requirePermission(MODULE, "view"), validator.cover, controller.cover);
router.get("/advances/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/pay", requirePermission(MODULE, "create"), validator.pay, mayConfirmProof, controller.pay);

module.exports = { basePath: "/proformas", feature: "accounting.core", router };
