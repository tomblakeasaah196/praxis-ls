/** Where a purchase request stands, in words, shared by every screen that lists one. */
import { trc } from "@/lib/i18n";
import type { PurchaseRequest } from "@/lib/procurement-api";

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

/** An order was made from it, and something is left to order (BIL-13). */
export const partlyOrdered = (pr: Pick<PurchaseRequest, "status" | "order_state">) => pr.status === "APPROVED" && pr.order_state === "PART";
/** Something of it is still to order. */
export const isToOrder = (pr: Pick<PurchaseRequest, "status" | "order_state">) => pr.status === "APPROVED" && pr.order_state !== "ALL";
/** Where it stands, with how much of an approved one was ordered: orders made before BIL-13 did not move their request. */
export const prStanding = (pr: Pick<PurchaseRequest, "status" | "order_state">) =>
  partlyOrdered(pr) ? trc("Partly Ordered", "request") : prStatusLabel(pr.status === "APPROVED" && !isToOrder(pr) ? "ORDERED" : pr.status);
