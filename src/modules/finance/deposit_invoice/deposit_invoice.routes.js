/**
 * Deposit invoices (BIL-01). Finance and Sales both ask clients for a deposit
 * (owner, 28/12/2026), so each does it on the right it already has: MOD-50, or
 * the quotation's own MOD-27. Recording the money is Finance's alone
 * (POST /proformas/pay, MOD-50).
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./deposit_invoice.controller");
const validator = require("./deposit_invoice.validator");

const either = (action) => requireAnyPermission([["MOD-50", action], ["MOD-27", action]]);
const router = express.Router();
router.use(authMiddleware);
router.get("/", either("view"), validator.list, controller.list);
router.get("/totals", either("view"), controller.totals);
router.get("/covers", either("view"), validator.covers, controller.covers);
router.get("/:id", either("view"), controller.get);
router.get("/:id/standing", either("view"), controller.standing);
router.post("/", either("create"), validator.issue, controller.issue);
router.post("/:id/cancel", either("edit"), validator.cancel, controller.cancel);

module.exports = { basePath: "/deposit-invoices", feature: "accounting.core", router };
