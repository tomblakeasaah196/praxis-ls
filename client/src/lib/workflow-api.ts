/**
 * Approval chains API (Universal Event Engine). A chain (a "workflow") binds to
 * an approvable event and holds an ordered list of VALIDATE/APPROVE steps, each
 * answered by a role or by the requester's line manager, optionally limited to
 * a part of the company or an amount band. See doc/WORKFLOWS.md.
 */
import { tenant } from "./api-client";

export type EventType = {
  event_type_id?: string;
  key: string;
  name?: string | null;
  module_key?: string | null;
  is_approvable?: boolean | null;
  is_security_critical?: boolean | null;
};
export const listEventTypes = () => tenant<EventType[]>("/event-types");

export type Workflow = {
  workflow_id: string;
  name: string;
  event_type_key?: string | null;
  is_active?: boolean | null;
  step_count?: number | null;
  created_at?: string | null;
};
export const listWorkflows = () => tenant<Workflow[]>("/workflows");
export const getWorkflow = (id: string) =>
  tenant<Workflow & { steps?: WorkflowStep[] }>(`/workflows/${id}`);
export const createWorkflow = (body: {
  event_type_key: string;
  name: string;
}) => tenant<Workflow>("/workflows", { method: "POST", body });
export const updateWorkflow = (
  id: string,
  body: { name?: string; is_active?: boolean; change_note?: string },
) => tenant<Workflow>(`/workflows/${id}`, { method: "PATCH", body });

export type ApproverKind = "ROLE" | "LINE_MANAGER";
export type WorkflowStep = {
  workflow_step_id: string;
  step_seq: number;
  step_kind: "VALIDATE" | "APPROVE";
  approver_kind?: ApproverKind | null;
  role_id?: string | null;
  capability_code?: "VALIDATOR" | "APPROVER" | null;
  scope_id?: string | null;
  min_amount_xaf?: number | null;
  max_amount_xaf?: number | null;
};
export const listSteps = (id: string) =>
  tenant<WorkflowStep[]>(`/workflows/${id}/steps`);
export const addStep = (
  id: string,
  // `role_id` and `scope_id` are what the executor's eligibility check binds to —
  // a step with neither is open to anyone. The API and repo always accepted both;
  // the designer had no inputs for them, so every step built in the product was
  // unassigned and unnotified (audit finding W1).
  body: {
    step_seq?: number;
    step_kind: "VALIDATE" | "APPROVE";
    approver_kind?: ApproverKind;
    capability_code?: "VALIDATOR" | "APPROVER";
    role_id?: string;
    scope_id?: string;
    min_amount_xaf?: number;
    max_amount_xaf?: number;
  },
) => tenant<WorkflowStep>(`/workflows/${id}/steps`, { method: "POST", body });
export const removeStep = (id: string, stepId: string) =>
  tenant<{ ok: boolean }>(`/workflows/${id}/steps/${stepId}`, {
    method: "DELETE",
  });

/** One step as the chain window saves it: an existing one keeps its id. */
export type StepDraft = {
  workflow_step_id?: string;
  step_kind: "VALIDATE" | "APPROVE";
  approver_kind: ApproverKind;
  role_id?: string | null;
  scope_id?: string | null;
  capability_code?: "VALIDATOR" | "APPROVER" | null;
  min_amount_xaf?: number | null;
  max_amount_xaf?: number | null;
};
/** Save the whole list of steps, in order (WF-02..04). One version per save. */
export const saveSteps = (id: string, steps: StepDraft[], change_note?: string) =>
  tenant<Workflow & { steps: WorkflowStep[] }>(`/workflows/${id}/steps`, {
    method: "PUT",
    body: { steps, change_note: change_note || undefined },
  });

/** Every approvable event with the chain it runs (the Approval Chains screen). */
/**
 * What becomes of a record no chain decides: whoever may approve it is asked
 * (ASKED), it follows the general chain of payment requests (GENERAL), whoever
 * may approve it posts it (POSTER), or it goes through (PASSES).
 * The server's `services/workflow/without-chain.js` says which.
 */
export type WithoutChain = "ASKED" | "GENERAL" | "POSTER" | "PASSES";

export type ApprovalChain = {
  event_type_id: string;
  event_type_key: string;
  module_key?: string | null;
  event_name?: string | null;
  event_description?: string | null;
  /** true: follows its chain. false: needs no approval. null: not decided. */
  approval_needed: boolean | null;
  workflow_id: string | null;
  name: string | null;
  is_active: boolean | null;
  updated_at?: string | null;
  steps: WorkflowStep[];
  step_count: number;
  version_no: number | null;
  pending_count: number;
  /** Roles that can decide a role step here (the CEO and roles with Approve). null: any role. */
  decider_role_ids?: string[] | null;
  /** Authorities (VALIDATOR, APPROVER) at least one active person holds. */
  capabilities_held?: string[];
  /** While its chain is missing, empty or off; and once it "needs no approval". */
  without_chain?: { no_chain: WithoutChain; not_needed: WithoutChain };
};
export const listApprovalChains = () => tenant<ApprovalChain[]>("/approval-chains");

export const setApprovalNeeded = (key: string, approval_needed: boolean) =>
  tenant<EventType & { approval_needed: boolean }>(
    `/event-types/${encodeURIComponent(key)}/approval`,
    { method: "PATCH", body: { approval_needed } },
  );

/** One saved version of a chain (WF-08 history). */
export type WorkflowVersion = {
  workflow_version_id: string;
  workflow_id: string;
  version_no: number;
  snapshot: {
    name?: string;
    is_active?: boolean;
    steps?: Omit<WorkflowStep, "workflow_step_id">[];
  };
  change_note?: string | null;
  changed_by_name?: string | null;
  created_at: string;
};
export const listVersions = (id: string) =>
  tenant<WorkflowVersion[]>(`/workflows/${id}/versions`);
