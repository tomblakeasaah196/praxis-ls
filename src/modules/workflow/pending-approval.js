/**
 * The approval a record is waiting on, as its own page says it: whose turn it
 * is, and whether the reader may answer it there and then.
 *
 * `viewerOf` is who is asking, as the Approvals list reads them. The page asks
 * that same list for one record, so a button here and a row there never
 * disagree about whose decision it is.
 */
"use strict";

const identityCache = require("../../shared/cache/identity-cache");
const { identityPrefix } = require("../../shared/db/identity-schema");
const repo = require("./workflow.repo");

/**
 * Roles come from the session; the registers they may approve are identity
 * data, resolved on the identity client for the same reason grants are.
 */
async function viewerOf(req) {
  const u = req.user || { user_id: null };
  if (u.is_ceo === true) return { isCeo: true, userId: u.user_id };
  const roleIds = u.role_ids || [];
  return {
    isCeo: false,
    userId: u.user_id,
    roleIds,
    moduleKeys: await req.identityDb((c) => identityCache.getApprovableModules(c, roleIds)),
    grants: await req.identityDb((c) => identityCache.getDecisionGrants(c, roleIds)),
  };
}

async function roleName(client, roleId) {
  if (!roleId) return null;
  const { rows } = await client.query(`SELECT name FROM ${await identityPrefix(client)}role WHERE role_id = $1`, [roleId]);
  return rows[0] ? rows[0].name : null;
}

/**
 * Null when nothing waits, otherwise:
 *   approval_task_id  what Approve and Reject answer
 *   waits_for         the person named by the step, or the role that answers it
 *   may_decide        the reader may answer it: it is on their list, and it is
 *                     not their own request (the CEO may, and is asked first)
 *   can_override      it is their own request, and they are the CEO
 */
async function pendingApprovalFor(req, entityRef) {
  const viewer = await viewerOf(req);
  return req.tenantDb(async (client) => {
    const ask = (who) => repo.listApprovals(client, { status: "PENDING", entity_ref: entityRef, limit: 1 }, who);
    const [task] = await ask(null);
    if (!task) return null;
    const own = Boolean(viewer.userId && String(task.raised_by || "") === String(viewer.userId));
    const listed = (await ask(viewer)).length > 0;
    return {
      approval_task_id: task.approval_task_id,
      waits_for: task.assigned_user_name || (await roleName(client, task.assigned_role_id)),
      may_decide: listed && (!own || viewer.isCeo),
      can_override: own && viewer.isCeo,
    };
  });
}

module.exports = { viewerOf, pendingApprovalFor };
