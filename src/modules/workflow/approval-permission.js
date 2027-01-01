/**
 * Per-task approval permission (audit finding W3).
 *
 * `requirePermission(module, action)` binds a module at mount time, which is
 * right for every other route in the codebase and wrong for this one: the
 * approvals endpoint serves tasks belonging to many modules, and gating it on a
 * single key meant "may approve a payroll run" and "may administer IAM" were the
 * same grant. This middleware resolves the module from the task itself
 * (approval_task.module_key, 0488) and then applies the ordinary grant check, so
 * the answer to "may this person approve this" comes from the permission matrix
 * row for the module that owns the record.
 *
 * Deliberately mirrors middleware/rbac.js rather than importing it: the module
 * key isn't known until the task is read, and requirePermission builds its
 * closure before the request exists.
 *
 * Fallbacks, both toward availability rather than lockout — a task nobody can
 * action is a stuck document, which is the failure this audit kept finding:
 *   · task has no module_key (pre-0488 rows whose workflow or event type was
 *     since deleted) → MOD-67, the historical gate.
 *   · CEO → through, consistent with requirePermission (PRD §3).
 * Not finding the TASK is a 404 from the service layer, not a 403 here — this
 * middleware only decides permission, never existence.
 */
"use strict";

const { AppError } = require("../../utils/errors");
const identityCache = require("../../shared/cache/identity-cache");

const FALLBACK_MODULE = "MOD-67";

/**
 * Registers whose chain step's ROLE decides, without the register's `approve`
 * grant (owner decision D1, 14/12/2026). A company chooses who approves a
 * sensitive change to a client, a supplier or one of its own companies in
 * Control · Approval Chains, by role. Requiring the `approve` grant on top
 * would make a step for Finance silently undecidable until somebody also
 * ticked a box in the permission matrix, and no default role holds it
 * (audit A-03). The executor still checks the role (assertEligible) and that
 * the decider is not the requester.
 */
// MOD-09 joined with D2 (15/12/2026): a treasury account's Verify, bank
// details, Set Primary and Deactivate are decided by the Treasury chain.
const ROLE_DECIDES = new Set(["MOD-01", "MOD-03", "MOD-04", "MOD-09"]);

/** The module whose approve grant gates this task, or null if the task is gone. */
async function moduleForTask(client, approvalTaskId) {
  const task = await taskGate(client, approvalTaskId);
  return task ? task.moduleKey : null;
}

/** The module and the named approver (if any) of one task. */
async function taskGate(client, approvalTaskId) {
  const { rows } = await client.query(
    "SELECT module_key, assigned_user_id, assigned_role_id, workflow_id FROM approval_task WHERE approval_task_id = $1",
    [approvalTaskId],
  );
  if (!rows.length) return null;
  return {
    moduleKey: rows[0].module_key || FALLBACK_MODULE,
    assignedUserId: rows[0].assigned_user_id || null,
    assignedRoleId: rows[0].assigned_role_id || null,
    onChain: !!rows[0].workflow_id,
  };
}

/** Does the chain step's role decide this task for this user (ROLE_DECIDES)? */
function roleDecides(task, user) {
  if (!task || !task.onChain || !task.assignedRoleId || !ROLE_DECIDES.has(String(task.moduleKey))) return false;
  const held = Array.isArray(user && user.role_ids) ? user.role_ids.map(String) : [];
  return held.includes(String(task.assignedRoleId));
}

/**
 * May this request's user decide this task? Throws PERMISSION_DENIED when not.
 * The same answer as the act route's middleware, for routes that decide a
 * task they found themselves (a 360's Pending Approval card).
 */
const assertMayDecide = async (req, approvalTaskId) => {
  if (!req.user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
  if (!(await mayDecide(req, approvalTaskId))) throw new AppError("PERMISSION_DENIED", "This approval is for someone else to decide.", 403);
};

/** The same answer as a yes or a no, for a screen that offers the buttons. A task that is gone is not refused here. */
async function mayDecide(req, approvalTaskId) {
  if (req.user.is_ceo) return true;
  const task = await req.tenantDb((c) => taskGate(c, approvalTaskId));
  if (!task) return true;
  if (task.assignedUserId && String(task.assignedUserId) === String(req.user.user_id)) return true;
  if (roleDecides(task, req.user)) return true;
  const grants = await req.identityDb((c) =>
    identityCache.getGrants(c, { role_ids: req.user.role_ids, module: task.moduleKey }),
  );
  return grants.some((g) => g.can_approve === true);
}

/**
 * Does this user hold the approve right of this task's register? The act route
 * lets a line manager answer their own step without it, so the engine has to ask
 * before it takes the same answer for a later step (executor `alsoTheirs`).
 */
async function holdsApprove(req, approvalTaskId) {
  if (!req.user) return false;
  if (req.user.is_ceo) return true;
  const task = await req.tenantDb((c) => taskGate(c, approvalTaskId));
  if (!task) return false;
  const grants = await req.identityDb((c) =>
    identityCache.getGrants(c, { role_ids: req.user.role_ids, module: task.moduleKey }),
  );
  return grants.some((g) => g.can_approve === true);
}

function requireApprovalPermission() {
  return async function approvalRbacCheck(req, _res, next) {
    if (!req.user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
    if (req.user.is_ceo) return next();

    const task = await req.tenantDb((c) => taskGate(c, req.params.id));
    // Task not found: let the service raise the 404 with its own message rather
    // than leaking existence through a permission error.
    if (!task) return next();
    const { moduleKey } = task;
    // A step the chain named this person for (their line manager, WF-01) is
    // theirs to answer without the module's approve grant: the chain chose
    // them by their place in the organisation, not by their role. The
    // executor still checks it is them (assertEligible) and not the maker.
    if (task.assignedUserId && String(task.assignedUserId) === String(req.user.user_id)) {
      req.approval_module_key = moduleKey;
      return next();
    }
    // A master-data change's chain names the role that decides it (D1).
    if (roleDecides(task, req.user)) {
      req.approval_module_key = moduleKey;
      return next();
    }

    const grants = await req.identityDb((c) =>
      identityCache.getGrants(c, { role_ids: req.user.role_ids, module: moduleKey }),
    );
    if (!grants.some((g) => g.can_approve === true)) {
      throw new AppError(
        "PERMISSION_DENIED",
        `No permission to approve for ${moduleKey}`,
        403,
      );
    }
    req.approval_module_key = moduleKey;
    return next();
  };
}

module.exports = { requireApprovalPermission, holdsApprove, moduleForTask, taskGate, assertMayDecide, mayDecide, roleDecides, ROLE_DECIDES, FALLBACK_MODULE };
