/**
 * What this reader may do to a purchase request now: where it stands, and what
 * the reader's grants allow. The sentence on its page and the buttons above it
 * read the same answer.
 */
import { transitionActions } from "@praxis/shared";
import type { PendingApproval } from "@/lib/approval-state";
import type * as api from "@/lib/procurement-api";
import { useCan, useCanMove } from "@/lib/route-access";
import { isToOrder, partlyOrdered } from "./purchase-request-model";

export function useRequestMoves(pr: api.PurchaseRequestRecord) {
  const mayMove = useCanMove("MOD-62", transitionActions.purchaseRequestTransition);
  const can = useCan("MOD-62");
  const canOrder = useCan("MOD-60");
  const waits = pr.status === "SUBMITTED";
  const onChain = Boolean(pr.approval && !pr.approval.on_record);
  /** With no chain, whoever may approve purchase requests decides it here. */
  const direct = waits && !onChain && mayMove("APPROVED") && mayMove("DRAFT");

  let approval: PendingApproval | null = null;
  if (onChain) approval = pr.approval;
  // The right alone decides, as it does on the server.
  else if (waits) approval = { approval_task_id: pr.approval?.approval_task_id ?? "", on_record: true, waits_for: pr.approval?.waits_for ?? null, may_decide: direct, can_override: false };

  return {
    approval,
    direct,
    maySubmit: pr.status === "DRAFT" && mayMove("SUBMITTED"),
    /** Until it is sent, and again once it came back. */
    mayEdit: pr.status === "DRAFT" && can("edit"),
    mayOrder: isToOrder(pr) && canOrder("create"),
    /** Part of it is ordered, and nobody will order the rest. */
    mayFinish: partlyOrdered(pr) && mayMove("ORDERED"),
  };
}
