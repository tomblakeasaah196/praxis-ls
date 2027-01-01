/**
 * The itinerary: the file's route, and the legs added to it.
 *
 * WHAT CHANGED, AND THE DEFECT BEHIND IT (08/12/2026). This screen used to be a
 * full editor over the whole list: twelve controls per leg, reorder arrows, and
 * one Save that REPLACED the itinerary with whatever the draft held. Two files
 * had no stored legs (the Control Tower was drawing their POL→POD as a fallback,
 * so the route looked present), an operator added a delivery leg, saved, and the
 * main carriage was gone from the map.
 *
 * So the screen now has two parts with two owners:
 *
 *   · THE ROUTE comes from the file's own places through its service type
 *     (POL→POD for sea, air and rail; POD→delivery place for hinterland; door to
 *     door for end-to-end). It is read-only here and follows the file: change a
 *     port in Details and the route moves. The server recomputes it on every
 *     read and write, so no save can remove it.
 *   · ADDED LEGS go before or after it, one at a time. The form asks for From,
 *     To, mode and a date, and pre-fills the end that joins the route: a leg
 *     after it starts where the route currently ends, so Douala → Bertoua then
 *     Bertoua → Garoua-Boulaï is two clicks each, and a split delivery is the
 *     same form with From changed back to Douala. Each added leg opens to change
 *     its status, dates and carrier, or to be removed.
 *
 * Every write is one leg and returns the whole itinerary, which replaces what
 * the screen holds. One form is open at a time, a leg or the new one, so the
 * question asked before it closes (`useTyped`) is about the one that closes.
 */
import * as React from "react";
import { tr } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/states";
import { Field, Select } from "@/components/ui/modal";
import { Input } from "@/components/ui/input";
import { DateField } from "@/components/ui/date-field";
import { InfoHint } from "@/components/ui/info-hint";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { useConfirm } from "@/components/ui/use-confirm";
import { useOptionalToast } from "@/components/ui/toast";
import { DoorContactFields } from "@/components/operations/door-contact";
import { DoorPicker } from "@/components/operations/door-picker";
import { PlacePicker } from "@/components/operations/place-picker";
import { useDoorContacts } from "@/components/operations/use-door-places";
import { useCan, useCanUseModule } from "@/lib/route-access";
import { useResource, errMsg } from "@/lib/use-resource";
import { dateFmt } from "@/lib/format";
import { cn } from "@/lib/cn";
import { CARRIER_KINDS, type RateProviderKind } from "@/lib/masterdata-api";
import * as api from "@/lib/operations-api";
import { CarrierSelect } from "./carrier-select";
import { useNewCarrier } from "./use-new-carrier";
import { TypedContext, useTyped } from "./use-typed-guard";

/** Any of them can move a leg, whatever its mode: a shipping line also delivers
 *  by road. The port and customs authorities in the same register move nothing. */
const LEG_CARRIERS: RateProviderKind[] = [...CARRIER_KINDS, "OTHER"];

/** Kept in step with `SINGLE_POINT_LEGS` in `itinerary.service.js`: a customs
 *  clearance happens AT one place, so it reads as a stop, not a movement. */
const SINGLE_POINT_LEGS = new Set<api.LegType>(["CUSTOMS", "WAREHOUSE", "OTHER"]);

const LEG_LABEL: Record<api.LegType, string> = {
  PICKUP: "Pickup",
  MAIN_CARRIAGE: "Main carriage",
  CUSTOMS: "Customs",
  INLAND_TRANSIT: "Inland transit",
  WAREHOUSE: "Warehouse",
  FINAL_DELIVERY: "Final delivery",
  OTHER: "Other",
};

const MODE_LABEL: Record<api.LegMode, string> = {
  AIR: "Air",
  SEA: "Sea",
  LAND: "Land",
  RAIL: "Rail",
  OTHER: "No Transport",
};

const STATUS_LABEL: Record<api.LegStatus, string> = {
  PLANNED: "Planned",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  BLOCKED: "Blocked",
  CANCELLED: "Cancelled",
};

const STATUS_TONE: Record<api.LegStatus, "mute" | "blue" | "ok" | "bad" | "warn"> = {
  PLANNED: "mute",
  IN_PROGRESS: "blue",
  COMPLETED: "ok",
  BLOCKED: "bad",
  CANCELLED: "warn",
};

type Position = "after" | "before";
type End = { name: string; id: string | null } | null;

const POSITION_OPTIONS: { value: Position; label: string }[] = [
  { value: "after", label: "After the Route" },
  { value: "before", label: "Before the Route" },
];

/** Where the route starts and ends right now, counting movements only. The
 *  add form pre-fills from this, so the next leg joins the route. */
