/**
 * Warehouse (WMS) API helpers — inventory ledger + movements, locations,
 * cycle counts, outbound pick/pack. Routes mirror src/modules/wms/*.
 */
import { tenant } from "./api-client";
import type { WithPaper } from "./record-paper";

export type WarehouseLocation = {
  location_id: string;
  code?: string | null;
  label?: string | null;
  name?: string | null;
  zone?: string | null;
  aisle?: string | null;
  rack?: string | null;
  bin?: string | null;
  yard?: string | null;
  capacity_units?: number | string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};

/** Where a list's row lies, sent with the row itself: a screen's own list of
 *  locations is one page of them, and named no other. */
export type OnSlot = Pick<WarehouseLocation, "zone" | "aisle" | "rack" | "bin" | "yard">;
export const slotLabel = (r: OnSlot) => [r.zone, r.aisle, r.rack, r.bin, r.yard].filter(Boolean).join(" · ");

export type InventoryItem = OnSlot & {
  inventory_item_id: string;
  sku?: string | null;
  description: string;
  qty_on_hand: number | string;
  uom?: string | null;
  state: string; // AVAILABLE | QA_HOLD | ALLOCATED | DISPATCHED | DAMAGED
  location_id?: string | null;
  owner_client_id?: string | null;
  dossier_id?: string | null;
  /** On its page: whose goods they are, and their file. */
  owner_name?: string | null;
  dossier_ref?: string | null;
};

export type StockMovement = {
  stock_movement_id: string;
  movement_kind: string; // INBOUND | PUTAWAY | PICK | PACK | DISPATCH | ADJUST | COUNT
  qty: number | string;
  from_location?: string | null;
  to_location?: string | null;
  moved_at?: string | null;
  moved_by?: string | null;
} & { [part in keyof OnSlot as `from_${part}` | `to_${part}`]?: string | null };

/** As many rows as the API sends in one answer. */
const MOST = 200;
/**
 * Everything lying in one slot, page after page: a count sheet that stopped
 * short would leave the rest uncounted and say nothing about it.
 */
export async function stockAt(locationId: string): Promise<InventoryItem[]> {
  const all: InventoryItem[] = [];
  for (;;) {
    const page = await tenant<InventoryItem[]>(`/inventory?location_id=${locationId}&limit=${MOST}&offset=${all.length}`);
    all.push(...page);
    if (page.length < MOST) return all;
  }
}
export const getInventory = (id: string) => tenant<InventoryItem>(`/inventory/${encodeURIComponent(id)}`);
export const createInventory = (body: {
  description: string;
  sku?: string;
  qty_on_hand?: number;
  uom?: string;
  location_id?: string;
  state?: string;
}) => tenant<InventoryItem>("/inventory", { method: "POST", body });
export const movementsPath = (id: string) => `/inventory/${id}/movements`;
export const moveStock = (
  id: string,
  body: {
    movement_kind: string;
    qty: number;
    from_location?: string;
    to_location?: string;
  },
) => tenant<InventoryItem>(`/inventory/${id}/move`, { method: "POST", body });
export const setStockState = (id: string, state: string) =>
  tenant<InventoryItem>(`/inventory/${id}/state`, {
    method: "POST",
    body: { state },
  });

/* ── Cycle counts ── */
export type DiscrepancySummary = {
  lines: number;
  off_lines: number;
  net_variance: number;
  absolute_variance: number;
  has_discrepancy: boolean;
};
export type CycleCount = OnSlot & {
  cycle_count_id: string;
  /** Null on the ones made before they were numbered (SIG-08). */
  doc_number?: string | null;
  location_id?: string | null;
  counted_by?: string | null;
  created_at?: string | null;
  discrepancy_summary?: DiscrepancySummary;
  counted_by_name?: string | null;
  /** On its page only: each thing counted, by name. */
  lines?: CountLine[];
} & WithPaper;
export type CountLine = { inventory_item_id?: string | null; item?: string | null; sku?: string | null; expected: number; counted: number };
export const getCycleCount = (id: string) => tenant<CycleCount>(`/cycle-counts/${encodeURIComponent(id)}`);
export const createCycleCount = (body: {
  location_id: string;
  discrepancy: {
    inventory_item_id: string;
    expected: number;
    counted: number;
  }[];
}) => tenant<CycleCount>("/cycle-counts", { method: "POST", body });

/* ── Inbound / GRN (receiving + QA) ── */
export type GrnInbound = OnSlot & {
  grn_inbound_id: string;
  /** Null on the ones made before they were numbered (SIG-08). */
  doc_number?: string | null;
  dossier_id?: string | null;
  qa_status: string; // HOLD | PASSED | REJECTED
  putaway_location?: string | null;
  created_at?: string | null;
  client_name?: string | null;
  dossier_ref?: string | null;
  /** On its page only: what came in, by name. */
  lines?: GrnLine[];
} & WithPaper;
export type GrnLine = {
  grn_line_id: string;
  inventory_item_id?: string | null;
  item?: string | null;
  ordered: number | string;
  received: number | string;
  condition?: string | null;
};
export const getInbound = (id: string) => tenant<GrnInbound>(`/inbound/${encodeURIComponent(id)}`);
export const INBOUND_PATH = "/inbound";
export const createInbound = (body?: {
  dossier_id?: string;
  lines?: {
    inventory_item_id: string;
    item?: string;
    ordered?: number;
    received?: number;
    condition?: string;
  }[];
}) => tenant<GrnInbound>("/inbound", { method: "POST", body: body || {} });
export const setInboundQa = (
  id: string,
  qa_status: "PASSED" | "REJECTED",
  putaway_location?: string,
) =>
  tenant<GrnInbound>(`/inbound/${id}/qa`, {
    method: "POST",
    body: { qa_status, putaway_location },
  });

