/**
 * What this reader may do to an invoice now: what the server says of it and of
 * its supporting bills, and what the reader's grants allow. The sentence on its
 * page and the buttons above it read the same answer.
 */
import type { PendingApproval } from "@/lib/approval-state";
import type { InvoiceRecord } from "@/lib/finance-api";
import type { InvoicePackage } from "@/lib/invoice-package-api";
import { useCan } from "@/lib/route-access";
import { isWaiting } from "./invoice-words";

export function useInvoiceMoves(invoice: InvoiceRecord, pack: InvoicePackage | null) {
  const edit = useCan("MOD-51")("edit");
  const draft = invoice.status === "DRAFT";
  const posted = invoice.owed !== null && invoice.owed !== undefined;
  /** Its bills have an approval of their own only once it is posted: until then they go with it. */
  const stage = posted ? pack?.stage : undefined;
  const toSend = stage === "TO_APPROVE" || stage === "REJECTED";
  const lacking = pack?.blockers.length ?? 0;
  const approval: PendingApproval | null = invoice.approval ?? (stage === "PENDING" ? (pack?.approval ?? null) : null);
  return {
    draft,
    posted,
    stage,
    lacking,
    approval,
    waiting: isWaiting(invoice.status) || stage === "PENDING",
    sent: Boolean(pack?.sends.length),
    mayEdit: draft && edit,
    maySubmitBills: toSend && edit && lacking === 0,
    mayCompleteBills: toSend && edit && lacking > 0,
    mayWithdrawBills: stage === "PENDING" && edit,
    maySend: stage === "APPROVED" && edit,
  };
}
export type InvoiceMoves = ReturnType<typeof useInvoiceMoves>;
