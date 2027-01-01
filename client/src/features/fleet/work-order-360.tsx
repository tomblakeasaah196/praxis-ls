/**
 * One work order: a job on a vehicle, OPEN, then IN PROGRESS, then DONE. Its
 * parts and labour are logged line by line and its cost is their sum. Done, its
 * paper goes to its approver, who answers here (SIG-08).
 *
 * Everything a person can do to it is on this page, in the shared worksheet
 * header (APP-51): the list only opens it.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { transitionActions } from "@praxis/shared";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { PaperStanding } from "@/components/record-paper-standing";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill, type Tone } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { LineTable, StepBar } from "@/components/ui/workflow";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import * as api from "@/lib/fleet-api";
import { dateFmt, enumLabel, money, num } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";
import { approvedLine, paperStep } from "@/lib/record-paper";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg, useResource } from "@/lib/use-resource";
import { WORK_ORDERS_PATH, WORK_ORDER_TONE, workOrderTitle } from "./work-order-words";

/** The buttons of a work order. Advancing is `edit`, ending it is `approve`: the map the route mounts. */
function OrderActions({ order, onChanged }: { order: api.WorkOrder; onChanged: () => void }) {
  const can = useCan("MOD-41");
  const mayMove = useCanMove("MOD-41", transitionActions.workOrderStatus);
  const { act, busy, dialog } = useRecordAct(onChanged);
  const id = order.work_order_id;
  const move = (status: string) => () => api.setWorkOrderStatus(id, status);

  let next: WorksheetStep | null = null;
  if (order.status === "OPEN" && mayMove("IN_PROGRESS"))
    next = {
      label: tr("Start Work"),
      onSelect: () =>
        void act(move("IN_PROGRESS"), {
          ask: { title: tr("Start this job?"), body: tr("It shows as in progress from now on."), confirmLabel: tr("Start Work") },
        }),
    };
  else if (order.status === "IN_PROGRESS" && mayMove("DONE"))
    next = {
      label: tr("Complete the Job"),
      onSelect: () =>
        void act(move("DONE"), {
          ask: {
            title: tr("Complete this job?"),
            body: tv("Its cost closes at {{amount}}, and its paper goes for approval. No part can be added after that.", { amount: money(order.cost) }),
            confirmLabel: tr("Complete the Job"),
          },
        }),
    };
  else if (order.status === "DONE") next = paperStep("WORK_ORDER", id, order, can("edit"), act);

  return (
    <WorksheetActions
      menuLabel={tr("Work order actions")}
      paper={{ docType: "WORK_ORDER", id, title: workOrderTitle(order) }}
      approval={order.approval}
      next={next}
      destructive={[
        ["OPEN", "IN_PROGRESS"].includes(order.status) &&
          mayMove("CANCELLED") && {
            label: tr("Cancel Work Order"),
            onSelect: () =>
              void act(move("CANCELLED"), {
                ask: {
                  title: tr("Cancel this work order?"),
                  body: tr("It stays on the list as cancelled and cannot be opened again."),
                  confirmLabel: tr("Cancel Work Order"),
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

const NO_PART = { label: "", qty: "1", unit_cost: "" };

/** One more part, or some labour. The cost of the order follows. */
function PartForm({ id, onAdded }: { id: string; onAdded: () => void }) {
  const [part, setPart] = React.useState(NO_PART);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = (k: keyof typeof NO_PART) => (e: React.ChangeEvent<HTMLInputElement>) => setPart((p) => ({ ...p, [k]: e.target.value }));

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!part.label.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.addWorkOrderPart(id, { label: part.label.trim(), qty: Number(part.qty) || 1, unit_cost: Number(part.unit_cost) || 0 });
      setPart(NO_PART);
      onAdded();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={add} className="space-y-3 rounded-lg border bg-muted/30 p-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_90px_130px_auto] sm:items-end">
        <Field label={tr("Part or Labour")}>
          <Input value={part.label} onChange={set("label")} placeholder={tr("Brake pads, or 2h of labour")} />
        </Field>
        <Field label={tr("Qty")}>
          <Input type="number" min="0" step="any" className="num text-right" value={part.qty} onChange={set("qty")} />
        </Field>
        <Field label={tr("Unit Cost")}>
          <Input type="number" min="0" step="any" className="num text-right" value={part.unit_cost} onChange={set("unit_cost")} />
        </Field>
        <Button type="submit" variant="outline" loading={busy} disabled={!part.label.trim()}>
          {tr("Add")}
        </Button>
      </div>
      {error ? <ErrorState message={error} /> : null}
    </form>
  );
}

export function WorkOrder360({
  id,
  variant = "page",
  onChanged,
  onNamed,
}: {
  id: string;
  variant?: "page" | "modal";
  /** The list behind this view reloads when the order changes. */
  onChanged?: () => void;
  /** The sheet around this view takes its title from the order itself. */
  onNamed?: OnNamed;
}) {
  const canOpen = useCanOpenRoute();
  const can = useCan("MOD-41");
  const order = useResource(() => api.getWorkOrder(id), [id]);
  const parts = useResource(() => api.getWorkOrderParts(id), [id]);
  const refresh = useRecordRefresh([order.reload, parts.reload], onChanged);

  const data = order.data;
  const title = data ? workOrderTitle(data) : null;
  const line = data
    ? [
        // The page has it on a line of its own.
        variant === "modal" && data.description,
        data.registration,
        enumLabel(data.kind),
        data.opened_on && tv("Opened {{date}}", { date: dateFmt(data.opened_on) }),
        data.closed_on && tv("Closed {{date}}", { date: dateFmt(data.closed_on) }),
        approvedLine(data),
      ]
    : [];
  useRecordName({ variant, title, line, onNamed });

  // Kept on screen while it is read again: a part being typed is not lost with it.
  if (order.loading && !data) return <SkeletonTable rows={5} cols={4} />;
  if (order.error && !data) return <ErrorState message={order.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This work order could not be loaded.")} />;

  const open = ["OPEN", "IN_PROGRESS"].includes(data.status);
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={workOrderTitle(data)}
        titleClassName={data.doc_number ? "num" : undefined}
        pills={<Pill tone={WORK_ORDER_TONE[data.status] || ("mute" as Tone)}>{enumLabel(data.status)}</Pill>}
        subtitle={data.description || undefined}
        meta={line}
        actions={<OrderActions order={data} onChanged={refresh} />}
      />

      {data.status === "CANCELLED" ? null : <StepBar steps={["OPEN", "IN_PROGRESS", "DONE"]} current={data.status} />}
      <PaperStanding paper={data.paper} approval={data.approval} />

      <Panel
        title={tr("Parts and Labour")}
        action={
          <span className="text-sm text-muted-foreground">
            {tr("Cost")} <span className="num font-medium text-foreground">{money(data.cost)}</span>
          </span>
        }
      >
        <div className="space-y-4">
          {parts.error ? <ErrorState message={parts.error} /> : null}
          <LineTable
            rows={parts.data || []}
            loading={parts.loading && !parts.data}
            empty={tr("No parts logged yet.")}
            rowKey={(r) => r.work_order_part_id}
            columns={[
              { label: tr("Part or Labour"), render: (r) => r.label },
              { label: tr("Qty"), align: "right", render: (r) => <span className="num">{num(r.qty)}</span> },
              { label: tr("Unit Cost"), align: "right", render: (r) => <span className="num">{money(r.unit_cost)}</span> },
              { label: tr("Line Total"), align: "right", render: (r) => <span className="num">{money(Number(r.qty) * Number(r.unit_cost))}</span> },
            ]}
          />
          {open && can("edit") ? <PartForm id={id} onAdded={refresh} /> : null}
        </div>
      </Panel>

      {data.vehicle_id || data.dossier_id ? (
        <Record360Rail>
          {data.vehicle_id ? (
            <Record360Card label={tr("Vehicle")} value={data.registration || tr("Open the Vehicle")} to={canOpen("/fleet/vehicles") ? `/fleet/vehicles?focus=${encodeURIComponent(data.vehicle_id)}` : undefined} />
          ) : null}
          {data.dossier_id && data.dossier_ref ? (
            <Record360Card label={tr("Operations File")} value={data.dossier_ref} to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(data.dossier_id)}` : undefined} />
          ) : null}
        </Record360Rail>
      ) : null}

      <RecordDetails kind="work_order" id={id} readWith={[data, parts.data]} />
    </div>
  );
}

/** `/fleet/work-orders/:orderId`: a page of its own, so an order can be sent to somebody. */
export function WorkOrder360Page() {
  const { orderId = "" } = useParams();
  return (
    <Record360Page basePath={WORK_ORDERS_PATH} backLabel={tr("Work Orders")} id={orderId}>
      <WorkOrder360 id={orderId} />
    </Record360Page>
  );
}
