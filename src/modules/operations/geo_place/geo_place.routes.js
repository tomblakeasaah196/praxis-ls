/**
 * Port / place reference data (rides MOD-29 — see geo_place.events.js for why).
 * Feature-gated on `operations`, like the dossier it serves.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission, requireAnyPermission } = require("../../../middleware/rbac");
const controller = require("./geo_place.controller");
const validator = require("./geo_place.validator");
const { MODULE } = require("./geo_place.events");

const router = express.Router();
router.use(authMiddleware);

// Read is bound to dossier "view": anyone who can see a dossier can look up the
// ports it routes through. Write needs "create" — adding reference data that
// every future dossier and the Control Tower map will inherit.
//
// Sales asks for a costing before any file exists, and fills the file's own
// place fields to do it (`/costing-requests`, MOD-20 edit). Without these two
// they were shown "No Place Record" on an airport the client had picked from
// the catalogue, with a search that refused them; a visitor of the website may
// do both (geo_place_public). Adding a place by hand stays with "create".
//
// `/search` is declared before nothing that could shadow it (there is no
// `/:id` route on this module), but it stays above the bare `/` for the same
// reason it always should: the literal path must never be reachable only by
// accident of ordering.
router.get("/search", requireAnyPermission([[MODULE, "view"], ["MOD-20", "edit"]]), validator.search, controller.search);
router.get("/starter", requireAnyPermission([[MODULE, "view"], ["MOD-20", "edit"]]), validator.starter, controller.starter);
router.get("/", requirePermission(MODULE, "view"), controller.list);
// Confirming a provider suggestion writes a row every future file can pick, so
// it is gated the same as creating one by hand, plus Sales as above: the
// provider is the witness here, not the person.
router.post("/confirm", requireAnyPermission([[MODULE, "create"], ["MOD-20", "edit"]]), validator.confirm, controller.confirm);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);

module.exports = { basePath: "/geo-places", feature: "operations", router };
