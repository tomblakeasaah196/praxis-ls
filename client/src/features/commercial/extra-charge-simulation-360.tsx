/**
 * One extra-charge simulation, on its own page (APP-51): a new one
 * (`/sales/extra-charge-simulation/new`) or a saved one (`/:simulationId`). The
 * question is on the left and the answer on the right, on a phone one under the
 * other.
 *
 * THE ANSWER FOLLOWS THE FORM. There is no Calculate button: as soon as the port,
 * the unloading date and one container are there, the server is asked, and asked
 * again on each change. A saved simulation opens on what it said that day and is
 * counted again, with the rates of now, only once something in it is changed.
 *
 * It is a page on a phone too, and not a sheet: it is a form, and a sheet swiped
 * away would take with it what was typed.
 */
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { extraCharge } from "@shared";
import { useTrailTitle } from "@/app/layout/nav-trail-context";
import { PageContainer } from "@/components/layout/page-container";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { RecordDetails } from "@/components/record-details";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { SkeletonTable } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { WorksheetActions, WorksheetHeader } from "@/components/worksheet";
import { cn } from "@/lib/cn";
import { groupTypes, searchWords, typeLabel } from "@/lib/container-types";
import {
  NOTHING_TRIED, aboutFreeDays, boxProblem, createSimulation, daysIn, extraChargeRates, fileExtraCharges, getSimulation, numberIn, previewExtraCharges, triesOf, triesWrong, updateSimulation, usualDays,
  type Question, type Rates, type SavedSimulation, type TryDraft,
} from "@/lib/extra-charges";
import { dateFmt, money } from "@/lib/format";
import { localName, tn, tr, tv } from "@/lib/i18n";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import { TENANT_KEY } from "@/lib/query-client";
import { useListAsLeft } from "@/lib/record-360";
import { useCan } from "@/lib/route-access";
import { useDebounced } from "@/lib/use-debounced";
import { useLeaveGuard } from "@/lib/use-leave-guard";
import { BACK } from "@/lib/page-place";
import { errMsg, useRefresh, useResource } from "@/lib/use-resource";
import { ExtraChargeEstimate } from "./extra-charge-estimate";
import { UseTheCharges } from "./extra-charge-papers";
import { SIMULATIONS_PATH, simulationName } from "./extra-charge-words";

type Row = { id: number; type: string; qty: string };
type Draft = {
  dossier_id: string;
  rate_provider_id: string;
  port_place_id: string;
  zone: string;
  arrived_on: string;
  rows: Row[];
  freePort: string;
  freeEmpty: string;
  tries: TryDraft;
};

const text = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
const blankRow = (id: number): Row => ({ id, type: "", qty: "1" });
type PortChoice = { id: string; name: string; country: string };
const portsOf = (rates: Rates | null): PortChoice[] => (rates?.ports ?? []).map((p) => ({ id: p.port_place_id, name: p.name, country: p.country }));
const zonesOf = (rates: Rates | null, ports: PortChoice[], portId: string) => {
  const country = ports.find((p) => p.id === portId)?.country;
  return (rates?.zones ?? []).filter((z) => z.port_country === country);
};

function draftOf(rates: Rates | null, saved: SavedSimulation | null): Draft {
  const asked = saved?.asked ?? null;
  if (asked) {
    return {
      dossier_id: asked.dossier_id ?? "",
      rate_provider_id: asked.rate_provider_id ?? "",
      port_place_id: asked.port_place_id,
      zone: asked.zone ?? "",
      arrived_on: asked.arrived_on,
      rows: asked.containers.map((c, i) => ({ id: i, type: c.container_type_ref_id, qty: String(c.qty) })),
      freePort: text(asked.free_port_days),
      freeEmpty: text(asked.free_empty_days),
      tries: { leave_on: asked.leave_on ?? "", return_days: text(asked.return_days), discount_percent: text(asked.discount_percent) },
    };
  }
  // The port whose rates are its own first: that is where a company works.
  const port = rates?.ports.find((p) => p.status === "OWN") ?? rates?.ports[0];
  const portId = port?.port_place_id ?? "";
  return {
    dossier_id: saved?.dossier_id ?? "", rate_provider_id: "", port_place_id: portId, zone: zonesOf(rates, portsOf(rates), portId)[0]?.zone_code ?? "",
    arrived_on: "", rows: [blankRow(0)], freePort: "", freeEmpty: "", tries: NOTHING_TRIED,
  };
}

