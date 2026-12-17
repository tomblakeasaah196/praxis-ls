// search:none: Outflows is a report over payment requests, which ⌘K already finds (cash_request.search.js); a row opens its request.
"use strict";
const service = require("./outflow.service");
const { asyncHandler } = require("../../../utils/errors");

const actor = (req) => req.user || { user_id: null };
const q = (req) => req.validQuery || {};

module.exports = {
  list: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.list(c, q(req))) })),
  summary: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.summary(c, q(req))) })),
  reconciliation: asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => service.reconciliation(c, q(req))) })),
  reclassify: asyncHandler(async (req, res) => res.json({
    data: await req.tenantDb((c) => service.reclassify(c, {
      lineKey: req.params.lineKey, family: req.body.family, subFamily: req.body.sub_family || null,
      reason: req.body.reason, actor: actor(req), ip: req.ip,
    })),
  })),
};
