/**
 * One trip: a vehicle and its driver, ASSIGNED, then OUT, then RETURNED. Back,
 * the driver's time is costed on its file and its paper goes to its approver,
 * who answers here (SIG-08). Everything a person can do to it is on this page
 * (APP-51): the list only opens it.
 */
import * as React from "react";
import { useParams } from "react-router-dom";
import { transitionActions } from "@praxis/shared";
import { Record360Card, Record360Page, Record360Rail } from "@/components/record-360";
import { RecordDetails } from "@/components/record-details";
import { PaperStanding } from "@/components/record-paper-standing";
import { Button } from "@/components/ui/button";
import { Facts } from "@/components/ui/facts";
import { Input } from "@/components/ui/input";
import { Field, Modal } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { StepBar } from "@/components/ui/workflow";
import { WorksheetActions, WorksheetHeader, type WorksheetStep } from "@/components/worksheet";
import * as api from "@/lib/fleet-api";
import { num } from "@/lib/format";
import { tr, trc, tv } from "@/lib/i18n";
import { approvedLine, paperStep } from "@/lib/record-paper";
import { useCan, useCanMove, useCanOpenRoute } from "@/lib/route-access";
import { useRecordAct } from "@/lib/use-record-act";
import { useRecordName, type OnNamed } from "@/lib/use-record-name";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { errMsg, useResource } from "@/lib/use-resource";
import { DISPATCH_LIST, TRIP_TONE, passage, tripState, tripTitle } from "./dispatch-words";

/** Out, or back in, with what the odometer reads. */
function OdometerModal({ trip, to, onClose, onSaved }: { trip: api.Dispatch; to: "OUT" | "RETURNED"; onClose: () => void; onSaved: () => void }) {
  const [odometer, setOdometer] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const out = to === "OUT";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setDispatchStatus(trip.fleet_dispatch_id, to, odometer === "" ? undefined : Number(odometer));
      onSaved();
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={out ? tr("Check the Vehicle Out") : tr("Check the Vehicle In")}
      description={[trip.registration, trip.driver_name].filter(Boolean).join(" · ") || undefined}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label={tr("Odometer (Km)")} hint={!out && trip.odometer_out != null ? tv("Out at {{n}} km", { n: num(trip.odometer_out) }) : undefined}>
          <Input type="number" min="0" className="num text-right" value={odometer} onChange={(e) => setOdometer(e.target.value)} />
        </Field>
        {error ? <ErrorState message={error} /> : null}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button type="submit" loading={busy}>
            {out ? tr("Check Out") : tr("Check In")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Out and back are `edit`, cancelling is `approve`: the map the route mounts. */
function TripActions({ trip, onChanged }: { trip: api.Dispatch; onChanged: () => void }) {
  const can = useCan("MOD-42");
  const mayMove = useCanMove("MOD-42", transitionActions.dispatchStatus);
  const { act, busy, dialog } = useRecordAct(onChanged);
  const [passing, setPassing] = React.useState<"OUT" | "RETURNED" | null>(null);
  const id = trip.fleet_dispatch_id;

  let next: WorksheetStep | null = null;
  if (trip.status === "ASSIGNED" && mayMove("OUT")) next = { label: tr("Check Out"), onSelect: () => setPassing("OUT") };
  else if (trip.status === "OUT" && mayMove("RETURNED")) next = { label: tr("Check In"), onSelect: () => setPassing("RETURNED") };
  else if (trip.status === "RETURNED") next = paperStep("TRIP_SHEET", id, trip, can("edit"), act);

  return (
    <WorksheetActions
      menuLabel={tr("Trip actions")}
      paper={{ docType: "TRIP_SHEET", id, title: tripTitle(trip) }}
      approval={trip.approval}
      next={next}
      destructive={[
        trip.status === "ASSIGNED" &&
          mayMove("CANCELLED") && {
            label: tr("Cancel the Trip"),
            onSelect: () =>
              void act(() => api.setDispatchStatus(id, "CANCELLED"), {
                ask: {
                  title: tr("Cancel this trip?"),
                  body: tr("The vehicle does not go out. It stays on the list as cancelled."),
                  confirmLabel: tr("Cancel the Trip"),
                  destructive: true,
                },
              }),
          },
      ]}
      busy={busy}
      onChanged={onChanged}
    >
      {dialog}
      {passing ? <OdometerModal trip={trip} to={passing} onClose={() => setPassing(null)} onSaved={onChanged} /> : null}
    </WorksheetActions>
  );
}

export function Dispatch360({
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
  const trip = useResource(() => api.getDispatch(id), [id]);
  const refresh = useRecordRefresh([trip.reload], onChanged);

  const data = trip.data;
  const title = data ? tripTitle(data) : null;
  const line = data ? [data.registration, data.driver_name, data.dossier_ref && tv("File {{ref}}", { ref: data.dossier_ref }), approvedLine(data)] : [];
  useRecordName({ variant, title, line, onNamed });

  if (trip.loading && !data) return <SkeletonTable rows={4} cols={3} />;
  if (trip.error && !data) return <ErrorState message={trip.error} />;
  if (!data) return <EmptyState title={tr("Not found")} hint={tr("This trip could not be loaded.")} />;

  const driven = data.odometer_out != null && data.odometer_in != null ? data.odometer_in - data.odometer_out : null;
  return (
    <div className="space-y-5">
      <WorksheetHeader
        variant={variant}
        title={tripTitle(data)}
        titleClassName={data.doc_number ? "num" : undefined}
        pills={<Pill tone={TRIP_TONE[data.status] || "mute"}>{tripState(data.status)}</Pill>}
        meta={line}
        actions={<TripActions trip={data} onChanged={refresh} />}
      />

      {data.status === "CANCELLED" ? null : <StepBar steps={["ASSIGNED", "OUT", "RETURNED"].map((key) => ({ key, label: tripState(key) }))} current={data.status} />}
      <PaperStanding paper={data.paper} approval={data.approval} />

      <Panel title={tr("The Trip")}>
        <Facts
          rows={[
            [tr("Vehicle"), <span className="num">{data.registration}</span>],
            [tr("Driver"), data.driver_name || tr("No driver named")],
            [trc("Out", "passage"), passage(data.check_out_at, data.odometer_out)],
            [trc("In", "passage"), passage(data.check_in_at, data.odometer_in)],
            [tr("Distance"), driven != null && driven >= 0 && tv("{{n}} km", { n: num(driven) })],
          ]}
        />
      </Panel>

      {data.vehicle_id || (data.dossier_id && data.dossier_ref) ? (
        <Record360Rail>
          {data.vehicle_id ? (
            <Record360Card
              label={tr("Vehicle")}
              value={data.registration || tr("Open the Vehicle")}
              to={canOpen("/fleet/vehicles") ? `/fleet/vehicles?focus=${encodeURIComponent(data.vehicle_id)}` : undefined}
            />
          ) : null}
          {data.dossier_id && data.dossier_ref ? (
            <Record360Card
              label={tr("Operations File")}
              value={data.dossier_ref}
              to={canOpen("/operations/files") ? `/operations/files/${encodeURIComponent(data.dossier_id)}` : undefined}
            />
          ) : null}
        </Record360Rail>
      ) : null}

      <RecordDetails kind="fleet_dispatch" id={id} readWith={data} />
    </div>
  );
}

/** `/fleet/dispatch/:tripId` */
export function Dispatch360Page() {
  const { tripId = "" } = useParams();
  return (
    <Record360Page basePath={DISPATCH_LIST} backLabel={trc("Dispatch", "fleet")} id={tripId}>
      <Dispatch360 id={tripId} />
    </Record360Page>
  );
}
