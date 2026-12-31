/**
 * Incidents — report → review → closed workflow (replaces the CRUD table).
 * Log a fleet incident against a vehicle/driver, then move it OPEN →
 * UNDER_REVIEW → CLOSED. (Insurance claims hang off a reviewed incident.)
 */
import { pageShell } from "@/lib/layout";
import { tr } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { Pill, type Tone } from "@/components/ui/pill";
import { ErrorState } from "@/components/ui/states";
import { PageHeader, DataList, type Column } from "@/components/data-list";
import { TransitionButtons } from "@/components/ui/workflow";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DriverSelect, VehicleSelect } from "@/components/record-select";
import { errMsg } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { dateTimeFmt, enumLabel } from "@/lib/format";
import * as api from "@/lib/fleet-api";
import { reportActionError } from "@/lib/action-error";
import { useCan, useCanMove } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { transitionActions } from "@praxis/shared";

const shell = pageShell.wide;
const STATUS_TONE: Record<string, Tone> = {
  OPEN: "blue",
  UNDER_REVIEW: "warn",
  CLOSED: "ok",
};
const SEV_TONE: Record<string, Tone> = {
  MINOR: "blue",
  MAJOR: "warn",
  TOTAL: "bad",
};
const TRANSITIONS: Record<string, string[]> = {
  OPEN: ["UNDER_REVIEW", "CLOSED"],
  UNDER_REVIEW: ["CLOSED"],
  CLOSED: [],
};
const STATUS_LABEL: Record<string, string> = {
  UNDER_REVIEW: "Start review",
  CLOSED: "Close",
};

function NewIncidentForm({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [vehicle, setVehicle] = React.useState<Picked>(null);
  const [driver, setDriver] = React.useState<Picked>(null);
  const [f, setF] = React.useState({
    occurred_at: "",
    severity: "MINOR",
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
      await api.createIncident({
        vehicle_id: vehicle?.id,
        driver_employee_id: driver?.id,
        occurred_at: f.occurred_at || undefined,
        severity: f.severity,
        description: f.description || undefined,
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
      title="Report incident"
      description="Log a fleet incident. It opens for review."
    >
      <form className="space-y-4" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={tr("Vehicle")}>
            <VehicleSelect value={vehicle} onChange={setVehicle} clearable />
          </Field>
          <Field label={tr("Driver")}>
            <DriverSelect value={driver} onChange={setDriver} clearable />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Occurred At">
            <DateTimeField
              value={f.occurred_at}
              onChange={(iso) => set("occurred_at", iso)}
            />
          </Field>
          <Field label={tr("Severity")} required>
            <Select
              value={f.severity}
              onChange={(e) => set("severity", e.target.value)}
            >
              <option value="MINOR">{tr("Minor")}</option>
              <option value="MAJOR">{tr("Major")}</option>
              <option value="TOTAL">{tr("Total")}</option>
            </Select>
          </Field>
        </div>
        <Field label={tr("Description")}>
          <Input
            value={f.description}
            onChange={(e) => set("description", e.target.value)}
            placeholder="What happened"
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
            Report
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function IncidentsPage() {
  const can = useCan("MOD-45");
  // A status move asks for a different grant per target state. The map is the
  // one the route mounts, so only the moves this role may make are offered.
  const mayMove = useCanMove("MOD-45", transitionActions.incidentStatus);
  const inc = useRegister<api.Incident>("/incidents", {}, { opensBy: "-occurred_at" });
  const [creating, setCreating] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);

  async function toStatus(i: api.Incident, status: string) {
    setBusy(i.fleet_incident_id + status);
    try {
      await api.setIncidentStatus(i.fleet_incident_id, status);
      inc.reload();
    } catch (e) {
      reportActionError(e);
    } finally {
      setBusy(null);
    }
  }

  const cols: Column<api.Incident>[] = [
    {
      key: "when",
      label: tr("Occurred"),
      sort: "occurred_at",
      render: (i) => (
        <span className="num text-muted-foreground">
          {i.occurred_at ? dateTimeFmt(i.occurred_at) : "—"}
        </span>
      ),
    },
    {
      key: "veh",
      label: "Vehicle",
      render: (i) => (
        <span className="num font-medium text-foreground">
          {i.registration || "—"}
        </span>
      ),
    },
    {
      key: "drv",
      label: "Driver",
      render: (i) => (
        <span className="text-muted-foreground">{i.driver_name || "—"}</span>
      ),
    },
    {
      key: "sev",
      label: "Severity",
      render: (i) => (
        <Pill tone={SEV_TONE[i.severity || ""] || "mute"}>
          {enumLabel(i.severity)}
        </Pill>
      ),
    },
    {
      key: "status",
      label: "Status",
      render: (i) => (
        <Pill tone={STATUS_TONE[i.status || ""] || "mute"}>
          {enumLabel(i.status)}
        </Pill>
      ),
    },
    {
      key: "_a",
      label: "",
      render: (i) => (
        <TransitionButtons
          items={(TRANSITIONS[i.status || ""] || []).filter(mayMove).map((s) => ({
            to: s,
            label: STATUS_LABEL[s] || s,
            variant: s === "CLOSED" ? "outline" : "default",
            loading: busy === i.fleet_incident_id + s,
          }))}
          onTransition={(s) => toStatus(i, s)}
        />
      ),
    },
  ];

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Fleet" to="/fleet" />}
        title={tr("Incidents")}
        description="Report fleet incidents and work them through review to closure."
        action={
          can("create") && <Button onClick={() => setCreating(true)}>Report incident</Button>
        }
      />
      <HubTabs />
      <DataList
        {...inc.table}
        columns={cols}
        rowKey={(i) => i.fleet_incident_id}
        empty={{
          title: "No incidents",
          hint: "A clean record — report one if something happens.",
        }}
      />
      {creating && (
        <NewIncidentForm
          onClose={() => setCreating(false)}
          onSaved={inc.reload}
        />
      )}
    </section>
  );
}

export default IncidentsPage;
