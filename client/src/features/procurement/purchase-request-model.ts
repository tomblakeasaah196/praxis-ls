/** Where a purchase request stands, in words, shared by every screen that lists one. */
import { trc } from "@/lib/i18n";

const PR_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  SUBMITTED: "Submitted",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  ORDERED: "Ordered",
  CANCELLED: "Cancelled",
};
/** Where a purchase request stands. The words agree with « demande » in French. */
export const prStatusLabel = (s?: string | null) =>
  trc(PR_STATUS_LABEL[String(s || "DRAFT")] || String(s), "request");
