/**
 * What this reader may do to a transfer now: where it stands, and what their
 * grants allow. Whoever raised it never approves it, the CEO included (§7.2). The
 * sentence on its page and the buttons above it read the same answer.
 */
import { treasuryTransfer } from "@praxis/shared";
import { useAuth } from "@/app/auth/auth-context";
import type { PendingApproval } from "@/lib/approval-state";
import { useCan } from "@/lib/route-access";
import type { TransferRecord } from "@/lib/treasury-transfers-api";

export function useTransferMoves(t: TransferRecord) {
  const can = useCan("MOD-82");
  const { user } = useAuth();
  const maker = t.created_by || t.submitted_by;
  const mine = Boolean(maker && user?.user_id && maker === user.user_id);
  const waits = t.status === "SUBMITTED";
  const onChain = Boolean(t.approval && !t.approval.on_record);
  /** With no chain, whoever may approve transfers decides it here, except the one who raised it. */
  const direct = waits && !onChain && !mine && can("approve");

  let approval: PendingApproval | null = null;
  if (onChain) approval = t.approval;
  // The right alone decides, as it does on the server.
  else if (waits) approval = { approval_task_id: t.approval?.approval_task_id ?? "", on_record: true, waits_for: t.approval?.waits_for ?? null, may_decide: direct, can_override: false };

  return {
    approval,
    direct,
    /** They hold the right to approve, and raised it themselves: the page says why no button is there. */
    mine: waits && mine && can("approve"),
    mayEdit: t.status === "DRAFT" && can("edit"),
    maySubmit: t.status === "DRAFT" && can("edit"),
    mayReopen: t.status === "REJECTED" && can("edit"),
    maySend: t.status === "APPROVED" && can("disburse"),
    /** Both banks show the money the same day. */
    mayDoBoth: t.status === "APPROVED" && t.source_kind === "BANK" && t.target_kind === "BANK" && can("disburse"),
    mayReceive: t.status === "IN_TRANSIT" && can("disburse"),
    mayAttach: t.status !== "CANCELLED" && can("edit"),
    /** Nothing has moved yet. */
    mayCancel: treasuryTransfer.canMove(t.status, "CANCELLED") && can("edit"),
  };
}
export type TransferMoves = ReturnType<typeof useTransferMoves>;
