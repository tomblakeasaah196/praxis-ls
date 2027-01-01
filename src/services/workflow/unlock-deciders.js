/**
 * Who opens an approved paper again (owner, 31/12/2026, CST-17).
 *
 * A costing or a purchase order that is approved is changed only once somebody
 * grants its unlocking. The request went to every holder of the module's approve
 * right, who may never have seen the paper, and not to the people the company
 * chose to approve it. It is asked of, in this order:
 *
 *   1. the people of the paper's own approval chain: the steps that apply to its
 *      amount, as they would for the paper itself;
 *   2. with no chain, or nobody in it who can decide, the holders of the approve
 *      right who also have the approver's authority;
 *   3. with none of those either, the CEO.
 *
 * The next group is asked only when the one before it is empty. Whoever asked is
 * never asked to decide. Everybody told can decide: the unlock route lets in the
 * people of the chain (`decidesByChain`) as it does the approvers.
 *
 * The 24-hour reminder asks this file again, so it goes to the same people.
 */
"use strict";

const { identityPrefix } = require("../../shared/db/identity-schema");
const identityCache = require("../../shared/cache/identity-cache");

/** Each paper that is unlocked on request, by its entity_ref prefix: what the
 *  decision is called on the Approvals list, the event its approval chain is on,
 *  and the module whose approve right decides it. */
const UNLOCKS = Object.freeze({
  costing: { label: "Costing unlock request", chain: "costing.submitted", moduleKey: "MOD-46" },
  purchase_order: { label: "Purchase order unlock request", chain: "po.issued", moduleKey: "MOD-60" },
});

// Read when used: the engine reaches back into the modules.
const executor = () => require("./executor");
const repo = () => require("../../modules/notification/notification.repo");

const prefixOf = (entityRef) => String(entityRef || "").split(":")[0];
const isUnlock = (task) => Boolean(task && UNLOCKS[prefixOf(task.entity_ref)] && UNLOCKS[prefixOf(task.entity_ref)].label === task.decision_label);

/** The steps of the paper's chain that apply to its amount, in order. */
async function stepsFor(client, chain, amountXaf) {
  const workflow = await executor().workflowFor(client, chain);
  if (!workflow) return [];
  return executor().applicableSteps(await executor().stepsOf(client, workflow.workflow_id), amountXaf ?? null);
}

/**
 * Of these people, the active ones who may approve on this module: its approve
 * right, or the CEO, whom no right stops. `authority` asks for the approver's
 * authority as well, as the route does of whoever is not in the chain.
 */
async function whoMayApprove(client, { moduleKey, userIds = null, authority = false }) {
  if (userIds && !userIds.length) return [];
  const id = await identityPrefix(client);
  const { rows } = await client.query(
    `SELECT u.user_id
       FROM ${id}app_user u
      WHERE u.status = 'ACTIVE'
        AND ($2::uuid[] IS NULL OR u.user_id = ANY($2::uuid[]))
        AND (EXISTS (SELECT 1 FROM ${id}user_role ur JOIN ${id}role r ON r.role_id = ur.role_id
                      WHERE ur.user_id = u.user_id AND r.code = 'CEO' AND $2::uuid[] IS NOT NULL)
             OR (EXISTS (SELECT 1 FROM ${id}user_role ur JOIN ${id}permission p ON p.role_id = ur.role_id
                          WHERE ur.user_id = u.user_id AND p.module_key = $1 AND p.can_approve = true)
                 AND (NOT $3::boolean
                      OR EXISTS (SELECT 1 FROM ${id}user_capability uc JOIN ${id}capability k ON k.capability_id = uc.capability_id
                                  WHERE uc.user_id = u.user_id AND k.code = 'APPROVER'))))
      ORDER BY u.created_at, u.user_id`,
    [moduleKey, userIds, authority],
  );
  return rows.map((r) => r.user_id);
}

/** Everybody a step of the chain names: the holders of its role, or the line manager of who asked. */
async function peopleOfChain(client, { steps, entityRef }) {
  const out = [];
  for (const step of steps) {
    if (step.approver_kind === "LINE_MANAGER") {
      const manager = await executor().lineManagerFor(client, entityRef);
      if (manager && manager.userId) out.push(manager.userId);
    } else if (step.role_id) {
      out.push(...(await repo().roleRecipients(client, step.role_id)));
    }
  }
  return [...new Set(out.map(String))];
}

/** The people an unlock request is asked of. `except` is whoever asked. */
async function decidersOf(client, { entityRef, amountXaf = null, except = null }) {
  const unlock = UNLOCKS[prefixOf(entityRef)];
  if (!unlock) return [];
  const others = (ids) => ids.filter((u) => u && String(u) !== String(except || ""));
  const steps = await stepsFor(client, unlock.chain, amountXaf);
  const inChain = others(await whoMayApprove(client, {
    moduleKey: unlock.moduleKey, userIds: await peopleOfChain(client, { steps, entityRef }),
  }));
  if (inChain.length) return inChain;
  const holders = others(await whoMayApprove(client, { moduleKey: unlock.moduleKey, authority: true }));
  return holders.length ? holders : others(await repo().roleCodeRecipients(client, ["CEO"]));
}

/**
 * Is this person asked by the chain to decide the unlock request that waits on
 * this record? The route's own check, for somebody who has the approve right
 * without the approver's authority: the step that names them is their authority
 * here, as it is when they approve the paper itself. Never for their own request.
 */
async function decidesByChain(client, { entityRef, actor }) {
  const unlock = UNLOCKS[prefixOf(entityRef)];
  if (!unlock || !actor || !actor.user_id) return false;
  const { rows } = await client.query(
    "SELECT entity_ref, decision_label, amount_xaf, requested_by FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING' AND workflow_id IS NULL ORDER BY created_at DESC LIMIT 1",
    [entityRef],
  );
  const task = rows[0];
  if (!isUnlock(task) || String(task.requested_by || "") === String(actor.user_id)) return false;
  const steps = await stepsFor(client, unlock.chain, task.amount_xaf === null ? null : Number(task.amount_xaf));
  for (const step of steps) {
    let named;
    if (step.approver_kind === "LINE_MANAGER") {
      const manager = await executor().lineManagerFor(client, entityRef);
      named = Boolean(manager && manager.userId && String(manager.userId) === String(actor.user_id));
    } else {
      named = Boolean(step.role_id) && eligible(step, actor);
    }
    if (named) return true;
  }
  return false;
}

/** The step's own role, part of the organisation and authority, as the engine reads them. */
function eligible(step, actor) {
  try {
    executor().assertEligible({ step_role_id: step.role_id, step_scope_id: step.scope_id, step_capability_code: step.capability_code }, actor);
    return true;
  } catch {
    /* @silent:expected the step is not theirs to decide: the route asks for the approver's authority instead. */
    return false;
  }
}

/** For the unlock route: does the chain of this kind of paper name whoever is asking? */
const namedByChain = (prefix) => async (req) => {
  const user = req.user || {};
  const [scopeIds, caps] = await req.identityDb(async (c) => [
    await identityCache.getUserScopeClosure(c, user.user_id),
    await identityCache.getUserCapabilities(c, user.user_id),
  ]);
  const actor = { ...user, scope_ids: scopeIds, capabilities: caps.capabilities || [] };
  return req.tenantDb((c) => decidesByChain(c, { entityRef: `${prefix}:${req.params.id}`, actor }));
};

module.exports = { UNLOCKS, isUnlock, decidersOf, decidesByChain, namedByChain };
