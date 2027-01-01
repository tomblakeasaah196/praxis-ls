/** How a goods receipt is called and where its goods went, on its list and its own page. */
import type { Tone } from "@/components/ui/pill";
import { tr } from "@/lib/i18n";
import type * as api from "@/lib/procurement-api";

export const GOODS_RECEIVED_PATH = "/procurement/goods-received";

export const receiptTitle = (g: Pick<api.Grn, "ref">): string => g.ref || tr("Goods Received Note");

/** To our warehouse, straight to the client, or neither yet. */
export function goodsStanding(g: Pick<api.Grn, "delivery_note" | "wms_inbound_id">): { label: string; tone: Tone } {
  if (g.delivery_note) return { label: tr("Delivered to the Client"), tone: "ok" };
  if (g.wms_inbound_id) return { label: tr("Sent to the Warehouse"), tone: "ok" };
  return { label: tr("Not Sent to the Warehouse"), tone: "mute" };
}
