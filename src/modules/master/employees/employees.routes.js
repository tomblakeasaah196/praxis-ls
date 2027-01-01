/** Employee master (MOD-02). RBAC-gated; foundational master data (no feature flag). */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./employees.controller");
const validator = require("./employees.validator");
const { singleFile } = require("../../../shared/http/upload.middleware");

const MODULE = "MOD-02";
const router = express.Router();
router.use(authMiddleware);

router.get("/", requirePermission(MODULE, "view"), controller.list);
// Self-service, declared BEFORE `/:id` — "mine" is a valid uuid-shaped path
// segment as far as express is concerned, so the id route would otherwise
// swallow it and answer with a 404 for an employee called "mine".
//
// These take NO grant, matching attendance's `/mine` pair: a person is entitled
// to see and correct their own contact details, and requiring MOD-02 view would
// mean handing every member of staff the whole roster, salaries included, to
// let them fix their own phone number.
router.get("/mine", controller.mine);
router.patch("/mine", validator.updateMine, controller.updateMine);
// My HR › Documents (employees.papers.self): the caller's own papers, the
// requests HR made of them, sending one, and opening a file of their own. No
// grant, for the reason above; the employee is the session's, never a path's.
// Before `/:id`, which would read "mine" as an employee id.
router.get("/mine/papers", controller.myPapers);
router.post("/mine/papers", singleFile("file"), validator.papersSend, controller.sendMyPaper);
router.get("/mine/papers/:documentId/preview", controller.myPaperPreview);
router.get("/mine/papers/:documentId/download", controller.myPaperDownload);

router.get("/roster", requirePermission(MODULE, "view"), controller.roster);
// The departments people belong to, for a filter. Before `/:id`, which would
// read the word as an employee id.
router.get("/departments", requirePermission(MODULE, "view"), controller.departments);
// Bulk import from the Excel template. Before `/:id`, like `/mine`, so
// "import" is never read as an id. Preview writes nothing but still needs
// `create` AND `edit`: it reports salaries and identity numbers it is about to
// change, and a role that could not make the change has no business reading
// the diff. Commit needs both because one file creates and updates.
router.get("/import/template", requirePermission(MODULE, "create"), controller.importTemplate);
router.post("/import/preview", requirePermission(MODULE, "create"), requirePermission(MODULE, "edit"), validator.importUpload, controller.importPreview);
router.post("/import/commit", requirePermission(MODULE, "create"), requirePermission(MODULE, "edit"), validator.importCommit, controller.importCommit);
router.get("/drivers", requirePermission(MODULE, "view"), controller.drivers);
// The Organisation chart (People & HR › Organisation): every employee, account
// or not, in the department tree. Before `/:id`, like `/mine`. `view`, because
// it carries nothing the roster does not: names, posts, departments, managers.
// Moving somebody on the chart is the ordinary PATCH /:id below (`edit`).
router.get("/org-chart", requirePermission(MODULE, "view"), controller.orgChart);
router.get("/org-chart/pdf", requirePermission(MODULE, "view"), controller.orgChartPdf);
router.get("/org-chart/presence", requirePermission(MODULE, "view"), controller.orgChartPresence);
// One person's card, opened from their avatar on the chart: the same card Smart
// Comms opens (smartcomm/smartcomm.people.js), reached by HR record.
router.get("/org-chart/people/:employeeId", requirePermission(MODULE, "view"), controller.orgChartPerson);
// The staff-document registry (12764), and the contract-requirement list the
// creation wizard scores an unsaved draft against. Both before `/:id`, same
// reason as `/mine`.
router.get("/document-types", requirePermission(MODULE, "view"), controller.documentTypes);
router.get("/readiness-requirements", requirePermission(MODULE, "view"), controller.readinessRequirements);
// Employee papers (15280): the must-have list behind the gear on the roster,
// and how many people sit in each state. Before `/:id`, same reason as `/mine`.
router.get("/papers/settings", requirePermission(MODULE, "view"), controller.papersSettings);
router.put("/papers/settings", requirePermission(MODULE, "edit"), validator.papersSettings, controller.savePapersSettings);
router.get("/papers/counts", requirePermission(MODULE, "view"), controller.papersCounts);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/references", requirePermission(MODULE, "view"), controller.references);
// Reporting line (0493): direct reports, the whole team beneath someone, and the
// chain of managers above them — the escalation path W13 will read.
router.get("/:id/reports", requirePermission(MODULE, "view"), controller.reports);
router.get("/:id/team", requirePermission(MODULE, "view"), controller.team);
router.get("/:id/managers", requirePermission(MODULE, "view"), controller.managers);
// Is this record complete enough to generate a contract from, and does this
// person have a login? Both are `view` — they report gaps and account STATE,
// never a value, and the whole point is to hand the gap to whoever can close it.
router.get("/:id/readiness", requirePermission(MODULE, "view"), controller.readiness);
router.get("/:id/account", requirePermission(MODULE, "view"), controller.account);
// The staff file (12764) and the standing pay lines (12765).
router.get("/:id/documents", requirePermission(MODULE, "view"), controller.documents);
router.get("/:id/papers", requirePermission(MODULE, "view"), controller.papers);
router.get("/:id/allowances", requirePermission(MODULE, "view"), controller.allowances);
router.get("/:id/pay", requirePermission(MODULE, "view"), controller.pay);

