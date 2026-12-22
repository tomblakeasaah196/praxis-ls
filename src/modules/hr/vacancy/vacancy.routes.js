/** Vacancy routes — RBAC-gated (MOD-11) + feature "hr.recruitment".
 * Vacancy lifecycle DRAFT → OPEN ⇄ PAUSED → CLOSED via POST /:id/status.
 * Applicants: GET/POST /:id/applicants, PATCH /:id/applicants/:applicantId.
 * Careers photograph: GET/POST/DELETE /:id/cover (14720). */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireTransitionPermission, requireLifecyclePermissionOnPatch } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./vacancy.controller");
const validator = require("./vacancy.validator");

const M = "MOD-11";
/**
 * API F-21. This lifecycle was gated by ONE flat permission for every target
 * state, so advancing a record and ending it required the same grant — and an
 * administrator reading the permission matrix could not tell which was which.
 * Advancing is `edit`; a decision that ends the record, or that is irreversible
 * outside the system, is `approve`. Anything not listed falls back to `approve`
 * so a state added later fails closed.
 */
const TRANSITION_ACTION = transitionActions.vacancyStatus;

const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(M, "view"), controller.list);
router.post("/", requirePermission(M, "create"), validator.create, controller.create);
router.get("/board-counts", requirePermission(M, "view"), controller.boardCounts);
// Literal paths BEFORE /:id, or `/talent-pool` is read as a vacancy id and the
// id guard rejects it as a malformed uuid.
router.get("/talent-pool", requirePermission(M, "view"), controller.searchPool);
/* The careers page's own address. `view`, and literal-before-/:id for the same
 * reason `/talent-pool` is: anyone who can see a vacancy can see where it is
 * published, and the screen needs it before a role is even selected. */
router.get("/careers-link", requirePermission(M, "view"), controller.careersLink);

/* ── The drafting interview (0526) ────────────────────────────────────────
 *
 * "New vacancy" is an interview, not a form: the recruiter answers a handful of
 * questions and the model writes the advert, infers the department and
 * employment type and proposes a salary band, grounded in the hiring corporate
 * entity.
 *
 * `/intake/questions` is `view` — it returns a static list and the entity's
 * currency, and gating a question set behind `create` would mean a recruiter
 * could not see what they were about to be asked.
 *
 * `/intake/follow-ups` and `/draft` are `create`: both spend a model call
 * against the tenant's AI budget, and `/draft` inserts a DRAFT vacancy — the
 * work has to survive a closed tab after a four-minute interview, so it is
 * saved rather than previewed.
 */
/* Which companies a vacancy can be opened under. `view`, and on THIS module
 * rather than the corporate-entity module, because a recruiter who can post a
 * role is not necessarily granted the master-data list — and a create form that
 * cannot name the employer produces vacancies attached to nobody. */
router.get("/hiring-entities", requirePermission(M, "view"), controller.hiringEntities);
/* City lookup for the advert's address. `edit`, not `view`, for the same reason
 * the attendance module's copy is: it spends the tenant's Geoapify quota, and a
 * read-only grant must not be able to. */
router.get("/place-search", requirePermission(M, "edit"), validator.placeSearch, controller.placeSearch);
router.get("/intake/questions", requirePermission(M, "view"), controller.intakeQuestions);
router.post("/intake/follow-ups", requirePermission(M, "create"), validator.intake, controller.intakeFollowUps);
router.post("/draft", requirePermission(M, "create"), validator.intake, controller.draftVacancy);
/* Voice answers. Lives here rather than on the AI module because the intake
 * wizard is its only caller today and a general `/ai/transcribe` would need a
 * permission model of its own; when the second caller appears (an applicant's
 * covering note, a meeting note) it should move and this should become a
 * re-export rather than a copy. */
router.post("/intake/transcribe", requirePermission(M, "create"), validator.transcribe, controller.transcribe);
router.get("/:id", requirePermission(M, "view"), controller.get);
router.get("/:id/applicants", requirePermission(M, "view"), controller.listApplicants);

