/**
 * The entity/branch/department tree a user belongs to (DB_ARCHITECTURE §4.2).
 * `parent_scope_id` gives the organigramme; `user_scope` assigns users.
 * See capability.routes.js for why this wires auth/RBAC explicitly instead
 * of using the bare makeRouter() other security modules currently use.
 *
 * Membership routes added 2026-08-02 (audit finding A1): `user_scope` was read
 * by identity-cache and written by NOTHING — no endpoint, no UI, no script — so
 * no user could ever be placed in the tree and every scope-bound approval step
 * was unactionable. Handlers live in scope.members.js.
 *
 * TWO CONNECTIONS, ON PURPOSE (15460, review of 16/12/2026, ORG-01).
 *   · The DEPARTMENTS themselves (the chart, the pickers, every add, rename,
 *     move and head) are business data and run on req.tenantDb, so a TEST
 *     change stays in TEST. TEST starts with LIVE's departments under the same
 *     ids, copied one way by a trigger, exactly as employees are (14250).
 *   · ACCESS (membership in a unit, `user_scope`) and the tree approval steps
 *     route through (`/tree`) stay on req.identityDb: who may see and approve
 *     what must not change with a toggle. A department made only in TEST
 *     carries no access, and adding someone to one says so.
 */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { requirePermission } = require("../../../middleware/rbac");
const { asyncHandler } = require("../../../utils/errors");
const service = require("./scope.service");
const controller = require("./scope.controller");
const validator = require("./scope.validator");
const members = require("./scope.members");

const MODULE = "MOD-67";
const router = express.Router();
router.use(authMiddleware);

const actor = (req) => req.user || { user_id: null };

// The whole tree in one call, for the approval chains' step picker: approvals
// route through LIVE's tree whatever the mode, so this reads LIVE.
// Declared BEFORE /:id so "tree" cannot be captured as an id.
// MOD-67 gated: it carries member counts, and who sits where is org information.
router.get("/tree", requirePermission(MODULE, "view"), asyncHandler(async (req, res) =>
  res.json({ data: await req.identityDb((c) => members.tree(c)) }),
));

// Department picker. NOT MOD-67 gated, deliberately: since 0490 a department IS
// a scope, so the Sales user raising a purchase request and the HR clerk adding
// an employee both have to read this list. Requiring the IAM permission for a
// form field gave ordinary staff "You don't have permission to do this" on a
// dropdown they must fill in. Names only — no member counts.
// The mode's own departments (15460), since they are what a form records.
// Security's access picker reads this list too: in TEST the departments copied
// from LIVE keep LIVE's ids, so access is given in them as before, and one made
// only in TEST is refused with a plain sentence (scope.members.addMember).
router.get("/options", asyncHandler(async (req, res) =>
  res.json({ data: await req.tenantDb((c) => members.options(c)) }),
));

// The entity picker for the department form: the companies of the schema the
// department is written to (scope.entity_id is a foreign key there). Since
// 15460 that is the mode's own schema. Declared before /:id.
router.get("/entities", requirePermission(MODULE, "view"), asyncHandler(async (req, res) =>
  res.json({ data: await req.tenantDb((c) => members.entities(c)) }),
));

router.get("/", requirePermission(MODULE, "view"), controller.list);
router.post("/", requirePermission(MODULE, "create"), validator.create, controller.create);
router.get("/:id", requirePermission(MODULE, "view"), controller.get);
router.patch("/:id", requirePermission(MODULE, "edit"), validator.update, controller.update);
router.delete("/:id", requirePermission(MODULE, "delete"), controller.archive);

// A department's head (14940), set from the Organisation chart. `edit` on this
// module, like renaming or re-parenting a department: the chart's department
// writes all stay on the scope routes. The employee and the department live in
// the same schema since 15460, so one connection checks and writes.
const setHead = asyncHandler(async (req, res) => {
  const employeeId = req.body.employee_id;
  res.json({
    data: await req.tenantDb(async (c) => {
      if (employeeId) await service.assertHeadOnStaff(c, employeeId);
      return service.setHead(c, { id: req.params.id, employeeId, actor: actor(req) });
    }),
  });
});
router.put("/:id/head", requirePermission(MODULE, "edit"), validator.head, setHead);

// Membership. Assigning someone to a branch changes what they can approve, so
// it is an "edit" on the IAM module, not a lesser action.
router.get("/:id/members", requirePermission(MODULE, "view"), asyncHandler(async (req, res) =>
  res.json({ data: await req.identityDb((c) => members.listMembers(c, req.params.id)) }),
));
router.post("/:id/members", requirePermission(MODULE, "edit"), validator.member, asyncHandler(async (req, res) =>
  res.status(201).json({
    data: await req.identityDb((c) =>
      members.addMember(c, { scopeId: req.params.id, userId: req.body.user_id, actor: actor(req) })),
  }),
));
router.delete("/:id/members/:userId", requirePermission(MODULE, "edit"), asyncHandler(async (req, res) =>
  res.json({
    data: await req.identityDb((c) =>
      members.removeMember(c, { scopeId: req.params.id, userId: req.params.userId, actor: actor(req) })),
  }),
));

module.exports = { basePath: "/scopes", feature: null, router };