router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
// Is somebody with this ID card or CNPS number on file already (PEO-17)? A
// warning for whoever is typing, never a refusal. `view`: it names a colleague,
// which the roster does too.
router.post("/same-person", requirePermission(MODULE, "view"), validator.samePerson, controller.samePerson);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.post("/:id/active", requirePermission(MODULE, "edit"), validator.setActive, controller.setActive);
// The lifecycle transition (12763). `edit`, not `delete`: terminating somebody
// keeps every row they are referenced by — it is a state change, not a removal.
router.post("/:id/status", requirePermission(MODULE, "edit"), validator.setStatus, controller.setStatus);
// End Employment (15640): the last working day, the reason, and whether the
// login and the contract go with it. GET says what it will touch; DELETE
// forgets a departure that has not happened yet. `edit` for all three, the
// owner's decision of 22/12/2026: HR ends an employment in one step, and the
// login and the contract are two boxes of that step, audited under their name.
router.get("/:id/end-employment", requirePermission(MODULE, "edit"), controller.leavingPreview);
router.post("/:id/end-employment", requirePermission(MODULE, "edit"), validator.endEmployment, controller.endEmployment);
router.delete("/:id/end-employment", requirePermission(MODULE, "edit"), controller.cancelDeparture);

router.post("/:id/documents", requirePermission(MODULE, "edit"), validator.document, controller.addDocument);
router.patch("/:id/documents/:documentId", requirePermission(MODULE, "edit"), validator.document, controller.updateDocument);
router.delete("/:id/documents/:documentId", requirePermission(MODULE, "edit"), controller.removeDocument);
// Use as Avatar: a Passport photograph on the file becomes the person's HR photo.
router.post("/:id/documents/:documentId/use-as-avatar", requirePermission(MODULE, "edit"), controller.useDocumentAsAvatar);
// Opening a paper before Accept or Reject, under the same right as those two.
router.get("/:id/documents/:documentId/preview", requirePermission(MODULE, "edit"), controller.paperPreview);
router.get("/:id/documents/:documentId/download", requirePermission(MODULE, "edit"), controller.paperDownload);
// Asking a person for papers, and checking what they send (15280). All `edit`:
// each one writes to the person's file or sends them an email.
router.post("/:id/documents/:documentId/review", requirePermission(MODULE, "edit"), validator.papersReview, controller.reviewDocument);
router.get("/:id/papers/requests/options", requirePermission(MODULE, "edit"), controller.requestPapersOptions);
router.post("/:id/papers/requests", requirePermission(MODULE, "edit"), validator.papersRequest, controller.requestPapers);
router.post("/:id/papers/requests/:requestId/cancel", requirePermission(MODULE, "edit"), controller.cancelPapersRequest);
router.post("/:id/papers/link", requirePermission(MODULE, "edit"), controller.papersLink);
// A paper listed twice, once with its file and once with its number and dates: one line.
router.post("/:id/papers/merge", requirePermission(MODULE, "edit"), controller.mergePapers);

router.post("/:id/allowances", requirePermission(MODULE, "edit"), validator.allowance, controller.addAllowance);
router.patch("/:id/allowances/:allowanceId", requirePermission(MODULE, "edit"), validator.allowancePatch, controller.updateAllowance);
router.delete("/:id/allowances/:allowanceId", requirePermission(MODULE, "edit"), controller.removeAllowance);

router.delete("/:id", requirePermission(MODULE, "delete"), controller.remove);

module.exports = { basePath: "/employees", feature: null, router };
