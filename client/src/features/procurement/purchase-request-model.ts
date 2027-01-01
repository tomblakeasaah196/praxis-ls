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
  SENT_BACK: "Sent Back",
};
/** Where a purchase request stands. The words agree with « demande » in French. */
export const prStatusLabel = (s?: string | null) =>
  trc(PR_STATUS_LABEL[String(s || "DRAFT")] || String(s), "request");

/** An order was made from it, and something is left to order (BIL-13). */
export const partlyOrdered = (pr: Pick<PurchaseRequest, "status" | "order_state">) => pr.status === "APPROVED" && pr.order_state === "PART";
/** Something of it is still to order. */
export const isToOrder = (pr: Pick<PurchaseRequest, "status" | "order_state">) => pr.status === "APPROVED" && pr.order_state !== "ALL";
/** What is said of one: its state, how much of an approved one was ordered, and whether a draft was refused. */
type Standing = Pick<PurchaseRequest, "status" | "order_state" | "sent_back"> & { refusal?: unknown };
/** Refused, and not sent again yet: a list says it in `sent_back`, and its own page in the reason it gives. */
const sentBack = (pr: Standing) => pr.status === "DRAFT" && Boolean(pr.sent_back || pr.refusal);
/** Orders made before BIL-13 did not move their request: one with nothing left to order is Ordered. */
const stateOf = (pr: Standing) => {
  if (sentBack(pr)) return "SENT_BACK";
  return pr.status === "APPROVED" && !isToOrder(pr) ? "ORDERED" : pr.status;
};
/** Where it stands, in words. */
export const prStanding = (pr: Standing) => (partlyOrdered(pr) ? trc("Partly Ordered", "request") : prStatusLabel(stateOf(pr)));

export const PURCHASE_REQUESTS_PATH = "/procurement/purchase-requests";

/** What it is for, short enough for a name, as the server cuts it (shared/records/unnumbered-paper.js). */
function purposeOf({ justification }: Pick<PurchaseRequest, "justification">): string {
  const said = (justification || "").trim().replace(/\s+/g, " ");
  return said.length > 60 ? `${said.slice(0, 59).trimEnd()}…` : said;
}
/** Its number once it is approved (D1), and until then who asked and what for: never a piece of its id. */
export function requestTitle(pr: Pick<PurchaseRequest, "ref" | "asked_by" | "justification">): string {
  if (pr.ref) return pr.ref;
  const who = [pr.asked_by, purposeOf(pr)].filter(Boolean).join(", ");
  return who ? tv("Purchase Request by {{who}}", { who }) : tr("Purchase Request");
}

const TONES: Record<string, Tone> = { SUBMITTED: "warn", APPROVED: "ok", REJECTED: "bad", SENT_BACK: "bad", ORDERED: "blue" };
export const requestTone = (pr: Standing): Tone => (partlyOrdered(pr) ? "warn" : TONES[stateOf(pr)] || "mute");
