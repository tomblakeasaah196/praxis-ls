// ai:none — Praxis-staff monitoring of every tenant's sending domains. The tenant no longer has a deliverability surface (SET-04), so there is nothing for a tenant's assistant to read.
/**
 * Email Deliverability (SET-04). Thin: the fan-out, the shaping and the
 * morning-summary notice are in services/platform/deliverability-monitor.service.js.
 */
"use strict";

const { asyncHandler } = require("../../../utils/errors");
const monitor = require("../../../services/platform/deliverability-monitor.service");

const overview = asyncHandler(async (_req, res) => res.json({ data: await monitor.overview() }));

const history = asyncHandler(async (req, res) =>
  res.json({
    data: await monitor.history({
      slug: req.params.slug,
      domain: req.params.domain,
      limit: req.query.limit || 50,
    }),
  }),
);

const check = asyncHandler(async (req, res) =>
  res.json({ data: await monitor.checkTenant({ slug: req.params.slug }) }),
);

module.exports = { overview, history, check };
