// search:none — approval chains are configuration on Governance › Approval Chains.
"use strict";
const { asyncHandler, AppError } = require("../../utils/errors");
const identityCache = require("../../shared/cache/identity-cache");
const service = require("./workflow.service");
const { holdsApprove } = require("./approval-permission");
const { withFacts } = require("./approval-facts");
const signingProof = require("../vault/document_signature/signing-proof.service");
const mySignature = require("../vault/my_signature/my_signature.service");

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

async function approvalActor(req) {
  const u = actor(req);
  if (!u.user_id || u.is_ceo === true) return { ...u, scope_ids: [], capabilities: [] };
  const [scopeIds, caps] = await req.identityDb(async (c) => [
    await identityCache.getUserScopeClosure(c, u.user_id),
    await identityCache.getUserCapabilities(c, u.user_id),
  ]);
  return { ...u, scope_ids: scopeIds, capabilities: caps.capabilities || [] };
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
    // Narrow the queue to what this caller could act on (W12). Roles come from
    // the session; the approvable modules are identity data, resolved on the
    // identity client for the same reason grants are.
    const u = actor(req);
    const viewer = u.is_ceo === true
      ? { isCeo: true, userId: u.user_id }
      : {
        isCeo: false,
        userId: u.user_id,
        roleIds: u.role_ids || [],
        moduleKeys: await req.identityDb((c) => identityCache.getApprovableModules(c, u.role_ids || [])),
        grants: await req.identityDb((c) => identityCache.getDecisionGrants(c, u.role_ids || [])),
      };
    // Each item by its own number, or "Draft quotation for <company>" before it
    // has one, never a fragment of its id (end-to-end test 17/12/2026, E2E-24).
    // The queue is already narrowed to what this caller may decide.
    const rows = await req.tenantDb(async (c) => {
      const list = await service.listApprovals(c, req.query, viewer);
      const labels = list.length
        ? await require("../dashboard/workspace/workspace.repo").refNumbers(c, list.map((r) => r.entity_ref))
        : {};
      // A money record also says whose it is, how much and of what day (INV-05).
      return withFacts(c, list.map((r) => (r.entity_label || !labels[r.entity_ref] ? r : { ...r, entity_label: labels[r.entity_ref] })), viewer);
    });
    // What the queue needs to ask the right question: is this the caller's own
    // item, and may they decide it anyway (the CEO, APR-01).
    res.json({
      data: rows.map((r) => {
        const mine = !!(u.user_id && r.raised_by && String(r.raised_by) === String(u.user_id));
        const named = !!(u.user_id && r.assigned_user_id && String(r.assigned_user_id) === String(u.user_id));
        return { ...r, raised_by_me: mine, can_override: mine && u.is_ceo === true, assigned_to_me: named };
      }),
    });
  }),

  actApproval: asyncHandler(async (req, res) => {
    const decider = { ...(await approvalActor(req)), may_approve: await holdsApprove(req, req.params.id) };
    // Approving a transit order signs it: the approver's confirmation, and
    // their own signature, read from who is signed in and never from the body.
    const proof = await signingProof.fromRequest(req);
    const marks = proof ? await req.identityDb((c) => mySignature.forSigning(c, req.user.user_id)) : null;
    const result = await req.tenantDb((c) => service.actApproval(c, {
      approvalTaskId: req.params.id, action: req.body.action, note: req.body.note,
      ceoOverride: req.body.ceo_override === true,
      actor: decider,
      proof,
      marks,
    }));
    res.json({ data: result });
  }),
};

// The decider as the act route builds it, for a route that decides a task it
// found itself (a 360's Pending Approval card, D1).
module.exports.approvalActor = approvalActor;
