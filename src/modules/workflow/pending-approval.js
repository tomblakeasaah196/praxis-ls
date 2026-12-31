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
const { sameList } = require("../../shared/db/query-helpers");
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

async function roleNames(client, roleIds) {
  const ids = [...new Set(roleIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(`SELECT role_id, name FROM ${await identityPrefix(client)}role WHERE role_id = ANY($1::uuid[])`, [ids]);
  return new Map(rows.map((r) => [r.role_id, r.name]));
}

/**
 * What waits on each of these records: a Map of entity_ref to
 *   approval_task_id  what Approve and Reject answer
 *   decision          "validate" or "approve": what a yes is called at this step
 *   on_record         no chain: it is decided on the record's own screen
 *   waits_for         the person named by the step, or the role that answers it
 *   may_decide        the reader may answer it: it is on their list, and it is
 *                     not their own request (the CEO may, and is asked first)
 *   can_override      it is their own request, and they are the CEO
 * A record nothing waits on is absent.
 */
async function pendingApprovalsFor(req, entityRefs) {
  const refs = [...new Set(entityRefs)];
  if (!refs.length) return new Map();
  const viewer = await viewerOf(req);
  return req.tenantDb(async (client) => {
    const ask = (who) => repo.listApprovals(client, { status: "PENDING", entity_refs: refs }, who);
    const tasks = await ask(null);
    if (!tasks.length) return new Map();
    const listed = new Set((await ask(viewer)).map((t) => t.approval_task_id));
    const roles = await roleNames(client, tasks.map((t) => t.assigned_role_id));
    const out = new Map();
    for (const task of tasks) {
      // Newest first: the last one opened is the one that waits.
      if (out.has(task.entity_ref)) continue;
      const own = Boolean(viewer.userId && String(task.raised_by || "") === String(viewer.userId));
      out.set(task.entity_ref, {
        approval_task_id: task.approval_task_id,
        decision: task.step_kind === "VALIDATE" ? "validate" : "approve",
        on_record: task.decided_on_record === true,
        waits_for: task.assigned_user_name || roles.get(task.assigned_role_id) || null,
        may_decide: listed.has(task.approval_task_id) && (!own || viewer.isCeo),
        can_override: own && viewer.isCeo,
      });
    }
    return out;
  });
}

/** The same for one record. Null when nothing waits. */
const pendingApprovalFor = async (req, entityRef) => (await pendingApprovalsFor(req, [entityRef])).get(entityRef) || null;

/**
 * A record for its own GET, with `approval` on it. One line in the controller:
 *
 *   const waiting = row.status === "DRAFT" && row.approval_state === "PENDING";
 *   res.json({ data: await withApproval(req, row, `transit_order:${row.transit_order_id}`, waiting) });
 *
 * `waiting` false asks nothing and answers null; leave it out when the record
 * cannot say. It replaces an `approval` the row already carries. The page hands
 * it to `<WorksheetActions approval>` (FRONTEND_GUIDE §3.20).
 */
const withApproval = async (req, row, entityRef, waiting = true) => ({ ...row, approval: waiting ? await pendingApprovalFor(req, entityRef) : null });

/**
 * The same for every row of a list, read together: `refOf` names each row's
 * entity_ref, `waits` says which can be waiting. The page keeps its total.
 */
async function withApprovals(req, rows, refOf, waits = () => true) {
  const asked = await pendingApprovalsFor(req, rows.filter(waits).map(refOf));
  return sameList(rows, rows.map((r) => ({ ...r, approval: (waits(r) && asked.get(refOf(r))) || null })));
}

module.exports = { viewerOf, pendingApprovalFor, pendingApprovalsFor, withApproval, withApprovals };
