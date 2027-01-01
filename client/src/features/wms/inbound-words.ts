/** What a warehouse receipt is called, what its check said and how that is coloured. */
import type { Tone } from "@/components/ui/pill";
import { labelOf } from "@/lib/format";
import { trc } from "@/lib/i18n";
import type { GrnInbound } from "@/lib/wms-api";

export const INBOUND_LIST = "/wms/inbound";

export const QA_TONE: Record<string, Tone> = {
  HOLD: "warn",
  PASSED: "ok",
  REJECTED: "bad",
};

const STATES: Record<string, string> = {
  HOLD: "Waiting for QA",
  PASSED: "Passed",
  REJECTED: "Rejected",
};
export const qaState = (status: string): string => labelOf(STATES, status, "goods");

/** Its number, or the start of its id on one made before they were numbered. */
export const receiptRef = (g: Pick<GrnInbound, "doc_number" | "grn_inbound_id">): string => g.doc_number || g.grn_inbound_id.slice(0, 8);
export const receiptTitle = (g: Pick<GrnInbound, "doc_number" | "grn_inbound_id">): string =>
  g.doc_number || `${trc("Receipt", "goods")} ${receiptRef(g)}`;
