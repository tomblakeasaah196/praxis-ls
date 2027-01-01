/**
 * Cycle counts: the stock counted, place by place. The row opens the count on
 * its own page (`cycle-count-360.tsx`). A new one is a sheet: pick a place, type
 * what is there, see the difference as you type (APP-51, owner 31/12/2026).
 */
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { LocationSelect } from "@/components/record-select";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import type { Column } from "@/components/data-list";
import { LineTable } from "@/components/ui/workflow";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { RecordSheet } from "@/components/record-sheet";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { useResource, errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import { num, dateFmt } from "@/lib/format";
import * as api from "@/lib/wms-api";
import { useCan } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { CycleCount360 } from "./cycle-count-360";
import { COUNTS_LIST, countRef, countResult, countTitle, signed } from "./cycle-count-words";

function CountSheet({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (count: api.CycleCount) => void;
}) {
  const can = useCan("MOD-38");
  const [location, setLocation] = React.useState<Picked>(null);
  const locationId = location?.id;
  const inv = useResource(() => (locationId ? api.stockAt(locationId) : Promise.resolve([])), [locationId], { fresh: true });
  /** What was typed, by item. A line nobody touched counts as what is expected there. */
  const [counts, setCounts] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const items = inv.data || [];
  const countedOf = (i: api.InventoryItem) => counts[i.inventory_item_id] ?? String(i.qty_on_hand);
  const varianceOf = (i: api.InventoryItem) => Number(countedOf(i)) - Number(i.qty_on_hand);
  const offCount = items.filter((i) => varianceOf(i) !== 0).length;

  async function submit() {
    if (!locationId) return;
    setBusy(true);
    setError(null);
    try {
      const discrepancy = items.map((i) => ({
        inventory_item_id: i.inventory_item_id,
        expected: Number(i.qty_on_hand),
        counted: Number(countedOf(i)),
      }));
      onCreated(await api.createCycleCount({ location_id: locationId, discrepancy }));
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!can("create")) return null;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={tr("New Count")}
      description={tr("Count what lies at one place against what the stock says.")}
    >
      <div className="space-y-4">
        <Field label={trc("Location", "warehouse")} required>
          <LocationSelect
            value={location}
            onChange={(picked) => {
              setLocation(picked);
              setCounts({});
            }}
          />
        </Field>

        {!locationId ? (
          <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
            {tr("Pick a location to load its stock.")}
          </div>
        ) : inv.loading ? (
          <div className="py-4 text-center micro">{tr("Loading the stock…")}</div>
        ) : inv.error ? (
          <ErrorState message={inv.error} />
        ) : items.length === 0 ? (
          <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
            {tr("No stock is recorded at this location.")}
          </div>
        ) : (
          <>
            <LineTable
              rows={items}
              rowKey={(i) => i.inventory_item_id}
              columns={[
                {
                  label: tr("Item"),
                  render: (i) => (
                    <>
                      {i.description}
                      {i.sku ? (
                        <span className="ml-2 num text-xs text-muted-foreground">
                          {i.sku}
                        </span>
                      ) : null}
                    </>
                  ),
                },
                {
                  label: tr("Expected"),
                  align: "right",
                  render: (i) => (
                    <span className="num">{num(i.qty_on_hand)}</span>
                  ),
                },
                {
                  label: tr("Counted"),
                  align: "right",
                  render: (i) => (
                    <Input
                      type="number"
                      className="num ml-auto w-24 text-right"
                      value={countedOf(i)}
                      aria-label={tv("Counted: {{item}}", { item: i.description })}
                      onChange={(e) =>
                        setCounts((s) => ({
                          ...s,
                          [i.inventory_item_id]: e.target.value,
                        }))
                      }
                    />
                  ),
                },
                {
                  label: tr("Difference"),
                  align: "right",
                  render: (i) => {
                    const v = varianceOf(i);
                    return (
                      <span
                        className={
                          "num " +
                          (v === 0
                            ? "text-muted-foreground"
                            : v > 0
                              ? "text-ok"
                              : "text-bad")
                        }
                      >
                        {signed(v)}
                      </span>
                    );
                  },
                },
              ]}
            />
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">
                {offCount === 0
                  ? tr("No difference")
                  : offCount === 1
                    ? tr("1 line off")
                    : tv("{{count}} lines off", { count: offCount })}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" onClick={onClose} disabled={busy}>
                  {tr("Cancel")}
                </Button>
                <Button onClick={submit} loading={busy}>
                  {tr("Submit the Count")}
                </Button>
              </div>
            </div>
          </>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}

export function CycleCountsPage() {
  const can = useCan("MOD-38");
  const find = useListFilters(["result"]);
  const counts = useRegister<api.CycleCount>(api.CYCLE_COUNTS_PATH, find.asked, { opensBy: "-created_at", bringForward: false, pageInAddress: true });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(COUNTS_LIST, counts.rows, (c) => c.cycle_count_id);
  const [creating, setCreating] = React.useState(false);

  const cols: Column<api.CycleCount>[] = [
    { key: "doc_number", label: tr("Number"), render: (c) => <span className="num font-medium text-foreground">{countRef(c)}</span> },
    { key: "loc", label: trc("Location", "warehouse"), render: (c) => <span className="font-medium text-foreground">{api.slotLabel(c)}</span> },
    { key: "when", label: tr("Counted"), sort: "created_at", render: (c) => <span className="num">{dateFmt(c.created_at)}</span> },
    { key: "who", label: tr("Counted By"), render: (c) => <span className="text-muted-foreground">{c.counted_by_name || ""}</span> },
    { key: "lines", label: tr("Lines"), className: "num text-right", render: (c) => num(c.discrepancy_summary?.lines ?? 0) },
    {
      key: "result",
      label: tr("Result"),
      render: (c) => {
        const { right, words } = countResult(c);
        return <Pill tone={right ? "ok" : "bad"}>{words}</Pill>;
      },
    },
  ];

  return (
    <ListPage<api.CycleCount>
      eyebrow={<HubCrumb area="Warehouse" to="/wms" />}
      title={tr("Cycle Counts")}
      description={tr("Count the stock place by place, against what the system says.")}
      action={can("create") && <Button onClick={() => setCreating(true)}>{tr("New Count")}</Button>}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.result}
          onPick={(state) => find.set("result", state)}
          tiles={[
            { value: "", label: tr("Counts"), count: counts.figure("all") },
            { value: "MATCHED", label: tr("Stock Right"), count: counts.figure("matched"), tone: "ok" },
            { value: "OFF", label: tr("Stock Off"), count: counts.figure("off"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search counts")} placeholder={tr("Search by number, place or person…")} className="sm:max-w-sm" />}
      {...counts.table}
      columns={cols}
      rowKey={(c) => c.cycle_count_id}
      onRowClick={openRecord}
      empty={{ title: tr("No counts yet"), hint: tr("Count one location to see whether the stock is right.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Counts"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && (
        <CountSheet
          onClose={() => setCreating(false)}
          onCreated={(count) => {
            setCreating(false);
            counts.reload();
            openRecord(count);
          }}
        />
      )}
      {sheetId ? (
        <RecordSheet title={sheetRecord ? countTitle(sheetRecord) : tr("Stock Count")} onClose={closeSheet}>
          {(named) => <CycleCount360 id={sheetId} variant="modal" onNamed={named} onChanged={counts.reload} />}
        </RecordSheet>
      ) : null}
    </ListPage>
  );
}

export default CycleCountsPage;
