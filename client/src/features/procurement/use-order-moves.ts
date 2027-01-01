/**
 * What this reader may do to a purchase order now: what the server says the
 * order allows, and what the reader's grants allow. The sentence on its page and
 * the buttons above it read the same answer, so they never disagree about whose
 * turn it is.
 */
import { transitionActions } from "@praxis/shared";
import type { PendingApproval } from "@/lib/approval-state";
import type * as api from "@/lib/procurement-api";
import { useCanMove } from "@/lib/route-access";

export function useOrderMoves(po: api.PurchaseOrder) {
  const mayMove = useCanMove("MOD-60", transitionActions.purchaseOrderTransition);
  const mayUnlock = useCanMove("MOD-60", transitionActions.purchaseOrderUnlock);
  const may = (to: api.OrderMove) => (po.allowed_transitions ?? []).includes(to) && mayMove(to);
  const mayAsk = (action: api.OrderUnlock) => (po.allowed_unlock ?? []).includes(action) && mayUnlock(action);
  /** Approved, refused or unlocked on the order itself, by whoever holds the right. */
  const direct = may("APPROVED_LOCKED") || (mayAsk("UNLOCK") && mayAsk("DENY_UNLOCK"));
  const asked = po.approval ?? null;
  // On an approval chain the answer goes to the step that waits, and the server
  // keeps the direct way shut meanwhile. With none, the right alone decides, as
  // it does on the server: whoever holds it may answer, their own order included.
  let approval: PendingApproval | null = null;
  if (asked && !asked.on_record) approval = asked;
  else if (["ISSUED_LOCKED", "UNLOCK_REQUESTED"].includes(po.status))
    approval = { approval_task_id: asked?.approval_task_id ?? "", on_record: true, waits_for: asked?.waits_for ?? null, may_decide: direct, can_override: false };
  return {
    may,
    mayAsk,
    direct,
    /** The answer it waits for, as `<WorksheetActions>` takes it. */
    approval,
    /** It is this reader's to give. Goods that came meanwhile leave only the refusal. */
    myTurn: Boolean(approval?.may_decide) || mayAsk("DENY_UNLOCK"),
  };
}
