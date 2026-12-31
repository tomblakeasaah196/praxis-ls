/** Where a purchase request stands, in words, shared by every screen that lists one. */
import type { Tone } from "@/components/ui/pill";
import { tr, trc, tv } from "@/lib/i18n";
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

export const PURCHASE_REQUESTS_PATH = "/procurement/purchase-requests";

/** Its number once it has one, else whose it is: never a raw id. */
export const requestTitle = (pr: Pick<PurchaseRequest, "ref" | "asked_by">): string =>
  pr.ref || (pr.asked_by ? tv("Purchase Request of {{name}}", { name: pr.asked_by }) : tr("Purchase Request"));

const TONES: Record<string, Tone> = { SUBMITTED: "warn", APPROVED: "ok", REJECTED: "bad", ORDERED: "blue" };
export const requestTone = (pr: Pick<PurchaseRequest, "status" | "order_state">): Tone =>
  partlyOrdered(pr) ? "warn" : TONES[pr.status === "APPROVED" && !isToOrder(pr) ? "ORDERED" : pr.status] || "mute";
