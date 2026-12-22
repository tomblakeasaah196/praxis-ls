/**
 * Where a waiting leave request stands, and who may decide it (TIM-01).
 *
 * The Leave screen offered Approve and Reject on every waiting request, but a
 * company with an approval chain decides leave through the chain, so both were
 * refused with "decide it from Approvals". Each row now says which step is
 * waiting, on whom, and whether the reader is that person. The screen then
 * offers the buttons to them (and acts on that step), and tells everyone else
 * whose turn it is.
 *
 * `can_act` is the server's own answer, worked out with the engine's
 * eligibility rule, never a guess made in the browser. The act route checks it
 * again.
 */
"use strict";

const { identityPrefix } = require("../../../shared/db/identity-schema");
const { assertEligible } = require("../../../services/workflow/executor");

const PREFIX = "leave_allowance:";

/** The open approval task of each of these requests, keyed by request id. */
async function openTasks(client, requestIds = []) {
  const ids = [...new Set(requestIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const idp = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT at.approval_task_id, at.entity_ref, at.workflow_id, at.module_key,
            at.assigned_user_id, at.assigned_role_id,
            ws.step_kind, ws.step_seq, ws.approver_kind,
            ws.role_id AS step_role_id, ws.scope_id AS step_scope_id,
            ws.capability_code AS step_capability_code,
            au.full_name AS assigned_user_name, ro.name AS role_name,
            COALESCE(at.requested_by, (
              SELECT el.actor_user_id FROM event_log el
               WHERE el.entity_ref = at.entity_ref AND el.actor_user_id IS NOT NULL
               ORDER BY el.created_at ASC LIMIT 1)) AS maker_id
       FROM approval_task at
       LEFT JOIN workflow_step ws ON ws.workflow_step_id = at.workflow_step_id
       LEFT JOIN ${idp}app_user au ON au.user_id = at.assigned_user_id
       LEFT JOIN ${idp}role ro ON ro.role_id = COALESCE(ws.role_id, at.assigned_role_id)
      WHERE at.status = 'PENDING' AND at.entity_ref = ANY($1::text[])
      ORDER BY at.created_at DESC`,
    [ids.map((id) => PREFIX + id)],
  );
  const out = new Map();
  for (const t of rows) out.set(String(t.entity_ref).slice(PREFIX.length), t);
  return out;
}

const same = (a, b) => Boolean(a && b && String(a) === String(b));

/**
 * What one reader may do with one waiting request. PURE.
 *
 * @param {object} viewer `{ user_id, employee_id, is_ceo, role_ids, scope_ids,
 *                          capabilities, can_approve }`, `can_approve` being the
 *                          Leave approve right
 */
function standingOf(task, request, viewer = {}) {
  const onChain = Boolean(task && task.workflow_id);
  const maker = task ? task.maker_id : null;
  const own = same(viewer.employee_id, request.employee_id) || same(viewer.user_id, maker);
  let eligible = false;
  if (viewer.user_id) {
    if (!onChain) eligible = viewer.is_ceo === true || viewer.can_approve === true;
    else {
      try {
        assertEligible(task, viewer);
        // A step for a role also needs the Leave approve right, as the act
        // route has it; a step for one named person is theirs.
        eligible = viewer.is_ceo === true || Boolean(task.assigned_user_id) || viewer.can_approve === true;
      } catch {
        /* @silent:expected not this reader's step: the row says whose it is. */
        eligible = false;
      }
    }
  }
  return {
    approval_task_id: task ? task.approval_task_id : null,
    on_chain: onChain,
    action: task && task.step_kind === "VALIDATE" ? "validate" : "approve",
    // The person when the chain names one, else the role the step is for.
    waiting_for: task ? task.assigned_user_name || task.role_name || null : null,
    line_manager: Boolean(task && task.approver_kind === "LINE_MANAGER"),
    // Nobody decides their own request; the CEO may, once asked (APR-01).
    can_act: eligible && (!own || viewer.is_ceo === true),
    can_override: eligible && viewer.is_ceo === true && same(viewer.user_id, maker),
    own,
  };
}

/** `approval` on every row still waiting, for this reader. Mutates and returns. */
async function attach(client, rows = [], viewer = {}) {
  const waiting = rows.filter((r) => r.status === "REQUESTED");
  if (!waiting.length) return rows;
  const tasks = await openTasks(client, waiting.map((r) => r.leave_request_id));
  for (const r of waiting) r.approval = standingOf(tasks.get(String(r.leave_request_id)) || null, r, viewer);
  return rows;
}

module.exports = { attach, openTasks, standingOf };
