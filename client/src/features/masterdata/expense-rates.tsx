/**
 * Master data — the Expense Rates 360 (MOD-10).
 *
 * Same master → detail 360 shape as the Financial Dictionary (item-centric):
 * a searchable list rail on the left, a rate dossier on the right. What goes
 * in the dossier is the actual product decision this screen exists for —
 * disbursement items do not have ONE standard rate, they have one rate PER
 * shipping line / airline (Container Maintenance is priced differently by
 * Maersk, MSC, CMA CGM…) or, for a handful of items, one rate per AUTHORITY
 * regardless of carrier (PAD/PAK port fees apply no matter who shipped the
 * box). So the dossier is a grid: rows are carriers (or authorities), columns
 * are container types, and a cell is a rate — plus a "Default rate" tab for
 * the item's plain fallback, used when no carrier-specific row is set.
 *
 * RATES ARE SUPERSEDED, NEVER EDITED — same discipline the Financial
 * Dictionary's own "Cost & evolution" tab documents and reads. Setting a cell
 * calls the SAME `POST /financial-dictionary/:id/rates/supersede` endpoint
 * that tab's history is built from, so this screen and that one are two views
 * over one history, not two competing sources of truth.
 *
 * SCOPE, NOT A NEW CONCEPT. A rate row is scoped by two nullable FKs:
 * `rate_provider_id` (NULL = the item's default, no carrier) and
 * `container_type_ref_id` (NULL = no equipment dimension — an authority fee
 * per BL, an air rate priced by weight). The resolver used by costing
 * (`expense_rate.rules.pickRate`) cascades: an exact carrier+type match wins,
 * then the carrier's general rate, then the default — never a rate that names
 * a DIFFERENT carrier than the one asked for.
 *
 * CARRIERS/AUTHORITIES ARE THEIR OWN CONFIG (`rate_provider`, MOD-10), not
 * hard-coded — a manager adds "Turkish Cargo" from the gear panel or inline
 * from a carrier tab without waiting on a release, same shape as
 * dictionary_ref elsewhere in the product.
 */
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { tr } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { Button } from "@/components/ui/button";
import { PageSettingsButton } from "@/components/page-settings-button";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, dateFmt } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { vatBasisLine } from "@/lib/vat-basis";
import { shell } from "./shared";
import { SetRateModal, ApplyToCarriersModal } from "./rate-modals";
import { useCan, useCanOpenRoute } from "@/lib/route-access";

const DIR_TONE: Record<string, React.ComponentProps<typeof Pill>["tone"]> = {
  REVENUE: "ok",
  EXPENSE: "warn",
  DISBURSEMENT: "blue",
  ASSET: "orange",
};
const dirLabel = (d?: string) => (d ? d[0] + d.slice(1).toLowerCase() : "—");
const DIR_FILTER = [
  { value: "", label: "All" },
  { value: "DISBURSEMENT", label: "Disbursement" },
  { value: "EXPENSE", label: "Expense" },
  { value: "REVENUE", label: "Revenue" },
  { value: "ASSET", label: "Asset" },
];

const seriesKey = (providerId: string | null, containerTypeId: string | null) =>
  `${providerId || ""}|${containerTypeId || ""}`;

/* ══════════════════ Carrier / authority quick-add + settings ══════════════ */

// Land and barge joined at 0666 — a subcontracted haul is priced off a rate
// card like any other leg, and until the kinds existed the haulier on an
// inland file was a name typed into details_json.
const PROVIDER_KIND_TABS: { kind: api.RateProviderKind; label: string }[] = [
  { kind: "SHIPPING_LINE", label: "Sea carriers" },
  { kind: "AIRLINE", label: "Air carriers" },
  { kind: "TRUCKING", label: "Hauliers" },
  { kind: "RAIL", label: "Rail" },
  { kind: "BARGE", label: "Barge" },
  { kind: "COURIER", label: "Couriers" },
  { kind: "PORT_AUTHORITY", label: "Port authorities" },
  { kind: "CUSTOMS_AUTHORITY", label: "Customs authorities" },
  { kind: "OTHER", label: "Other" },
];

