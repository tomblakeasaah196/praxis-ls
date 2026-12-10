/**
 * My Signature (14800). The caller's own signature, name stamp, company seals
 * and signing history. Feature 'signatures'.
 *
 * Signed-in is enough for everything about YOURSELF, the way /signatures/proof
 * is: a person needs no MOD-64 grant to look after their own signature, and no
 * route here takes a user id. Managing company seals is MOD-70 `edit`, the
 * signature settings permission (owner decision, Dec 2026).
 *
 * Writes to your own marks need a fresh proof in the body (`proof`), checked
 * by the controller; the 5-minute signing window is refused for them.
 */
"use strict";

const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { singleFile } = require("../../../shared/http/upload.middleware");
const controller = require("./my_signature.controller");
const validator = require("./my_signature.validator");

const SETTINGS = "MOD-70";
const router = express.Router();

router.use(authMiddleware);

router.get("/", controller.overview);
router.get("/apply-options", validator.applyQuery, controller.applyOptions);
router.get("/history", validator.historyQuery, controller.history);
router.post("/history/:id/disown", validator.disown, controller.disown);

// /seals before /:kind, so the seal board is not read as a mark kind.
router.get("/seals", requirePermission(SETTINGS, "edit"), controller.seals);
// The preview first: "/seals/:entityId/preview" would otherwise never be
// ambiguous, but keeping the longer path above the shorter reads as intended.
router.post("/seals/:entityId/preview", requirePermission(SETTINGS, "edit"), singleFile("file"), validator.previewSeal, controller.previewSeal);
router.post("/seals/:entityId", requirePermission(SETTINGS, "edit"), singleFile("file"), validator.setSeal, controller.setSeal);
router.put("/seals/:entityId/holders", requirePermission(SETTINGS, "edit"), validator.setHolders, controller.setHolders);

router.post("/marks/:kind", singleFile("file"), validator.setMark, controller.setMark);
router.post("/marks/:kind/remove", validator.removeMark, controller.removeMark);

module.exports = { basePath: "/my-signature", feature: "signatures", router };
