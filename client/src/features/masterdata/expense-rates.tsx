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
 * over one history, not two competing sources of truth. The header links to
 * that tab ("Rate History"). Since the services audit (D1) a rate saved again
 * on its own start day replaces it, and one set for later can be withdrawn
 * from the Set Rate dialog; a rate in force is still never edited.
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
import { useNavigate, useSearchParams } from "react-router-dom";
import { localName, tr, trc, tv } from "@/lib/i18n";
import { IndexRow } from "@/components/ui/index-row";
import { Button } from "@/components/ui/button";
import { PageSettingsButton } from "@/components/page-settings-button";
import { PageActionsMenu } from "@/components/page-actions-menu";
import { SectionTabs } from "@/components/ui/section-tabs";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { Modal, Select } from "@/components/ui/modal";
import { InfoHint } from "@/components/ui/info-hint";
import { Pagination } from "@/components/ui/pagination";
import { AccessLink } from "@/components/ui/access-link";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, dateFmt } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { vatBasisLine } from "@/lib/vat-basis";
import { shell } from "./shared";
import { SetRateModal, ApplyToCarriersModal } from "./rate-modals";
import { ExpenseRateImportModal } from "./expense-rates-import";
import { categoryLabel, refLabel } from "./financial-dictionary-labels";
import { dictLabel } from "@/lib/dict-label";
import { typeLabel } from "@/lib/container-types";
import { DICTIONARY_PAGE_SIZE, useDictionaryRegister } from "./dictionary-register";
import { useCan, useCanOpenRoute } from "@/lib/route-access";

const DIR_TONE: Record<string, React.ComponentProps<typeof Pill>["tone"]> = {
  REVENUE: "ok",
  EXPENSE: "warn",
  DISBURSEMENT: "blue",
  ASSET: "orange",
};
const dirLabel = (d?: string) => (d ? tr(d[0] + d.slice(1).toLowerCase()) : "");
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
  { kind: "SHIPPING_LINE", label: "Sea Carriers" },
  { kind: "AIRLINE", label: "Air Carriers" },
  { kind: "TRUCKING", label: "Hauliers" },
  { kind: "RAIL", label: "Rail" },
  { kind: "BARGE", label: "Barge" },
  { kind: "COURIER", label: "Couriers" },
  { kind: "PORT_AUTHORITY", label: "Port Authorities" },
  { kind: "CUSTOMS_AUTHORITY", label: "Customs Authorities" },
  { kind: "OTHER", label: "Other" },
];
/** One provider of a kind, for the picker on a tab that holds several (ER-07). */
const KIND_LABEL: Record<api.RateProviderKind, string> = {
  SHIPPING_LINE: "Shipping Line",
  AIRLINE: "Airline",
  TRUCKING: "Haulier",
  RAIL: "Rail Operator",
  BARGE: "Barge Operator",
  COURIER: "Courier",
  PORT_AUTHORITY: "Port Authority",
  CUSTOMS_AUTHORITY: "Customs Authority",
  OTHER: "Other",
};

