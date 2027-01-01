/**
 * What this reader may do to a payment received now. The money counts from the day
 * it is posted: only the receipt's paper waits for an approver (SIG-08), so its
 * approval holds neither of the money's own steps back.
 */
import type * as fin from "@/lib/finance-api";
import { paperToSend } from "@/lib/paper-standing";
import { useCan } from "@/lib/route-access";

export function useReceiptMoneyMoves(receipt: fin.ReceiptRecord) {
  const can = useCan("MOD-52");
  return {
    approval: receipt.approval,
    // POST /receivables/:id/post and /allocations are MOD-52 `approve`.
    mayPost: receipt.status === "DRAFT" && can("approve"),
    mayUse: Number(receipt.left_to_use) > 0 && can("approve"),
    /** Whoever records receipts files their slip. */
    mayAttach: receipt.status !== "REVERSED" && can("create"),
    /** Its paper was refused, or made before papers of this kind were approved. */
    mayAsk: paperToSend(receipt.paper) && can("edit"),
  };
}
