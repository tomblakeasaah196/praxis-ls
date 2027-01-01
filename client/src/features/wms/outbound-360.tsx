/**
 * One outbound order: CREATED, PICKING, PACKED, then DISPATCHED. Its lines are
 * picked and packed one by one. Everything a person can do to it is on this
 * page (APP-51): the list only opens it.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { transitionActions } from "@praxis/shared";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { StockItemSelect } from "@/components/record-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { LineTable, StepBar } from "@/components/ui/workflow";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import { dateFmt, enumLabel, num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import type { Picked } from "@/lib/picked";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg, useResource } from "@/lib/use-resource";
import * as api from "@/lib/wms-api";
import { OUTBOUND_LIST, OUTBOUND_TONE, outboundTitle } from "./outbound-words";

/** The step after each state: its name, and what is asked before it is taken. */
const STEPS: Record<string, { to: string; label: () => string; title: () => string; body: () => string }> = {
  CREATED: {
    to: "PICKING",
    label: () => tr("Start Picking"),
    title: () => tr("Start picking this order?"),
    body: () => tr("Lines can still be added while it is picked."),
  },
  PICKING: {
    to: "PACKED",
    label: () => tr("Mark as Packed"),
    title: () => tr("Mark this order as packed?"),
    body: () => tr("No line can be added after that."),
  },
  PACKED: {
    to: "DISPATCHED",
    label: () => tr("Dispatch the Order"),
    title: () => tr("Dispatch this order?"),
    body: () => tr("The goods leave the warehouse. The order takes its number and closes: it cannot be opened again."),
  },
};

/** Advancing is `edit`; dispatching and cancelling are `approve`: the map the route mounts. */
function OrderActions({ order, onChanged }: { order: api.OutboundOrder; onChanged: () => void }) {
  const mayMove = useCanMove("MOD-36", transitionActions.outboundStatus);
  const { act, busy, dialog } = useRecordAct(onChanged);
  const move = (status: string) => () => api.setOutboundStatus(order.outbound_order_id, status);

  const step = STEPS[order.status];
  const next: WorksheetStep | null =
    step && mayMove(step.to)
      ? {
          label: step.label(),
          onSelect: () => void act(move(step.to), { ask: { title: step.title(), body: step.body(), confirmLabel: step.label() } }),
        }
      : null;

  return (
    <WorksheetActions
      menuLabel={tr("Outbound order actions")}
      next={next}
      destructive={[
        Boolean(step) &&
          mayMove("CANCELLED") && {
            label: trc("Cancel the Order", "outbound"),
            onSelect: () =>
              void act(move("CANCELLED"), {
                ask: {
                  title: tr("Cancel this outbound order?"),
                  body: tr("It stays on the list as cancelled and cannot be opened again."),
                  confirmLabel: trc("Cancel the Order", "outbound"),
                  destructive: true,
                },
              }),
          },
      ]}
      busy={busy}
      onChanged={onChanged}
    >
      {dialog}
    </WorksheetActions>
  );
}

/** Picked, then packed: pressed again it is undone, until the order leaves. */
function LineFlag({
  line,
  flag,
  mayChange,
  busy,
  onPress,
}: {
  line: api.OutboundLine;
  flag: "picked" | "packed";
  mayChange: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const on = line[flag];
  const done = flag === "picked" ? trc("Picked", "line") : trc("Packed", "line");
  if (!mayChange) return on ? <Pill tone="ok">{done}</Pill> : null;
  const name = line.item_name || tr("Item");
  return (
    <Button
      size="sm"
      variant={on ? "default" : "outline"}
      loading={busy}
      disabled={flag === "packed" && !line.picked}
      aria-pressed={on}
      aria-label={flag === "picked" ? tv("Picked: {{item}}", { item: name }) : tv("Packed: {{item}}", { item: name })}
      onClick={onPress}
    >
      {on ? done : flag === "picked" ? tr("Pick") : tr("Pack")}
    </Button>
  );
}

function AddLine({ id, onAdded }: { id: string; onAdded: () => void }) {
  const [item, setItem] = React.useState<Picked>(null);
  const [qty, setQty] = React.useState("1");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!item) return;
    setBusy(true);
    setError(null);
    try {
      await api.addOutboundLine(id, { inventory_item_id: item.id, qty: Number(qty) || 1 });
      setItem(null);
      setQty("1");
      onAdded();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={add} className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_120px_auto] sm:items-end">
        <Field label={tr("Stock Item")}>
          <StockItemSelect value={item} onChange={setItem} />
        </Field>
        <Field label={tr("Qty")}>
          <Input type="number" min="0" step="any" className="num text-right" value={qty} onChange={(e) => setQty(e.target.value)} />
        </Field>
        <Button type="submit" variant="outline" loading={busy} disabled={!item}>
          {tr("Add Line")}
        </Button>
      </div>
      {error ? <ErrorState message={error} /> : null}
    </form>
  );
}

