/**
 * Feature Feedback (platform migration 0149), mounted at /api/platform/feedback,
 * under the support capabilities:
 *
 *   support.read   the features, the questionnaires, their answers, an
 *                  organisation's people
 *   support.write  draft, save, edit, send, remind, close, read with AI, and
 *                  the language a person named is asked in: every one of them
 *                  changes what a tenant is asked, or spends AI
 *
 * The tenant answers on its own side (/api/tenant/support/surveys/*).
 */
"use strict";

const express = require("express");
const c = require("./feedback.controller");
const { validate, validateParams } = require("./feedback.validator");
const { requireCap } = require("../../../middleware/platform-auth");

const router = express.Router();

router.get("/features", requireCap("support.read"), c.features);
router.post("/drafts", requireCap("support.write"), validate("draft"), c.draft);

router.get("/surveys", requireCap("support.read"), c.list);
router.post("/surveys", requireCap("support.write"), validate("create"), c.create);
router.get("/surveys/:id", requireCap("support.read"), validateParams, c.get);
router.patch("/surveys/:id", requireCap("support.write"), validateParams, validate("patch"), c.update);
router.delete("/surveys/:id", requireCap("support.write"), validateParams, c.remove);
router.post("/surveys/:id/copy", requireCap("support.write"), validateParams, c.copy);
router.post("/surveys/:id/send", requireCap("support.write"), validateParams, validate("send"), c.send);
router.patch("/surveys/:id/recipients", requireCap("support.write"), validateParams, validate("language"), c.setLanguage);
router.post("/surveys/:id/remind", requireCap("support.write"), validateParams, c.remind);
router.post("/surveys/:id/summary", requireCap("support.write"), validateParams, c.summarise);

router.get("/organisations/:slug/people", requireCap("support.read"), validateParams, c.people);

module.exports = router;
