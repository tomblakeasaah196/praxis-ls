/**
 * Work Orders: the list of maintenance jobs. The row opens the job on its own
 * page (`work-order-360.tsx`), where everything that can be done to it is
 * (APP-51, owner 31/12/2026).
 */
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import type { Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { VehicleSelect } from "@/components/record-select";
import { RecordSheet } from "@/components/record-sheet";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import { money, dateFmt, enumLabel } from "@/lib/format";
import * as api from "@/lib/fleet-api";
import { useCan } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { WorkOrder360 } from "./work-order-360";
import { WORK_ORDERS_PATH, WORK_ORDER_TONE, workOrderTitle } from "./work-order-words";


function NewWorkOrderForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (order: api.WorkOrder) => void;
}) {
  const [vehicle, setVehicle] = React.useState<Picked>(null);
  const [f, setF] = React.useState({
    kind: "CORRECTIVE",
    description: "",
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
        await api.createWorkOrder({
          vehicle_id: vehicle?.id,
          kind: f.kind,
          description: f.description || undefined,
        }),
      );
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("New Work Order")}
      description={tr("Open a maintenance job on a vehicle.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Vehicle")}>
          <VehicleSelect value={vehicle} onChange={setVehicle} clearable />
        </Field>
        <Field label={tr("Kind")} required>
          <Select value={f.kind} onChange={(e) => set("kind", e.target.value)}>
            <option value="CORRECTIVE">{enumLabel("CORRECTIVE")}</option>
            <option value="PREVENTIVE">{enumLabel("PREVENTIVE")}</option>
          </Select>
        </Field>
        <Field label={tr("Description")}>
          <Input
            value={f.description}
            onChange={(e) => set("description", e.target.value)}
            placeholder={tr("What needs doing")}
          />
        </Field>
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
          <Button type="submit" loading={busy}>
            {tr("Open Work Order")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function WorkOrdersPage() {
  const can = useCan("MOD-41");
  const find = useListFilters(["status"]);
  const orders = useRegister<api.WorkOrder>("/work-orders", find.asked, { opensBy: "-opened_on", bringForward: false, pageInAddress: true });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(WORK_ORDERS_PATH, orders.rows, (o) => o.work_order_id);
  const [creating, setCreating] = React.useState(false);

  const cols: Column<api.WorkOrder>[] = [
    {
      key: "doc_number",
      label: tr("Number"),
      render: (o) => <span className="num font-medium text-foreground">{workOrderTitle(o)}</span>,
    },
    {
      key: "veh",
      label: tr("Vehicle"),
      render: (o) => <span className="num font-medium text-foreground">{o.registration || ""}</span>,
    },
    { key: "kind", label: tr("Kind"), render: (o) => <span className="text-muted-foreground">{enumLabel(o.kind)}</span> },
    { key: "desc", label: tr("Description"), render: (o) => <span className="text-muted-foreground">{o.description || ""}</span> },
    { key: "status", label: tr("Status"), render: (o) => <Pill tone={WORK_ORDER_TONE[o.status] || "mute"}>{enumLabel(o.status)}</Pill> },
    { key: "cost", label: tr("Cost"), className: "text-right", render: (o) => <span className="num">{money(o.cost)}</span> },
    {
      key: "opened",
      label: tr("Opened"),
      sort: "opened_on",
      render: (o) => <span className="num text-muted-foreground">{dateFmt(o.opened_on)}</span>,
    },
  ];

  return (
    <ListPage<api.WorkOrder>
      eyebrow={<HubCrumb area="Fleet" to="/fleet" />}
      title={tr("Work Orders")}
      description={tr("Log maintenance jobs, parts and labour. The cost adds up from the parts.")}
      action={can("create") && <Button onClick={() => setCreating(true)}>{tr("New Work Order")}</Button>}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(state) => find.set("status", state)}
          tiles={[
            { value: "", label: tr("Work Orders"), count: orders.figure("all") },
            { value: "OPEN", label: trc("Open", "state"), count: orders.figure("open"), tone: "info" },
            { value: "IN_PROGRESS", label: enumLabel("IN_PROGRESS"), count: orders.figure("in_progress"), tone: "warn" },
            { value: "DONE", label: enumLabel("DONE"), count: orders.figure("done"), tone: "ok" },
            { value: "CANCELLED", label: enumLabel("CANCELLED"), count: orders.figure("cancelled"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search work orders")} placeholder={tr("Search by number, vehicle or work…")} className="sm:max-w-sm" />}
      {...orders.table}
      columns={cols}
      rowKey={(o) => o.work_order_id}
      onRowClick={openRecord}
      empty={{ title: tr("No work orders"), hint: tr("Open one to start logging maintenance.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Work Orders"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && (
        <NewWorkOrderForm
          onClose={() => setCreating(false)}
          onCreated={(order) => {
            setCreating(false);
            orders.reload();
            openRecord(order);
          }}
        />
      )}
      {sheetId ? (
        <RecordSheet title={sheetRecord ? workOrderTitle(sheetRecord) : tr("Work Order")} onClose={closeSheet}>
          {(named) => <WorkOrder360 id={sheetId} variant="modal" onNamed={named} onChanged={orders.reload} />}
        </RecordSheet>
      ) : null}
    </ListPage>
  );
}

export default WorkOrdersPage;