function ProviderManager({ kind }: { kind: api.RateProviderKind }) {
  const toast = useToast();
  // POST /rate-providers is `create`, PATCH /rate-providers/:id is `edit`,
  // both on MOD-10: a View-only role reads the list and changes none of it.
  const can = useCan("MOD-10");
  const list = useResource(() => api.listRateProviders({ kind }), [kind]);
  const [adding, setAdding] = React.useState(false);
  const [form, setForm] = React.useState({
    code: "",
    name: "",
    carrier_code: "",
  });
  const [busy, setBusy] = React.useState(false);

  async function submit() {
    if (!form.code || !form.name) {
      toast.error("Code and name are required");
      return;
    }
    setBusy(true);
    try {
      await api.createRateProvider({
        kind,
        code: form.code,
        name: form.name,
        carrier_code: form.carrier_code || undefined,
      });
      toast.success("Added");
      setForm({ code: "", name: "", carrier_code: "" });
      setAdding(false);
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(r: api.RateProvider) {
    try {
      await api.updateRateProvider(r.rate_provider_id, {
        is_active: !(r.is_active ?? true),
      });
      list.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="micro">
          Seeded rows are marked <em>{tr("System")}</em> but stay editable. Add as many
          as you carry.
        </p>
        {can("create") && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAdding((a) => !a)}
          >
            + Add new
          </Button>
        )}
      </div>
      {adding && can("create") && (
        <div className="rounded-lg border bg-card p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              placeholder={tr("CODE")}
              value={form.code}
              onChange={(e) =>
                setForm((s) => ({ ...s, code: e.target.value.toUpperCase() }))
              }
            />
            <Input
              placeholder={tr("Name")}
              value={form.name}
              onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))}
            />
            <Input
              placeholder="SCAC / IATA (optional)"
              value={form.carrier_code}
              onChange={(e) =>
                setForm((s) => ({ ...s, carrier_code: e.target.value }))
              }
            />
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setAdding(false);
                setForm({ code: "", name: "", carrier_code: "" });
              }}
            >
              Cancel
            </Button>
            <Button size="sm" loading={busy} onClick={submit}>
              Add
            </Button>
          </div>
        </div>
      )}
      {list.loading ? (
        <LoadingRow label={tr("Loading…")} />
      ) : list.error ? (
        <ErrorState message={list.error} />
      ) : (list.data || []).length === 0 ? (
        <EmptyState
          title={tr("Nothing yet")}
          hint={can("create") ? "Add your first carrier." : undefined}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-border">
              {(list.data || []).map((r) => (
                <tr
                  key={r.rate_provider_id}
                  className={r.is_active === false ? "opacity-50" : ""}
                >
                  <td className="px-3 py-1.5 num font-medium text-foreground">
                    {r.code}
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">
                    {r.name}
                    {r.carrier_code ? ` · ${r.carrier_code}` : ""}
                  </td>
                  <td className="px-3 py-1.5">
                    {r.is_system && <Pill tone="mute">{tr("System")}</Pill>}
                  </td>
                  {can("edit") && (
                    <td className="px-3 py-1.5 text-right">
                      <button
                        onClick={() => toggle(r)}
                        className="text-sm text-primary-ink underline"
                      >
                        {(r.is_active ?? true) ? "Deactivate" : "Activate"}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RateProviderSettings({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [kind, setKind] = React.useState<api.RateProviderKind>("SHIPPING_LINE");
  if (!open) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title="Carriers & authorities"
      description="The seeded-but-editable list every rate scope picks from. Extend it here or inline from a carrier tab."
    >
      <SectionTabs
        label="Provider kinds"
        value={kind}
        onChange={setKind}
        className="mb-4"
        tabs={PROVIDER_KIND_TABS.map((k) => ({ value: k.kind, label: k.label }))}
      />
      <div className="max-h-[60vh] overflow-auto pr-1">
        <ProviderManager kind={kind} />
      </div>
    </Modal>
  );
}

function QuickAddProvider({
  kind,
  onAdded,
}: {
  kind: api.RateProviderKind;
  onAdded: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function submit() {
    if (!code || !name) {
      toast.error("Code and name are required");
      return;
    }
    setBusy(true);
    try {
      await api.createRateProvider({ kind, code, name });
      toast.success(`${name} added`);
      setCode("");
      setName("");
      setOpen(false);
      onAdded();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        + Add carrier
      </Button>
    );
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-2">
      <Input
        placeholder={tr("CODE")}
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        className="w-28"
      />
      <Input
        placeholder={tr("Name")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-48"
      />
      <Button size="sm" loading={busy} onClick={submit}>
        Add
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </div>
  );
}

/* ══════════════════════════════ Rate grids ═════════════════════════════ */

function RateCell({
  series,
  onClick,
}: {
  series?: api.RateSeries;
  /** Omitted for a reader who may not set rates: the figure is then plain
   *  text, not a button that opens a dialog the server would refuse. */
  onClick?: () => void;
}) {
  const cur = series?.current;
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      className={`block w-full rounded-md px-2 py-1.5 text-right text-xs ${onClick ? "hover:bg-muted" : ""} ${cur ? "font-semibold text-foreground" : "text-muted-foreground"}`}
    >
      {cur
        ? money(cur.rate, cur.currency || series?.currency)
        : onClick
          ? tr("Set")
          : tr("Not set")}
      {cur?.price_includes_vat && cur.rate_ttc != null && (
        // Meeting 6, F4: typed VAT-inclusive — the HT above is what costing
        // uses; the figure typed is shown with it.
        <span className="block micro num font-normal">
          {vatBasisLine(cur.rate_ttc, cur.rate, cur.vat_rate_percent, cur.currency || series?.currency)}
        </span>
      )}
    </Tag>
  );
}

function DefaultRateGrid({
  variesByEquipment,
  containerTypes,
  seriesMap,
  onEdit,
}: {
  variesByEquipment?: boolean;
  containerTypes: api.DictRef[];
  seriesMap: Map<string, api.RateSeries>;
  /** Omitted when the reader may not set rates (MOD-10 `edit`). */
  onEdit?: (type: api.DictRef | null) => void;
}) {
  if (!variesByEquipment) {
    const series = seriesMap.get(seriesKey(null, null));
    return (
      <div className="flex items-center justify-between rounded-xl border bg-card p-4">
        <div>
          <p className="text-sm font-semibold text-foreground">{tr("Standard Rate")}</p>
          <p className="micro">
            Applies when no carrier-specific rate is set for this item.
          </p>
        </div>
        <div className="w-32">
          <RateCell series={series} onClick={onEdit && (() => onEdit(null))} />
        </div>
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <th className="px-3 py-2">{tr("Container type")}</th>
            <th className="px-3 py-2 text-right">{tr("Standard Rate")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {containerTypes.map((ct) => (
            <tr key={ct.ref_id}>
              <td className="px-3 py-1.5">
                {ct.name_en || ct.name_fr}{" "}
                <span className="micro">{ct.code}</span>
              </td>
              <td className="px-1 py-1">
                <RateCell
                  series={seriesMap.get(seriesKey(null, ct.ref_id))}
                  onClick={onEdit && (() => onEdit(ct))}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CarrierRateGrid({
  providers,
  variesByEquipment,
  containerTypes,
  seriesMap,
  onEdit,
  onAdded,
  onApplyAll,
  addKind,
}: {
  providers: api.RateProvider[];
  variesByEquipment?: boolean;
  containerTypes: api.DictRef[];
  seriesMap: Map<string, api.RateSeries>;
  /** Omitted when the reader may not set rates (MOD-10 `edit`). */
  onEdit?: (provider: api.RateProvider, type: api.DictRef | null) => void;
  /** Omitted when the reader may not add carriers (MOD-10 `create`). */
  onAdded?: () => void;
  /** Omitted → the button is not offered (one carrier, or no MOD-10 edit). */
  onApplyAll?: () => void;
  addKind: api.RateProviderKind;
}) {
  return (
    <div className="space-y-3">
      {onApplyAll && providers.length > 1 && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={onApplyAll}>
            {tr("Apply one rate to all…")}
          </Button>
        </div>
      )}
      {providers.length === 0 ? (
        <EmptyState
          title="No carriers configured yet"
          hint={onAdded ? "Add one below to start rating this item." : undefined}
        />
      ) : !variesByEquipment ? (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <th className="px-3 py-2">{tr("Carrier")}</th>
                <th className="px-3 py-2 text-right">{tr("Rate")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {providers.map((p) => (
                <tr key={p.rate_provider_id}>
                  <td className="px-3 py-1.5 font-medium text-foreground">
                    {p.name}
                    {p.carrier_code ? (
                      <span className="ml-1.5 micro">{p.carrier_code}</span>
                    ) : null}
                  </td>
                  <td className="w-40 px-1 py-1">
                    <RateCell
                      series={seriesMap.get(
                        seriesKey(p.rate_provider_id, null),
                      )}
                      onClick={onEdit && (() => onEdit(p, null))}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <th className="sticky left-0 z-10 bg-muted/50 px-3 py-2">
                  Carrier
                </th>
                {containerTypes.map((ct) => (
                  <th
                    key={ct.ref_id}
                    className="whitespace-nowrap px-2 py-2 text-right"
                  >
                    {ct.code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {providers.map((p) => (
                <tr key={p.rate_provider_id}>
                  <td className="sticky left-0 z-10 bg-card px-3 py-1.5 font-medium text-foreground">
                    {p.name}
                  </td>
                  {containerTypes.map((ct) => (
                    <td key={ct.ref_id} className="min-w-[88px] px-1 py-1">
                      <RateCell
                        series={seriesMap.get(
                          seriesKey(p.rate_provider_id, ct.ref_id),
                        )}
                        onClick={onEdit && (() => onEdit(p, ct))}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {onAdded && <QuickAddProvider kind={addKind} onAdded={onAdded} />}
    </div>
  );
}

/* ══════════════════════════════ The dossier ════════════════════════════ */

// "Land" is one tab over four kinds deliberately: a rate card for a corridor
// haul is the same document whether the leg runs on a truck, a wagon or a
// barge, and four near-empty tabs would read as four separate rate stories.
const RATE_TABS = [
  "Default rate",
  "Sea carriers",
  "Air carriers",
  "Land",
  "Authorities",
] as const;
type RateTab = (typeof RATE_TABS)[number];
const TAB_KINDS: Record<
  Exclude<RateTab, "Default rate">,
  api.RateProviderKind[]
> = {
  "Sea carriers": ["SHIPPING_LINE"],
  "Air carriers": ["AIRLINE"],
  Land: ["TRUCKING", "RAIL", "BARGE", "COURIER"],
  Authorities: ["PORT_AUTHORITY", "CUSTOMS_AUTHORITY"],
};

function RateDossier({
  item,
  onChanged,
}: {
  item: api.DictItem;
  onChanged: () => void;
}) {
  const id = item.dictionary_item_id;
  const hist = useResource(() => api.dictRateHistory(id), [id]);
  // The simulator is Commercial's (MOD-28): offered only to its holders.
  const canOpen = useCanOpenRoute();
  // Setting a rate (supersede, apply to all) is `edit` on MOD-10 and adding a
  // carrier is `create`. Dictionary access alone changes nothing here.
  const can = useCan("MOD-10");
  const providersRes = useResource(
    () => api.listRateProviders({ active: true }),
    [],
  );
  const typesRes = useResource(() => api.listDictRefs("CONTAINER_TYPE"), []);
  const [tab, setTab] = React.useState<RateTab>("Default rate");
  const [editing, setEditing] = React.useState<{
    provider: api.RateProvider | null;
    type: api.DictRef | null;
  } | null>(null);
  const [applyingAll, setApplyingAll] = React.useState(false);
  const toast = useToast();

  const seriesMap = React.useMemo(() => {
    const m = new Map<string, api.RateSeries>();
    (hist.data?.series || []).forEach((s) =>
      m.set(
        seriesKey(s.rate_provider_id ?? null, s.container_type_ref_id ?? null),
        s,
      ),
    );
    return m;
  }, [hist.data]);

  if (hist.loading || providersRes.loading || typesRes.loading)
    return <LoadingRow label="Loading rates…" />;
  if (hist.error) return <ErrorState message={hist.error} />;

  const containerTypes = item.varies_by_equipment ? typesRes.data || [] : [];
  const tabProviders =
    tab === "Default rate"
      ? []
      : (providersRes.data || []).filter((p) => TAB_KINDS[tab].includes(p.kind));
  const isFormula = item.pricing_mode === "FORMULA";

  return (
    <div className="space-y-4">
      <div className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="num text-sm font-bold text-foreground">
                {item.code}
              </span>
              <h2 className="truncate text-lg font-semibold text-foreground">
                {item.label_en || item.label_fr}
              </h2>
              <Pill tone={DIR_TONE[item.direction] || "mute"}>
                {dirLabel(item.direction)}
              </Pill>
              {item.varies_by_equipment && (
                <Pill tone="blue">Varies by container type</Pill>
              )}
              {isFormula && <Pill tone="warn">Formula-priced</Pill>}
            </div>
            <p className="mt-1 micro">
              {[item.category, item.subcategory].filter(Boolean).join(" · ")} ·
              default currency {item.currency || "XAF"}
            </p>
          </div>
        </div>
      </div>

      {isFormula && (
        <Callout tone="warn" title="Priced by a tariff, not a flat rate">
          Demurrage/storage-style charges depend on free days and elapsed time —
          the real calculation lives in the Extra Charges Simulation module. The
          rate below is a reference / starting figure that still resolves for
          costing when the simulator has not been run.
          {canOpen("/commercial/extra-charge-simulation") && (
            <div className="mt-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  window.location.href = "/commercial/extra-charge-simulation";
                }}
              >
                Open Extra Charges Simulation →
              </Button>
            </div>
          )}
        </Callout>
      )}

      <SectionTabs
        label="Rate tabs"
        value={tab}
        onChange={setTab}
        className="mb-3"
        // "Standard rate" is what the dictionary overview calls the same number,
        // so the two screens name it the same way (meeting 5, 01:20:04).
        tabs={RATE_TABS.map((t) => ({
          value: t,
          // Chrome is Title Case (sixth frontend rule); the VALUE stays as it
          // is because TAB_KINDS is keyed by it.
          label:
            t === "Default rate"
              ? tr("Standard Rate")
              : t === "Sea carriers"
                ? tr("Sea Carriers")
                : t === "Air carriers"
                  ? tr("Air Carriers")
                  : t,
        }))}
      />

      {tab === "Default rate" && (
        <DefaultRateGrid
          variesByEquipment={item.varies_by_equipment}
          containerTypes={containerTypes}
          seriesMap={seriesMap}
          onEdit={
            can("edit")
              ? (type) => setEditing({ provider: null, type })
              : undefined
          }
        />
      )}
      {tab !== "Default rate" && (
        <CarrierRateGrid
          providers={tabProviders}
          variesByEquipment={item.varies_by_equipment}
          containerTypes={containerTypes}
          seriesMap={seriesMap}
          onEdit={
            can("edit")
              ? (provider, type) => setEditing({ provider, type })
              : undefined
          }
          onAdded={can("create") ? providersRes.reload : undefined}
          onApplyAll={can("edit") ? () => setApplyingAll(true) : undefined}
          addKind={TAB_KINDS[tab][0]}
        />
      )}

      {applyingAll && tab !== "Default rate" && (
        <ApplyToCarriersModal
          itemId={id}
          kindLabel={tab.toLowerCase()}
          providers={tabProviders}
          containerTypes={containerTypes}
          onClose={() => setApplyingAll(false)}
          onSaved={(n) => {
            toast.success(`Rate applied to ${n} carrier${n === 1 ? "" : "s"}.`);
            hist.reload();
            onChanged();
          }}
        />
      )}

      {editing && (
        <SetRateModal
          itemId={id}
          providerId={editing.provider?.rate_provider_id ?? null}
          providerLabel={editing.provider?.name ?? tr("Standard Rate")}
          containerTypeId={editing.type?.ref_id ?? null}
          containerTypeLabel={
            editing.type ? editing.type.name_en || editing.type.name_fr : null
          }
          current={
            seriesMap.get(
              seriesKey(
                editing.provider?.rate_provider_id ?? null,
                editing.type?.ref_id ?? null,
              ),
            )?.current || null
          }
          onClose={() => setEditing(null)}
          onSaved={() => {
            hist.reload();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

/* ══════════════════════ Rates whose note says TTC ═══════════════════════ */

/**
 * Meeting 6, F4: existing rates are NOT re-divided — a note is a guess about
 * intent, and dividing a rate that was in fact HT would under-price it. The
 * ones whose note says the price includes VAT ("TTC", "VAT inclusive", "TVA
 * incluse") are listed here for a person to open and, if so, set again with
 * "Price includes VAT" ticked.
 */
function VatNoteReview({ onOpen }: { onOpen: (dictionaryItemId: string) => void }) {
  const review = useResource(() => api.listVatReview(), []);
  const rows = review.data?.rates || [];
  if (!rows.length) return null;
  const SHOWN = 8;
  return (
    <Callout
      tone="warn"
      title={
        rows.length === 1
          ? tr("1 rate's note says its price includes VAT")
          : `${rows.length} ${tr("rates' notes say their price includes VAT")}`
      }
      className="mb-3"
    >
      <p>
        {tr(
          "They are stored and costed as HT and were not changed. Open each one; if the figure does include VAT, set it again with “Price includes VAT” ticked.",
        )}
      </p>
      <ul className="mt-2 space-y-1">
        {rows.slice(0, SHOWN).map((r) => (
          <li key={r.expense_rate_id}>
            <button
              type="button"
              className="text-left text-sm text-primary-ink underline-offset-2 hover:underline"
              onClick={() => onOpen(r.dictionary_item_id)}
            >
              <span className="num font-semibold">{r.item_code}</span>{" "}
              {r.item_label_en || r.item_label_fr}
              {r.provider_name ? ` · ${r.provider_name}` : ""}
              {r.container_type_code ? ` · ${r.container_type_code}` : ""}
              {" — "}
              <span className="num">{money(r.rate, r.currency)}</span>
              <span className="micro">
                {" "}
                {tr("since")} {dateFmt(r.effective_from)} · “{r.note}”
              </span>
            </button>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <p className="mt-1 micro">
          {rows.length - SHOWN} {tr("more")}
        </p>
      )}
    </Callout>
  );
}

/* ══════════════════════════════ Page shell ═════════════════════════════ */

export function ExpenseRatesPage() {
  const [q, setQ] = React.useState("");
  const [dir, setDir] = React.useState<string>("");
  const list = useResource(
    () =>
      api.listDict({
        q: q || undefined,
        direction: (dir || undefined) as api.Direction | undefined,
      }),
    [q, dir],
  );
  // `?focus=<dictionary_item_id>` opens that line — how the dictionary 360's
  // Rates tile lands here on the line it was showing rather than on the first
  // one. Read once, as the starting selection: the rail owns it after that, and
  // the parameter is dropped the moment the reader picks or closes something,
  // so a reload does not drag them back to a line they have moved on from.
  const [params, setParams] = useSearchParams();
  const [selId, setSelIdState] = React.useState<string | null>(() =>
    params.get("focus"),
  );
  const setSelId = (next: string | null) => {
    setSelIdState(next);
    if (params.has("focus")) {
      const p = new URLSearchParams(params);
      p.delete("focus");
      setParams(p, { replace: true });
    }
  };
  const [settings, setSettings] = React.useState(false);

  const rows = React.useMemo(() => list.data || [], [list.data]);
  // Opens the first item beside a desktop's detail pane — never on a phone,
  // where it is a full-screen sheet over the list (SplitPane onClose).
  React.useEffect(() => {
    if (!selId && rows.length && isDesktopNow())
      setSelIdState(rows[0].dictionary_item_id);
  }, [rows, selId]);
  const selected = rows.find((r) => r.dictionary_item_id === selId) || null;

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title="Expense Rates"
        description="Rates per shipping line, airline and authority. Feeds costing and the financial dictionary picker."
        action={
          <PageSettingsButton
            label={tr("Carriers & Authorities")}
            onClick={() => setSettings(true)}
          />
        }
      />
      <HubTabs />

      <VatNoteReview onOpen={(id) => setSelId(id)} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search code or name…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <Segmented
          label="Direction filter"
          value={dir}
          onChange={setDir}
          options={DIR_FILTER}
        />
      </div>

      {list.error ? (
        <ErrorState message={list.error} />
      ) : (
        <SplitPane
          storageKey="master.expense-rates"
          label="Item list width"
          defaultSize={300}
          min={240}
          max={520}
          activeKind={tr("Expense item")}
          active={!!selected}
          onClose={() => setSelId(null)}
          sheetTitle={
            selected
              ? `${selected.code} · ${selected.label_en || selected.label_fr || ""}`
              : null
          }
        >
          <div className="space-y-1 rounded-lg border p-1 lg:max-h-[70vh] lg:overflow-auto">
            {list.loading ? (
              <LoadingRow label="Loading items…" />
            ) : rows.length === 0 ? (
              <div className="px-3 py-4 micro">No items.</div>
            ) : (
              rows.map((r) => (
                <IndexRow
                  key={r.dictionary_item_id}
                  selected={r.dictionary_item_id === selId}
                  onClick={() => setSelId(r.dictionary_item_id)}
                  className="items-center justify-between gap-2"
                >
                  <span className="min-w-0">
                    <span className="num text-xs font-semibold text-foreground">
                      {r.code}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {r.label_en || r.label_fr}
                    </span>
                  </span>
                  {r.pricing_mode === "FORMULA" ? (
                    <Pill tone="warn">Formula</Pill>
                  ) : (
                    <Pill tone={DIR_TONE[r.direction] || "mute"}>
                      {dirLabel(r.direction)}
                    </Pill>
                  )}
                </IndexRow>
              ))
            )}
          </div>
          {selected ? (
            <RateDossier item={selected} onChanged={list.reload} />
          ) : (
            <EmptyState
              title="No item selected"
              hint="Choose a line from the list."
            />
          )}
        </SplitPane>
      )}

      {settings && (
        <RateProviderSettings
          open={settings}
          onClose={() => setSettings(false)}
        />
      )}
    </section>
  );
}