export function Outbound360({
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
  const can = useCan("MOD-36");
  const order = useResource(() => api.getOutbound(id), [id]);
  const lines = useResource(() => api.getOutboundLines(id), [id]);
  const [flipping, setFlipping] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const refresh = useRecordRefresh([order.reload, lines.reload], onChanged);

  const data = order.data;
  const title = data ? outboundTitle(data) : null;
  const line = data
    ? [
        data.client_name,
        data.dossier_ref && tv("File {{ref}}", { ref: data.dossier_ref }),
        data.created_at && tv("Created {{date}}", { date: dateFmt(data.created_at) }),
        data.dispatched_at && tv("Dispatched {{date}}", { date: dateFmt(data.dispatched_at) }),
      ]
    : [];
  useRecordName({ variant, title, line, onNamed });

  if (order.loading && !data) return <SkeletonTable rows={5} cols={4} />;
  if (order.error && !data) return <ErrorState message={order.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This outbound order could not be loaded.")} />;

  const closed = data.status === "DISPATCHED" || data.status === "CANCELLED";
  const mayFlag = can("edit") && !closed;

  async function flip(line: api.OutboundLine, flag: "picked" | "packed") {
    setFlipping(line.outbound_line_id + flag);
    setError(null);
    try {
      await api.setOutboundLineFlags(id, line.outbound_line_id, { [flag]: !line[flag] });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setFlipping(null);
      lines.reload();
    }
  }
  const flagColumn = (flag: "picked" | "packed") => ({
    label: flag === "picked" ? trc("Picked", "line") : trc("Packed", "line"),
    align: "right" as const,
    render: (l: api.OutboundLine) => (
      <LineFlag line={l} flag={flag} mayChange={mayFlag} busy={flipping === l.outbound_line_id + flag} onPress={() => void flip(l, flag)} />
    ),
  });

  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={outboundTitle(data)}
        titleClassName={data.doc_number ? "num" : undefined}
        pills={<Pill tone={OUTBOUND_TONE[data.status] || "mute"}>{enumLabel(data.status)}</Pill>}
        meta={line}
        actions={<OrderActions order={data} onChanged={refresh} />}
      />

      {data.status === "CANCELLED" ? null : <StepBar steps={["CREATED", "PICKING", "PACKED", "DISPATCHED"]} current={data.status} />}

      <Panel title={tr("Lines")}>
        <div className="space-y-4">
          {lines.error || error ? <ErrorState message={lines.error || error || ""} /> : null}
          <LineTable
            rows={lines.data || []}
            loading={lines.loading && !lines.data}
            rowKey={(l) => l.outbound_line_id}
            columns={[
              {
                label: tr("Item"),
                render: (l) => (
                  <>
                    {l.item_name || ""}
                    {l.item_sku ? <span className="micro num block">{l.item_sku}</span> : null}
                  </>
                ),
              },
              { label: tr("Qty"), align: "right", render: (l) => <span className="num">{num(l.qty)}</span> },
              flagColumn("picked"),
              flagColumn("packed"),
            ]}
          />
          {["CREATED", "PICKING"].includes(data.status) && can("edit") ? <AddLine id={id} onAdded={refresh} /> : null}
        </div>
      </Panel>

      {data.dossier_id && data.dossier_ref ? (
        <Record360Rail>
          <Record360Card label={tr("Operations File")} value={data.dossier_ref} to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(data.dossier_id)}` : undefined} />
        </Record360Rail>
      ) : null}

      <RecordDetails kind="outbound" id={id} readWith={[data, lines.data]} />
    </div>
  );
}

/** `/wms/outbound/:orderId` */
export function Outbound360Page() {
  const { orderId = "" } = useParams();
  return (
    <Record360Page basePath={OUTBOUND_LIST} backLabel={tr("Outbound")} id={orderId}>
      <Outbound360 id={orderId} />
    </Record360Page>
  );
}
