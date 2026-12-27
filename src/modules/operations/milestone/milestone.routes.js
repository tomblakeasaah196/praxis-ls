/** Milestone tracking (MOD-31). Gated + feature operations. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./milestone.controller");
const validator = require("./milestone.validator");
const MODULE = "MOD-31";
const router = express.Router();
router.use(authMiddleware);
router.get("/templates", requirePermission(MODULE, "view"), controller.listTemplates);
// The stages a service opens its files with. `create`, the grant this always asked:
// `edit` is what working on one file asks, and this decides for every file to come.
router.put("/services/:serviceTypeId/stages", requirePermission(MODULE, "create"), validator.saveStages, controller.saveStages);
router.post("/instantiate", requirePermission(MODULE, "create"), validator.instantiate, controller.instantiate);
// The same chain onto every open file of a service that has none (D6): the files
// opened before the service had a chain. `create`, the grant that publishes one.
router.post("/apply-to-open-files", requirePermission(MODULE, "create"), validator.applyToOpenFiles, controller.applyToOpenFiles);
router.get("/dossier/:dossierId", requirePermission(MODULE, "view"), controller.byDossier);
// The roles a company can tick under Also Tell, for whoever may save the
// scheduling policy (a Settings value, MOD-70 edit).
router.get("/alert-roles", requirePermission("MOD-70", "edit"), controller.alertRoles);
// The file's documents, to give one to a milestone (15758).
router.get("/dossier/:dossierId/documents", requirePermission(MODULE, "view"), controller.documents);
// Insert a stage into a LIVE chain (between two existing ones) and re-forecast
// what follows — the "a problem arises before the next milestone" case.
router.post("/dossier/:dossierId/stages", requirePermission(MODULE, "edit"), validator.addStage, controller.addStage);
// One file's own stages (15920): what was taken off it, and moving, changing,
// taking off or putting back one. `edit`, as adding one is.
router.get("/dossier/:dossierId/taken-off", requirePermission(MODULE, "view"), controller.takenOff);
router.put("/:id/place", requirePermission(MODULE, "edit"), validator.moveStage, controller.moveStage);
router.patch("/:id/stage", requirePermission(MODULE, "edit"), validator.editStage, controller.editStage);
router.post("/:id/take-off", requirePermission(MODULE, "edit"), validator.takeStageOff, controller.takeStageOff);
router.post("/:id/put-back", requirePermission(MODULE, "edit"), controller.putStageBack);
// Force a re-baseline: used after a promised date changes, and by the SLA scan.
router.post("/dossier/:dossierId/recalculate", requirePermission(MODULE, "edit"), validator.recalculate, controller.recalculate);
// The committed delivery date: the strip's read, and the Change Date box's write.
// `edit`, the same grant as every other chain control: a person who can move a
// stage can move the promise it is measured against (owner, 08/12/2026).
router.get("/dossier/:dossierId/commitment", requirePermission(MODULE, "view"), controller.commitment);
router.put("/dossier/:dossierId/committed-date", requirePermission(MODULE, "edit"), validator.committedDate, controller.changeCommittedDate);
// The shipped default chain, for the editor's drift indicator and its
// "restore the default" action.
// "Who is costing us time" — attribution rolled up by owner tier.
router.get("/attribution", requirePermission(MODULE, "view"), controller.attribution);
// Promised against delivered, and the time each stage takes.
router.get("/results", requirePermission(MODULE, "view"), controller.results);
router.get("/system-default/:serviceTypeId", requirePermission(MODULE, "view"), controller.systemDefault);
router.get("/assumptions/:serviceTypeId", requirePermission(MODULE, "view"), controller.assumptions);
// The published register is part of what a client was promised, so writing it
// needs the same permission as changing the chain itself.
router.put("/assumptions/:serviceTypeId", requirePermission(MODULE, "edit"), validator.saveAssumptions, controller.saveAssumptions);
router.post("/:id/advance", requirePermission(MODULE, "edit"), validator.advance, controller.advance);
// The document a milestone was completed without, once it arrives. Its own route
// because the milestone does not move, and it stays open on a closed file.
router.put("/:id/document", requirePermission(MODULE, "edit"), validator.stageDocument, controller.addDocument);
router.put("/:id/document/shown", requirePermission(MODULE, "edit"), validator.documentShown, controller.showDocument);
// The stage's one note, the team's unless it is shown to the client (15921).
router.put("/:id/note", requirePermission(MODULE, "edit"), validator.stageNote, controller.saveNote);
// The days agreed with the shipping line for an empty container (15922).
router.put("/:id/free-days", requirePermission(MODULE, "edit"), validator.freeDays, controller.saveFreeDays);
router.patch("/:id/public-details", requirePermission(MODULE, "edit"), validator.publicDetails, controller.updatePublicDetails);
// Un-completing is not an ordinary transition (frozen DONE is what makes
// variance measurable), so it has its own route, permission and reason.
router.post("/:id/reopen", requirePermission(MODULE, "edit"), validator.reopen, controller.reopen);
module.exports = { basePath: "/milestones", feature: "operations", router };
