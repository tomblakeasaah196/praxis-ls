/**
 * Inventory: the stock, item by item. The row opens the item on its own page
 * (`inventory-360.tsx`), where it is moved, held, allocated and released
 * (APP-51, owner 31/12/2026).
 */
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import type { Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { LocationSelect } from "@/components/record-select";
import { RecordSheet } from "@/components/record-sheet";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import { num } from "@/lib/format";
import * as api from "@/lib/wms-api";
import { useCan } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { Inventory360 } from "./inventory-360";
import { INVENTORY_LIST, STOCK_TONE, stockState, stockTitle } from "./inventory-words";

function NewItemForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (item: api.InventoryItem) => void;
}) {
  const [location, setLocation] = React.useState<Picked>(null);
  const [f, setF] = React.useState({
    description: "",
    sku: "",
    qty_on_hand: "",
    uom: "",
  });
  const set = (k: string, v: string) => setF((s) => ({ ...s, [k]: v }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await api.createInventory({
          description: f.description,
          sku: f.sku || undefined,
          qty_on_hand: f.qty_on_hand === "" ? undefined : Number(f.qty_on_hand),
          uom: f.uom || undefined,
          location_id: location?.id,
        }),
      );
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Stock Item")}
      description={tr("The quantity can start at zero and be received afterwards.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Description")} required>
          <Input
            value={f.description}
            onChange={(e) => set("description", e.target.value)}
            placeholder={tr("Pallets of malt")}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("SKU")}>
            <Input
              value={f.sku}
              onChange={(e) => set("sku", e.target.value)}
              placeholder="MALT-001"
            />
          </Field>
          <Field label={tr("Unit of Measure")}>
            <Input
              value={f.uom}
              onChange={(e) => set("uom", e.target.value)}
              placeholder={tr("Pallet, bag, box")}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Opening Quantity")}>
            <Input
              type="number"
              className="num text-right"
              value={f.qty_on_hand}
              onChange={(e) => set("qty_on_hand", e.target.value)}
              placeholder="0"
            />
          </Field>
          <Field label={trc("Location", "warehouse")}>
            <LocationSelect value={location} onChange={setLocation} clearable />
          </Field>
        </div>
        {error && <ErrorState message={error} />}
        <div className="flex justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
          >
            {tr("Cancel")}
          </Button>
          <Button
            type="submit"
            loading={busy}
            disabled={!f.description || busy}
          >
            {tr("Add the Item")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function InventoryPage() {
  const can = useCan("MOD-35");
  const find = useListFilters(["state"]);
  const items = useRegister<api.InventoryItem>(api.INVENTORY_PATH, find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(INVENTORY_LIST, items.rows, (i) => i.inventory_item_id);
  const [creating, setCreating] = React.useState(false);

  const cols: Column<api.InventoryItem>[] = [
    {
      key: "sku",
      label: tr("SKU"),
      sort: "sku",
      sortAs: "name",
      render: (i) => <span className="num text-muted-foreground">{i.sku || ""}</span>,
    },
    { key: "desc", label: tr("Item"), render: (i) => <span className="font-medium text-foreground">{i.description}</span> },
    { key: "loc", label: trc("Location", "warehouse"), render: (i) => <span className="text-muted-foreground">{api.slotLabel(i)}</span> },
    {
      key: "qty",
      label: tr("On Hand"),
      sort: "qty_on_hand",
      sortAs: "figure",
      className: "num text-right",
      render: (i) => `${num(i.qty_on_hand)} ${i.uom || ""}`,
    },
    { key: "state", label: tr("State"), render: (i) => <Pill tone={STOCK_TONE[i.state] || "mute"}>{stockState(i.state)}</Pill> },
  ];

  return (
    <ListPage<api.InventoryItem>
      eyebrow={<HubCrumb area="Warehouse" to="/wms" />}
      title={tr("Inventory")}
      description={tr("What the warehouse holds, where it lies and the state it is in.")}
      action={can("create") && <Button onClick={() => setCreating(true)}>{trc("New Item", "stock")}</Button>}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.state}
          onPick={(state) => find.set("state", state)}
          tiles={[
            { value: "", label: tr("Stock Items"), count: items.figure("all") },
            { value: "AVAILABLE", label: stockState("AVAILABLE"), count: items.figure("available"), tone: "ok" },
            { value: "QA_HOLD", label: stockState("QA_HOLD"), count: items.figure("qa_hold"), tone: "warn" },
            { value: "ALLOCATED", label: stockState("ALLOCATED"), count: items.figure("allocated"), tone: "info" },
            { value: "DISPATCHED", label: stockState("DISPATCHED"), count: items.figure("dispatched") },
            { value: "DAMAGED", label: stockState("DAMAGED"), count: items.figure("damaged"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search the stock")} placeholder={tr("Search by SKU or description…")} className="sm:max-w-sm" />}
      {...items.table}
      columns={cols}
      rowKey={(i) => i.inventory_item_id}
      onRowClick={openRecord}
      empty={{ title: tr("No stock"), hint: tr("Add a stock item to get started.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Stock Items"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && (
        <NewItemForm
          onClose={() => setCreating(false)}
          onCreated={(item) => {
            setCreating(false);
            items.reload();
            openRecord(item);
          }}
        />
      )}
      {sheetId ? (
        <RecordSheet title={sheetRecord ? stockTitle(sheetRecord) : tr("Stock Item")} onClose={closeSheet}>
          {(named) => <Inventory360 id={sheetId} variant="modal" onNamed={named} onChanged={items.reload} />}
        </RecordSheet>
      ) : null}
    </ListPage>
  );
}

export default InventoryPage;
