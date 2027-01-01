/**
 * One stock item: how much of it there is, where it lies, what state it is in,
 * and every movement that made it so. Everything a person can do to it is on
 * this page (APP-51): the list only opens it.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { DataList, type Column } from "@/components/data-list";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { LocationSelect } from "@/components/record-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadMore } from "@/components/ui/load-more";
import { Field, Select } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import { dateFmt, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import type { Picked } from "@/lib/picked";
import { useCan, useCanOpenRoute } from "@/lib/route-access";
import { pageUrl, useMorePages } from "@/lib/use-more-pages";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import * as api from "@/lib/wms-api";
import { INVENTORY_LIST, STOCK_TONE, movementKind, stockState, stockTitle } from "./inventory-words";

/** What an item can become, asked first each time. The server holds the same map. */
type Turn = { label: string; title: string; body: string };
const turn = (state: string): Turn => {
  switch (state) {
    case "ALLOCATED":
      return { label: tr("Allocate the Stock"), title: tr("Allocate this stock?"), body: tr("It is set aside for an order and no longer shows as available.") };
    case "DISPATCHED":
      return { label: tr("Mark as Dispatched"), title: tr("Mark this stock as dispatched?"), body: tr("It has left the warehouse. This cannot be undone.") };
    case "QA_HOLD":
      return { label: tr("Put on QA Hold"), title: tr("Put this stock on QA hold?"), body: tr("Nobody can allocate it until it is released.") };
    case "DAMAGED":
      return { label: tr("Mark as Damaged"), title: tr("Mark this stock as damaged?"), body: tr("Nobody can allocate it until it is released.") };
    default:
      return { label: tr("Release to Stock"), title: tr("Release this stock?"), body: tr("It shows as available again and can be allocated.") };
  }
};

/** From each state: what comes next, what else it can become, and what takes it out of stock. */
const FROM: Record<string, { next: string; more: string[]; damaged: boolean }> = {
  AVAILABLE: { next: "ALLOCATED", more: ["QA_HOLD"], damaged: true },
  QA_HOLD: { next: "AVAILABLE", more: [], damaged: true },
  ALLOCATED: { next: "DISPATCHED", more: ["AVAILABLE"], damaged: false },
  DAMAGED: { next: "AVAILABLE", more: [], damaged: false },
};

function StockActions({ item, onChanged }: { item: api.InventoryItem; onChanged: () => void }) {
  const can = useCan("MOD-35");
  const { act, busy, dialog } = useRecordAct(onChanged);
  const from = can("edit") ? FROM[item.state] : undefined;
  const step = (state: string, destructive = false): WorksheetStep => {
    const t = turn(state);
    return {
      label: t.label,
      onSelect: () =>
        void act(() => api.setStockState(item.inventory_item_id, state), {
          ask: { title: t.title, body: t.body, confirmLabel: t.label, destructive },
        }),
    };
  };
  return (
    <WorksheetActions
      menuLabel={tr("Stock item actions")}
      next={from ? step(from.next) : null}
      more={from ? from.more.map((s) => step(s)) : []}
      destructive={from?.damaged ? [step("DAMAGED", true)] : []}
      busy={busy}
      onChanged={onChanged}
    >
      {dialog}
    </WorksheetActions>
  );
}

const MOVES = {
  receive: { label: () => trc("Receive (+)", "stock"), kind: "INBOUND" },
  issue: { label: () => trc("Issue (−)", "stock"), kind: "ADJUST" },
  adjust: { label: () => trc("Adjust (±)", "stock"), kind: "ADJUST" },
  transfer: { label: () => trc("Transfer", "stock"), kind: "PUTAWAY" },
} as const;
type Move = keyof typeof MOVES;

