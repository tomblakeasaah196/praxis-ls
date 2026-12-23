/**
 * Payroll routes (MOD-17). RBAC-gated. SoD: compute (edit) and approval
 * transitions (approve) are separate permissions so the same person can't both
 * run and validate payroll.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission, readPermissions } = require("../../../middleware/rbac");
const { requireTransitionPermission } = require("../../../shared/http/transition-permission");
const { transitionActions } = require("@praxis/shared");
const controller = require("./payroll.controller");
const validator = require("./payroll.validator");
const { singleFile } = require("../../../shared/http/upload.middleware");

const M = "MOD-17";
const router = express.Router();
router.use(authMiddleware);

// Self-service — the caller's own payslips (My HR). No MOD grant.
router.get("/mine", controller.mine);
router.get("/mine/:runItemId/pdf", controller.ownPayslipPdf);
// Confirming receipt of your own payslip (14820): signed in is enough, the
// payslip must be yours (checked in the service), and the proof is yours.
router.post("/mine/:runItemId/acknowledge", validator.acknowledge, controller.acknowledgePayslip);
// …and what they still owe. An employee is always entitled to know what is
// being recovered from their pay and how much is left.
router.get("/advances/mine", controller.myAdvances);

/* ── An employee's own advance request (14810) ─────────────────────────────
 *
 * The employee's half needs no MOD grant: asking for an advance on your own
 * pay, signing your own agreement and reading it back are yours to do. The
 * service checks the request is the caller's own. HR's half is the same
 * authority as recording an advance by hand: `view` to read, `approve` to
 * decide, because approving creates a deduction plan.
 *
 * Declared before `/advances` and `/:id`, and `/mine` before `/:requestId`.
 */
router.get("/advance-requests/mine", controller.myAdvanceRequests);
router.post("/advance-requests/mine", validator.advanceRequest, controller.requestAdvance);
router.post("/advance-requests/mine/:requestId/sign", validator.advanceRequestSign, controller.signAdvanceRequest);
router.post("/advance-requests/mine/:requestId/cancel", validator.advanceRequestNoBody, controller.cancelAdvanceRequest);
// The agreement as its PDF, read on screen and downloaded alike; `?lang=en|fr|both`
// picks the printing (B-09). `/view`, the HTML the screen showed before it showed
// the real pages, is kept for a tab opened before that (remove it after 2027-01).
router.get("/advance-requests/mine/:requestId/agreement/view", validator.agreementQuery, controller.myAdvanceAgreementView);
router.get("/advance-requests/mine/:requestId/agreement", validator.agreementQuery, controller.myAdvanceAgreement);
router.get("/advance-requests", requirePermission(M, "view"), controller.listAdvanceRequests);
router.get("/advance-requests/:requestId", requirePermission(M, "view"), controller.getAdvanceRequest);
router.post("/advance-requests/:requestId/approve", requirePermission(M, "approve"), validator.advanceRequestNoBody, controller.approveAdvanceRequest);
router.post("/advance-requests/:requestId/decline", requirePermission(M, "approve"), validator.advanceRequestDecline, controller.declineAdvanceRequest);
router.get("/advance-requests/:requestId/agreement/view", requirePermission(M, "view"), validator.agreementQuery, controller.advanceRequestAgreementView);
router.get("/advance-requests/:requestId/agreement", requirePermission(M, "view"), validator.agreementQuery, controller.advanceRequestAgreement);

/* ── Salary advances (0698) ────────────────────────────────────────────────
 *
 * CREATING or RESCHEDULING a plan is `approve`, not `edit`. It decides what
 * comes out of somebody's pay for the next several months, and writing one off
 * forgives real money — the same authority as validating the run that recovers
 * it, and a strictly larger one than computing a payslip.
 *
 * Declared before `/:id` so `/advances` is not read as a run id.
 */
