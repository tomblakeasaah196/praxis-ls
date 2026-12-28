/** Why a supplier's bill has no purchase order (BIL-06), as its form and its list say it. */
import { billWithoutOrder } from "@shared";
import { readerName } from "@/lib/dict-label";

/** Why a bill has no order, in the reader's language: the words somebody wrote, else the name of the reason. */
export const noOrderReason = (reason?: string | null, note?: string | null): string =>
  readerName(billWithoutOrder.said(reason, note, "en"), billWithoutOrder.said(reason, note, "fr"));

/** The reason as the form holds it. */
export type NoOrder = { reason: string; note: string };
export const reasonSaid = (n: NoOrder) => !!n.reason && (n.reason !== billWithoutOrder.OTHER || !!n.note.trim());
