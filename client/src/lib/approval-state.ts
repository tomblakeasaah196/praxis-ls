/**
 * Where a draft stands with its approval chain, in the same words on every
 * document that has one: a quotation, a transit order, a delivery note.
 */
import type { Tone } from "@/components/ui/pill";
import { tr, tv } from "@/lib/i18n";

/** Null on a draft nobody has sent for approval yet. */
export type ApprovalState = "PENDING" | "APPROVED" | "REJECTED";

const LABEL: Record<ApprovalState, string> = {
  PENDING: "Awaiting Approval",
  APPROVED: "Approved",
  REJECTED: "Not Approved",
};
const TONE: Record<ApprovalState, Tone> = { PENDING: "warn", APPROVED: "ok", REJECTED: "bad" };

export const approvalLabel = (s: ApprovalState) => tr(LABEL[s] || s);
export const approvalTone = (s: ApprovalState): Tone => TONE[s] || "mute";

/**
 * What a record waits for, as its own page reads it (`withApproval` in
 * `workflow/pending-approval.js`). `<WorksheetActions approval>` takes it whole.
 */
export type PendingApproval = {
  approval_task_id: string;
  /** What a yes is called at this step. The server refuses the other word. */
  decision?: "validate" | "approve";
  /** No approval chain: it is decided on the record's own screen. */
  on_record?: boolean;
  /** The person named by the step, or the role that answers it. */
  waits_for: string | null;
  /** The reader may answer it here and now. */
  may_decide: boolean;
  /** It is their own request and they are the CEO: they are asked once first. */
  can_override: boolean;
};

/** Whose turn it is, in one sentence. A page says it while its record waits: nobody is left to wonder. */
export const approvalTurn = (a: Pick<PendingApproval, "waits_for" | "may_decide" | "decision">): string => {
  // In the word of the button under it: a step that validates has no Approve.
  if (a.may_decide && a.decision === "validate") return tr("It waits for you to validate it. Read it, then validate or reject it.");
  if (a.may_decide) return tr("It waits for your approval. Read it, then approve or reject it.");
  return a.waits_for
    ? tv("Waiting for approval: {{who}}. It is locked while they decide.", { who: a.waits_for })
    : tr("Waiting for approval. It is locked while the approver decides.");
};