router.get("/advances", requirePermission(M, "view"), controller.listAdvances);
router.get("/advances/summary", requirePermission(M, "view"), controller.advancesSummary);
router.post("/advances", requirePermission(M, "approve"), validator.advance, controller.createAdvance);
router.get("/advances/:advanceId", requirePermission(M, "view"), controller.getAdvance);
router.patch("/advances/:advanceId", requirePermission(M, "approve"), validator.advanceUpdate, controller.updateAdvance);
// Recorded by mistake, or no longer owed: with the reason (PAY-15).
router.post("/advances/:advanceId/cancel", requirePermission(M, "approve"), validator.cancelAdvance, controller.cancelAdvance);
// The evidence behind a deduction (14790). Filing it is part of recording the
// deduction, so the same `approve`; reading it is `view`, the same as the
// deduction itself, so payroll does not also need the vault's own grant.
router.post("/advances/:advanceId/evidence", requirePermission(M, "approve"), singleFile("file"), controller.attachEvidence);
router.get("/advances/:advanceId/evidence", requirePermission(M, "view"), controller.evidence);

/* One employee's payslips across runs — the profile 360's Payroll tab
 * (10708). `view`, ordinary management information, and declared before
 * `/:id` so the path is not read as a run id. */
router.get("/employees/:employeeId/payslips", requirePermission(M, "view"), controller.employeePayslips);

// G18 — effective-dated rate configuration (the legacy's admin task). Declared
// before "/:id" so "config" is never captured as an id.
router.get("/config", requirePermission(M, "view"), controller.listConfig);
// Where each rate comes from today. Also before "/:id".
router.get("/config/effective", requirePermission(M, "view"), controller.effectiveRates);
// The PAYROLL tax codes and their history, for the Rates window (PAY-06). Read
// on MOD-17; changing one stays MOD-07 edit on /tax-jurisdictions. Before /:id.
router.get("/rates", requirePermission(M, "view"), controller.rates);
router.post("/config", requirePermission(M, "edit"), validator.saveConfig, controller.saveConfig);
// A paid payslip put right on the next one (owner, 22/12/2026). It decides
// money, so the same grant as validating.
router.post("/payslips/:runItemId/corrections", requirePermission(M, "approve"), validator.correction, controller.correct);
router.delete("/payslips/:runItemId/arrears", requirePermission(M, "approve"), controller.withdrawArrears);
router.get("/", requirePermission(M, "view"), controller.list);
router.get("/:id", requirePermission(M, "view"), controller.get);
router.post("/", requirePermission(M, "create"), validator.createRun, controller.create);
// Started by mistake: the grant that computes it removes it, before it is submitted.
router.delete("/:id", requirePermission(M, "edit"), controller.discard);
// Validated by mistake and not paid yet: the grant that validates it cancels it.
router.post("/:id/cancel", requirePermission(M, "approve"), validator.cancelRun, controller.cancel);
// Everybody's bank details in full (PAY-11), once the run is validated: for
// whoever approves the payroll or the payment that settles it, and for whoever
// opens Payroll AND works on payments, which is Finance: they make the
// transfers (PAY-57, owner 23/12/2026). `view` alone is not enough.
const mayApprovePay = requireAnyPermission([[M, "approve"], ["MOD-49", "approve"]]);
async function payListCheck(req, res, next) {
  const [opensPayroll, worksOnPayments] = await readPermissions(req, [[M, "view"], ["MOD-49", "edit"]]);
  return opensPayroll && worksOnPayments ? next() : mayApprovePay(req, res, next);
}
payListCheck.moduleKeys = mayApprovePay.moduleKeys;
router.get("/:id/pay-list", payListCheck, validator.payListQuery, controller.payList);
router.post("/:id/compute", requirePermission(M, "edit"), validator.compute, controller.compute);
// Computing and submitting a run is payroll's own work; approving, validating
// and disbursing are decisions. The SoD note above still holds — compute and
// approve remain different permissions. See shared/http/transition-permission.js.
// The map lives in @praxis/shared so the payroll screen offers exactly the
// buttons this route accepts (rules/transition-actions.js).
const TRANSITION_ACTION = transitionActions.payrollStatus;

router.post("/:id/status", validator.status, requireTransitionPermission(M, TRANSITION_ACTION, { field: "status" }), controller.setStatus);
// Post the entry of a run validated without one (PAY-01): the same grant as
// validating, which is what posts it the first time. Once only (the service).
router.post("/:id/post", requirePermission(M, "approve"), validator.postMissed, controller.postMissed);
// Email the payslips that have not gone yet: the same grant as marking the run
// Paid, which is what sends them the first time.
router.post("/:id/payslips/send", requirePermission(M, "approve"), validator.sendPayslips, controller.sendPayslips);

module.exports = { basePath: "/payroll", feature: null, router };