function routeEnds(legs: api.ItineraryLeg[]): { start: End; end: End } {
  const moves = legs.filter(
    (l) => !SINGLE_POINT_LEGS.has(l.leg_type) && l.destination,
  );
  if (!moves.length) return { start: null, end: null };
  const first = moves[0];
  const last = moves[moves.length - 1];
  return {
    start: first.origin
      ? { name: first.origin, id: first.origin_place_id || null }
      : null,
    end: { name: last.destination as string, id: last.destination_place_id || null },
  };
}

const place = (l: api.ItineraryLeg) =>
  SINGLE_POINT_LEGS.has(l.leg_type) || !l.destination
    ? l.origin || "-"
    : `${l.origin || "-"} → ${l.destination}`;

export function ItineraryEditor({
  dossierId,
  closed = false,
}: {
  dossierId: string;
  /** A completed or cancelled file keeps the route it had. */
  closed?: boolean;
}) {
  const data = useResource(() => api.getItinerary(dossierId), [dossierId]);
  const can = useCan("MOD-29");
  const canEdit = can("edit") && !closed;
  const [legs, setLegs] = React.useState<api.ItineraryLeg[]>([]);
  const [adding, setAdding] = React.useState(false);
  const [open, setOpen] = React.useState<string | null>(null);
  const { leave } = React.useContext(TypedContext);

  React.useEffect(() => {
    if (data.data) setLegs(data.data);
  }, [data.data]);

  if (data.loading) return <div className="micro">{tr("Loading itinerary…")}</div>;
  if (data.error) return <ErrorState message={data.error} />;

  const hasRoute = legs.some((l) => l.source === "TEMPLATE");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="font-semibold">{tr("Itinerary")}</h3>
          <InfoHint label={tr("About the itinerary")}>
            {tr(
              "The route comes from the file's places and moves when they change in Details. Add legs before or after it; the Control Tower draws one line per leg.",
            )}
          </InfoHint>
        </div>
        {canEdit && !adding && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              leave(() => {
                setOpen(null);
                setAdding(true);
              })
            }
          >
            {tr("Add Leg")}
          </Button>
        )}
      </div>

      {legs.length === 0 && !adding && (
        <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">
          {tr("No route yet. It is drawn once the file names two different places: fill them in under Details, or add a leg.")}
        </div>
      )}

      {legs.length > 0 && (
        <ol className="divide-y rounded-lg border" aria-label={tr("Legs")}>
          {legs.map((leg, i) => (
            <LegRow
              key={leg.itinerary_leg_id || `base-${i}`}
              index={i}
              leg={leg}
              dossierId={dossierId}
              canEdit={canEdit}
              open={!!leg.itinerary_leg_id && open === leg.itinerary_leg_id}
              onToggle={() =>
                leave(() => {
                  setAdding(false);
                  setOpen((o) =>
                    o === leg.itinerary_leg_id ? null : leg.itinerary_leg_id || null,
                  );
                })
              }
              onSaved={(rows) => setLegs(rows)}
            />
          ))}
        </ol>
      )}

      {adding && (
        <AddLeg
          dossierId={dossierId}
          legs={legs}
          hasRoute={hasRoute}
          onCancel={() => setAdding(false)}
          onAdded={(rows) => {
            setLegs(rows);
            setAdding(false);
          }}
        />
      )}
    </div>
  );
}

function LegRow({
  index,
  leg,
  dossierId,
  canEdit,
  open,
  onToggle,
  onSaved,
}: {
  index: number;
  leg: api.ItineraryLeg;
  dossierId: string;
  canEdit: boolean;
  open: boolean;
  onToggle: () => void;
  onSaved: (rows: api.ItineraryLeg[]) => void;
}) {
  const base = leg.source === "TEMPLATE";
  const editable = !base && canEdit && !!leg.itinerary_leg_id;
  const status = leg.status || "PLANNED";
  const date = leg.actual_departure || leg.planned_departure;
  const summary = `${tr(LEG_LABEL[leg.leg_type])}: ${place(leg)}`;

  return (
    <li className="px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="num w-4 text-micro font-semibold text-muted-foreground">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{place(leg)}</span>
          <span className="micro text-muted-foreground">
            {tr(LEG_LABEL[leg.leg_type])} · {tr(MODE_LABEL[leg.mode])}
            {date ? ` · ${dateFmt(date)}` : ""}
          </span>
        </span>
        {status !== "PLANNED" && (
          <Pill tone={STATUS_TONE[status]}>{tr(STATUS_LABEL[status])}</Pill>
        )}
        {base ? (
          <Pill tone="mute">{tr("From the File")}</Pill>
        ) : (
          editable && (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={open}
              aria-label={`${open ? tr("Close") : tr("Edit")} ${summary}`}
              onClick={onToggle}
            >
              {open ? tr("Close") : tr("Edit")}
            </Button>
          )
        )}
      </div>
      {open && editable && (
        <EditLeg
          dossierId={dossierId}
          leg={leg}
          summary={summary}
          onSaved={onSaved}
        />
      )}
    </li>
  );
}

