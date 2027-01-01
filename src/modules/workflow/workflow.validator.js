"use strict";
const { z } = require("zod");
const { AppError } = require("../../utils/errors");
const { signingProofSchema } = require("../vault/document_signature/signing-proof.schema");

const check = (schema) => (req, _res, next) => {
  const r = schema.safeParse(req.body);
  if (!r.success) {
    throw new AppError("VALIDATION_ERROR", "Invalid request body", 422, r.error.flatten().fieldErrors);
  }
  req.body = r.data;
  return next();
};

const registerEventType = z.object({
  key: z.string().min(1),
  module_key: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  is_security_critical: z.boolean().optional(),
  is_approvable: z.boolean().optional(),
});

const createWorkflow = z.object({
  event_type_key: z.string().min(1),
  name: z.string().min(1),
});

const updateWorkflow = z.object({
  name: z.string().min(1).max(120).optional(),
  is_active: z.boolean().optional(),
  change_note: z.string().max(500).optional(),
});

/**
 * One step. Who answers it is either a ROLE (role_id) or the requester's LINE
 * MANAGER (no role: the person is found when the chain runs, WF-01). The
 * capability is optional (WF-05): it narrows a role step to holders of that
 * capability, and forcing APPROVER on every step left steps nobody could act on.
 */
const stepFields = {
  step_kind: z.enum(["VALIDATE", "APPROVE"]),
  approver_kind: z.enum(["ROLE", "LINE_MANAGER"]).default("ROLE"),
  role_id: z.string().guid().nullish(),
  capability_code: z.enum(["VALIDATOR", "APPROVER"]).nullish(),
  scope_id: z.string().guid().nullish(),
  min_amount_xaf: z.number().nonnegative().nullish(),
  max_amount_xaf: z.number().nonnegative().nullish(),
};
const stepRule = (s, ctx) => {
  if (s.approver_kind !== "LINE_MANAGER" && !s.role_id) {
    ctx.addIssue({ code: "custom", path: ["role_id"], message: "Choose who answers this step." });
  }
  if (s.min_amount_xaf !== null && s.min_amount_xaf !== undefined && s.max_amount_xaf !== null && s.max_amount_xaf !== undefined && s.max_amount_xaf < s.min_amount_xaf) {
    ctx.addIssue({ code: "custom", path: ["max_amount_xaf"], message: "The upper amount is below the lower one." });
  }
};

const addStep = z
  .object({
    ...stepFields,
    // Optional: none means "last". A used number moves the others down (WF-04).
    step_seq: z.number().int().positive().optional(),
    change_note: z.string().max(500).optional(),
  })
  .superRefine(stepRule);

const replaceSteps = z.object({
  steps: z
    .array(z.object({ ...stepFields, workflow_step_id: z.string().guid().optional() }).superRefine(stepRule))
    .max(20),
  change_note: z.string().max(500).optional(),
});

const setApprovalNeeded = z.object({ approval_needed: z.boolean() });

/**
 * A rejection always says why (owner, 10/12/2026): the maker reads it and
 * fixes the record. `ceo_override` is the CEO confirming they are deciding an
 * item they raised (APR-01); the server asks for it rather than assuming it.
 */
const actApproval = z
  .object({
    action: z.enum(["validate", "approve", "reject", "skip"]),
    note: z.string().max(2000).optional(),
    ceo_override: z.boolean().optional(),
    // The approver's confirmation, for a paper that approving it signs. The
    // server asks for it (SIGNING_PROOF_REQUIRED) when it is needed.
    proof: signingProofSchema.optional(),
  })
  .superRefine((b, ctx) => {
    if (b.action === "reject" && String(b.note || "").trim().length < 3) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why this is rejected." });
    }
  });

// AI-facing: the record is in the URL for HTTP, in the payload for the copilot.
const aiActApproval = z
  .object({
    approval_task_id: z.string().guid(),
    action: z.enum(["validate", "approve", "reject", "skip"]),
    note: z.string().max(2000).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.action === "reject" && String(b.note || "").trim().length < 3) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "Say why this is rejected." });
    }
  });
const aiAddStep = z
  .object({ ...stepFields, workflow_id: z.string().guid(), step_seq: z.number().int().positive().optional() })
  .superRefine(stepRule);
const aiReplaceSteps = replaceSteps.extend({ workflow_id: z.string().guid() });
const aiSetApprovalNeeded = setApprovalNeeded.extend({ event_type_key: z.string().min(1) });

/** An address that names no approval is answered like one that is not the reader's. */
const approvalId = (req, _res, next) => {
  if (!z.string().guid().safeParse(req.params.id).success) throw new AppError("NOT_FOUND", "This approval is not waiting for you.", 404);
  return next();
};

module.exports = {
  approvalId,
  registerEventType: check(registerEventType),
  createWorkflow: check(createWorkflow),
  updateWorkflow: check(updateWorkflow),
  addStep: check(addStep),
  replaceSteps: check(replaceSteps),
  setApprovalNeeded: check(setApprovalNeeded),
  actApproval: check(actApproval),
  schemas: {
    registerEventType, createWorkflow, updateWorkflow, addStep, replaceSteps, setApprovalNeeded,
    actApproval, aiActApproval, aiAddStep, aiReplaceSteps, aiSetApprovalNeeded,
  },
};
