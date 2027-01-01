/**
 * Sales & CRM: the extra-charge simulator (MOD-28).
 *
 * Two tabs. SIMULATIONS lists what was worked out and saved; one window makes a
 * new one, or opens a saved one. RATES is what everything is counted from, red
 * until a port or a shipping line has its own.
 *
 * THE ANSWER FOLLOWS THE FORM. There is no Calculate button: as soon as the port,
 * the unloading date and one container are there, the server is asked, and asked
 * again on each change. A saved simulation opens on what it said that day and is
 * counted again, with the rates of now, only once something in it is changed.
 */
import * as React from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { extraCharge } from "@shared";
import { DataList, PageHeader, type Column } from "@/components/data-list";
import { PageContainer } from "@/components/layout/page-container";
import { OperationsFilePicker } from "@/components/operations/file-picker";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { DateField } from "@/components/ui/date-field";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/modal";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Select } from "@/components/ui/select";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { RecordDetails } from "@/components/record-details";
import { groupTypes, searchWords, typeLabel } from "@/lib/container-types";
import {
  NOTHING_TRIED, aboutFreeDays, boxProblem, createSimulation, daysIn, extraChargeRates, fileExtraCharges, numberIn, previewExtraCharges, triesOf, triesWrong, updateSimulation, usualDays,
  type Question, type Rates, type SavedSimulation, type TryDraft,
} from "@/lib/extra-charges";
import { cn } from "@/lib/cn";
import { dateFmt, money, num } from "@/lib/format";
import { localName, tn, tr, trc, tv } from "@/lib/i18n";
import { listDictRefs, type DictRef } from "@/lib/masterdata-api";
import { TENANT_KEY } from "@/lib/query-client";
import { useCan } from "@/lib/route-access";
import { useDebounced } from "@/lib/use-debounced";
import { errMsg, useRefresh, useResource } from "@/lib/use-resource";
import { useRegister } from "@/lib/use-register";
import { useUrlTab } from "@/lib/use-url-tab";
import { EstimateFlag, ExtraChargeEstimate } from "./extra-charge-estimate";
import { UseTheCharges } from "./extra-charge-papers";
import { ExtraChargeRates } from "./extra-charge-rates";

const EXTRA_CHARGE_TABS = ["simulations", "rates"] as const;

type SimRow = SavedSimulation & Record<string, unknown>;

export function ExtraChargeSimulationsPage() {
  const [tab, setTab] = useUrlTab(EXTRA_CHARGE_TABS, "simulations");
  const refresh = useRefresh();
  const saved = useRegister<SimRow>("/extra-charge-simulations", {}, { opensBy: "-created_at" });
  const rates = useResource(() => extraChargeRates(), []);
  const can = useCan("MOD-28");
  /** "new", or the saved one being looked at. */
  const [open, setOpen] = React.useState<"new" | SavedSimulation | null>(null);

  const columns: Column<SimRow>[] = [
    {
      key: "line",
      label: tr("Shipping Line"),
      render: (r) => (
        <span className="font-medium">
          {[r.shipping_line || tr("Any shipping line"), r.dossier_ref].filter(Boolean).join(" · ")}
        </span>
      ),
    },
    {
      key: "containers",
      label: tr("Containers"),
      className: "text-right",
      render: (r) => <span className="num">{r.result ? num(r.result.box_count) : ""}</span>,
    },
    { key: "leave", label: tr("Leave the Port On"), sort: "gate_out", className: "hidden md:table-cell", render: (r) => <span className="num">{dateFmt(r.gate_out)}</span> },
    { key: "saved", label: tr("Saved On"), sort: "created_at", className: "hidden lg:table-cell", render: (r) => <span className="num">{dateFmt(r.created_at)}</span> },
    {
      key: "total",
      label: tr("Total Before VAT"),
      className: "text-right",
      render: (r) => <span className="num font-semibold">{money(r.total_ht, r.currency)}</span>,
    },
    { key: "flag", label: "", render: (r) => (r.result?.is_estimate ? <EstimateFlag /> : null) },
  ];

  return (
    <PageContainer>
      <PageHeader
        eyebrow={<HubCrumb area="Sales & CRM" to="/sales" />}
        title={tr("Extra-charge Simulation")}
        description={tr("What a sea import costs when its containers stay too long at the port or come back late.")}
        action={
          // @access:open opens the calculator, which answers with `view` alone. Saving is the write, and it asks inside.
          <Button onClick={() => setOpen("new")}>{tr("New Simulation")}</Button>
        }
      />
      <HubTabs />
      <SectionTabs
        className="mt-4"
        label={tr("Extra-charge Simulation")}
        value={tab}
        onChange={setTab}
        tabs={EXTRA_CHARGE_TABS.map((t) => ({ value: t, label: t === "rates" ? trc("Rates", "price") : tr("Simulations") }))}
      />
      <div className="mt-4">
        {tab === "rates" ? (
          <ExtraChargeRates rates={rates.data} error={rates.error} onSaved={rates.reload} />
        ) : (
          <DataList
            {...saved.table}
            columns={columns}
            rowKey={(r) => r.extra_charge_simulation_id}
            onRowClick={(r) => setOpen(r)}
            empty={{
              title: tr("No simulations saved yet"),
              hint: tr("The port, the unloading date and the containers are all it needs."),
              action: <Button onClick={() => setOpen("new")}>{tr("New Simulation")}</Button>, // @access:open as above
            }}
          />
        )}
      </div>
      {open && (rates.data || rates.error) && (
        <SimulationWindow
          rates={rates.data}
          ratesError={rates.error}
          saved={open === "new" ? null : open}
          canCreate={can("create")}
          canEdit={can("edit")}
          onClose={() => setOpen(null)}
          onSaved={refresh}
        />
      )}
    </PageContainer>
  );
}

