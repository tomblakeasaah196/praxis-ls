// search:none — approval chains are configuration on Governance › Approval Chains.
"use strict";
const { asyncHandler, AppError } = require("../../utils/errors");
const identityCache = require("../../shared/cache/identity-cache");
const service = require("./workflow.service");
const { holdsApprove } = require("./approval-permission");
const { forCaller, withFacts } = require("./approval-facts");
const { review } = require("./approval-review");
const { viewerOf, pendingApprovalFor } = require("./pending-approval");
const signingProof = require("../vault/document_signature/signing-proof.service");
const { logger } = require("../../config/logger");

const actor = (req) => req.user || { user_id: null };

/**
 * The actor for an approval decision, enriched with the scope closure the
 * executor's eligibility check needs (`assertEligible`).
 *
 * Resolved on `req.identityDb`, not `req.tenantDb`: scope membership is identity
 * data like roles and grants, so under TEST the env client would read an empty
 * `sandbox.user_scope` and deny every scoped step. Same reasoning as
 * middleware/rbac.js, which resolves scope ids on the identity client too.
 *
 * Skipped for the CEO (who bypasses eligibility) and for an unauthenticated
 * actor (which cannot reach here — the route is behind authMiddleware — but the
 * guard keeps this callable in isolation).
 */
/**
 * A workflow step points at a role and a scope, both of which live in the
 * identity (live) schema while the step itself is written to the env-selected
 * one. 0489 removed the foreign keys because they checked the writing schema and
 * so rejected valid ids under TEST; this replaces them with a check against the
 * schema the ids actually come from.
 */
async function assertStepRefs(req, body = {}) {
  const list = Array.isArray(body.steps) ? body.steps : [body];
  const roleIds = [...new Set(list.map((x) => x && x.approver_kind !== "LINE_MANAGER" && x.role_id).filter(Boolean))];
  const scopeIds = [...new Set(list.map((x) => x && x.scope_id).filter(Boolean))];
  if (!roleIds.length && !scopeIds.length) return;

  const missing = await req.identityDb(async (c) => {
    const out = [];
    if (roleIds.length) {
      const { rows } = await c.query("SELECT count(*)::int AS n FROM role WHERE role_id = ANY($1::uuid[])", [roleIds]);
      if (rows[0].n !== roleIds.length) out.push("role");
    }
    if (scopeIds.length) {
      const { rows } = await c.query("SELECT count(*)::int AS n FROM scope WHERE scope_id = ANY($1::uuid[])", [scopeIds]);
      if (rows[0].n !== scopeIds.length) out.push("scope");
    }
    return out;
  });

  if (missing.length) {
    throw new AppError(
      "UNKNOWN_STEP_REFERENCE",
      `Unknown ${missing.join(" and ")}: pick from the list rather than sending an id directly.`,
      422,
    );
  }
}

/**
 * What the record waits for now that this answer is given, so the screen can say
 * it: { yours, waits_for }, or null when nothing waits. Read on the record and
 * not on the chain: a payment request is two chains, one after the other.
 * The answer already counts here, so a reading that fails never refuses it.
 */
async function nextAfter(req, entityRef) {
  if (!entityRef) return null;
  try {
    const waiting = await pendingApprovalFor(req, entityRef);
    return waiting && { yours: waiting.may_decide, waits_for: waiting.waits_for };
  } catch (err) {
    logger.warn({ err, entity_ref: entityRef }, "[approvals] what comes after this answer could not be read");
    return null;
  }
}

async function approvalActor(req) {
  const u = actor(req);
  if (!u.user_id || u.is_ceo === true) return { ...u, scope_ids: [], capabilities: [] };
  const [scopeIds, caps] = await req.identityDb(async (c) => [
    await identityCache.getUserScopeClosure(c, u.user_id),
    await identityCache.getUserCapabilities(c, u.user_id),
  ]);
  return { ...u, scope_ids: scopeIds, capabilities: caps.capabilities || [] };
}

/**
 * The rows of the queue as people read them. Each item by its own number, or
 * "Draft quotation for <company>" before it has one, never a fragment of its id
 * (end-to-end test 17/12/2026, E2E-24). A money record also says whose it is, how
 * much and of what day (INV-05). The queue is already narrowed to what this
 * caller may decide.
 */
async function named(client, list, viewer) {
  const labels = list.length
    ? await require("../dashboard/workspace/workspace.repo").refNumbers(client, list.map((r) => r.entity_ref))
    : {};
  return withFacts(client, list.map((r) => (r.entity_label || !labels[r.entity_ref] ? r : { ...r, entity_label: labels[r.entity_ref] })), viewer);
}

