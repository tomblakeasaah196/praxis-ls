/**
 * Email Deliverability, the console's monitor of every tenant's sending domains
 * (SET-04, owner decision 10/12/2026), under the ops capabilities:
 *
 *   ops.read     the overview and one domain's history
 *   ops.operate  Check Now, which re-runs one tenant's DNS and blocklist checks
 *
 * The tenant has no deliverability surface: these are the only routes that
 * read or run the checks.
 */
"use strict";

const express = require("express");
const c = require("./deliverability.controller");
const { validateQuery, validateParams } = require("./deliverability.validator");
const { requireCap } = require("../../../middleware/platform-auth");

const router = express.Router();

router.get("/ops/deliverability", requireCap("ops.read"), c.overview);
router.get(
  "/ops/deliverability/:slug/domains/:domain/history",
  requireCap("ops.read"),
  validateParams("domain"),
  validateQuery("history"),
  c.history,
);
router.post("/ops/deliverability/:slug/check", requireCap("ops.operate"), validateParams("slug"), c.check);

module.exports = router;