type LegDraft = api.ItineraryLegPatch & { provider_name?: string | null };
/** A leg as its form holds it: a date is its day. */
const asHeld = (leg: api.ItineraryLeg): LegDraft => {
  const day = (iso?: string | null) => iso?.slice(0, 10) || null;
  return {
    status: leg.status || "PLANNED",
    planned_departure: day(leg.planned_departure),
    planned_arrival: day(leg.planned_arrival),
    actual_departure: day(leg.actual_departure),
    actual_arrival: day(leg.actual_arrival),
    provider_id: leg.provider_id || null,
    provider_name: leg.provider_name || null,
    notes: leg.notes || null,
  };
};

function EditLeg({
  dossierId,
  leg,
  summary,
  onSaved,
}: {
  dossierId: string;
  leg: api.ItineraryLeg;
  summary: string;
  onSaved: (rows: api.ItineraryLeg[]) => void;
}) {
  const toast = useOptionalToast();
  const [confirm, confirmDialog] = useConfirm();
  const [draft, setDraft] = React.useState(() => asHeld(leg));
  const held = asHeld(leg);
  useTyped((Object.keys(held) as (keyof LegDraft)[]).some((k) => (draft[k] || null) !== held[k]));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fields, setFields] = React.useState<Record<string, string[]> | null>(null);
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const [askCarrier, carrierWindow] = useNewCarrier((_key, provider_id, provider_name) => set({ provider_id, provider_name }));
  const id = leg.itinerary_leg_id as string;

  async function run(action: () => Promise<api.ItineraryLeg[]>, done: string) {
    setBusy(true);
    setError(null);
    setFields(null);
    try {
      onSaved(await action());
      toast?.success(tr(done));
    } catch (e) {
      const err = e as { fields?: Record<string, string[]>; details?: Record<string, string[]> };
      setFields(err?.fields ?? err?.details ?? null);
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: tr("Remove this leg?"),
      body: `${summary}. ${tr("The route from the file stays as it is.")}`,
      confirmLabel: tr("Remove Leg"),
      cancelLabel: tr("Keep It"),
      destructive: true,
    });
    if (ok) await run(() => api.removeItineraryLeg(dossierId, id), "Leg removed");
  }

  const fieldError = (k: string) => fields?.[k]?.[0];
  const patch: api.ItineraryLegPatch = {
    status: draft.status,
    planned_departure: draft.planned_departure,
    planned_arrival: draft.planned_arrival,
    actual_departure: draft.actual_departure,
    actual_arrival: draft.actual_arrival,
    provider_id: draft.provider_id,
    notes: draft.notes,
  };

  return (
    <div className="mt-3 space-y-3 border-t pt-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={tr("Status")}>
          <Select
            value={draft.status}
            onChange={(e) => set({ status: e.target.value as api.LegStatus })}
          >
            {api.LEG_STATUSES.map((v) => (
              <option key={v} value={v}>
                {tr(STATUS_LABEL[v])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Carrier")}>
          <CarrierSelect
            kinds={LEG_CARRIERS}
            label={tr("Carrier")}
            value={draft.provider_name || null}
            onSelect={(r) =>
              set({ provider_id: String(r.rate_provider_id), provider_name: String(r.name) })
            }
            onClear={() => set({ provider_id: null, provider_name: null })}
            onCreate={askCarrier && ((term) => askCarrier("provider_id", term, LEG_CARRIERS))}
          />
        </Field>
        <Field label={tr("Notes")} className="lg:col-span-2">
          <Input
            value={draft.notes || ""}
            maxLength={2000}
            onChange={(e) => set({ notes: e.target.value || null })}
          />
        </Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ["planned_departure", "Planned Departure"],
            ["planned_arrival", "Planned Arrival"],
            ["actual_departure", "Actual Departure"],
            ["actual_arrival", "Actual Arrival"],
          ] as const
        ).map(([key, label]) => (
          <Field key={key} label={tr(label)} error={fieldError(key)}>
            <DateField
              value={draft[key] || ""}
              onChange={(iso) => set({ [key]: iso || null })}
            />
          </Field>
        ))}
      </div>
      {error && <ErrorState message={error} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          loading={busy}
          onClick={() => run(() => api.updateItineraryLeg(dossierId, id, patch), "Leg saved")}
        >
          {tr("Save Leg")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={remove}>
          {tr("Remove Leg")}
        </Button>
      </div>
      {confirmDialog}
      {carrierWindow}
    </div>
  );
}

function AddLeg({
  dossierId,
  legs,
  hasRoute,
  onCancel,
  onAdded,
}: {
  dossierId: string;
  legs: api.ItineraryLeg[];
  hasRoute: boolean;
  onCancel: () => void;
  onAdded: (rows: api.ItineraryLeg[]) => void;
}) {
  const toast = useOptionalToast();
  const canCreatePlace = useCanUseModule("MOD-29");
  const ends = React.useMemo(() => routeEnds(legs), [legs]);
  // The end that joins the route is filled in; the operator can change it.
  const joining = (at: Position): { from: End; to: End } =>
    at === "before" ? { from: null, to: ends.start } : { from: ends.end, to: null };
  const [position, setPosition] = React.useState<Position>("after");
  const [from, setFrom] = React.useState<End>(ends.end);
  const [to, setTo] = React.useState<End>(null);
  const [mode, setMode] = React.useState<api.LegMode>("LAND");
  const [date, setDate] = React.useState<string | null>(null);
  // The end the truck goes to: where the goods are collected, or delivered.
  const doorAt = position === "before" ? from : to;
  const doors = useDoorContacts({ dossierId });
  // Theirs is what differs from what was filled in for them.
  const given = joining(position);
  useTyped(from?.name !== given.from?.name || to?.name !== given.to?.name || mode !== "LAND" || !!date);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fields, setFields] = React.useState<Record<string, string[]> | null>(null);

  function switchTo(next: Position) {
    setPosition(next);
    setFields(null);
    setFrom(joining(next).from);
    setTo(joining(next).to);
  }

  async function add() {
    const missing: Record<string, string[]> = {};
    if (!from) missing.origin = [tr("Pick where this leg starts.")];
    if (!to) missing.destination = [tr("Pick where this leg ends.")];
    if (!from || !to) {
      setFields(missing);
      return;
    }
    setBusy(true);
    setError(null);
    setFields(null);
    try {
      const rows = await api.addItineraryLeg(dossierId, {
        position,
        origin: from.name,
        origin_place_id: from.id,
        destination: to.name,
        destination_place_id: to.id,
        mode,
        planned_departure: date,
      });
      await doors
        .save(dossierId, [doorAt?.name])
        .catch(() => toast?.error(tr("The driver's details were not saved. Open the file and add them again.")));
      onAdded(rows);
      toast?.success(tr("Leg added"));
    } catch (e) {
      const err = e as { fields?: Record<string, string[]>; details?: Record<string, string[]> };
      setFields(err?.fields ?? err?.details ?? null);
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (k: string) => fields?.[k]?.[0];

  return (
    <section
      aria-label={tr("New Leg")}
      className={cn("space-y-3 rounded-lg border p-3", fields && "border-destructive/50")}
    >
      {hasRoute && (
        <Segmented
          label={tr("Where the leg goes")}
          value={position}
          options={POSITION_OPTIONS.map((o) => ({ ...o, label: tr(o.label) }))}
          onChange={switchTo}
        />
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label={tr("From")} error={fieldError("origin")}>
          {position === "before" ? (
            <DoorPicker
              key="from-before"
              value={from?.name || null}
              label={tr("From")}
              dossierId={dossierId}
              onSelect={({ name, point }) => setFrom({ name, id: point?.geo_place_id ?? null })}
            />
          ) : (
            <PlacePicker
              key="from-after"
              value={from?.name || null}
              label={tr("From")}
              canCreate={canCreatePlace}
              onSelect={({ name, place }) => setFrom({ name, id: place.geo_place_id })}
            />
          )}
        </Field>
        <Field label={tr("To")} error={fieldError("destination")}>
          {position === "after" ? (
            <DoorPicker
              key="to-after"
              value={to?.name || null}
              label={tr("To")}
              dossierId={dossierId}
              onSelect={({ name, point }) => setTo({ name, id: point?.geo_place_id ?? null })}
            />
          ) : (
            <PlacePicker
              key="to-before"
              value={to?.name || null}
              label={tr("To")}
              canCreate={canCreatePlace}
              onSelect={({ name, place }) => setTo({ name, id: place.geo_place_id })}
            />
          )}
        </Field>
        <Field label={tr("Mode")}>
          <Select value={mode} onChange={(e) => setMode(e.target.value as api.LegMode)}>
            {api.LEG_MODES.filter((m) => m !== "OTHER").map((v) => (
              <option key={v} value={v}>
                {tr(MODE_LABEL[v])}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={tr("Planned Departure")} error={fieldError("planned_departure")}>
          <DateField
            value={date || ""}
            onChange={(iso) => setDate(iso || null)}
          />
        </Field>
      </div>
      {doorAt?.name ? <DoorContactFields name={doorAt.name} contacts={doors} disabled={busy} /> : null}
      {error && <ErrorState message={error} />}
      <div className="flex items-center gap-2">
        <Button size="sm" loading={busy} onClick={add}>
          {tr("Add Leg")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {tr("Cancel")}
        </Button>
      </div>
    </section>
  );
}
