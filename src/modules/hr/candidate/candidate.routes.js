/** Candidate routes: one applicant's page, and the list of everyone who applied.
 *
 * RBAC-gated on MOD-11 (recruitment) + feature "hr.recruitment", the same pair
 * as /vacancies. The per-candidate READS go through `requireCandidate("view")`,
 * which ALSO admits a live fourteen-day view grant opened by an @mention (see
 * candidate.access). Every write is plain `requirePermission`: a grant reads
 * one candidate and changes nothing.
 *
 * The action each write takes follows the board: moving, noting, booking and
 * filing are `edit` (working the pipeline), and rewording the tenant's email
 * templates is `edit` too, because it changes what every future candidate is
 * sent but sends nothing itself. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { requireCandidate } = require("./candidate.access");
const controller = require("./candidate.controller");
const v = require("./candidate.validator");

const M = "MOD-11";
const router = express.Router();
router.use(authMiddleware);

// Literal paths BEFORE /:id, or "people" is read as a candidate id.
router.get("/", requirePermission(M, "view"), v.listQuery, controller.list);
router.get("/people", requirePermission(M, "view"), controller.people);
router.get("/stage-counts", requirePermission(M, "view"), v.stageCountsQuery, controller.stageCounts);
router.post("/bulk-status", requirePermission(M, "edit"), v.bulkStatus, controller.bulkStatus);
router.get("/templates", requirePermission(M, "view"), controller.listTemplates);
router.put("/templates/:key/:language", requirePermission(M, "edit"), v.template, controller.saveTemplate);
router.delete("/templates/:key/:language", requirePermission(M, "edit"), controller.resetTemplate);

router.get("/:id", requireCandidate("view"), controller.get);
router.patch("/:id", requirePermission(M, "edit"), v.details, controller.updateDetails);
router.get("/:id/cv", requireCandidate("view"), controller.cv);
router.get("/:id/cv/preview", requireCandidate("view"), controller.cvPreview);
router.get("/:id/timeline", requireCandidate("view"), controller.timeline);
router.post("/:id/status", requirePermission(M, "edit"), v.status, controller.setStatus);

router.get("/:id/notes", requireCandidate("view"), controller.listNotes);
router.post("/:id/notes", requirePermission(M, "edit"), v.note, controller.addNote);
router.patch("/:id/notes/:noteId", requirePermission(M, "edit"), v.notePatch, controller.updateNote);
router.delete("/:id/notes/:noteId", requirePermission(M, "edit"), controller.deleteNote);
router.get("/:id/access", requirePermission(M, "view"), controller.listGrants);
router.delete("/:id/access/:grantId", requirePermission(M, "edit"), controller.revokeGrant);

router.get("/:id/interviews", requireCandidate("view"), controller.listInterviews);
router.post("/:id/interviews", requirePermission(M, "edit"), v.interview, controller.scheduleInterview);
router.patch("/:id/interviews/:interviewId", requirePermission(M, "edit"), v.interviewPatch, controller.updateInterview);
router.put("/:id/interviews/:interviewId/feedback", requirePermission(M, "edit"), v.feedback, controller.saveFeedback);

router.get("/:id/documents", requireCandidate("view"), controller.listDocuments);
router.post("/:id/documents", requirePermission(M, "edit"), v.document, controller.addDocument);
router.delete("/:id/documents/:documentId", requirePermission(M, "edit"), controller.removeDocument);
router.get("/:id/documents/:documentId/file", requireCandidate("view"), controller.documentFile);
router.get("/:id/documents/:documentId/preview", requireCandidate("view"), controller.documentPreview);
// Mints the link AND fills the email in one call: the token exists only in
// this response, so it has to go straight into the composer.
router.post("/:id/document-requests", requirePermission(M, "edit"), v.request, controller.requestAndRender);
router.delete("/:id/document-requests/:requestId", requirePermission(M, "edit"), controller.cancelRequest);

router.get("/:id/followups", requirePermission(M, "view"), controller.listFollowups);
router.post("/:id/followups", requirePermission(M, "edit"), v.followup, controller.addFollowup);
router.post("/:id/followups/:taskId/done", requirePermission(M, "edit"), controller.completeFollowup);

router.post("/:id/email", requirePermission(M, "view"), v.render, controller.renderTemplate);

module.exports = { basePath: "/candidates", feature: "hr.recruitment", router };
