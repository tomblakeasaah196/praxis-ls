/**
 * AI Governance / AI Control (AI_ARCHITECTURE §6). Admin surface for the AI
 * subsystem: this month's spend against the cap, the cap itself, and the AI
 * feature switches. Gated by auth + the ai.assistant.backend feature; reads
 * need MOD-70 (Settings) view, writes MOD-70 approve (the owner, 10/12/2026:
 * the budget and the switches are for Approve and above, AI-01).
 *
 * The per-person access grants (/grants) are gone (3 Dec 2026): who may use
 * Praxis AI is the MOD-78 line in role permissions.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./governance.controller");
const validator = require("./governance.validator");

const MODULE = "MOD-70";
const router = express.Router();
router.use(authMiddleware);

router.get("/features", requirePermission(MODULE, "view"), controller.listFeatures);
router.patch("/features/:key", requirePermission(MODULE, "approve"), validator.setFeature, controller.setFeature);

// AI Control's Overview: this month's spend against the cap, per person and
// per question, in CFA.
router.get("/overview", requirePermission(MODULE, "view"), controller.overview);
router.get("/budget", requirePermission(MODULE, "view"), controller.budget);
// The monthly cap: one number, the 80% warning follows from it.
router.post("/budget", requirePermission(MODULE, "approve"), validator.setBudget, controller.setBudget);
router.get("/can-use", requirePermission(MODULE, "view"), controller.canUse);
router.get("/usage", requirePermission(MODULE, "view"), controller.usage);
// AI health (audit H2). Same MOD-70 view gate as the rest of AI Control — the
// events name conversations and vendors, so they are administrator-only, and
// the signal an operator acts on lives beside the spend they act on.
router.get("/health", requirePermission(MODULE, "view"), controller.health);
router.get("/health/events", requirePermission(MODULE, "view"), controller.healthEvents);

// Vendor keys are managed deploy-wide from the platform console
// (/api/platform/ai-vendors) — one shared set for all tenants. The former
// per-tenant /vendors routes were removed with that migration.

module.exports = { basePath: "/ai/governance", feature: "ai.assistant.backend", router };
