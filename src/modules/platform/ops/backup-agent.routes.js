/**
 * /api/platform/backup-agent — the ops server pulls backups and reports here.
 * Mounted by platform.routes.js before platformAuth; every route requires the
 * agent token instead. See backup-agent.controller.js.
 */
"use strict";

const express = require("express");
const c = require("./backup-agent.controller");
const { validateQuery, validateBody } = require("./ops.validator");

const router = express.Router();

// The check sits on each route rather than in a router.use, so the route-table
// test can see it on every one.
router.get("/catalogue", c.requireAgent, c.catalogue);
router.get("/file", c.requireAgent, validateQuery("agentFile"), c.file);
router.post("/report", c.requireAgent, validateBody("agentReport"), c.report);
router.get("/host-settings", c.requireAgent, c.settings);

module.exports = router;