/* ── AI scoring, criteria, questions, scorecard, publishing (0525) ──────────
 *
 * The permission each one takes is the interesting part:
 *
 *   SCORING is `edit`, not `view`. It writes to the applicant row and it spends
 *   a model call against the tenant's AI budget — a read-only grant must not be
 *   able to run either.
 *
 *   CRITERIA and QUESTIONS are `edit`: they change what every future candidate
 *   for this role is measured and asked against, which is a change to the
 *   process, not to one record.
 *
 *   RATING is `edit` as well. Interviewing is not a spectator activity, and the
 *   scorecard is what a hiring decision is later defended with.
 *
 *   PUBLISHING is `approve` — the only action here that puts something on the
 *   public internet under the company's name, and the only one that cannot be
 *   quietly undone (unpublishing mints a new token, so the old links are gone
 *   for good).
 */
router.post("/:id/applicants/:applicantId/score", requirePermission(M, "edit"), controller.scoreApplicant);
// Everyone at once, after the criteria or the description changed. Same `edit`
// gate and the same budget as scoring one, multiplied — which is why the
// service caps it rather than trusting the caller.
router.post("/:id/score-all", requirePermission(M, "edit"), validator.scoreAll, controller.startScoreAll);
router.get("/:id/score-all", requirePermission(M, "view"), controller.scoreRun);

router.get("/:id/criteria", requirePermission(M, "view"), controller.listCriteria);
router.post("/:id/criteria", requirePermission(M, "edit"), validator.criterion, controller.addCriterion);
router.delete("/:id/criteria/:criterionId", requirePermission(M, "edit"), controller.removeCriterion);

router.get("/:id/questions", requirePermission(M, "view"), controller.listQuestions);
router.post("/:id/questions", requirePermission(M, "edit"), validator.question, controller.addQuestion);
router.post("/:id/questions/generate", requirePermission(M, "edit"), controller.generateQuestions);
router.delete("/:id/questions/:questionId", requirePermission(M, "edit"), controller.removeQuestion);

// The CV itself. `view`, on THIS module: a recruiter reading the file a
// candidate sent them should not need a grant over the document vault, which is
// what the vault's own download demands.
router.get("/:id/applicants/:applicantId/cv", requirePermission(M, "view"), controller.applicantCv);
router.get("/:id/applicants/:applicantId/answers", requirePermission(M, "view"), controller.listAnswers);
router.post("/:id/applicants/:applicantId/answers", requirePermission(M, "edit"), validator.answer, controller.rateAnswer);

router.post("/:id/publish", requirePermission(M, "approve"), validator.publish, controller.setPublished);
/* The careers photograph (14720). `edit`, not `approve`: choosing a picture
 * publishes nothing, and the public media route serves it only once somebody
 * with `approve` has published the role. Reading it back is `view`, for the
 * editor's own preview of a draft the public route will not serve. */
router.get("/:id/cover", requirePermission(M, "view"), controller.cover);
router.post("/:id/cover", requirePermission(M, "edit"), validator.cover, controller.setCover);
router.delete("/:id/cover", requirePermission(M, "edit"), controller.removeCover);
router.post("/:id/applicants", requirePermission(M, "edit"), validator.applicant, controller.addApplicant);
// `edit` and not `create`: putting somebody already on file in front of a role
// is working the pipeline, not creating a candidate record from nothing.
router.post("/:id/consider", requirePermission(M, "edit"), validator.consider, controller.considerForVacancy);
router.patch("/:id/applicants/:applicantId", requirePermission(M, "edit"), validator.applicantStatus, controller.setApplicantStatus);
// API F-17: `update: create.partial()` makes the lifecycle field patchable, so
// PATCH was a second, cheaper route to the same state change. It now meets the
// SAME gate as the endpoint above when — and only when — the body carries it.
router.patch("/:id", requirePermission(M, "edit"), validator.update,
  requireLifecyclePermissionOnPatch(M, TRANSITION_ACTION, { field: "status" }), controller.update);
// Validator FIRST, so the target state is checked against the enum before it
// selects its own gate.
router.post("/:id/status", validator.status, requireTransitionPermission(M, TRANSITION_ACTION, { field: "status" }), controller.setStatus);
router.delete("/:id", requirePermission(M, "delete"), controller.archive);
/* For good: no recycle-bin row, so it never reappears. Only a DRAFT or a role
 * nobody applied to; the service refuses anything else with a 422 naming the
 * applicant count. `delete`, the same grant as the archive above. */
router.delete("/:id/permanent", requirePermission(M, "delete"), controller.deletePermanently);

module.exports = { basePath: "/vacancies", feature: "hr.recruitment", router };
