/** What a stock item is called, what its states are called and how they are coloured. */
import type { Tone } from "@/components/ui/pill";
import { labelOf } from "@/lib/format";
import type { InventoryItem } from "@/lib/wms-api";

export const INVENTORY_LIST = "/wms/inventory";

export const STOCK_TONE: Record<string, Tone> = {
  AVAILABLE: "ok",
  QA_HOLD: "warn",
  ALLOCATED: "blue",
  DISPATCHED: "mute",
  DAMAGED: "bad",
};

const STATES: Record<string, string> = {
  AVAILABLE: "Available",
  QA_HOLD: "On QA Hold",
  ALLOCATED: "Allocated",
  DISPATCHED: "Dispatched",
  DAMAGED: "Damaged",
};
export const stockState = (state: string): string => labelOf(STATES, state);

const MOVEMENTS: Record<string, string> = {
  INBOUND: "Received",
  PUTAWAY: "Transfer",
  PICK: "Picked",
  PACK: "Packed",
  DISPATCH: "Dispatched",
  ADJUST: "Adjustment",
  COUNT: "Counted",
};
export const movementKind = (kind: string): string => labelOf(MOVEMENTS, kind, "stock");

/** Its code and what it is, or what it is alone: many items have no code. */
export const stockTitle = (i: Pick<InventoryItem, "sku" | "description">): string => (i.sku ? `${i.sku} · ${i.description}` : i.description);