/* ── Equipment (allocation board) ── */
export type Equipment = {
  wms_equipment_id: string;
  label: string;
  status: string; // AVAILABLE | IN_USE | MAINTENANCE | OUT_OF_SERVICE
  assigned_to?: string | null;
  assigned_to_name?: string | null;
  location_id?: string | null;
  zone?: string | null;
  aisle?: string | null;
  rack?: string | null;
  bin?: string | null;
  /** The day somebody last changed it: the grey line on its row. */
  changed_at?: string | null;
};
/** The allocation board shows every piece at once: as many as the API sends in one answer. */
export const listEquipment = () => tenant<Equipment[]>("/equipment?limit=200");
export const createEquipment = (body: {
  label: string;
  location_id?: string;
}) => tenant<Equipment>("/equipment", { method: "POST", body });
export const setEquipmentStatus = (
  id: string,
  status: string,
  assigned_to?: string | null,
) =>
  tenant<Equipment>(`/equipment/${id}/status`, {
    method: "POST",
    body: { status, assigned_to },
  });

export const listLocations = () => tenant<WarehouseLocation[]>("/locations");
/** The slot list for `useListPaged` — searchable (`q`, the slot label) and
 *  paged with a true total. */
export const LOCATIONS_PATH = "/locations";

/**
 * What one slot holds, counted over EVERY row at it by the server — the
 * location 360's tiles. (They used to be counted in the browser from the
 * tenant's first 50 stock lines, which under-counted any warehouse past 50.)
 */
export type LocationStats = {
  items: number;
  on_hand: number;
  equipment: number;
  cycle_counts: number;
};
export type LocationDetail = WarehouseLocation & { stats: LocationStats };
export const getLocation = (id: string) =>
  tenant<LocationDetail>(`/locations/${encodeURIComponent(id)}`);

/** The lists the 360 reads one slot of, with `useListPaged` and a
 *  `location_id` filter: each stays behind its own module's permission. */
export const INVENTORY_PATH = "/inventory";
export const EQUIPMENT_PATH = "/equipment";
export const CYCLE_COUNTS_PATH = "/cycle-counts";
export const createLocation = (body: {
  zone?: string;
  aisle?: string;
  rack?: string;
  bin?: string;
  yard?: string;
  capacity_units?: number;
}) => tenant<WarehouseLocation>("/locations", { method: "POST", body });
export const locationLabel = (l?: WarehouseLocation) =>
  l
    ? l.code ||
      l.label ||
      l.name ||
      slotLabel(l) ||
      l.location_id.slice(0, 8)
    : "—";

/* ── Outbound (pick / pack / dispatch) ── */
export type OutboundOrder = {
  outbound_order_id: string;
  dossier_id?: string | null;
  client_id?: string | null;
  status: string; // CREATED | PICKING | PACKED | DISPATCHED | CANCELLED
  dispatched_at?: string | null;
  created_at?: string | null;
  /** Its own client, or its file's. */
  client_name?: string | null;
  dossier_ref?: string | null;
  /** On the list only. */
  line_count?: number | null;
};
export type OutboundLine = {
  outbound_line_id: string;
  outbound_order_id: string;
  inventory_item_id?: string | null;
  item_name?: string | null;
  item_sku?: string | null;
  qty: number | string;
  picked: boolean;
  packed: boolean;
};
export const OUTBOUND_PATH = "/outbound";
export const getOutbound = (id: string) => tenant<OutboundOrder>(`/outbound/${encodeURIComponent(id)}`);
export const createOutbound = (body?: {
  dossier_id?: string;
  client_id?: string;
}) => tenant<OutboundOrder>("/outbound", { method: "POST", body: body || {} });
export const getOutboundLines = (id: string) =>
  tenant<OutboundLine[]>(`/outbound/${id}/lines`);
export const addOutboundLine = (
  id: string,
  body: { inventory_item_id: string; qty: number },
) => tenant<OutboundLine>(`/outbound/${id}/lines`, { method: "POST", body });
export const setOutboundLineFlags = (
  id: string,
  lineId: string,
  body: { picked?: boolean; packed?: boolean },
) =>
  tenant<OutboundLine>(`/outbound/${id}/lines/${lineId}`, {
    method: "PATCH",
    body,
  });
export const setOutboundStatus = (id: string, status: string) =>
  tenant<OutboundOrder>(`/outbound/${id}/status`, {
    method: "POST",
    body: { status },
  });
