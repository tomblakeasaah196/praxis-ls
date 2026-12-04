// ai:none — the AI's own governance (flags, budgets, vendor keys). The layer that decides what the AI may do is not a thing the AI may do.
// search:none — AI flags and the monthly budget are settings on AI Control's tabs, which ⌘K finds as pages.
"use strict";
const service = require("./governance.service");
const { asyncHandler } = require("../../../utils/errors");
const actor = (req) => req.user || { user_id: null };
module.exports = {
  listFeatures: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listFeatures(c)) })),
  setFeature: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.setFeature(c, { featureKey: req.params.key, patch: req.body, actor: actor(req) })) })),
  overview: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.overview(c, { onDate: req.query.on_date })) })),
  budget: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.budgetStatus(c, { onDate: req.query.on_date })) })),
  setBudget: asyncHandler(async (req, res) => res.status(201).json({ data: await req.tenantDb((c) => service.setMonthlyCap(c, { capXaf: req.body.monthly_cap_xaf, actor: actor(req) })) })),
  canUse: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.canUseFeature(c, { userId: req.query.user_id || (req.user && req.user.user_id), featureKey: req.query.feature_key })) })),
  usage: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listUsage(c, req.query)) })),
  // AI health (audit H2): the quality signals next to the cost ones.
  health: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.healthSummary(c, { days: Number(req.query.days) || 7 })) })),
  healthEvents: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.recentHealthEvents(c, { limit: Number(req.query.limit) || 50, kind: req.query.kind || null })) })),
  listVendors: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.listVendors(c)) })),
  setVendor: asyncHandler(async (req, res) => { const b = req.body; res.json({ data: await req.tenantDb((c) => service.setVendor(c, { vendor: req.params.vendor, apiKey: b.api_key, patch: b, actor: actor(req) })) }); }),
  testVendor: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.testVendor(c, req.params.vendor)) })),
};
