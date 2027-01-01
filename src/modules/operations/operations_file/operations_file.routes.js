/** Operations file / dossier (MOD-29). Gated + feature operations. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const { requireTransitionPermission, requireLifecyclePermissionOnPatch } = require("../../../shared/http/transition-permission");
// The maps below live in @praxis/shared so the screens offer exactly the buttons
// these routes accept (rules/transition-actions.js).
const { transitionActions } = require("@praxis/shared");
const controller = require("./operations_file.controller");
const validator = require("./operations_file.validator");
// `validateX` naming so scripts/check-write-route-validators.js can see it —
// see the note in service_type.routes.js.
const { replace: validateContainerLines, addNumber: validateContainerNumber } = require("../dossier_container/dossier_container.validator");
const {
  replace: validateItinerary,
  addLeg: validateItineraryLeg,
  updateLeg: validateItineraryLegUpdate,
} = require("../itinerary/itinerary.validator");
const MODULE = "MOD-29";
/**
 * API F-21. This lifecycle was gated by ONE flat permission for every target
 * state, so advancing a record and ending it required the same grant — and an
 * administrator reading the permission matrix could not tell which was which.
 * Advancing is `edit`; a decision that ends the record, or that is irreversible
 * outside the system, is `approve`. Anything not listed falls back to `approve`
 * so a state added later fails closed.
 *
 * Completing is `edit` because Operations complete their own finished files
 * (owner, 23/12/2026). Whether a file IS finished only the file can say, so
 * completing one early asks for `approve` in operations_file.closing.
 */
const TRANSITION_ACTION = transitionActions.operationsFileTransition;

const router = express.Router();
router.use(authMiddleware);
router.get("/", requirePermission(MODULE, "view"), controller.list);
/** Who a file can be given to: read by whoever opens a file or changes one.
 *  Static, so before `/:id`. */
router.get("/in-charge-candidates", requireAnyPermission([[MODULE, "create"], [MODULE, "edit"]]), controller.inChargeCandidates);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.get("/:id/360", requirePermission(MODULE, "view"), controller.overview);
router.get("/:id/history", requirePermission(MODULE, "view"), controller.history);
/** What is still open on the file, before it is completed or cancelled (15758).
 *  The money in it is cut to what the reader may see. */
router.get("/:id/closing", requirePermission(MODULE, "view"), validator.closingQuery, controller.closing);
/** The file's whole story as one PDF (OPS-3). It prints the team's notes on the
 *  milestones and the client's questions, so it asks for the right to read those too. */
router.get("/:id/report", requirePermission(MODULE, "view"), requirePermission("MOD-31", "view"), validator.reportQuery, controller.report);
/** The proofs of the file's costs, and all of them in one ZIP (BIL-04): for whoever
 *  reads the file and at least one of the modules its money comes from. */
const readsTheCosts = requireAnyPermission([["MOD-46", "view"], ["MOD-47", "view"], ["MOD-49", "view"]]);
router.get("/:id/supporting-documents", requirePermission(MODULE, "view"), readsTheCosts, controller.supportingDocuments);
router.get("/:id/supporting-documents/download", requirePermission(MODULE, "view"), readsTheCosts, validator.supportingQuery, controller.supportingDownload);
router.get("/:id/itinerary", requirePermission(MODULE, "view"), controller.itinerary);
router.put("/:id/itinerary", requirePermission(MODULE, "edit"), validateItinerary, controller.replaceItinerary);
/** One leg at a time, before or after the file's base route. The base itself is
 *  derived from the file's places and is not writable here; see itinerary.service. */
router.post("/:id/itinerary/legs", requirePermission(MODULE, "edit"), validateItineraryLeg, controller.addItineraryLeg);
router.patch("/:id/itinerary/legs/:legId", requirePermission(MODULE, "edit"), validateItineraryLegUpdate, controller.updateItineraryLeg);
router.delete("/:id/itinerary/legs/:legId", requirePermission(MODULE, "edit"), controller.removeItineraryLeg);
/**
 * The Shared Shipment/Service Detail Component's data — the canonical
 * projection every costing, quotation, proforma, invoice, transit order,
 * delivery note and portal page binds to. One shape for every service type;
 * see shipment_details.rules for how facets are derived.
 */
router.get("/:id/shipment-details", requirePermission(MODULE, "view"), controller.shipmentDetails);
/** A file's equipment. PUT replaces the whole list in one transaction — see
 *  dossier_container.service for why the collection is replaced rather than
 *  patched row by row. */
router.get("/:id/containers", requirePermission(MODULE, "view"), controller.containers);
router.put("/:id/containers", requirePermission(MODULE, "edit"), validateContainerLines, controller.replaceContainers);
// One more, by its number, from the delivery note that names it (DEL-06).
router.post("/:id/containers", requirePermission(MODULE, "edit"), validateContainerNumber, controller.addContainerNumber);
router.get("/:id/documents", requirePermission(MODULE, "view"), controller.documents);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
/** The creation wizard. `POST /drafts` opens a DRAFT so documents can be
 *  attached before the file is finished; `PUT /drafts/:id` saves its first step
 *  again when somebody goes back to correct it; `POST /:id/promote` allocates
 *  the ref, enforces the service type's required fields and fires
 *  `dossier.created`. All gated on create: between them they are one creation. */
router.post("/drafts", requirePermission(MODULE, "create"), validator.create, controller.createDraft);
router.put("/drafts/:id", requirePermission(MODULE, "create"), validator.create, controller.saveDraft);
router.post("/:id/promote", requirePermission(MODULE, "create"), validator.promote, controller.promote);
// API F-17: `update: create.partial()` makes the lifecycle field patchable, so
// PATCH was a second, cheaper route to the same state change. It now meets the
// SAME gate as the endpoint above when — and only when — the body carries it.
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update,
  requireLifecyclePermissionOnPatch(MODULE, TRANSITION_ACTION, { field: "status" }), controller.update);
// Validator FIRST, so the target state is checked against the enum before it
// selects its own gate.
router.post("/:id/transition", validator.transition, requireTransitionPermission(MODULE, TRANSITION_ACTION), controller.transition);
module.exports = { basePath: "/operations", feature: "operations", router };
