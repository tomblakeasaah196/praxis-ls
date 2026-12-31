/**
 * Fleet dispatch — board (replaces the CRUD table). Assign a vehicle + driver,
 * then check out (odometer) and check in (odometer) through the lifecycle
 * ASSIGNED → OUT → RETURNED. Driver time on a dossier is costed on return.
 */
import { pageShell } from "@/lib/layout";
import { tr, trc } from "@/lib/i18n";
import * as React from "react";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { Button } from "@/components/ui/button";
import { DocButton } from "@/components/doc-button";
import { Input } from "@/components/ui/input";
import { Modal, Field } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { TransitionButtons, type Transition } from "@/components/ui/workflow";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DriverSelect, VehicleSelect } from "@/components/record-select";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { num, dateFmt } from "@/lib/format";
import * as api from "@/lib/fleet-api";
import { reportActionError } from "@/lib/action-error";
import { useCan, useCanMove } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { transitionActions } from "@praxis/shared";

const shell = pageShell.wide;
const STATUS_TONE: Record<string, Tone> = {
  ASSIGNED: "blue",
  OUT: "warn",
  RETURNED: "ok",
  CANCELLED: "bad",
};

/* Check-out / check-in odometer capture */
function OdometerModal({
  dispatch,
  to,
  onClose,
  onSaved,
}: {
  dispatch: api.Dispatch;
  to: "OUT" | "RETURNED";
  onClose: () => void;
  onSaved: () => void;
}) {
  const [odo, setOdo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setDispatchStatus(
        dispatch.fleet_dispatch_id,
        to,
        odo === "" ? undefined : Number(odo),
      );
      onSaved();
      onClose();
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
      title={to === "OUT" ? "Check out vehicle" : "Check in vehicle"}
      description={`${dispatch.registration || "Vehicle"} · ${dispatch.driver_name || "driver"}`}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field
          label="Odometer (Km)"
          hint={
            to === "RETURNED" && dispatch.odometer_out != null
              ? `Out at ${num(dispatch.odometer_out)}`
              : undefined
          }
        >
          <Input
            type="number"
            className="num text-right"
            value={odo}
            onChange={(e) => setOdo(e.target.value)}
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
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            {to === "OUT" ? "Check out" : "Check in"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function NewDispatchForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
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
      await api.createDispatch({
        vehicle_id: vehicle.id,
        driver_employee_id: driver?.id,
        dossier_id: dossierId || undefined,
      });
      onSaved();
      onClose();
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
      title="New Dispatch"
      description="Assign a vehicle and driver — optionally to an operations file for cost attribution."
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
          hint="Optional — driver time is costed here on return"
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
            Cancel
          </Button>
          <Button type="submit" loading={busy} disabled={!vehicle || busy}>
            Assign
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function DispatchPage() {
  const can = useCan("MOD-42");
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-42", transitionActions.dispatchStatus);
  const disp = useRegister<api.Dispatch>("/dispatch", {}, { opensBy: "-check_out_at" });
  const [creating, setCreating] = React.useState(false);
  const [odo, setOdo] = React.useState<{
    dispatch: api.Dispatch;
    to: "OUT" | "RETURNED";
  } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function cancel(d: api.Dispatch) {
    setBusy(d.fleet_dispatch_id);
    try {
      await api.setDispatchStatus(d.fleet_dispatch_id, "CANCELLED");
      disp.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(null);
    }
  }

  const cols: Column<api.Dispatch>[] = [
    {
      key: "doc_number",
      label: tr("Number"),
      render: (d) => <span className="num font-medium text-foreground">{d.doc_number || d.fleet_dispatch_id.slice(0, 8)}</span>,
    },
    {
      key: "veh",
      label: "Vehicle",
      render: (d) => (
        <span className="num font-medium text-foreground">
          {d.registration || "—"}
        </span>
      ),
    },
    {
      key: "drv",
      label: "Driver",
      render: (d) => (
        <span className="text-muted-foreground">{d.driver_name || "—"}</span>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (d) => (
        <Pill tone={STATUS_TONE[d.status] || "mute"}>{d.status}</Pill>
      ),
    },
    {
      key: "out",
      label: tr("Out"),
      sort: "check_out_at",
      render: (d) => (
        <span className="num text-muted-foreground">
          {d.check_out_at
            ? `${dateFmt(d.check_out_at)}${d.odometer_out != null ? ` · ${num(d.odometer_out)}km` : ""}`
            : "—"}
        </span>
      ),
    },
    {
      key: "in",
      label: tr("In"),
      sort: "check_in_at",
      render: (d) => (
        <span className="num text-muted-foreground">
          {d.check_in_at
            ? `${dateFmt(d.check_in_at)}${d.odometer_in != null ? ` · ${num(d.odometer_in)}km` : ""}`
            : "—"}
        </span>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (d) => {
        const items: Transition[] =
          d.status === "ASSIGNED"
            ? [
                {
                  to: "CANCELLED",
                  label: "Cancel",
                  variant: "outline",
                  loading: busy === d.fleet_dispatch_id,
                },
                { to: "OUT", label: "Check out" },
              ]
            : d.status === "OUT"
              ? [{ to: "RETURNED", label: "Check in" }]
              : [];
        return (
          <div className="flex items-center justify-end gap-2">
            <DocButton
              docType="TRIP_SHEET"
              id={d.fleet_dispatch_id}
              title={`Trip sheet ${d.doc_number || d.registration || d.fleet_dispatch_id.slice(0, 8)}`}
              label={tr("View")}
            />
            <TransitionButtons
              items={items.filter((it) => mayMove(it.to))}
              onTransition={(to) =>
                to === "CANCELLED"
                  ? cancel(d)
                  : setOdo({ dispatch: d, to: to as "OUT" | "RETURNED" })
              }
            />
          </div>
        );
      },
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Fleet" to="/fleet" />}
        title={trc("Dispatch", "fleet")}
        description="Assign vehicles and drivers; check out and in with odometer readings."
        action={can("create") && <Button onClick={() => setCreating(true)}>New dispatch</Button>}
      />
      <HubTabs />
      <DataList
        {...disp.table}
        columns={cols}
        rowKey={(d) => d.fleet_dispatch_id}
        empty={{
          title: "No dispatches",
          hint: "Assign a vehicle to get started.",
        }}
      />
      {creating && (
        <NewDispatchForm
          onClose={() => setCreating(false)}
          onSaved={disp.reload}
        />
      )}
      {odo && (
        <OdometerModal
          dispatch={odo.dispatch}
          to={odo.to}
          onClose={() => setOdo(null)}
          onSaved={disp.reload}
        />
      )}
    </section>
  );
}

export default DispatchPage;
