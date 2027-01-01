/**
 * Dispatch: the trips of the fleet. The row opens the trip on its own page
 * (`dispatch-360.tsx`), where the vehicle is checked out and in (APP-51, owner
 * 31/12/2026).
 */
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { Modal, Field } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import type { Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DriverSelect, VehicleSelect } from "@/components/record-select";
import { RecordSheet } from "@/components/record-sheet";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { SearchField } from "@/components/ui/search-field";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useListFilters } from "@/lib/use-list-filters";
import { useRecordOpener } from "@/lib/record-360";
import * as api from "@/lib/fleet-api";
import { useCan } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { Dispatch360 } from "./dispatch-360";
import { DISPATCH_LIST, TRIP_TONE, passage, tripState, tripTitle } from "./dispatch-words";

function NewDispatchForm({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (trip: api.Dispatch) => void;
}) {
  const [vehicle, setVehicle] = React.useState<Picked>(null);
  const [driver, setDriver] = React.useState<Picked>(null);
  const [dossierId, setDossierId] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!vehicle) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await api.createDispatch({
          vehicle_id: vehicle.id,
          driver_employee_id: driver?.id,
          dossier_id: dossierId || undefined,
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
      title={tr("New Dispatch")}
      description={tr("A vehicle and its driver, on an operations file when the trip is for one.")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Vehicle")} required>
          <VehicleSelect value={vehicle} onChange={setVehicle} />
        </Field>
        <Field label={tr("Driver")}>
          <DriverSelect value={driver} onChange={setDriver} clearable />
        </Field>
        <Field
          label={tr("Operations File")}
          hint={tr("The driver's time is costed on it when the vehicle is back.")}
        >
          <OperationsFilePicker
            label={tr("Operations file")}
            value={dossierId || null}
            onSelect={(picked) => setDossierId(picked.dossier_id)}
            onClear={() => setDossierId("")}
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
          <Button type="submit" loading={busy} disabled={!vehicle || busy}>
            {tr("Assign")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DispatchPage() {
  const can = useCan("MOD-42");
  const find = useListFilters(["status"]);
  const trips = useRegister<api.Dispatch>("/dispatch", find.asked, { opensBy: "-check_out_at", bringForward: false, pageInAddress: true });
  const { openRecord, sheetId, sheetRecord, closeSheet } = useRecordOpener(DISPATCH_LIST, trips.rows, (d) => d.fleet_dispatch_id);
  const [creating, setCreating] = React.useState(false);

  const cols: Column<api.Dispatch>[] = [
    { key: "doc_number", label: tr("Number"), render: (d) => <span className="num font-medium text-foreground">{tripTitle(d)}</span> },
    { key: "veh", label: tr("Vehicle"), render: (d) => <span className="num font-medium text-foreground">{d.registration || ""}</span> },
    { key: "drv", label: tr("Driver"), render: (d) => <span className="text-muted-foreground">{d.driver_name || ""}</span> },
    { key: "file", label: tr("File"), render: (d) => <span className="num text-muted-foreground">{d.dossier_ref || ""}</span> },
    { key: "status", label: tr("Status"), render: (d) => <Pill tone={TRIP_TONE[d.status] || "mute"}>{tripState(d.status)}</Pill> },
    {
      key: "out",
      label: trc("Out", "passage"),
      sort: "check_out_at",
      render: (d) => <span className="num text-muted-foreground">{passage(d.check_out_at, d.odometer_out)}</span>,
    },
    {
      key: "in",
      label: trc("In", "passage"),
      sort: "check_in_at",
      render: (d) => <span className="num text-muted-foreground">{passage(d.check_in_at, d.odometer_in)}</span>,
    },
  ];

  return (
    <ListPage<api.Dispatch>
      eyebrow={<HubCrumb area="Fleet" to="/fleet" />}
      title={trc("Dispatch", "fleet")}
      description={tr("Assign vehicles and drivers, then check them out and in.")}
      action={can("create") && <Button onClick={() => setCreating(true)}>{tr("New Dispatch")}</Button>}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(state) => find.set("status", state)}
          tiles={[
            { value: "", label: tr("Trips"), count: trips.figure("all") },
            { value: "ASSIGNED", label: tripState("ASSIGNED"), count: trips.figure("assigned"), tone: "info" },
            { value: "OUT", label: tripState("OUT"), count: trips.figure("out"), tone: "warn" },
            { value: "RETURNED", label: tripState("RETURNED"), count: trips.figure("returned"), tone: "ok" },
            { value: "CANCELLED", label: tripState("CANCELLED"), count: trips.figure("cancelled"), tone: "bad" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search trips")} placeholder={tr("Search by number, vehicle, driver or file…")} className="sm:max-w-sm" />}
      {...trips.table}
      columns={cols}
      rowKey={(d) => d.fleet_dispatch_id}
      onRowClick={openRecord}
      empty={{ title: tr("No trips"), hint: tr("Assign a vehicle to get started.") }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Trips"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && (
        <NewDispatchForm
          onClose={() => setCreating(false)}
          onCreated={(trip) => {
            setCreating(false);
            trips.reload();
            openRecord(trip);
          }}
        />
      )}
      {sheetId ? (
        <RecordSheet title={sheetRecord ? tripTitle(sheetRecord) : tr("Trip")} onClose={closeSheet}>
          {(named) => <Dispatch360 id={sheetId} variant="modal" onNamed={named} onChanged={trips.reload} />}
        </RecordSheet>
      ) : null}
    </ListPage>
  );
}

export default DispatchPage;
