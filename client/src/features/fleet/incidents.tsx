/**
 * Incidents: reported against a vehicle or a driver, reviewed, then closed.
 * One is a few words and a state, so it has no page: the row says all of it and
 * carries its next step (owner, 31/12/2026). Closing without a review is behind
 * the three dots.
 */
import { tr, tv } from "@/lib/i18n";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/datetime-field";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select } from "@/components/ui/modal";
import { MoreMenu } from "@/components/ui/more-menu";
import { DropdownItem } from "@/components/ui/dropdown-menu";
import { Pill, type Tone } from "@/components/ui/pill";
import { SearchField } from "@/components/ui/search-field";
import { ErrorState } from "@/components/ui/states";
import { useConfirm } from "@/components/ui/use-confirm";
import type { Column } from "@/components/data-list";
import { ListPage } from "@/components/list-page";
import { StateTiles } from "@/components/state-tiles";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { DriverSelect, VehicleSelect } from "@/components/record-select";
import { errMsg } from "@/lib/use-resource";
import { useListFilters } from "@/lib/use-list-filters";
import { useRegister } from "@/lib/use-register";
import { dateTimeFmt, enumLabel } from "@/lib/format";
import * as api from "@/lib/fleet-api";
import { reportActionError } from "@/lib/action-error";
import { useCan, useCanMove } from "@/lib/route-access";
import type { Picked } from "@/lib/picked";
import { transitionActions } from "@praxis/shared";

const STATUS_TONE: Record<string, Tone> = { OPEN: "blue", UNDER_REVIEW: "warn", CLOSED: "ok" };
const SEV_TONE: Record<string, Tone> = { MINOR: "blue", MAJOR: "warn", TOTAL: "bad" };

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
      title={tr("Report Incident")}
      description={tr("Say what happened. It opens for review.")}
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
          <Field label={tr("Occurred At")}>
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
            placeholder={tr("What happened")}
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
            {tr("Report Incident")}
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
  const find = useListFilters(["status"]);
  const incidents = useRegister<api.Incident>("/incidents", find.asked, { opensBy: "-occurred_at", pageInAddress: true });
  const [creating, setCreating] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function move(i: api.Incident, status: "UNDER_REVIEW" | "CLOSED") {
    const agreed = await confirm(
      status === "UNDER_REVIEW"
        ? {
            title: tr("Start the review of this incident?"),
            body: tr("It is under review from now on, and stays on the list until it is closed."),
            confirmLabel: tr("Start Review"),
          }
        : {
            title: tr("Close this incident?"),
            body:
              i.status === "OPEN"
                ? tr("It has not been reviewed. A closed incident cannot be opened again.")
                : tr("A closed incident cannot be opened again."),
            confirmLabel: tr("Close Incident"),
          },
    );
    if (!agreed) return;
    setBusy(i.fleet_incident_id);
    try {
      await api.setIncidentStatus(i.fleet_incident_id, status);
      incidents.reload();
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
      render: (i) => <span className="num text-muted-foreground">{i.occurred_at ? dateTimeFmt(i.occurred_at) : tr("Not set")}</span>,
    },
    { key: "veh", label: tr("Vehicle"), render: (i) => <span className="num font-medium text-foreground">{i.registration || ""}</span> },
    { key: "drv", label: tr("Driver"), render: (i) => <span className="text-muted-foreground">{i.driver_name || ""}</span> },
    {
      key: "what",
      label: tr("What Happened"),
      render: (i) => <span className="line-clamp-2 max-w-md text-muted-foreground" title={i.description || undefined}>{i.description || ""}</span>,
    },
    { key: "sev", label: tr("Severity"), render: (i) => <Pill tone={SEV_TONE[i.severity || ""] || "mute"}>{enumLabel(i.severity)}</Pill> },
    { key: "status", label: tr("Status"), render: (i) => <Pill tone={STATUS_TONE[i.status || ""] || "mute"}>{enumLabel(i.status)}</Pill> },
  ];

  /** The next step on the row; closing one nobody has reviewed is behind the dots. */
  const rowAction = (i: api.Incident) => {
    const review = i.status === "OPEN" && mayMove("UNDER_REVIEW");
    const close = i.status !== "CLOSED" && mayMove("CLOSED");
    if (!review && !close) return null;
    const loading = busy === i.fleet_incident_id;
    return (
      <>
        {review && (
          <Button size="sm" loading={loading} onClick={() => void move(i, "UNDER_REVIEW")}>
            {tr("Start Review")}
          </Button>
        )}
        {close && i.status === "UNDER_REVIEW" && (
          <Button size="sm" loading={loading} onClick={() => void move(i, "CLOSED")}>
            {tr("Close Incident")}
          </Button>
        )}
        {close && i.status === "OPEN" && (
          <MoreMenu label={tv("Actions for {{name}}", { name: i.registration || i.driver_name || tr("Incident") })} disabled={loading}>
            <DropdownItem onSelect={() => void move(i, "CLOSED")}>{tr("Close Incident")}</DropdownItem>
          </MoreMenu>
        )}
      </>
    );
  };

  const report = can("create") ? <Button onClick={() => setCreating(true)}>{tr("Report Incident")}</Button> : undefined;
  return (
    <ListPage<api.Incident>
      eyebrow={<HubCrumb area="Fleet" to="/fleet" />}
      title={tr("Incidents")}
      description={tr("What happened to a vehicle or on the road: reported, reviewed, then closed.")}
      action={report}
      tabs={<HubTabs />}
      kpis={
        <StateTiles
          value={find.asked.status}
          onPick={(status) => find.set("status", status)}
          tiles={[
            { value: "", label: tr("All Incidents"), count: incidents.figure("all") },
            { value: "OPEN", label: enumLabel("OPEN"), count: incidents.figure("open"), tone: "info" },
            { value: "UNDER_REVIEW", label: enumLabel("UNDER_REVIEW"), count: incidents.figure("under_review"), tone: "warn" },
            { value: "CLOSED", label: enumLabel("CLOSED"), count: incidents.figure("closed"), tone: "ok" },
          ]}
        />
      }
      toolbar={<SearchField {...find.search} label={tr("Search incidents")} placeholder={tr("Search by vehicle, driver or what happened…")} className="sm:max-w-sm" />}
      {...incidents.table}
      columns={cols}
      rowKey={(i) => i.fleet_incident_id}
      rowAction={rowAction}
      empty={{ title: tr("No incidents"), hint: tr("Report one if something happens on the road."), action: report }}
      filtered={find.narrowed}
      emptyFiltered={{
        title: tr("No Matching Incidents"),
        action: <Button variant="outline" onClick={find.clear}>{tr("Clear Filters")}</Button>,
      }}
    >
      {creating && <NewIncidentForm onClose={() => setCreating(false)} onSaved={incidents.reload} />}
      {confirmDialog}
    </ListPage>
  );
}

export default IncidentsPage;
