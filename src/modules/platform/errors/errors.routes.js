/**
 * Error Command Center routes (spec §6).
 *
 * Mounted by platform.routes.js UNDER the existing `platformAuth`, so every
 * route here already has an authenticated platform user and req.platformCaps.
 *
 * CAPABILITY TIERS (§4.3)
 *   errors.read      — see the feed, detail, stats, trends, export, share, Fix Brief
 *   errors.resolve   — mark resolved / reopen
 *   errors.configure — escalation rules
 *
 * ROUTE ORDER MATTERS. `/errors/recent`, `/errors/stats`, `/errors/trends` and
 * `/errors/modules` are declared BEFORE `/errors/:id`. Express matches in
 * declaration order, so with `:id` first, `GET /errors/stats` binds id="stats",
 * fails the uuid guard and 422s — a bug that looks like a broken dashboard and
 * is genuinely annoying to trace.
 *
 * AI EXPLAIN IS RATE LIMITED (§11, 10 req/min per user). It spends real money
 * per call against a third-party provider, so an un-limited endpoint is a
 * billing incident waiting to happen — the Redis cache in front of it only
 * helps for signatures already explained.
 */
"use strict";

const express = require("express");
const c = require("./errors.controller");
const { validateQuery, validateBody, validateParams } = require("./errors.validator");
const { requireCap } = require("../../../middleware/platform-auth");
const { makeLimiter } = require("../../../shared/http/rate-limit");

const router = express.Router();

const explainLimiter = makeLimiter({ name: "error-explain", max: 10, windowMs: 60_000 });

// ── Collection reads ────────────────────────────────────────────────────────
router.get("/errors", requireCap("errors.read"), validateQuery("errorList"), c.list);
router.get("/errors/recent", requireCap("errors.read"), validateQuery("errorRecent"), c.recent);
router.get("/errors/stats", requireCap("errors.read"), validateQuery("errorList"), c.stats);
router.get("/errors/trends", requireCap("errors.read"), validateQuery("errorTrends"), c.trends);
router.get("/errors/modules", requireCap("errors.read"), c.modules);
router.get("/errors/export", requireCap("errors.read"), validateQuery("errorList"), c.exportErrors);
// Download Fix Brief: the ticked faults as one Markdown file for a Claude Code
// chat. errors.read, like export and share: it is the same evidence, leaving.
router.post("/errors/brief", requireCap("errors.read"), validateBody("fixBrief"), c.brief);

// ── Escalation rules (§5) — before /errors/:id for the same reason. ──────────
router.get("/escalation/rules", requireCap("errors.read"), c.rulesList);
router.post("/escalation/rules", requireCap("errors.configure"), validateBody("ruleCreate"), c.ruleCreate);
router.post("/escalation/rules/preview", requireCap("errors.configure"), validateBody("rulePreview"), c.rulePreview);
router.get("/escalation/log", requireCap("errors.read"), validateQuery("escalationLog"), c.ruleLog);
router.put("/escalation/rules/:id", requireCap("errors.configure"), validateBody("ruleUpdate"), c.ruleUpdate);
router.patch("/escalation/rules/:id", requireCap("errors.configure"), validateBody("ruleUpdate"), c.ruleUpdate);
router.delete("/escalation/rules/:id", requireCap("errors.configure"), c.ruleDelete);

// ── In-house notifications (§3.3) ───────────────────────────────────────────
//
// Reads are NOT capability-gated, deliberately. A notification addressed to you
// is yours; gating it on errors.read would mean a PLATFORM_SUPPORT user can be
// sent something they then cannot open, and the unread badge would count rows
// they are forbidden to see. Sending IS gated, on errors.read — you may only
// forward an error you are allowed to look at.
router.get("/notifications", validateQuery("notificationList"), c.notificationList);
router.get("/notifications/unread-count", c.notificationUnread);
router.post("/notifications/read-all", c.notificationReadAll);
router.post("/notifications", requireCap("errors.read"), validateBody("notificationSend"), c.notificationSend);
router.post("/notifications/:id/read", validateParams("notificationId"), c.notificationRead);

// ── Alerts on this device (0120) ────────────────────────────────────────────
//
// Not capability-gated, for the same reason as the reads above: a device is
// where YOUR notifications go, and every console user can be sent one.
router.get("/push/key", c.pushKey);
router.post("/push/subscribe", validateBody("pushSubscribe"), c.pushSubscribe);
router.post("/push/unsubscribe", validateBody("pushUnsubscribe"), c.pushUnsubscribe);

// ── Platform health / uptime (§8.2) ─────────────────────────────────────────
// Historical, and therefore authenticated — unlike /api/health/ready, which is
// a live probe for a load balancer and has no credentials to offer.
router.get("/health/summary", requireCap("errors.read"), validateQuery("healthSummary"), c.healthSummary);

// ── Single error ────────────────────────────────────────────────────────────
router.get("/errors/:id", requireCap("errors.read"), validateParams("errorId"), c.get);
router.get("/errors/:id/share", requireCap("errors.read"), validateParams("errorId"), c.shareTargets);
// Tell the Tenant (owner's decision 4): a fault caused by an organisation's own
// settings. Reading the draft lists that organisation's users; sending writes
// to them, so it takes the resolve capability, not only read.
router.get("/errors/:id/tell-tenant", requireCap("errors.read"), validateParams("errorId"), c.tellDraft);
router.post("/errors/:id/tell-tenant", requireCap("errors.resolve"), validateParams("errorId"), validateBody("tellTenant"), c.tellSend);
router.post(
  "/errors/:id/explain",
  requireCap("errors.read"),
  explainLimiter,
  validateParams("errorId"),
  validateBody("explain"),
  c.explain,
);
router.post("/errors/:id/resolve", requireCap("errors.resolve"), validateParams("errorId"), c.resolve);
router.post("/errors/:id/reopen", requireCap("errors.resolve"), validateParams("errorId"), c.reopen);

module.exports = router;
