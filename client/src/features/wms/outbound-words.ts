/** What an outbound order is called and how it is coloured, on its list and on its page. */
import type { Tone } from "@/components/ui/pill";
import { tr, tv } from "@/lib/i18n";
import type { OutboundOrder } from "@/lib/wms-api";

export const OUTBOUND_LIST = "/wms/outbound";

export const OUTBOUND_TONE: Record<string, Tone> = {
  CREATED: "mute",
  PICKING: "blue",
  PACKED: "warn",
  DISPATCHED: "ok",
  CANCELLED: "bad",
};

/**
 * What an order is called: its number, which it takes when it is dispatched, and
 * until then its file and its client (D1). The search says the same
 * (src/shared/records/unnumbered-paper.js).
 */
export function outboundTitle(o: Pick<OutboundOrder, "doc_number" | "dossier_ref" | "client_name">): string {
  if (o.doc_number) return o.doc_number;
  const whose = [o.dossier_ref, o.client_name].filter(Boolean).join(", ");
  return whose ? tv("Outbound order for {{file}}", { file: whose }) : tr("Outbound Order");
}
