/**
 * Where a purchase order stands, in words (BIL-13): how far its money went, and
 * how much of it arrived. The two are said apart, because either can come first.
 */
import { orderWithoutRequest } from "@shared";
import { type Tone } from "@/components/ui/pill";
import { labelOf } from "@/lib/format";
import { readerName } from "@/lib/dict-label";
import { tr } from "@/lib/i18n";
import type { PurchaseOrder } from "@/lib/procurement-api";
import { tone } from "./shared";

/** The orders goods may still arrive on, as the server has them (purchase_order.rules OPEN). */
const OPEN = ["APPROVED_LOCKED", "PARTIAL", "RECEIVED", "PAID"];
export const isOpen = (po: PurchaseOrder) => OPEN.includes(po.status);
/** Something of it is still to come. */
export const isAwaited = (po: PurchaseOrder) => isOpen(po) && po.receipt?.state !== "ALL";

const STATUS: Record<string, string> = {
  DRAFT: "Draft",
  ISSUED_LOCKED: "Issued",
  APPROVED_LOCKED: "Approved",
  PARTIAL: "Partly Paid",
  RECEIVED: "Received",
  PAID: "Paid",
  UNLOCK_REQUESTED: "Unlock Requested",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

/** What to show, in order: where it stands, then what arrived when that does not say it. */
export function orderStanding(po: PurchaseOrder): { label: string; tone: Tone }[] {
  const partly = po.receipt?.state === "PART";
  const out = [{ label: labelOf(STATUS, po.status), tone: tone(po.status) }];
  if (!isOpen(po)) return out;
  // One marked Received by its first delivery, before the rest was waited for.
  if (partly && po.status === "RECEIVED") return [{ label: tr("Partly Received"), tone: "warn" }];
  if (partly) out.push({ label: tr("Partly Received"), tone: "warn" });
  if (po.receipt?.state === "ALL" && po.status !== "RECEIVED") out.push({ label: tr("Received"), tone: "ok" });
  if (po.status === "PAID" && po.receipt?.state === "NONE") out.push({ label: tr("Not Received Yet"), tone: "mute" });
  return out;
}

/** Why it has no purchase request, in the reader's language: the words somebody wrote, else the name of the reason. */
export const noRequestReason = (reason?: string | null, note?: string | null): string =>
  readerName(orderWithoutRequest.said(reason, note, "en"), orderWithoutRequest.said(reason, note, "fr"));

/** The reason as the form holds it. */
export type NoRequest = { reason: string; note: string };
export const reasonSaid = (n: NoRequest) => !!n.reason && (n.reason !== orderWithoutRequest.OTHER || !!n.note.trim());
