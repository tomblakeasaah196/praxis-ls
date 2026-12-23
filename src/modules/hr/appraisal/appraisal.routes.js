/** Appraisal routes — RBAC-gated (MOD-13) + feature "hr.appraisals". */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./appraisal.controller");
const validator = require("./appraisal.validator");
const { requireReviewer } = require("./appraisal.reviewer");

const M = "MOD-13";
const router = express.Router();
router.use(authMiddleware);

// Self-service — the caller's own appraisals (My HR). No MOD grant.
router.get("/mine", controller.mine);
// Rating one of your OWN KPI lines while the round is open (15000). No MOD grant:
// the line is theirs, and the service refuses anyone else's with a 404.
router.post("/mine/:appraisalId/self", validator.selfRate, controller.selfRate);
/* The caller's own REVIEW, and their answer to it (0701).
 *
 * No MOD grant, and that is the point of the whole feature: a performance
 * record that may later justify a dismissal must be readable by the person it
 * is about. `mine` only ever returns reviews from a RELEASED cycle, and
 * `respond` checks the review belongs to the caller — a 404, not a 403, since
 * telling somebody that another employee's review exists is itself a
 * disclosure. */
router.get("/reviews/mine", controller.myReviews);
router.post("/reviews/:reviewId/respond", validator.reviewRespond, controller.respondToReview);

// The reviews of the people who report to the caller (PAY-61). No MOD grant:
// the reporting line on the employee page is the right. Before `/:reviewId`.
router.get("/reviews/team", controller.teamReviews);

router.get("/departments", requirePermission(M, "view"), controller.departments);

/* ── KPI templates (15000) ─────────────────────────────────────────────────
 *
 * A template is a named set of KPI lines for a job title. `edit`, like a target:
 * starting a round copies it, and editing one never changes a round already
 * started. Declared before `/:id`. */
router.get("/templates", requirePermission(M, "view"), controller.listTemplates);
/* One template per role (owner, 17 Dec 2026). `missing-roles` lists the roles
 * held by active staff with no template; `fill` gives each one from the shared
 * role library (or a one-off Praxis AI draft kept there for every company);
 * `draft` proposes one role's KPIs for HR to edit, and saves nothing. All
 * `edit`, like the templates they make. Declared before `/:templateId`. */
router.get("/templates/missing-roles", requirePermission(M, "view"), controller.missingRoles);
router.post("/templates/fill", requirePermission(M, "edit"), controller.fillRoles);
router.post("/templates/draft", requirePermission(M, "edit"), validator.templateDraft, controller.draftTemplate);
router.post("/templates", requirePermission(M, "edit"), validator.template, controller.createTemplate);
router.put("/templates/:templateId", requirePermission(M, "edit"), validator.template, controller.updateTemplate);
router.delete("/templates/:templateId", requirePermission(M, "edit"), controller.removeTemplate);

/* ── Cycles ────────────────────────────────────────────────────────────────
 *
 * Reading a cycle and its reviews is `view`. Creating one and moving it through
 * its states is `approve`, not `edit`: RELEASED is the moment every employee in
 * the company can read their appraisal, and CLOSED ends the round. Neither is
 * an edit to a record.
 *
 * SCORING is `edit` — it writes evidence-derived suggestions and never touches
 * a rating a human has decided, so it is safe in the hands of whoever runs the
 * round. Declared before `/:id` so `/cycles` is not read as an appraisal id. */
router.get("/cycles", requirePermission(M, "view"), controller.listCycles);
router.post("/cycles", requirePermission(M, "approve"), validator.cycle, controller.createCycle);
// Counts only, writes nothing: "12 people will be told. Start?"
router.post("/cycles/reach", requirePermission(M, "approve"), validator.reach, controller.reach);
router.post("/cycles/:cycleId/status", requirePermission(M, "approve"), validator.cycleStatus, controller.setCycleStatus);
router.post("/cycles/:cycleId/score", requirePermission(M, "edit"), validator.scoreRun, controller.scoreCycle);
router.post("/cycles/:cycleId/reviews", requirePermission(M, "edit"), validator.reviewOpen, controller.openReview);
// A person's targets in a round, while it is open. `edit`: the manager's own work.
router.get("/cycles/:cycleId/targets", requirePermission(M, "view"), controller.listTargets);
router.post("/cycles/:cycleId/targets", requirePermission(M, "edit"), validator.target, controller.addTarget);
router.patch("/targets/:targetId", requirePermission(M, "edit"), validator.targetUpdate, controller.updateTarget);
router.delete("/targets/:targetId", requirePermission(M, "edit"), controller.removeTarget);

router.get("/reviews", requirePermission(M, "view"), controller.listReviews);
// Reading and rating one review: HR, or the person's own line manager
// (appraisal.reviewer.js; owner, 23/12/2026).
router.get("/reviews/:reviewId", requireReviewer("view"), controller.getReview);
router.post("/reviews/:reviewId/submit", requireReviewer("edit"), validator.reviewSubmit, controller.submitReview);
// The manager's comment, saved as it is written; the figure behind a KPI scored
// from its target; and the answer to a disputed review.
router.put("/reviews/:reviewId/comment", requireReviewer("edit"), validator.reviewComment, controller.saveComment);
router.post("/reviews/:reviewId/lines/:appraisalId/actual", requireReviewer("edit"), validator.lineActual, controller.setActual);
router.post("/reviews/:reviewId/answer", requireReviewer("edit"), validator.disputeAnswer, controller.answerDispute);
// Undoing a submission, and taking somebody out of the round, are HR's.
router.post("/reviews/:reviewId/send-back", requirePermission(M, "approve"), controller.sendBack);
router.delete("/reviews/:reviewId", requirePermission(M, "approve"), controller.removeFromRound);
router.post("/reviews/:reviewId/narrate", requireReviewer("edit"), controller.narrateReview);
// The manager's own rating for one KPI line (10708). `edit`, like the
// evidence scorer it answers to: it writes a judgement, not a record-level
// decision, and only ever on a DRAFT review.
router.post("/reviews/:reviewId/lines/:appraisalId/rate", requireReviewer("edit"), validator.lineRate, controller.rateLine);

router.get("/", requirePermission(M, "view"), controller.list);
router.post("/", requirePermission(M, "create"), validator.create, controller.create);
router.get("/:id", requirePermission(M, "view"), controller.get);
router.patch("/:id", requirePermission(M, "edit"), validator.update, controller.update);
router.post("/:id/reward", requirePermission(M, "approve"), validator.reward, controller.reward);
router.delete("/:id/reward", requirePermission(M, "approve"), controller.withdrawReward);
router.delete("/:id", requirePermission(M, "delete"), controller.archive);

module.exports = { basePath: "/appraisals", feature: "hr.appraisals", router };
