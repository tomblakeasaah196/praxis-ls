/**
 * Treasury › Transfers (MOD-82, Transact restructure §7.2). The grants:
 *
 *   view     read the list and a transfer
 *   create   raise a draft
 *   edit     change a draft, submit it, reopen a rejected one, cancel one,
 *            attach a slip
 *   approve  approve or reject a submitted transfer (never one you raised)
 *   disburse send it, receive it, or both in one step (two banks, one day)
 *
 * MOD-82 is itself a narrow grant (15520 gives it only to the people who
 * approve payment requests), so it shows the balances a transfer needs
 * without the Treasury reader rule the account screens add (D4).
 * Literal segments are declared before "/:id" so they never parse as an id.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./treasury_transfer.controller");
const validator = require("./treasury_transfer.validator");

const MODULE = "MOD-82";
const router = express.Router();
router.use(authMiddleware);

router.get("/kpis", requirePermission(MODULE, "view"), controller.kpis);
// The accounts the form offers, with balance and float, as the board reads them.
router.get("/accounts", requirePermission(MODULE, "view"), controller.accounts);
router.get("/", requirePermission(MODULE, "view"), validator.listQuery, controller.list);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.post("/:id/submit", requirePermission(MODULE, "edit"), controller.submit);
router.post("/:id/reopen", requirePermission(MODULE, "edit"), controller.reopen);
router.post("/:id/cancel", requirePermission(MODULE, "edit"), validator.cancel, controller.cancel);
router.post("/:id/slips", requirePermission(MODULE, "edit"), validator.slip, controller.slip);
router.post("/:id/approve", requirePermission(MODULE, "approve"), controller.approve);
router.post("/:id/reject", requirePermission(MODULE, "approve"), validator.reject, controller.reject);
router.post("/:id/send", requirePermission(MODULE, "disburse"), validator.send, controller.send);
router.post("/:id/receive", requirePermission(MODULE, "disburse"), validator.receive, controller.receive);
router.post("/:id/send-and-receive", requirePermission(MODULE, "disburse"), validator.sendAndReceive, controller.sendAndReceive);

module.exports = { basePath: "/treasury-transfers", feature: null, router };
