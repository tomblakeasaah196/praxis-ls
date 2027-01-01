/**
 * What this reader may do to a supplier invoice now: what the server says of it,
 * and what the reader's grants allow. The sentence on its page and the buttons
 * above it read the same answer.
 */
import type { PendingApproval } from "@/lib/approval-state";
import type { AskedBill } from "@/lib/costing-api";
import type * as api from "@/lib/procurement-api";
import { useCan } from "@/lib/route-access";

export function useBillMoves(bill: api.SupplierInvoiceRecord, asked?: AskedBill) {
  const can = useCan("MOD-61");
  const s = bill.standing;
  const onChain = Boolean(s?.waiting && s.by_chain);
  /** Not on a chain, whoever may approve posts it: posting is the approval. */
  const mayPost = Boolean(s && !s.by_chain && can("approve"));
  const direct = mayPost && Boolean(s?.waiting);

  let approval: PendingApproval | null = null;
  if (onChain) approval = bill.approval ?? { approval_task_id: "", waits_for: null, may_decide: false, can_override: false };
  // With no chain the right alone decides, as it does on the server.
  else if (s?.waiting) approval = { approval_task_id: bill.approval?.approval_task_id ?? "", on_record: true, waits_for: bill.approval?.waits_for ?? null, may_decide: direct, can_override: false };

  return {
    approval,
    direct,
    mayPost,
    /** What its approvers are reading is not changed under them. */
    mayEdit: Boolean(s && !onChain && can("edit")),
    maySubmit: Boolean(s && !s.waiting && (s.by_chain || !can("approve")) && can("edit")),
    /** Posted, it asks for its payment by itself (BIL-09): only what nobody asked for is left to ask. */
    mayPay: bill.status === "POSTED_LOCKED" && can("edit") && (!asked || asked.left > 0),
    mayReverse: ["POSTED_LOCKED", "PAID"].includes(bill.status) && can("approve"),
  };
}
