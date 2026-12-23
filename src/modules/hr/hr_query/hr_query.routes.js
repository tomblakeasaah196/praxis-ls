/**
 * HR queries. Self-service (any authenticated user, scoped to their own employee):
 *   GET  /hr/queries/mine
 *   POST /hr/queries/:id/respond
 * HR admin (MOD-71 grant; CEO bypasses):
 *   GET/POST/GET:id/PATCH:id/DELETE:id, POST :id/close, POST :id/answer
 * GET /hr/queries/deadline is the answer date the New Query form proposes.
 * The literals /mine and /deadline are registered before /:id so neither can be
 * captured as an id.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const controller = require("./hr_query.controller");
const validator = require("./hr_query.validator");

const M = "MOD-71";
const router = express.Router();
router.use(authMiddleware);

// Self-service — no MOD grant (you always see/answer your own).
router.get("/mine", controller.mine);
router.post("/:id/respond", validator.respond, controller.respond);

// HR admin.
router.get("/", requirePermission(M, "view"), controller.list);
router.post("/", requirePermission(M, "create"), validator.create, controller.create);
router.get("/deadline", requirePermission(M, "create"), validator.deadline, controller.deadline);
router.get("/:id", requirePermission(M, "view"), controller.get);
router.patch("/:id", requirePermission(M, "edit"), validator.update, controller.update);
// Close with no sanction ("explanation accepted"). Sanctioning closes it too,
// from POST /hr/sanctions with hr_query_id.
router.post("/:id/close", requirePermission(M, "edit"), validator.close, controller.close);
// An answer the employee gave on paper or in person, written down by HR.
router.post("/:id/answer", requirePermission(M, "edit"), validator.answer, controller.recordAnswer);
router.delete("/:id", requirePermission(M, "delete"), controller.archive);

module.exports = { basePath: "/hr/queries", feature: null, router };