module.exports = {
  // event_type
  listEventTypes: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listEventTypes(c, req.query)) }),
  ),
  registerEventType: asyncHandler(async (req, res) =>
    res
      .status(201)
      .json({ data: await req.tenantDb((c) => service.registerEventType(c, { data: req.body, actor: actor(req) })) }),
  ),

  // workflow
  listWorkflows: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listWorkflows(c, req.query)) }),
  ),
  getWorkflow: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) => service.getWorkflow(c, req.params.id));
    if (!row) throw new AppError("NOT_FOUND", "Workflow not found", 404);
    res.json({ data: row });
  }),
  createWorkflow: asyncHandler(async (req, res) =>
    res
      .status(201)
      .json({ data: await req.tenantDb((c) => service.createWorkflow(c, { data: req.body, actor: actor(req) })) }),
  ),
  updateWorkflow: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.updateWorkflow(c, { id: req.params.id, patch: req.body, actor: actor(req) }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Workflow not found", 404);
    res.json({ data: row });
  }),

  // steps
  listSteps: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listSteps(c, req.params.id)) }),
  ),
  addStep: asyncHandler(async (req, res) => {
    // A step's role and scope are IDENTITY data (live schema) while the step
    // itself is business data written to the env-selected schema, so the
    // database can't check them for us — 0489 drops those foreign keys because
    // under TEST they resolve against the wrong schema and reject valid ids.
    // Validate here instead, on the identity client, so a bad id still fails
    // loudly rather than being stored as a dangling reference that silently
    // makes the step unactionable.
    await assertStepRefs(req, req.body);
    res.status(201).json({
      data: await req.tenantDb((c) =>
        service.addStep(c, { workflowId: req.params.id, data: req.body, actor: actor(req) }),
      ),
    });
  }),
  /** Save the chain window: the whole list of steps, in order (WF-02..04). */
  replaceSteps: asyncHandler(async (req, res) => {
    await assertStepRefs(req, req.body);
    const out = await req.tenantDb((c) =>
      service.replaceSteps(c, {
        workflowId: req.params.id,
        steps: req.body.steps,
        note: req.body.change_note || null,
        actor: actor(req),
      }),
    );
    res.json({ data: out });
  }),

  listVersions: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.listVersions(c, req.params.id)) }),
  ),

  approvalChains: asyncHandler(async (req, res) =>
    res.json({ data: await req.tenantDb((c) => service.approvalChains(c)) }),
  ),

  setApprovalNeeded: asyncHandler(async (req, res) =>
    res.json({
      data: await req.tenantDb((c) =>
        service.setApprovalNeeded(c, { key: req.params.key, needed: req.body.approval_needed, actor: actor(req) }),
      ),
    }),
  ),

  removeStep: asyncHandler(async (req, res) => {
    const row = await req.tenantDb((c) =>
      service.removeStep(c, { workflowId: req.params.id, stepId: req.params.stepId, actor: actor(req) }),
    );
    if (!row) throw new AppError("NOT_FOUND", "Step not found", 404);
    res.json({ data: { removed: true } });
  }),

  // approvals
  listApprovals: asyncHandler(async (req, res) => {
    // Narrow the queue to what this caller could act on (W12).
    const u = actor(req);
    const viewer = await viewerOf(req);
    const rows = await req.tenantDb(async (c) => named(c, await service.listApprovals(c, req.query, viewer), viewer));
    res.json({ data: rows.map((r) => forCaller(r, u)) });
  }),

  /** One of them, opened to be decided: its paper, its facts, and what changed (D10). */
  reviewApproval: asyncHandler(async (req, res) => {
    res.json({ data: forCaller(await review(req, req.params.id, named), actor(req)) });
  }),

  actApproval: asyncHandler(async (req, res) => {
    const decider = { ...(await approvalActor(req)), may_approve: await holdsApprove(req, req.params.id) };
    // Approving most papers signs them: the approver's confirmation, and their
    // own signature, read from who is signed in and never from the body.
    const { proof, marks } = await signingProof.withMarks(req);
    const result = await req.tenantDb((c) => service.actApproval(c, {
      approvalTaskId: req.params.id, action: req.body.action, note: req.body.note,
      ceoOverride: req.body.ceo_override === true,
      actor: decider,
      proof,
      marks,
    }));
    const entityRef = result.entityRef || (result.task && result.task.entity_ref) || null;
    const next = result.approved === false ? null : await nextAfter(req, entityRef);
    res.json({ data: { ...result, entityRef, next } });
  }),
};

// The decider as the act route builds it, for a route that decides a task it
// found itself (a 360's Pending Approval card, D1).
module.exports.approvalActor = approvalActor;
