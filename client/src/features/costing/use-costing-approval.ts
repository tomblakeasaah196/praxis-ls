/**
 * Whose answer a costing waits for: its approval, its next version's, or a request
 * to open it again. The buttons and the sentence on its page read the same one, so
 * they never disagree about whose turn it is.
 */
import { transitionActions } from "@praxis/shared";
import { approvalTurn, type PendingApproval } from "@/lib/approval-state";
import type * as api from "@/lib/costing-api";
import { tr, tv } from "@/lib/i18n";
import { roleName } from "@/lib/names";
import { useCanMove } from "@/lib/route-access";

type Moves = Pick<api.Costing, "status" | "approval" | "next_version">;

/**
 * On a chain the answer goes to the step that waits, and the server keeps the
 * direct way shut meanwhile. With none, the right alone decides, as on the server.
 */
export function useCostingApproval(c?: Moves | null): PendingApproval | null {
  const mayMove = useCanMove("MOD-46", transitionActions.costingTransition);
  const mayUnlock = useCanMove("MOD-46", transitionActions.costingUnlock);
  if (!c) return null;
  const asked = c.approval ?? null;
  if (asked && !asked.on_record) return asked;
  const unlock = c.status === "UNLOCK_REQUESTED";
  if (!unlock && c.status !== "SUBMITTED_FOR_APPROVAL" && !c.next_version) return null;
  return {
    approval_task_id: asked?.approval_task_id ?? "",
    on_record: true,
    waits_for: asked?.waits_for ?? null,
    may_decide: unlock ? mayUnlock("UNLOCK") : mayMove("APPROVE"),
    can_override: false,
  };
}

/**
 * The step of its road a costing is at, for `<StepBar>`. Asked to be changed, it is
 * approved until somebody answers. Sent to a validator before that step was retired,
 * it is submitted again. An old rejected one is on no road any more.
 */
export const costingStep = (status: string): "PREPARE" | "APPROVE" | "APPROVED" | null =>
  status === "REJECTED" ? null
  : status === "SUBMITTED_FOR_APPROVAL" ? "APPROVE"
  : status === "APPROVED_LOCKED" || status === "UNLOCK_REQUESTED" ? "APPROVED"
  : "PREPARE";

/** Whose turn it is, in one sentence. */
export function costingTurn(c: Moves, approval: PendingApproval | null): string {
  const who = approval?.waits_for ? roleName(approval.waits_for) : null;
  if (c.status !== "UNLOCK_REQUESTED") return approval ? approvalTurn({ ...approval, waits_for: who }) : tr("Waiting for approval");
  if (approval?.may_decide) return tr("Somebody asks to change it. Your answer is awaited.");
  return who ? tv("Somebody asks to change it. The answer is awaited from: {{who}}.", { who }) : tr("Somebody asks to change it. The answer is awaited.");
}