function ProviderManager({
  kind,
  onChanged,
}: {
  kind: api.RateProviderKind;
  /** The rate tabs read the same list: told on every add or (de)activation. */
  onChanged?: () => void;
}) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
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
      toast.error(tr("Type a code and a name."));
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
      toast.success(tv("{{name}} added", { name: form.name }));
      setForm({ code: "", name: "", carrier_code: "" });
      setAdding(false);
      list.reload();
      onChanged?.();
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(r: api.RateProvider) {
    const deactivating = r.is_active ?? true;
    // Decision D2: deactivating stops new costings using the carrier's rates,
    // so it asks first and says so. Activating changes nothing already made.
    if (
      deactivating &&
      !(await confirm({
        title: tv("Deactivate {{name}}?", { name: r.name }),
        body: tr("New costings stop using its rates. Costings already made keep their figures."),
        confirmLabel: tr("Deactivate"),
      }))
    )
      return;
    try {
      await api.updateRateProvider(r.rate_provider_id, {
        is_active: !deactivating,
      });
      list.reload();
      onChanged?.();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  return (
    <div className="space-y-3">
      {confirmDialog}
      {can("create") && (
        <div className="flex justify-end">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setAdding((a) => !a)}
          >
            {tr("Add New")}
          </Button>
        </div>
      )}
      {adding && can("create") && (
        <div className="rounded-lg border bg-card p-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Input
              aria-label={tr("Code")}
              placeholder={tr("CODE")}
              maxLength={64}
              value={form.code}
              onChange={(e) =>
                setForm((s) => ({ ...s, code: e.target.value.toUpperCase() }))
              }
            />
            <Input
              aria-label={tr("Name")}
              placeholder={tr("Name")}
              value={form.name}
              onChange={(e) => setForm((s) => ({ ...s, name: e.target.value }))}
            />
            <Input
              aria-label={tr("Carrier Code")}
              placeholder={tr("SCAC or IATA, optional")}
              maxLength={20}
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
              {tr("Cancel")}
            </Button>
            <Button size="sm" loading={busy} onClick={submit}>
              {tr("Add")}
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
          hint={can("create") ? tr("Add your first one.") : undefined}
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
                        {(r.is_active ?? true) ? tr("Deactivate") : tr("Activate")}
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
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [kind, setKind] = React.useState<api.RateProviderKind>("SHIPPING_LINE");
  if (!open) return null;
  return (
    <Modal
      open
      onClose={onClose}
      title={tr("Carriers & Authorities")}
      description={tr(
        "The carriers and authorities a rate can name. Add one here or from a carrier tab. A seeded one is marked System, and Deactivate retires any of them.",
      )}
    >
      <SectionTabs
        label={tr("Provider Kinds")}
        value={kind}
        onChange={setKind}
        className="mb-4"
        tabs={PROVIDER_KIND_TABS.map((k) => ({ value: k.kind, label: tr(k.label) }))}
      />
      <div className="max-h-[60vh] overflow-auto pr-1">
        <ProviderManager kind={kind} onChanged={onChanged} />
      </div>
    </Modal>
  );
}

function QuickAddProvider({
  kinds,
  authority,
  onAdded,
}: {
  /** The kinds the tab lists. More than one: the person picks (ER-07). */
  kinds: api.RateProviderKind[];
  /** The Authorities tab adds an authority, not a carrier. */
  authority?: boolean;
  onAdded: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [kind, setKind] = React.useState<api.RateProviderKind>(kinds[0]);
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => setKind(kinds[0]), [kinds]);
  const label = authority ? tr("Add Authority") : tr("Add Carrier");

  async function submit() {
    if (!code || !name) {
      toast.error(tr("Type a code and a name."));
      return;
    }
    setBusy(true);
    try {
      await api.createRateProvider({ kind, code, name });
      toast.success(tv("{{name}} added", { name }));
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
        {label}
      </Button>
    );
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border bg-card p-2">
      {kinds.length > 1 && (
        <Select
          aria-label={tr("Kind")}
          value={kind}
          onChange={(e) => setKind(e.target.value as api.RateProviderKind)}
          className="w-44"
        >
          {kinds.map((k) => (
            <option key={k} value={k}>
              {tr(KIND_LABEL[k])}
            </option>
          ))}
        </Select>
      )}
      <Input
        aria-label={tr("Code")}
        placeholder={tr("CODE")}
        maxLength={64}
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        className="w-28"
      />
      <Input
        aria-label={tr("Name")}
        placeholder={tr("Name")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="w-48"
      />
      <Button size="sm" loading={busy} onClick={submit}>
        {tr("Add")}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
        {tr("Cancel")}
      </Button>
    </div>
  );
}

/* ══════════════════════════════ Rate grids ═════════════════════════════ */

/** Spaces that do not break, so a rate or a day stays on one line of a cell. */
const unbroken = (t: string) => t.replace(/ /g, "\u00a0");

function RateCell({
  series,
  onClick,
  where,
}: {
  series?: api.RateSeries;
  /** Which cell this is ("Maersk, 20'"), read before its figure: a screen
   *  reader otherwise met a grid of buttons all named "Set". */
  where: string;
  /** Omitted for a reader who may not set rates: the figure is then plain
   *  text, not a button that opens a dialog the server would refuse. */
  onClick?: () => void;
}) {
  // The NEWEST rate in force, as costing picks it (the server chooses it).
  const cur = series?.current;
  // A rate set for later is drawn too, so a cell never looks untouched after
  // one is saved (services audit ER-05).
  const next = series?.upcoming;
  // A figure and a day never break across lines: a 20' column is narrow, and
  // "1,720,000" over "XAF" and "Jan" over "2027" read as four separate things
  // (found filming the services video). The sentence may still wrap between them.
  const nextLine = next
    ? tv("From {{date}}: {{rate}}", {
        date: unbroken(dateFmt(next.effective_from)),
        rate: unbroken(money(next.rate, next.currency || series?.currency)),
      })
    : null;
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick } : {})}
      className={`block w-full rounded-md px-2 py-1.5 text-right text-xs ${onClick ? "hover:bg-muted" : ""} ${cur ? "font-semibold text-foreground" : "text-muted-foreground"}`}
    >
      <span className="sr-only">{`${where}: `}</span>
      {cur
        ? unbroken(money(cur.rate, cur.currency || series?.currency))
        : nextLine
          ? null
          : onClick
            ? tr("Set")
            : tr("Not set")}
      {cur?.price_includes_vat && cur.rate_ttc != null && (
        // Meeting 6, F4: typed VAT-inclusive. The HT above is what costing
        // uses; the figure typed is shown with it.
        <span className="block micro num font-normal">
          {vatBasisLine(cur.rate_ttc, cur.rate, cur.vat_rate_percent, cur.currency || series?.currency)}
        </span>
      )}
      {nextLine && (
        <span className={`block num ${cur ? "micro font-normal" : "font-semibold text-foreground"}`}>
          {nextLine}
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
        <div className="flex items-center gap-1">
          <p className="text-sm font-semibold text-foreground">{tr("Standard Rate")}</p>
          <InfoHint label={tr("About Standard Rate")}>
            {tr("Applies when no carrier-specific rate is set for this item.")}
          </InfoHint>
        </div>
        <div className="w-32">
          <RateCell where={tr("Standard Rate")} series={series} onClick={onEdit && (() => onEdit(null))} />
        </div>
      </div>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <th className="px-3 py-2">{tr("Container Type")}</th>
            <th className="px-3 py-2 text-right">{tr("Standard Rate")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {/* The rate for any container type: what New Item's Standard Rate
              writes, and what costing falls back to (ER-06). */}
          <tr>
            <td className="px-3 py-1.5">{tr("Any Type")}</td>
            <td className="px-1 py-1">
              <RateCell
                where={tr("Any Type")}
                series={seriesMap.get(seriesKey(null, null))}
                onClick={onEdit && (() => onEdit(null))}
              />
            </td>
          </tr>
          {containerTypes.map((ct) => (
            <tr key={ct.ref_id}>
              <td className="px-3 py-1.5">
                {typeLabel(ct)} <span className="micro">{ct.code}</span>
              </td>
              <td className="px-1 py-1">
                <RateCell
                  where={typeLabel(ct)}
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
  addKinds,
  authority,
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
  addKinds: api.RateProviderKind[];
  authority?: boolean;
}) {
  return (
    <div className="space-y-3">
      {onApplyAll && providers.length > 1 && (
        <div className="flex justify-end">
          <Button size="sm" variant="outline" onClick={onApplyAll}>
            {tr("Apply One Rate to All")}
          </Button>
        </div>
      )}
      {providers.length === 0 ? (
        <EmptyState
          title={authority ? tr("No authorities yet") : tr("No carriers yet")}
          hint={onAdded ? tr("Add one below to start rating this item.") : undefined}
        />
      ) : !variesByEquipment ? (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <th className="px-3 py-2">{authority ? trc("Authority", "owner") : tr("Carrier")}</th>
                <th className="px-3 py-2 text-right">{trc("Rate", "price")}</th>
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
                      where={p.name}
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
                  {authority ? trc("Authority", "owner") : tr("Carrier")}
                </th>
                {/* The carrier's rate for any type: costing's second rung (ER-06). */}
                <th className="whitespace-nowrap px-2 py-2 text-right">
                  {tr("Any Type")}
                </th>
                {containerTypes.map((ct) => (
                  <th
                    key={ct.ref_id}
                    title={ct.code}
                    className="whitespace-nowrap px-2 py-2 text-right"
                  >
                    {typeLabel(ct)}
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
                  <td className="min-w-[88px] px-1 py-1">
                    <RateCell
                      where={`${p.name}, ${tr("Any Type")}`}
                      series={seriesMap.get(seriesKey(p.rate_provider_id, null))}
                      onClick={onEdit && (() => onEdit(p, null))}
                    />
                  </td>
                  {containerTypes.map((ct) => (
                    <td key={ct.ref_id} className="min-w-[88px] px-1 py-1">
                      <RateCell
                        where={`${p.name}, ${typeLabel(ct)}`}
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
      {onAdded && (
        <QuickAddProvider kinds={addKinds} authority={authority} onAdded={onAdded} />
      )}
    </div>
  );
}

/* ══════════════════════════════ The dossier ════════════════════════════ */

// "Land" is one tab over four kinds deliberately: a rate card for a corridor
// haul is the same document whether the leg runs on a truck, a wagon or a
// barge, and four near-empty tabs would read as four separate rate stories.
// "Other" holds the providers of kind OTHER, which no tab listed (ER-06).
// @french:keep the tabs' values: TAB_LABEL names them
const RATE_TABS = [
  "Default rate",
  "Sea carriers",
  "Air carriers",
  "Land",
  "Authorities",
  "Other",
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
  Other: ["OTHER"],
};
// Chrome is Title Case (sixth frontend rule); the VALUE stays as it is because
// TAB_KINDS is keyed by it. "Standard rate" is what the dictionary overview
// calls the same number, so the two screens name it the same way (meeting 5,
// 01:20:04).
const TAB_LABEL: Record<RateTab, string> = {
  "Default rate": "Standard Rate",
  "Sea carriers": "Sea Carriers",
  "Air carriers": "Air Carriers",
  Land: "Land",
  Authorities: "Authorities",
  Other: "Other",
};
/** "Land" is a mode of transport elsewhere; here it names who carries: by road, by rail, by barge. */
const tabLabel = (t: RateTab): string => (t === "Land" ? trc("Land", "carriers") : tr(TAB_LABEL[t]));

function RateDossier({
  item,
  providers,
  providersLoading,
  onProvidersChanged,
  version,
  onChanged,
}: {
  item: api.DictItem;
  /** The active carriers and authorities, read once for the page (ER-08). */
  providers: api.RateProvider[];
  providersLoading: boolean;
  onProvidersChanged: () => void;
  /** Bumped when rates change elsewhere on the page (an import). */
  version: number;
  onChanged: () => void;
}) {
  const id = item.dictionary_item_id;
  const hist = useResource(() => api.dictRateHistory(id), [id, version]);
  const navigate = useNavigate();
  // The simulator is Sales & CRM's (MOD-28): offered only to its holders.
  const canOpen = useCanOpenRoute();
  // Setting a rate (supersede, apply to all) is `edit` on MOD-10 and adding a
  // carrier is `create`. Dictionary access alone changes nothing here.
  const can = useCan("MOD-10");
  const typesRes = useResource(() => api.listDictRefs("CONTAINER_TYPE"), []);
  // Inactive ones too: a line keeps the sub-category it was filed under.
  const subcats = useResource(() => api.listDictRefs("SUBCATEGORY", true), []);
  const [tab, setTab] = React.useState<RateTab>("Default rate"); // @french:keep a tab's value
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

  if (hist.loading || providersLoading || typesRes.loading)
    return <LoadingRow label={tr("Loading rates…")} />;
  if (hist.error) return <ErrorState message={hist.error} />;

  const containerTypes = item.varies_by_equipment ? typesRes.data || [] : [];
  const tabProviders =
    tab === "Default rate"
      ? []
      : providers.filter((p) => TAB_KINDS[tab].includes(p.kind));
  const isFormula = item.pricing_mode === "FORMULA";
  // The reader's words, as the dictionary says them (FD-15): "Disbursement",
  // not the stored "disbursement".
  const facts = [
    item.category ? categoryLabel(item.category) : null,
    item.subcategory ? refLabel(subcats.data, item.subcategory) : null,
  ].filter((v): v is string => !!v);
  const editingSeries = editing
    ? seriesMap.get(
        seriesKey(
          editing.provider?.rate_provider_id ?? null,
          editing.type?.ref_id ?? null,
        ),
      )
    : undefined;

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
                {dictLabel(item)}
              </h2>
              {item.direction && (
                <Pill tone={DIR_TONE[item.direction] || "mute"}>
                  {dirLabel(item.direction)}
                </Pill>
              )}
              {item.varies_by_equipment && (
                <Pill tone="blue">{tr("Varies by Container Type")}</Pill>
              )}
              {isFormula && <Pill tone="warn">{tr("Formula")}</Pill>}
            </div>
            {facts.length > 0 && (
              <p className="mt-1 text-xs text-foreground">{facts.join(" · ")}</p>
            )}
          </div>
          {/* The same history the dictionary's Cost & Evolution tab draws
              (ER-10): offered only to a reader who may open the dictionary. */}
          <AccessLink
            to={`/master/financial-dictionary?focus=${encodeURIComponent(id)}&tab=${encodeURIComponent("Cost & evolution")}`} // @french:keep a tab's value
            className="text-sm text-primary-ink underline-offset-2 hover:underline"
          >
            {tr("Rate History")}
          </AccessLink>
        </div>
      </div>

      {isFormula && (
        <Callout tone="warn" title={tr("Priced by a tariff, not a flat rate")}>
          {tr(
            "Demurrage and storage charges depend on free days and elapsed time, which the Extra Charges Simulation works out. The rate below is the starting figure costing uses when the simulation has not been run.",
          )}
          {canOpen("/sales/extra-charge-simulation") && (
            <div className="mt-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate("/sales/extra-charge-simulation")}
              >
                {tr("Open Extra Charges Simulation")}
              </Button>
            </div>
          )}
        </Callout>
      )}

      <SectionTabs
        label={tr("Rate Tabs")}
        value={tab}
        onChange={setTab}
        sticky
        className="mb-3"
        tabs={RATE_TABS.map((t) => ({ value: t, label: tabLabel(t) }))}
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
          onAdded={can("create") ? onProvidersChanged : undefined}
          onApplyAll={can("edit") ? () => setApplyingAll(true) : undefined}
          addKinds={TAB_KINDS[tab]}
          authority={tab === "Authorities"}
        />
      )}

      {applyingAll && tab !== "Default rate" && (
        <ApplyToCarriersModal
          itemId={id}
          kindLabel={tabLabel(tab)}
          providers={tabProviders}
          containerTypes={containerTypes}
          onClose={() => setApplyingAll(false)}
          onSaved={(n) => {
            toast.success(
              n === 1
                ? tr("Rate applied to 1 carrier.")
                : tv("Rate applied to {{n}} carriers.", { n }),
            );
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
          containerTypeLabel={editing.type ? typeLabel(editing.type) : null}
          current={editingSeries?.current || null}
          upcoming={editingSeries?.upcoming || null}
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
 * "Price includes VAT" ticked. Only an editor is asked to (ER-10); the list
 * is read again whenever a rate changes on the page (ER-08).
 */
function VatNoteReview({
  onOpen,
  version,
}: {
  onOpen: (dictionaryItemId: string) => void;
  version: number;
}) {
  const can = useCan("MOD-10");
  const review = useResource(() => api.listVatReview(), [version]);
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
        {can("edit")
          ? tr(
              "They are stored and costed as HT and were not changed. Open each one; if the figure does include VAT, set it again with “Price includes VAT” ticked.",
            )
          : tr("They are stored and costed as HT and were not changed.")}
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
              {localName(r.item_label_en, r.item_label_fr)}
              {r.provider_name ? ` · ${r.provider_name}` : ""}
              {r.container_type_code ? ` · ${r.container_type_code}` : ""}
              {": "}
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
  const [dir, setDir] = React.useState<string>("");
  // The whole dictionary, a page at a time with its true total, searched on
  // the server (services audit X-01); a linked line off the page is fetched.
  const reg = useDictionaryRegister({ direction: dir });
  const can = useCan("MOD-10");
  // `?focus=<dictionary_item_id>` opens that line — how the dictionary 360's
  // Rates tile lands here on the line it was showing rather than on the first
  // one. Read once, as the starting selection: the rail owns it after that, and
  // the parameter is dropped the moment the reader picks or closes something,
  // so a reload does not drag them back to a line they have moved on from.
  const [params, setParams] = useSearchParams();
  const [selId, setSelIdState] = React.useState<string | null>(() =>
    params.get("focus"),
  );
  // The line last opened, kept so paging the rail does not close the pane.
  const [picked, setPicked] = React.useState<api.DictItem | null>(null);
  const setSelId = (next: string | null) => {
    setSelIdState(next);
    if (params.has("focus")) {
      const p = new URLSearchParams(params);
      p.delete("focus");
      setParams(p, { replace: true });
    }
  };
  const [settings, setSettings] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  // One list of carriers for the page: the settings dialog and a tab's quick
  // add refresh it, so a carrier added or deactivated shows at once (ER-08).
  const [providersVersion, setProvidersVersion] = React.useState(0);
  const providersRes = useResource(
    () => api.listRateProviders({ active: true }),
    [providersVersion],
  );
  const reloadProviders = () => setProvidersVersion((v) => v + 1);
  // Bumped when a rate changes, so the VAT review and the dossier read again.
  const [ratesVersion, setRatesVersion] = React.useState(0);

  const rows = reg.rows;
  const filtered = !!reg.search || !!dir;
  React.useEffect(() => {
    if (!rows.length || !isDesktopNow()) return;
    // Opens the first item beside a desktop's detail pane — never on a phone,
    // where it is a full-screen sheet over the list (SplitPane onClose). And
    // when a search or a filter leaves the open line out of the results, the
    // first result opens rather than a pane saying nothing is open (X-02).
    if (!selId) setSelIdState(rows[0].dictionary_item_id);
    else if (filtered && !rows.some((r) => r.dictionary_item_id === selId))
      setSelId(rows[0].dictionary_item_id);
    // setSelId is a fresh closure each render; rows and the filter drive this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filtered]);
  const fromList = reg.known.find((r) => r.dictionary_item_id === selId) || null;
  React.useEffect(() => {
    if (fromList) setPicked(fromList);
  }, [fromList]);
  const selected =
    fromList || (picked && picked.dictionary_item_id === selId ? picked : null);

  const ratesChanged = () => setRatesVersion((v) => v + 1);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Expense Rates")}
        description={tr("Rates per shipping line, airline and authority. Feeds costing and the financial dictionary picker.")}
        action={
          <div className="flex items-center gap-2">
            <PageSettingsButton
              label={tr("Carriers & Authorities")}
              onClick={() => setSettings(true)}
            />
            <PageActionsMenu
              items={[
                // The import routes are MOD-10 `create` (expense_rate.routes.js).
                can("create") && {
                  key: "import",
                  label: trc("Import", "action"),
                  onSelect: () => setImporting(true),
                },
              ]}
            />
          </div>
        }
      />
      <HubTabs />

      <VatNoteReview onOpen={(id) => setSelId(id)} version={ratesVersion} />

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={tr("Search Lines")}
          placeholder={tr("Code or name")}
          value={reg.q}
          onChange={(e) => reg.setQ(e.target.value)}
          className="max-w-xs"
        />
        <Segmented
          label={tr("Direction Filter")}
          value={dir}
          onChange={setDir}
          options={DIR_FILTER.map((o) => ({ ...o, label: trc(o.label, "line") }))}
        />
      </div>

      {reg.error ? (
        <ErrorState message={reg.error} />
      ) : (
        <SplitPane
          storageKey="master.expense-rates"
          label={tr("Line List Width")}
          defaultSize={300}
          min={240}
          max={520}
          activeKind={tr("Line")}
          active={!!selected}
          recordKey={selId}
          onClose={() => setSelId(null)}
          sheetTitle={
            selected
              ? `${selected.code} · ${localName(selected.label_en, selected.label_fr)}`
              : null
          }
        >
          <IndexPane>
            <IndexList>
              {reg.loading && rows.length === 0 ? (
                <LoadingRow label={tr("Loading lines…")} />
              ) : rows.length === 0 ? (
                <div className="px-3 py-4 text-sm text-muted-foreground">
                  {tr("No lines match.")}
                </div>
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
                        {localName(r.label_en, r.label_fr)}
                      </span>
                    </span>
                    {r.pricing_mode === "FORMULA" ? (
                      <Pill tone="warn">{tr("Formula")}</Pill>
                    ) : r.direction ? (
                      <Pill tone={DIR_TONE[r.direction] || "mute"}>
                        {dirLabel(r.direction)}
                      </Pill>
                    ) : null}
                  </IndexRow>
                ))
              )}
            </IndexList>
            <Pagination
              page={reg.page}
              pageSize={DICTIONARY_PAGE_SIZE}
              total={reg.total}
              onPageChange={reg.setPage}
            />
          </IndexPane>
          {selected ? (
            <RateDossier
              item={selected}
              providers={providersRes.data || []}
              providersLoading={providersRes.loading && !providersRes.data}
              onProvidersChanged={reloadProviders}
              version={ratesVersion}
              onChanged={() => {
                reg.reload();
                ratesChanged();
              }}
            />
          ) : (
            <EmptyState
              title={tr("No line selected")}
              hint={tr("Choose a line from the list.")}
            />
          )}
        </SplitPane>
      )}

      {settings && (
        <RateProviderSettings
          open={settings}
          onClose={() => setSettings(false)}
          onChanged={reloadProviders}
        />
      )}
      <ExpenseRateImportModal
        open={importing}
        onClose={() => setImporting(false)}
        onImported={() => {
          reg.reload();
          ratesChanged();
        }}
      />
    </section>
  );
}
