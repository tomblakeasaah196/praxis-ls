/**
 * My payment requests (TRX-70 to TRX-73): My Workspace › My Requests › Payment.
 *
 * UNGATED, and that is the design (Transact restructure §8): raising a request
 * is asking, and approval is the control. No route here takes a module grant;
 * every one reads its owner from the session (`req.user`), never from a body
 * or a query string, so none can be aimed at someone else's request. The
 * decisions (validate, approve, reject, disburse, settle short) stay on
 * `/cash-requests` behind MOD-49.
 *
 * The same `costing` feature as the Finance routes: a tenant without the
 * module has no payment requests to raise.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const controller = require("./my_payment_request.controller");
const validator = require("../cash_request/cash_request.validator");
const { singleFile } = require("../../../shared/http/upload.middleware");

const router = express.Router();
router.use(authMiddleware);

// Literal segments before "/:id", or they would parse as an id.
router.get("/", controller.list);
router.get("/kpis", controller.kpis);
router.get("/files", controller.files);
router.get("/files/:dossierId/costing", controller.gate);
router.get("/:id", controller.get);
router.get("/:id/budget", controller.budget);
router.post("/", validator.mineCreate, controller.create);
router.patch("/:id", validator.mineUpdate, controller.update);
router.post("/:id/import-costing", validator.importCosting, controller.importCosting);
router.post("/:id/transition", validator.mineTransition, controller.transition);
router.post("/:id/payments/:paymentId/receipt", validator.mineAcknowledge, controller.acknowledge);
// Justifying from here SUBMITS for Finance to check and posts nothing (15570):
// the receipts go up first, then what each line spent.
router.post("/:id/receipts", singleFile("file"), validator.mineReceipt, controller.receipt);
router.post("/:id/justify", validator.mineJustify, controller.justify);

module.exports = { basePath: "/payment-requests/mine", feature: "costing", router };
