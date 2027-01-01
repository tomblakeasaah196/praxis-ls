/**
 * Discipline cases: the merged Queries + Sanctions list (tracker I-07).
 *   GET /hr/discipline           one page of cases (?view=open|closed|all, ?q=, ?stage=, ?employee_id=)
 *   GET /hr/discipline/summary   how many cases sit at each stage (?q=)
 *   GET /hr/discipline/exemptions/:employeeId   is this person asked about lateness?
 *   PUT /hr/discipline/exemptions/:employeeId   take them out, or put them back (edit)
 * HR admin (MOD-71 view; CEO bypasses).
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./hr_discipline.controller");
const validator = require("./hr_discipline.validator");

const M = "MOD-71";
const router = express.Router();
router.use(authMiddleware);

router.get("/summary", requirePermission(M, "view"), controller.summary);
router.get("/exemptions/:employeeId", requirePermission(M, "view"), validator.person, controller.exemption);
router.put("/exemptions/:employeeId", requirePermission(M, "edit"), validator.person, validator.exemption, controller.setExemption);
router.get("/", requirePermission(M, "view"), controller.list);

module.exports = { basePath: "/hr/discipline", feature: null, router };