/** Receive, issue, adjust or transfer. The balance follows on the server, and the journal keeps the line. */
function MoveForm({ id, onMoved }: { id: string; onMoved: () => void }) {
  const [move, setMove] = React.useState<Move>("receive");
  const [qty, setQty] = React.useState("");
  const [to, setTo] = React.useState<Picked>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const isTransfer = move === "transfer";

  async function apply(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const typed = Number(qty);
    try {
      await api.moveStock(id, {
        movement_kind: MOVES[move].kind,
        qty: isTransfer ? 0 : move === "receive" ? Math.abs(typed) : move === "issue" ? -Math.abs(typed) : typed,
        to_location: isTransfer ? to?.id : undefined,
      });
      setQty("");
      setTo(null);
      onMoved();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title={tr("Move Stock")}>
      <form onSubmit={apply} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label={tr("Movement")}>
            <Select value={move} onChange={(e) => setMove(e.target.value as Move)}>
              {(Object.keys(MOVES) as Move[]).map((m) => (
                <option key={m} value={m}>
                  {MOVES[m].label()}
                </option>
              ))}
            </Select>
          </Field>
          {isTransfer ? (
            <Field label={tr("To Location")}>
              <LocationSelect label={tr("To Location")} value={to} onChange={setTo} />
            </Field>
          ) : (
            <Field label={tr("Quantity")}>
              <Input type="number" step="any" className="num text-right" value={qty} onChange={(e) => setQty(e.target.value)} />
            </Field>
          )}
          <Button type="submit" variant="outline" loading={busy} disabled={isTransfer ? !to : qty === ""}>
            {tr("Record the Movement")}
          </Button>
        </div>
        {error ? <ErrorState message={error} /> : null}
      </form>
    </Panel>
  );
}

const COLUMNS = (): Column<api.StockMovement>[] => [
  { key: "when", label: tr("When"), render: (m) => <span className="num">{dateFmt(m.moved_at)}</span> },
  { key: "kind", label: tr("Kind"), render: (m) => <Pill tone="mute">{movementKind(m.movement_kind)}</Pill> },
  {
    key: "qty",
    label: tr("Qty"),
    className: "num text-right",
    render: (m) => <span className={Number(m.qty) < 0 ? "text-[rgb(var(--bad))]" : ""}>{num(m.qty)}</span>,
  },
  {
    key: "from",
    label: tr("From Location"),
    render: (m) => (
      <span className="text-muted-foreground">
        {api.slotLabel({ zone: m.from_zone, aisle: m.from_aisle, rack: m.from_rack, bin: m.from_bin, yard: m.from_yard })}
      </span>
    ),
  },
  {
    key: "to",
    label: tr("To Location"),
    render: (m) => (
      <span className="text-muted-foreground">
        {api.slotLabel({ zone: m.to_zone, aisle: m.to_aisle, rack: m.to_rack, bin: m.to_bin, yard: m.to_yard })}
      </span>
    ),
  },
];

export function Inventory360({
  id,
  variant = "page",
  onChanged,
  onNamed,
}: {
  id: string;
  variant?: "page" | "modal";
  onChanged?: () => void;
  onNamed?: OnNamed;
}) {
  const canOpen = useCanOpenRoute();
  const can = useCan("MOD-35");
  const item = useResource(() => api.getInventory(id), [id]);
  const movesUrl = pageUrl(api.movementsPath(id));
  const moves = useList<api.StockMovement>(movesUrl);
  const pages = useMorePages(movesUrl, moves.rows, { keyOf: (m) => m.stock_movement_id });
  const refresh = useRecordRefresh([item.reload, moves.reload], onChanged);

  const data = item.data;
  const title = data ? stockTitle(data) : null;
  const slot = data ? api.slotLabel(data) : "";
  const line = data
    ? [
        tv("{{qty}} {{unit}} on hand", { qty: num(data.qty_on_hand), unit: data.uom || tr("units") }),
        slot || tr("No location"),
        data.owner_name,
        data.dossier_ref && tv("File {{ref}}", { ref: data.dossier_ref }),
      ]
    : [];
  useRecordName({ variant, title, line, onNamed });

  if (item.loading && !data) return <SkeletonTable rows={5} cols={4} />;
  if (item.error && !data) return <ErrorState message={item.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This stock item could not be loaded.")} />;

  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={stockTitle(data)}
        pills={<Pill tone={STOCK_TONE[data.state] || "mute"}>{stockState(data.state)}</Pill>}
        meta={line}
        actions={<StockActions item={data} onChanged={refresh} />}
      />

      {can("edit") ? <MoveForm id={id} onMoved={refresh} /> : null}

      <Panel title={tr("Movements")}>
        <DataList
          columns={COLUMNS()}
          rows={moves.rows && pages.rows}
          error={moves.error}
          loading={moves.loading}
          rowKey={(m) => m.stock_movement_id}
          empty={{ title: tr("No movements"), hint: tr("Each time this stock moves, a line is added here.") }}
        />
        <LoadMore pages={pages} />
      </Panel>

      {data.location_id || data.dossier_id ? (
        <Record360Rail>
          {data.location_id ? (
            <Record360Card label={trc("Location", "warehouse")} value={slot || tr("Open the Location")} to={canOpen("/wms/locations") ? `/wms/locations?focus=${encodeURIComponent(data.location_id)}` : undefined} />
          ) : null}
          {data.dossier_id && data.dossier_ref ? (
            <Record360Card label={tr("Operations File")} value={data.dossier_ref} to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(data.dossier_id)}` : undefined} />
          ) : null}
        </Record360Rail>
      ) : null}

      <RecordDetails kind="inventory" id={id} readWith={[data, moves.rows]} />
    </div>
  );
}

/** `/wms/inventory/:itemId` */
export function Inventory360Page() {
  const { itemId = "" } = useParams();
  return (
    <Record360Page basePath={INVENTORY_LIST} backLabel={tr("Inventory")} id={itemId}>
      <Inventory360 id={itemId} />
    </Record360Page>
  );
}