/** The question as the server takes it. The shared rule says whether it is whole. */
const questionOf = (d: Draft) =>
  extraCharge.compute.safeParse({
    dossier_id: d.dossier_id || null,
    rate_provider_id: d.rate_provider_id || null,
    port_place_id: d.port_place_id,
    zone: d.zone || null,
    arrived_on: d.arrived_on,
    containers: d.rows.filter((r) => r.type).map((r) => ({ container_type_ref_id: r.type, qty: numberIn(r.qty) ?? 0 })),
    free_port_days: daysIn(d.freePort),
    free_empty_days: daysIn(d.freeEmpty),
    ...triesOf(d.tries),
  });

/** A box says something that is no number of days or no percentage. */
const wrongIn = (d: Draft) => Boolean(boxProblem(d.freePort, "days") || boxProblem(d.freeEmpty, "days")) || triesWrong(d.tries);

function Simulation({ rates, ratesError, opened }: { rates: Rates | null; ratesError: string | null; /** Null for a new one. */ opened: SavedSimulation | null }) {
  const can = useCan("MOD-28");
  const canCreate = can("create");
  const canEdit = can("edit");
  const navigate = useNavigate();
  const refresh = useRefresh();
  const [saved, setSaved] = React.useState(opened);
  useTrailTitle(saved ? simulationName(saved) : tr("New Simulation"));
  const toast = useToast();
  const types = useResource<DictRef[]>(() => listDictRefs("CONTAINER_TYPE"), []);
  const [draft, setDraft] = React.useState<Draft>(() => draftOf(rates, saved));
  /** The port of the file, when no rates are listed for it yet. */
  const [filePort, setFilePort] = React.useState<PortChoice | null>(null);
  const [taking, setTaking] = React.useState(false);
  /** The last file asked about: an answer about the one before it is dropped. */
  const lastFile = React.useRef("");
  /** Until something is changed, a saved simulation says what it said that day. */
  const [touched, setTouched] = React.useState(!saved?.result);
  const [changed, setChanged] = React.useState(false);
  const [saving, setSaving] = React.useState<"new" | "same" | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [confirm, confirmUi] = useConfirm();
  const nextId = React.useRef(1000);

  const change = (part: Partial<Draft>) => {
    setTouched(true);
    setChanged(true);
    setDraft((d) => ({ ...d, ...part }));
  };
  const setRow = (id: number, part: Partial<Row>) => change({ rows: draft.rows.map((r) => (r.id === id ? { ...r, ...part } : r)) });

  const asked = questionOf(draft);
  const wrong = wrongIn(draft);
  const key = asked.success ? JSON.stringify(asked.data) : null;
  const settled = useDebounced(key, 300);
  const preview = useQuery({
    queryKey: [TENANT_KEY, "extra-charge-preview", settled],
    queryFn: () => previewExtraCharges(JSON.parse(settled as string) as Question),
    // Only the question as it now stands: nothing is asked while somebody types.
    enabled: touched && key !== null && settled === key && !wrong,
    placeholderData: keepPreviousData,
    // The rates may have changed since the same question was asked.
    staleTime: 0,
  });
  // The figures before stay while the next ones are on their way: taking them
  // off would take the box being typed in with them.
  const result = touched && !key ? null : (touched ? preview.data : null) ?? saved?.result ?? null;
  const busy = taking || (touched && key !== null && (key !== settled || preview.isFetching));
  const failed = touched && key && preview.error ? errMsg(preview.error) : null;
  const standard = result?.free_time.standard;

  const listed = portsOf(rates);
  const ports = filePort && !listed.some((p) => p.id === filePort.id) ? [...listed, filePort] : listed;
  const zones = zonesOf(rates, ports, draft.port_place_id);
  const options = groupTypes((types.data ?? []).filter((t) => t.is_active !== false)).flatMap(([group, list]) =>
    list.map((t) => ({ value: t.ref_id, label: typeLabel(t), keywords: searchWords(t), group })),
  );

  /** Everything the file knows, in the form. What it does not know is left as it was. */
  async function takeFile(id: string) {
    lastFile.current = id;
    change({ dossier_id: id });
    if (!id) return setTaking(false);
    setTaking(true);
    setProblem(null);
    try {
      const { file, result: known } = await fileExtraCharges(id);
      if (lastFile.current !== id) return;
      if (file.port_place_id && file.port_country) setFilePort({ id: file.port_place_id, name: file.port_name ?? "", country: file.port_country });
      const qty = new Map<string, number>();
      for (const c of file.containers) qty.set(c.container_type_ref_id, (qty.get(c.container_type_ref_id) ?? 0) + c.qty);
      setDraft((d) => ({
        ...d,
        rate_provider_id: file.rate_provider_id ?? d.rate_provider_id,
        port_place_id: file.port_place_id ?? d.port_place_id,
        zone: known?.zone ?? d.zone,
        arrived_on: file.arrived_on ?? d.arrived_on,
        rows: qty.size ? [...qty].map(([type, n]) => ({ id: (nextId.current += 1), type, qty: String(n) })) : d.rows,
        freePort: text(file.free_port_days),
        freeEmpty: text(file.free_empty_days),
      }));
    } catch (e) {
      if (lastFile.current === id) setProblem(errMsg(e));
    } finally {
      if (lastFile.current === id) setTaking(false);
    }
  }

  /** What is on the page is what is saved: nothing is left to save or to lose. */
  const settle = (row: SavedSimulation) => {
    setSaved(row);
    setTouched(false);
    setChanged(false);
    refresh();
  };
  const openSaved = (row: SavedSimulation) => navigate(`${SIMULATIONS_PATH}/${row.extra_charge_simulation_id}`, { replace: !saved });

  async function save(as: "new" | "same") {
    if (!asked.success) return;
    setSaving(as);
    setProblem(null);
    try {
      const row = as === "same" && saved ? await updateSimulation(saved.extra_charge_simulation_id, asked.data) : await createSimulation(asked.data);
      toast.success(tr("Simulation saved."));
      if (as === "same") settle(row);
      else {
        refresh();
        openSaved(row);
      }
    } catch (e) {
      setProblem(errMsg(e));
    } finally {
      setSaving(null);
    }
  }

  /** The simulation the PDF is made from: this one as saved, or saved now if it was not. */
  async function savedId(): Promise<string | null> {
    if (saved?.result && !touched) return saved.extra_charge_simulation_id;
    if (!asked.success) return null;
    const same = Boolean(saved?.result && canEdit);
    const ok = await confirm({
      title: tr("Save this simulation first?"),
      body: same ? tr("The PDF is made from the saved simulation. Your changes are saved on this one.") : tr("The PDF is made from the saved simulation."),
      confirmLabel: tr("Save and Continue"),
      cancelLabel: tr("Go Back"),
    });
    if (!ok) return null;
    setProblem(null);
    try {
      const row = same && saved ? await updateSimulation(saved.extra_charge_simulation_id, asked.data) : await createSimulation(asked.data);
      if (same) settle(row);
      else refresh();
      return row.extra_charge_simulation_id;
    } catch (e) {
      setProblem(errMsg(e));
      return null;
    }
  }
  const ready = touched && asked.success && Boolean(result) && !busy && !failed && !wrong;
  const whole = Boolean(saved?.result);
  const guard = useLeaveGuard(Boolean(saved) && changed && (canEdit || canCreate), tr("What you changed in this simulation is not saved yet. Leaving drops it."));

  // One from before this calculation is kept as it is: its changes are a new one.
  const same = whole && canEdit && touched && { label: tr("Save Changes"), onSelect: () => void save("same"), loading: saving === "same" };
  const asNew = canCreate && touched && { label: saved ? tr("Save as New") : tr("Save Simulation"), onSelect: () => void save("new"), loading: saving === "new" };
  // View prints what is saved; changed by somebody who may only make a new one, the button under the answer saves that one first.
  const view = saved && whole && (!touched || canEdit) ? saved.extra_charge_simulation_id : null;

  return (
    <div className="space-y-5">
      {guard}
      {confirmUi}
      <WorksheetHeader
        title={saved ? simulationName(saved) : tr("New Simulation")}
        meta={saved ? [tv("Saved on {{date}}", { date: dateFmt(saved.created_at) })] : []}
        actions={
          <WorksheetActions
            menuLabel={tr("Simulation actions")}
            paper={view && { docType: "EXTRA_CHARGE_SIMULATION", id: view, title: tr("Extra Charges Estimate"), beforeOpen: async () => (await savedId()) !== null }}
            next={same || asNew}
            more={[same && asNew]}
            busy={saving !== null || (touched && !ready)}
            onChanged={refresh}
          />
        }
      />
      <div className="grid gap-5 lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start">
        <Panel title={tr("The Shipment")} bodyClassName="space-y-4">
          <OperationsFilePicker
            value={draft.dossier_id}
            onSelect={(f) => void takeFile(f.dossier_id)}
            onClear={() => void takeFile("")}
            about={tr("Optional. Fills in what the file already knows.")}
          />
          <Field label={tr("Shipping Line")}>
            <Select
              value={draft.rate_provider_id}
              onValueChange={(v) => change({ rate_provider_id: v })}
              placeholder={tr("Choose a shipping line")}
              options={[...new Map((rates?.lines ?? []).map((l) => [l.rate_provider_id, l.name]))].map(([value, label]) => ({ value, label }))}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={tr("Port")} required>
              <Select
                value={draft.port_place_id}
                onValueChange={(v) => {
                  const next = zonesOf(rates, ports, v);
                  change({ port_place_id: v, zone: next.some((z) => z.zone_code === draft.zone) ? draft.zone : next[0]?.zone_code ?? "" });
                }}
                options={ports.map((p) => ({ value: p.id, label: p.name }))}
              />
            </Field>
            <Field label={tr("Unloaded On")} required>
              <DateField value={draft.arrived_on} onChange={(v) => change({ arrived_on: v })} />
            </Field>
          </div>
          {zones.length > 0 && (
            <Field label={tr("Destination")} about={tr("The free days and the storage price follow it.")} aboutLabel={tr("About the destination")}>
              <Select value={draft.zone} onValueChange={(v) => change({ zone: v })} options={zones.map((z) => ({ value: z.zone_code, label: localName(z.name, z.name_fr) }))} />
            </Field>
          )}

          <div className="space-y-2">
            <p className="text-sm font-medium">{tr("Containers")}</p>
            {types.error && <ErrorState message={types.error} />}
            {draft.rows.map((r, i) => (
              <div key={r.id} className="flex items-center gap-2">
                <Input
                  className="num w-16 shrink-0 text-right"
                  inputMode="numeric"
                  aria-label={tv("Quantity, line {{n}}", { n: i + 1 })}
                  value={r.qty}
                  onChange={(e) => setRow(r.id, { qty: e.target.value })}
                />
                <div className="min-w-0 flex-1">
                  <Select
                    aria-label={tv("Container type, line {{n}}", { n: i + 1 })}
                    value={r.type}
                    onValueChange={(v) => setRow(r.id, { type: v })}
                    placeholder={tr("Container Type")}
                    options={options}
                  />
                </div>
                {/* @access:open a line of the question being asked: nothing is saved until Save, which asks. */}
                {draft.rows.length > 1 && (
                  <Button variant="ghost" size="sm" aria-label={tv("Remove line {{n}}", { n: i + 1 })} onClick={() => change({ rows: draft.rows.filter((x) => x.id !== r.id) })}>
                    {tr("Remove")}
                  </Button>
                )}
              </div>
            ))}
            {/* @access:open as above */}
            <Button variant="outline" size="sm" onClick={() => change({ rows: [...draft.rows, blankRow((nextId.current += 1))] })}>{tr("Add a Container")}</Button>
          </div>

          <div className={cn("grid grid-cols-2 gap-3", wrong ? "items-start" : "items-end")}>
            <Field label={tr("Free Time in Port (Days)")} about={aboutFreeDays(standard)} aboutLabel={tr("About the free days")} error={boxProblem(draft.freePort, "days")}>
              <Input inputMode="numeric" className="num" value={draft.freePort} placeholder={usualDays(standard, "port")} onChange={(e) => change({ freePort: e.target.value })} />
            </Field>
            <Field label={tr("Free Time for the Empty (Days)")} error={boxProblem(draft.freeEmpty, "days")}>
              <Input inputMode="numeric" className="num" value={draft.freeEmpty} placeholder={usualDays(standard, "empty")} onChange={(e) => change({ freeEmpty: e.target.value })} />
            </Field>
          </div>
        </Panel>

        <div className="min-w-0 space-y-3">
          {(problem || failed || ratesError) && <ErrorState message={(problem || failed || ratesError) as string} />}
          {saved && !touched && result && (
            <Callout tone="info">{tv("As saved on {{date}}. Change anything and it is counted again with the rates of today.", { date: dateFmt(saved.created_at) })}</Callout>
          )}
          {saved && !saved.result && (
            <Callout tone="info">{tv("Saved before the present calculation, for {{total}} before VAT. It stays as it is: what you change here is saved as a new one.", { total: money(saved.total_ht, saved.currency) })}</Callout>
          )}
          {result && !failed ? (
            <>
              <ExtraChargeEstimate result={result} tries={draft.tries} onTries={(tries) => change({ tries })} busy={busy || wrong} />
              {(touched ? asked.success : saved?.asked) && (
                <UseTheCharges
                  of={{ question: (touched && asked.success ? asked.data : saved?.asked) as Question }}
                  pdf={!view && canCreate ? { docType: "EXTRA_CHARGE_SIMULATION", id: savedId } : null}
                  ready={async () => true}
                  disabled={busy || wrong || saving !== null}
                  onSaved={refresh}
                />
              )}
              <p className="text-micro text-muted-foreground">
                {tn(result.box_count, "For {{n}} container. An estimate: nothing is posted to the accounts.", "For {{n}} containers. An estimate: nothing is posted to the accounts.")}
              </p>
            </>
          ) : (
            !failed && !ratesError && (
              <EmptyState
                title={busy ? tr("Counting…") : tr("Fill in the unloading date and the containers")}
                hint={busy ? undefined : tr("The charges appear here as you type.")}
              />
            )
          )}
          {/* Of the one that was saved: what is typed over it is another. */}
          {saved && !touched && <RecordDetails kind="extra_charge_simulation" id={saved.extra_charge_simulation_id} readWith={saved} />}
        </div>
      </div>
    </div>
  );
}

/** `/new` and `/:simulationId`. The rates are read first: a new one starts on the port the company works in. */
export function ExtraChargeSimulationPage() {
  const { simulationId } = useParams();
  const list = useListAsLeft(SIMULATIONS_PATH);
  const rates = useResource(() => extraChargeRates(), []);
  const saved = useResource(() => (simulationId ? getSimulation(simulationId) : Promise.resolve(null)), [simulationId]);
  const loading = (!rates.data && !rates.error) || (Boolean(simulationId) && !saved.data && !saved.error);
  return (
    <PageContainer className="space-y-4">
      <div className="micro">
        <Link to={list} state={BACK} className="text-muted-foreground hover:text-foreground">
          ← {tr("Extra-charge Simulation")}
        </Link>
      </div>
      {saved.error ? (
        <ErrorState message={saved.error} />
      ) : loading ? (
        <SkeletonTable rows={5} cols={4} />
      ) : (
        <Simulation key={simulationId ?? "new"} rates={rates.data} ratesError={rates.error} opened={saved.data ?? null} />
      )}
    </PageContainer>
  );
}
