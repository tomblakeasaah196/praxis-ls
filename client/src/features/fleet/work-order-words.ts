/** What a work order is called and how it is coloured, on its list and on its page. */
import type { Tone } from "@/components/ui/pill";
import type { WorkOrder } from "@/lib/fleet-api";
import { tr } from "@/lib/i18n";

export const WORK_ORDERS_PATH = "/fleet/work-orders";

export const WORK_ORDER_TONE: Record<string, Tone> = {
  OPEN: "blue",
  IN_PROGRESS: "warn",
  DONE: "ok",
  CANCELLED: "bad",
};

/** Its number, or its vehicle on one made before they were numbered. */
export const workOrderTitle = (o: Pick<WorkOrder, "doc_number" | "registration">): string =>
  o.doc_number || (o.registration ? `${tr("Work Order")} ${o.registration}` : tr("Work Order"));
