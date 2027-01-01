/** Supplier invoice (MOD-61) — three-way match + GL post. Gated. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./supplier_invoice.controller");
const validator = require("./supplier_invoice.validator");

const MODULE = "MOD-61";
const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
// How a charge is booked on a bill: its account and its VAT, for the bill's form.
router.get("/charges/:id", requirePermission(MODULE, "view"), controller.chargeBooking);
// The budget lines of a file, for each line of its bill to name one (INV-61).
router.get("/budget-lines", requirePermission(MODULE, "view"), validator.budgetLines, controller.budgetLines);
// The approved orders a bill is entered on, and one with its lines (BIL-06).
// Under this module's own grant: whoever enters bills may not open Purchase Orders.
router.get("/orders", requirePermission(MODULE, "view"), controller.ordersToBill);
router.get("/orders/:id", requirePermission(MODULE, "view"), controller.orderToBill);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.post("/:id/match", requirePermission(MODULE, "edit"), controller.match);
// Asked by whoever enters it; its approvers answer on the Approvals list (INV-04).
router.post("/:id/submit", requirePermission(MODULE, "edit"), validator.submit, controller.submit);
// With no chain, whoever may post it may send it back instead (APP-51).
router.post("/:id/refuse", requirePermission(MODULE, "approve"), validator.refuse, controller.refuse);
router.post("/:id/post", requirePermission(MODULE, "approve"), validator.post, controller.post);
// No /pay (15530, TRX-34): Payables raises a payment request for the invoice
// (POST /cash-requests/from-source), and disbursing that request pays it. A
// payment request is the only exit for money (BUILD_CONVENTIONS §1.1).
// Reversing a posted/paid invoice creates contra ledger entries — as
// consequential as the posting, same gate.
router.post("/:id/reverse", requirePermission(MODULE, "approve"), validator.reverse, controller.reverse);

module.exports = { basePath: "/supplier-invoices", feature: null, router };
