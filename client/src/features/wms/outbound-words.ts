/** What an outbound order is called and how it is coloured, on its list and on its page. */
import type { Tone } from "@/components/ui/pill";
import { tr } from "@/lib/i18n";
import type { OutboundOrder } from "@/lib/wms-api";

export const OUTBOUND_LIST = "/wms/outbound";

export const OUTBOUND_TONE: Record<string, Tone> = {
  CREATED: "mute",
  PICKING: "blue",
  PACKED: "warn",
  DISPATCHED: "ok",
  CANCELLED: "bad",
};

/** An order has no number of its own: the start of its id, as the warehouse writes it down. */
export const outboundRef = (o: Pick<OutboundOrder, "outbound_order_id">): string => `#${o.outbound_order_id.slice(0, 8)}`;
export const outboundTitle = (o: Pick<OutboundOrder, "outbound_order_id">): string => `${tr("Outbound Order")} ${outboundRef(o)}`;