/* ── One simulation ───────────────────────────────────────────────────────── */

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

function SimulationWindow({
  rates,
  ratesError,
  saved,
  canCreate,
  canEdit,
  onClose,
  onSaved,
}: {
  rates: Rates | null;
  ratesError: string | null;
  saved: SavedSimulation | null;
  canCreate: boolean;
  canEdit: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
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
  const [saving, setSaving] = React.useState<"new" | "same" | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [confirm, confirmUi] = useConfirm();
  const nextId = React.useRef(1000);

  const change = (part: Partial<Draft>) => {
    setTouched(true);
    setDraft((d) => ({ ...d, ...part }));
  };
  const setRow = (id: number, part: Partial<Row>) => change({ rows: draft.rows.map((r) => (r.id === id ? { ...r, ...part } : r)) });

  const asked = questionOf(draft);
  const wrong = wrongIn(draft);
  const key = asked.success ? JSON.stringify(asked.data) : null;
  /** What "Save and Continue" kept: the window stays open with nothing left to save. */
  const [kept, setKept] = React.useState<string | null>(null);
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

  async function save(as: "new" | "same") {
    if (!asked.success) return;
    setSaving(as);
    setProblem(null);
    try {
      if (as === "same" && saved) await updateSimulation(saved.extra_charge_simulation_id, asked.data);
      else await createSimulation(asked.data);
      onSaved();
      toast.success(tr("Simulation saved."));
      onClose();
    } catch (e) {
      setProblem(errMsg(e));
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
      onSaved();
      setKept(JSON.stringify(asked.data));
      return row.extra_charge_simulation_id;
    } catch (e) {
      setProblem(errMsg(e));
      return null;
    }
  }
  const ready = touched && asked.success && Boolean(result) && !busy && !failed && !wrong;

  return (
    <Dialog
      open
      onClose={onClose}
      dirty={kept !== null && kept === key ? false : undefined}
      size="wide"
      title={saved ? tr("Saved Simulation") : tr("New Simulation")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={saving !== null}>{tr("Close")}</Button>
          {canCreate && (
            <Button variant={saved?.result && canEdit ? "outline" : undefined} onClick={() => save("new")} loading={saving === "new"} disabled={!ready || saving !== null}>
              {saved ? tr("Save as New") : tr("Save Simulation")}
            </Button>
          )}
          {/* One from before this calculation is kept as it is: its changes are a new one. */}
          {saved?.result && canEdit && (
            <Button onClick={() => save("same")} loading={saving === "same"} disabled={!ready || saving !== null}>{tr("Save Changes")}</Button>
          )}
        </>
      }
    >
      {confirmUi}
      <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="space-y-4">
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
        </div>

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
                  pdf={(saved?.result && (!touched || canEdit)) || canCreate ? { docType: "EXTRA_CHARGE_SIMULATION", id: savedId } : null}
                  ready={async () => true}
                  disabled={busy || wrong || saving !== null}
                  onSaved={onSaved}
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
    </Dialog>
  );
}
