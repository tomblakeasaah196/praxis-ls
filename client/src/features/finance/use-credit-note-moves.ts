/**
 * What this reader may do to a credit note now. The sentence on its page and the
 * buttons above it read the same answer.
 */
import type { CreditNoteRecord } from "@/lib/finance-api";
import { useCan } from "@/lib/route-access";
import { isWaiting } from "./invoice-words";

export function useCreditNoteMoves(note: CreditNoteRecord) {
  const can = useCan("MOD-51");
  const draft = note.status === "DRAFT";
  return {
    draft,
    waiting: isWaiting(note.status),
    mayEdit: draft && can("edit"),
    /** It goes to its approver, or, where nobody is asked, whoever approves invoices posts it. */
    maySubmit: draft && can(note.needs_approval === false ? "approve" : "edit"),
    // Only what the client paid beyond their invoices: most notes only lower what they owe (INV-30).
    mayRefund: Number(note.refundable) > 0 && can("edit"),
  };
}
export type CreditNoteMoves = ReturnType<typeof useCreditNoteMoves>;
