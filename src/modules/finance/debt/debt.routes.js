/**
 * Finance › Financing: loans and bank credits (MOD-53, feature finance.debt).
 *
 *   view     read the list, a loan, who lends and who borrows
 *   create   record a loan, which sends it for approval
 *   edit     correct one nobody approved, cancel it; its details, files,
 *            reminders and the bank's table once it runs; ask for a payment,
 *            record money a borrower paid back, a penalty or a new rate
 *   approve  approve or refuse any of these (never one you recorded), say the
 *            money came in or take that back, close a credit line
 *
 * Money never leaves from here (15530, TRX-34): a repayment, a loan we grant
 * and a fee paid apart are payment requests, approved in Payments.
 * Literal segments come before "/:id" so they never parse as an id.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireCapability } = require("../../../middleware/rbac");
const controller = require("./debt.controller");
const validator = require("./debt.validator");

const MODULE = "MOD-53";
const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(MODULE, "view"), validator.listQuery, controller.list);
router.get("/summary", requirePermission(MODULE, "view"), controller.summary);
router.get("/due", requirePermission(MODULE, "view"), validator.agendaQuery, controller.agenda);
router.get("/accounts", requirePermission(MODULE, "view"), controller.accountsUsed);
// They are settings, so choosing them keeps the grant of Settings.
router.put("/accounts", requirePermission("MOD-70", "edit"), validator.accountsChosen, controller.chooseAccounts);
router.get("/choices", requirePermission(MODULE, "view"), controller.choices);
router.get("/parties", requirePermission(MODULE, "view"), controller.parties);
router.patch("/parties/:id", requirePermission(MODULE, "edit"), validator.partyUpdate, controller.updateParty);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/history", requirePermission(MODULE, "view"), controller.history);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.put("/:id", requirePermission(MODULE, "edit"), validator.create, controller.revise);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.details, controller.details);
router.post("/:id/cancel", requirePermission(MODULE, "edit"), validator.reason, controller.cancel);
router.put("/:id/schedule", requirePermission(MODULE, "edit"), validator.table, controller.table);
router.put("/:id/files", requirePermission(MODULE, "edit"), validator.files, controller.files);
router.put("/:id/reminders", requirePermission(MODULE, "edit"), validator.reminders, controller.reminders);
router.post("/:id/approve", requirePermission(MODULE, "approve"), controller.approve);
router.post("/:id/reject", requirePermission(MODULE, "approve"), validator.reason, controller.reject);
router.post("/:id/receive", requirePermission(MODULE, "approve"), validator.receive, controller.receive);
router.post("/:id/undo-receive", requirePermission(MODULE, "approve"), validator.reason, controller.undoReceive);
router.post("/:id/interest", requirePermission(MODULE, "edit"), controller.interest);
router.post("/:id/rate", requirePermission(MODULE, "edit"), validator.rate, controller.rate);
router.get("/:id/proposal", requirePermission(MODULE, "view"), validator.proposal, controller.proposal);
router.post("/:id/ask", requirePermission(MODULE, "edit"), validator.repay, controller.ask);
router.post("/:id/ask-fee", requirePermission(MODULE, "edit"), validator.askFee, controller.askFee);
// Paying is the Payments module's act, wherever it is said from: its grant and its capability (cash_request.routes).
router.post("/:id/requests/:requestId/bank-took", requirePermission("MOD-49", "disburse"), requireCapability("APPROVER"), validator.bankTook, controller.bankTook);
router.post("/:id/repayments", requirePermission(MODULE, "edit"), validator.repaymentReceived, controller.repaid);
router.post("/:id/repayments/:repaymentId/approve", requirePermission(MODULE, "approve"), controller.approveRepaid);
router.post("/:id/repayments/:repaymentId/reject", requirePermission(MODULE, "approve"), validator.reason, controller.rejectRepaid);
router.post("/:id/repayments/:repaymentId/withdraw", requirePermission(MODULE, "edit"), controller.withdrawRepaid);
router.post("/:id/penalty", requirePermission(MODULE, "edit"), validator.charge, controller.penalty);
// A penalty or a new rate, recorded by one and decided by another (INV-39).
router.post("/:id/changes/:changeId/approve", requirePermission(MODULE, "approve"), controller.approveChange);
router.post("/:id/changes/:changeId/reject", requirePermission(MODULE, "approve"), validator.reason, controller.rejectChange);
router.post("/:id/changes/:changeId/withdraw", requirePermission(MODULE, "edit"), controller.withdrawChange);
router.post("/:id/close", requirePermission(MODULE, "approve"), validator.close, controller.close);

module.exports = { basePath: "/financing", feature: "finance.debt", router };
