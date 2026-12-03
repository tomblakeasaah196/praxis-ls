/**
 * Monitoring (doc/OPS_PLATFORM_PLAN.md PR 2), under the ops capabilities:
 *
 *   ops.read     Status, Performance, targets, Download Brief
 *   ops.operate  Edit Targets, Send Test Alert
 */
"use strict";

const express = require("express");
const c = require("./monitoring.controller");
const { validateQuery, validateBody } = require("./monitoring.validator");
const { requireCap } = require("../../../middleware/platform-auth");

const router = express.Router();

router.get("/ops/monitoring/status", requireCap("ops.read"), c.status);
router.get("/ops/monitoring/performance", requireCap("ops.read"), validateQuery("performance"), c.perf);
router.get("/ops/monitoring/targets", requireCap("ops.read"), c.getTargets);
router.put("/ops/monitoring/targets", requireCap("ops.operate"), validateBody("targets"), c.putTargets);
router.get("/ops/monitoring/brief", requireCap("ops.read"), c.brief);
router.post("/ops/monitoring/test-alert", requireCap("ops.operate"), validateBody("testAlert"), c.testAlert);

module.exports = router;
