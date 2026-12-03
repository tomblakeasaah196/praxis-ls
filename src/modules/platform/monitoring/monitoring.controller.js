// ai:none — platform monitoring (server figures, checks, alerts). Praxis-staff operations across every tenant, not a tenant's capability.
/**
 * Monitoring · Status, Performance and the alerts (doc/OPS_PLATFORM_PLAN.md PR 2).
 * Thin: every figure is worked out in services/platform/monitoring-*.service.js,
 * which the worker shares, so the screen and the alerts cannot disagree.
 */
"use strict";

const { asyncHandler } = require("../../../utils/errors");
const checks = require("../../../services/platform/monitoring-checks.service");
const performance = require("../../../services/platform/monitoring-performance.service");
const alerts = require("../../../services/platform/monitoring-alerts.service");

const actor = (req) => (req.platformUser ? req.platformUser.platform_user_id : null);

const status = asyncHandler(async (_req, res) => res.json({ data: await checks.status() }));

const perf = asyncHandler(async (req, res) =>
  res.json({ data: await performance.performance({ window: req.query.window || "day" }) }),
);

const getTargets = asyncHandler(async (_req, res) => res.json({ data: await performance.targets() }));

const putTargets = asyncHandler(async (req, res) =>
  res.json({ data: await performance.setTargets(req.body, actor(req)) }),
);

/** Download Brief: the status as plain text, named for the moment it was taken. */
const brief = asyncHandler(async (_req, res) => {
  const text = await alerts.brief();
  // @date-format:filename an ISO day in a filename, so downloads sort
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="praxis-ls-status-${stamp}.txt"`);
  res.send(text);
});

/** Send Test Alert: proves the email and the phone both receive, without an outage. */
const testAlert = asyncHandler(async (req, res) => {
  const who = req.platformUser && req.platformUser.full_name ? req.platformUser.full_name : "a console user";
  const out = await alerts.deliver({
    step: "urgent",
    kind: "test",
    title: "Test alert from the admin console",
    detail: `Sent by ${who} to check that alerts arrive. Nothing is wrong.`,
  });
  res.json({ data: out });
});

module.exports = { status, perf, getTargets, putTargets, brief, testAlert };
