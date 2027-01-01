/**
 * Master data — the Financial Dictionary 360.
 *
 * The heart of operations: every quote, invoice, costing sheet, cash request and
 * journal line speaks in dictionary items, and each item carries its OHADA fate.
 * Master → detail 360 (same shape as client-360 / service-type-360): a filtered
 * list rail on the left, a full dossier on the right — identity, the OHADA
 * posting map, the Basic/Advanced/Full service tiers, compliance controls, and
 * where the item is used across the system.
 *
 * PR2 adds the money half: a Spend tab (estimated / committed / actual over a
 * period, with drill-ins to the underlying documents), a Cost & evolution tab
 * (the effective-dated rate history and its trend), and a bulk Excel import.
 */
import { pageShell } from "@/lib/layout";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { tr, trc, tv } from "@/lib/i18n";
import * as React from "react";
import { useUrlTab } from "@/lib/use-url-tab";
import { useRecordParam } from "@/app/layout/nav-trail-context";
import { Button } from "@/components/ui/button";
import { PageActionsMenu } from "@/components/page-actions-menu";
import { PageSettingsButton } from "@/components/page-settings-button";
import { Input } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Callout } from "@/components/ui/callout";
import { InfoHint } from "@/components/ui/info-hint";
import { Pagination } from "@/components/ui/pagination";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { SectionTabs } from "@/components/ui/section-tabs";
import { useConfirm } from "@/components/ui/use-confirm";
import { useToast } from "@/components/ui/toast";
import { useResource, errMsg } from "@/lib/use-resource";
import { money, num, dateFmt } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { DictForm } from "./financial-dictionary-form";
import { FinancialDictionarySettings } from "./financial-dictionary-settings";
import { SpendTab, CostEvolutionTab } from "./financial-dictionary-spend";
import { DictImportModal } from "./financial-dictionary-import";
import { DictUsageDrill } from "./financial-dictionary-usage";
import { SetRateModal } from "./rate-modals";
import { vatBasisLine } from "@/lib/vat-basis";
import { PencilIcon } from "@/components/ui/icons";
import { RecordDetails } from "@/components/record-details";
import { dictLabel, itemDescription, readerName } from "@/lib/dict-label";
import { territoryLabel } from "./service-type-labels";
import { isDesktopNow } from "@/lib/use-media-query";
import { useCan, useHoldsModule } from "@/lib/route-access";
import { useDictionaryRegister, DICTIONARY_PAGE_SIZE } from "./dictionary-register";
import {
  applicabilityLabel,
  categoryLabel,
  contextLabel,
  directionLabel,
  receiptLabel,
  refLabel,
  taxCodeLabel,
} from "./financial-dictionary-labels";

const shell = pageShell.wide;

const DIR_TONE: Record<string, React.ComponentProps<typeof Pill>["tone"]> = {
  REVENUE: "ok",
  EXPENSE: "warn",
  DISBURSEMENT: "blue",
  ASSET: "orange",
};
const dirLabel = (d?: string) => directionLabel(d);
const DIR_FILTER = [
  { value: "", label: "All" },
  { value: "REVENUE", label: "Revenue" },
  { value: "EXPENSE", label: "Expense" },
  { value: "DISBURSEMENT", label: "Disbursement" },
  { value: "ASSET", label: "Asset" },
];

export function FinancialDictionaryPage() {
  const can = useCan("MOD-05");
  const toast = useToast();
  const [dir, setDir] = React.useState<string>("");
  // A deactivated line leaves the rail; this lists it again (FD-08).
  const [showInactive, setShowInactive] = React.useState(false);
  // One page of the whole dictionary with its true total, searched on the
  // server (services audit X-01): the rail used to stop at the 50th line.
  const register = useDictionaryRegister({
    direction: dir,
    includeInactive: showInactive,
  });
  const { q, setQ, search } = register;
  const rows = register.rows;
  // Bumped on every save, so the open record's own page reloads with the list
  // (X-03): after an edit the header kept the old name, and a direction change
  // kept the old code on screen.
  const [saves, setSaves] = React.useState(0);
  const saved = () => {
    register.reload();
    setSaves((n) => n + 1);
  };
  const [editing, setEditing] = React.useState<api.DictFull | "new" | null>(
    null,
  );
  const [settings, setSettings] = React.useState(false);
  const [importing, setImporting] = React.useState(false);
  // The posting review opens a line in the ordinary edit with the suggestion
  // beside its posting (meeting 6, F8).
  const [reviewSuggestion, setReviewSuggestion] =
    React.useState<api.PostingSuggestion | null>(null);
  const openFromReview = async (
    id: string,
    suggestion: api.PostingSuggestion | null,
  ) => {
    try {
      const full = await api.getDict(id);
      setSettings(false);
      selectId(id);
      setReviewSuggestion(suggestion);
      setEditing(full);
    } catch (e) {
      // It used to fail with nothing on screen (FD-19).
      toast.error(`${tr("That line could not be opened.")} ${errMsg(e)}`);
    }
  };

  // The open record lives in the URL (`?focus=<id>`), so a ⌘K result, a
  // drill-in or the back arrow can land on one (meeting 6, G5), and a line
  // that is not on this page is fetched on its own (`known`).
  const {
    id: focusId,
    openId: selectId,
    close: closeSel,
    preselect,
  } = useRecordParam(register.known, (r) => r.dictionary_item_id);
  // The desktop's first-row default is not a place anyone navigated to, so it
  // stays out of the URL; a pick (or a ⌘K result) is.
  const [defaultId, setDefaultId] = React.useState<string | null>(null);
  const selId = focusId ?? defaultId;
  // The first line opens by itself beside a desktop's detail pane. Not on a
  // phone: there the line opens as a full-screen sheet, and opening it unasked
  // would cover the list the reader came to (SplitPane `onClose`).
  React.useEffect(() => {
    if (!selId && rows.length && isDesktopNow())
      setDefaultId(rows[0].dictionary_item_id);
  }, [rows, selId]);
  // A line the list no longer holds is replaced by the first one on a
  // computer (X-02): after a search the pane said "No item selected" until a
  // result was pressed. The default follows every search and filter; a line
  // the reader opened, or a link's, only gives way to a search they typed.
  React.useEffect(() => {
    if (!rows.length || !selId || !isDesktopNow()) return;
    if (rows.some((r) => r.dictionary_item_id === selId)) return;
    if (!focusId) setDefaultId(rows[0].dictionary_item_id);
    else if (search) preselect(rows[0]);
  }, [search, rows, selId, focusId, preselect]);
  const selectedRow = register.known.find((r) => r.dictionary_item_id === selId);

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Financial Dictionary")}
        description={tr("Priced lines with their OHADA posting rules: the single source every quote, invoice and costing reads.")}
        action={
          <div className="flex items-center gap-2">
            {can("create") && (
              <Button onClick={() => setEditing("new")}>{tr("New Item")}</Button>
            )}
            <PageSettingsButton label={tr("Settings")} onClick={() => setSettings(true)} />
            <PageActionsMenu
              items={[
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

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={tr("Search Dictionary")}
          placeholder={tr("Search code or name…")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="max-w-xs"
        />
        <Segmented
          label={tr("Direction filter")}
          value={dir}
          onChange={setDir}
          options={DIR_FILTER.map((o) => ({ ...o, label: trc(o.label, "line") }))}
        />
        <Checkbox
          checked={showInactive}
          onCheckedChange={(v) => setShowInactive(!!v)}
          label={<span className="text-sm">{tr("Show Inactive")}</span>}
        />
      </div>

      {register.error ? (
        <ErrorState message={register.error} />
      ) : (
        <SplitPane
          storageKey="master.dictionary"
          label={tr("Dictionary list width")}
          defaultSize={300}
          min={240}
          max={520}
          activeKind={tr("Dictionary item")}
          active={!!selId}
          recordKey={selId}
          onClose={() => {
            setDefaultId(null);
            closeSel();
          }}
          sheetTitle={
            selectedRow
              ? `${selectedRow.code} · ${readerName(selectedRow.label_en, selectedRow.label_fr)}`
              : null
          }
        >
          <IndexPane>
            <SortControl order={register.order} />
            {/* Its own scroller beside a desktop's detail pane; on a phone the
                list IS the page, so it flows with the page's one scroll. */}
            <IndexList>
              {register.loading ? (
                <LoadingRow label={tr("Loading dictionary…")} />
              ) : rows.length === 0 ? (
                <div className="px-3 py-4 micro">
                  {search
                    ? tv("No line matches “{{q}}”.", { q: search })
                    : tr("No items.")}
                </div>
              ) : (
                rows.map((r) => (
                  <IndexRow
                    key={r.dictionary_item_id}
                    selected={r.dictionary_item_id === selId}
                    onClick={() => selectId(r.dictionary_item_id)}
                    changedAt={r.changed_at}
                    className="items-center justify-between gap-2"
                  >
                    <span className="min-w-0">
                      <span className="num text-xs font-semibold">
                        {r.code}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {readerName(r.label_en, r.label_fr)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {r.is_active === false && (
                        <Pill tone="mute">{trc("Inactive", "feminine")}</Pill>
                      )}
                      <Pill tone={DIR_TONE[r.direction] || "mute"}>
                        {dirLabel(r.direction)}
                      </Pill>
                    </span>
                  </IndexRow>
                ))
              )}
            </IndexList>
            <Pagination
              page={register.page}
              pageSize={DICTIONARY_PAGE_SIZE}
              total={register.total}
              onPageChange={register.setPage}
            />
          </IndexPane>
          {selId ? (
            <DictDossier
              id={selId}
              version={saves}
              onEdit={(d) => setEditing(d)}
              onChanged={saved}
            />
          ) : (
            <EmptyState
              title={tr("No item selected")}
              hint={tr("Choose a line from the list.")}
            />
          )}
        </SplitPane>
      )}

      {editing !== null && (
        <DictForm
          row={editing === "new" ? null : editing}
          initialSuggestion={editing === "new" ? null : reviewSuggestion}
          onClose={() => {
            setEditing(null);
            setReviewSuggestion(null);
          }}
          onSaved={saved}
        />
      )}
      {/* onImported fires on COMMIT, not on close, so imported rows appear in
          the rail immediately — the modal stays open showing what was rejected. */}
      <DictImportModal
        open={importing}
        onClose={() => setImporting(false)}
        onImported={register.reload}
      />
      <FinancialDictionarySettings
        open={settings}
        onClose={() => setSettings(false)}
        onOpenItem={(id, sug) => void openFromReview(id, sug)}
      />
    </section>
  );
}

/** Each drill-in's tile figure, so the dialog can tell when its total falls
 *  short of the number that was clicked. */
const USAGE_COUNT: Record<api.DictUsageKind, (u: api.DictUsage) => number> = {
  costings: (u) => u.costing_lines,
  cash_requests: (u) => u.cash_request_lines,
  invoices: (u) => u.invoice_lines,
  purchase_orders: (u) => u.purchase_order_items,
  rates: (u) => u.expense_rates,
};

/**
 * The module a usage tile's list needs, the same gates the server's usage
 * route checks (financial_dictionary.controller.js USAGE_GATE). A tile the
 * reader would be refused on shows its count and opens nothing (FD-11).
 * Invoices are finals and credit notes (MOD-51) or proformas (MOD-50); rates
 * need nothing beyond the dictionary.
 */
const USAGE_MODULES: Record<api.DictUsageKind, string[]> = {
  costings: ["MOD-46"],
  cash_requests: ["MOD-49"],
  invoices: ["MOD-51", "MOD-50"],
  purchase_orders: ["MOD-60"],
  rates: [],
};

// The tab VALUES stay as they were; the words shown are Title Case (FD-17).
// @french:keep the tabs' values: TAB_LABEL names them
const TABS = [
  "Overview",
  "Spend",
  "Cost & evolution",
  "OHADA posting",
  "Service tiers",
  "Compliance",
] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = {
  Overview: "Overview",
  Spend: "Spend",
  "Cost & evolution": "Cost & Evolution",
  "OHADA posting": "OHADA Posting",
  "Service tiers": "Service Tiers",
  Compliance: "Compliance",
};

function DictDossier({
  id,
  version = 0,
  onEdit,
  onChanged,
}: {
  id: string;
  /** Bumped by the page on every save, so this record reloads too (X-03). */
  version?: number;
  onEdit: (d: api.DictFull) => void;
  onChanged: () => void;
}) {
  const can = useCan("MOD-05");
  const holds = useHoldsModule();
  const dossier = useResource(() => api.dictDossier(id), [id, version]);
  const units = useResource(() => api.listDictRefs("UNIT", true), []);
  const subcats = useResource(() => api.listDictRefs("SUBCATEGORY", true), []);
  const providers = useResource(() => api.listDictRefs("PROVIDER_KIND", true), []);
  const proofSources = useResource(() => api.listDictRefs("PROOF_SOURCE", true), []);
  const [confirm, confirmEl] = useConfirm();
  // In the URL, so a link can open a tab: Expense Rates' Rate History opens
  // Cost & evolution, where the rates' history is drawn.
  const [tab, setTab] = useUrlTab<Tab>(TABS, "Overview");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [pricing, setPricing] = React.useState(false);
  // Which usage tile's list is open, if any.
  const [drill, setDrill] = React.useState<api.DictUsageKind | null>(null);

  if (dossier.loading) return <LoadingRow label={tr("Loading 360…")} />;
  if (dossier.error) return <ErrorState message={dossier.error} />;
  if (!dossier.data)
    return (
      <EmptyState
        title={tr("Not found")}
        hint={tr("This item may have been removed.")}
      />
    );

  const d = dossier.data;
  const it = d.item;
  const u = d.usage;
  const sub = it.subcategory ? refLabel(subcats.data, it.subcategory) : null;
  // The name in the reader's language, and the other one under it.
  const name = readerName(it.label_en, it.label_fr);
  const otherName = name === it.label_fr ? it.label_en : it.label_fr;

  async function toggleActive() {
    // Deactivating says what still uses the line, at the point of commit
    // (FD-08). Activating needs no question.
    if (it.is_active) {
      const ok = await confirm({
        title: tr("Deactivate this line?"),
        body: tv(
          "It is on {{costings}} costing lines, {{cash}} payment request lines, {{invoices}} invoice lines and {{pos}} purchase order lines. Those keep it. It will no longer be offered on new documents, and Show Inactive lists it again.",
          {
            costings: num(u.costing_lines),
            cash: num(u.cash_request_lines),
            invoices: num(u.invoice_lines),
            pos: num(u.purchase_order_items),
          },
        ),
        confirmLabel: tr("Deactivate Line"),
        cancelLabel: tr("Keep It Active"),
      });
      if (!ok) return;
    }
    setBusy(true);
    setErr(null);
    try {
      await api.updateDict(id, { is_active: !it.is_active });
      dossier.reload();
      onChanged();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const usageTile = (kind: api.DictUsageKind, label: string, value: number) => {
    const mods = USAGE_MODULES[kind];
    const open = mods.length === 0 || mods.some((m) => holds(m));
    return (
      <KpiTile
        label={label}
        value={num(value)}
        onClick={open ? () => setDrill(kind) : undefined}
      />
    );
  };

  return (
    <div className="space-y-4">
      {confirmEl}
      {/* Header */}
      <div className="rounded-xl border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="num text-sm font-bold text-foreground">
                {it.code}
              </span>
              {/* h2 (not h3): PageHeader is the page's only h1, so the dossier
                  heading is the next level down (heading-order, WCAG 1.3.1). */}
              <h2 className="truncate text-lg font-semibold text-foreground">
                {name}
              </h2>
              <Pill tone={DIR_TONE[it.direction] || "mute"}>
                {dirLabel(it.direction)}
              </Pill>
              <Pill tone={it.is_active ? "ok" : "mute"}>
                {it.is_active ? trc("Active", "feminine") : trc("Inactive", "feminine")}
              </Pill>
              {/* A débours flag on a line that is not already a #D line: the
                  direction pill says it for those, and a phone showed the
                  word twice in a row (found filming the services video). */}
              {it.is_disbursement && it.direction !== "DISBURSEMENT" && (
                <Pill tone="blue">{tr("Disbursement")}</Pill>
              )}
            </div>
            <p className="mt-1 micro">
              {[
                otherName,
                categoryLabel(it.category),
                sub,
                applicabilityLabel(it.applicability_mode),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          {/* Both are PATCH /financial-dictionary/:id, which the route guards
              with `edit`: a View-only role is not offered either. The wrapper
              goes with them so no empty flex row is left behind. */}
          {can("edit") && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="ghost" onClick={() => onEdit(d.item)}>
                {tr("Edit")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                loading={busy}
                onClick={toggleActive}
              >
                {it.is_active ? tr("Deactivate") : tr("Activate")}
              </Button>
            </div>
          )}
        </div>
        {err && (
          <div className="mt-3">
            <ErrorState message={err} />
          </div>
        )}
        {d.compliance.needs_attention && (
          <div className="mt-3">
            <Callout tone="warn" title={tr("Compliance gap")}>
              {tr(
                "This line always requires a receipt but names no valid proof source. Set one so payment requests can be checked.",
              )}
            </Callout>
          </div>
        )}
      </div>

      {/* Usage KPI strip — every tile the reader may open lists the rows it
          counts, a page at a time, with a way out to the module that owns
          them (./financial-dictionary-usage). A zero opens too: "none yet" is
          an answer. A tile whose module the reader lacks shows its count only
          (FD-11): it opened on a refusal before. */}
      <KpiRow stack>
        {usageTile("costings", tr("Costings"), u.costing_lines)}
        {usageTile("cash_requests", tr("Payment Requests"), u.cash_request_lines)}
        {usageTile("invoices", tr("Invoices"), u.invoice_lines)}
        {usageTile("purchase_orders", tr("Purchase Orders"), u.purchase_order_items)}
        {usageTile("rates", trc("Rates", "price"), u.expense_rates)}
      </KpiRow>
      {drill && (
        <DictUsageDrill
          item={it}
          kind={drill}
          count={USAGE_COUNT[drill](u)}
          onClose={() => setDrill(null)}
        />
      )}

      {/* One row on a phone — see `section-tabs.tsx`. */}
      <SectionTabs
        label={tr("Charge sections")}
        value={tab}
        onChange={setTab}
        sticky
        className="mb-4"
        tabs={TABS.map((t) => ({
          value: t,
          label: trc(TAB_LABEL[t], "line"),
          // Only "Service tiers" carries a count, and only when it has one.
          count: t === "Service tiers" ? d.service_tiers.length : undefined,
        }))}
      />

      {tab === "Overview" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title={tr("Identity")}>
            <KV k={tr("Code")} v={<span className="num">{it.code}</span>} />
            <KV k={tr("Name (FR)")} v={it.label_fr || "—"} />
            <KV k={tr("Name (EN)")} v={it.label_en || "—"} />
            <KV k={trc("Direction", "line")} v={dirLabel(it.direction)} />
            <KV
              k={tr("Category")}
              v={categoryLabel(it.category) + (sub ? ` · ${sub}` : "")}
            />
            <KV
              k={tr("Applicability")}
              v={applicabilityLabel(it.applicability_mode)}
            />
          </Panel>
          <Panel title={tr("Commercials")}>
            {/* The line's own price is its STANDARD expense rate — the same
                number Expense Rates shows and costing uses (14120). The pencil
                opens the same "Set rate" dialog as that screen, and is offered
                only to someone who may edit rates: dictionary access alone
                must not change what a line costs (meeting 5, 01:17:37). */}
            <KV
              k={tr("Standard Rate")}
              v={
                <span className="inline-flex items-center gap-1.5">
                  <span>
                    {it.default_price != null
                      ? money(
                          it.default_price,
                          it.default_price_currency || it.currency || "XAF",
                        )
                      : tr("Not set")}
                    {it.default_price != null && it.default_price_from ? (
                      <span className="ml-1.5 micro">
                        {tr("since")} {dateFmt(it.default_price_from)}
                      </span>
                    ) : null}
                    {it.default_price != null &&
                    it.default_price_ttc != null ? (
                      <span className="block micro num">
                        {vatBasisLine(
                          it.default_price_ttc,
                          it.default_price,
                          it.default_price_vat_rate,
                          it.default_price_currency || it.currency || "XAF",
                        )}
                      </span>
                    ) : null}
                  </span>
                  {it.varies_by_equipment && (
                    <InfoHint label={tr("About priced per container type")}>
                      {tr("Priced per container type: set those in Expense rates.")}
                    </InfoHint>
                  )}
                  {d.capabilities?.edit_rates && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() => setPricing(true)}
                      aria-label={tr("Edit standard rate")}
                      title={tr("Edit Standard Rate")}
                    >
                      <PencilIcon width={14} height={14} />
                    </Button>
                  )}
                </span>
              }
            />
            <KV
              k={tr("Client heading")}
              v={
                dictLabel({
                  label_en: it.client_heading_en,
                  label_fr: it.client_heading_fr,
                }) || tr("Other Charges")
              }
            />
            <KV k={tr("Unit")} v={refLabel(units.data, it.unit_of_measure)} />
            <KV k={tr("Billable")} v={it.is_billable ? tr("Yes") : tr("No")} />
            <KV
              k={tr("Provider kind")}
              v={refLabel(providers.data, it.provider_kind)}
            />
            <KV k={tr("Description")} v={itemDescription(it.description) || "—"} />
          </Panel>
          <RecordDetails kind="dict" id={it.code} readWith={d} />
        </div>
      )}

      {/* Mounted only when selected: each owns its own fetch, and the spend
          query is a four-table aggregate nobody should pay for on a tab they
          are not looking at. */}
      {pricing && (
        <SetRateModal
          itemId={id}
          title={tv("{{label}}: {{value}}", { label: tr("Standard Rate"), value: name })}
          providerLabel={tr("Standard Rate")}
          providerId={null}
          containerTypeId={null}
          containerTypeLabel={null}
          current={
            it.default_price != null && it.default_price_rate_id
              ? {
                  expense_rate_id: it.default_price_rate_id,
                  rate: Number(it.default_price),
                  currency: it.default_price_currency || it.currency || "XAF",
                  effective_from: it.default_price_from || "",
                  in_force: true,
                  superseded: false,
                  price_includes_vat: it.default_price_ttc != null,
                  rate_ttc: it.default_price_ttc ?? null,
                  vat_rate_percent: it.default_price_vat_rate ?? null,
                }
              : null
          }
          onClose={() => setPricing(false)}
          onSaved={() => {
            dossier.reload();
            onChanged();
          }}
        />
      )}

      {tab === "Spend" && <SpendTab id={id} />}
      {tab === "Cost & evolution" && <CostEvolutionTab id={id} />}

      {tab === "OHADA posting" && (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                <th className="px-3 py-2">{tr("Context")}</th>
                <th className="px-3 py-2">{tr("Debit")}</th>
                <th className="px-3 py-2">{tr("Credit")}</th>
                <th className="px-3 py-2">{tr("Tax Code")}</th>
                <th className="px-3 py-2">{tr("Disbursement")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {d.posting_rules.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-4 micro">
                    {tr("No posting rules.")}
                  </td>
                </tr>
              ) : (
                d.posting_rules.map((r, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2">
                      <Pill tone="mute">{contextLabel(r.applies_context)}</Pill>
                    </td>
                    <td className="px-3 py-2 num text-xs">
                      {r.debit_account || "—"}
                      {r.debit_label ? (
                        <span className="block text-muted-foreground">
                          {r.debit_label}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 num text-xs">
                      {r.credit_account || "—"}
                      {r.credit_label ? (
                        <span className="block text-muted-foreground">
                          {r.credit_label}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {r.tax_code_id ? (
                        taxCodeLabel({ code: r.tax_code, rate_percent: r.tax_rate_percent }) || trc("Set", "state")
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {r.is_disbursement ? (
                        <Pill tone="blue">{tr("Disbursement")}</Pill>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "Service tiers" && (
        <div className="space-y-3">
          {it.applicability_mode !== "SERVICE_SCOPED" ? (
            <Callout
              tone="info"
              title={
                it.applicability_mode === "NON_OPERATIONAL"
                  ? tr("Overhead / admin")
                  : tr("Any operation")
              }
            >
              {it.applicability_mode === "NON_OPERATIONAL"
                ? tr("This line is not tied to operations, so it never appears in a service pick-list.")
                : d.service_tiers.length === 0
                  ? tr("This line can be added to any operations file. No service offers it by itself.")
                  : tr("This line can be added to any operations file. On the services below, Suggest Charges also offers it by itself.")}
            </Callout>
          ) : d.service_tiers.length === 0 ? (
            <EmptyState
              title={tr("No services yet")}
              hint={tr("Add the services this line belongs to. Tick Core for the usual ones.")}
            />
          ) : null}
          {
            // Core (offered ticked by Suggest charges) or one of the service's
            // more charges (offered unticked) — meeting 5; BASIC = core.
            (
              [
                { key: "core", title: tr("Core: offered ticked"), core: true },
                {
                  key: "more",
                  title: tr("More charges: offered unticked"),
                  core: false,
                },
              ] as const
            ).map((band) => {
              const inTier = d.service_tiers.filter(
                (s) => (s.tier === "BASIC") === band.core,
              );
              if (!inTier.length) return null;
              return (
                <div key={band.key} className="rounded-lg border">
                  <div className="border-b bg-muted/40 px-3 py-1.5 text-xs font-semibold uppercase text-muted-foreground">
                    {band.title}
                  </div>
                  <ul className="divide-y divide-border">
                    {inTier.map((s) => (
                      <li key={s.service_type_id} className="px-3 py-2 text-sm">
                        {readerName(s.name_en, s.name_fr)}
                        {s.territory ? (
                          <span className="ml-2 micro">{territoryLabel(s.territory)}</span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })
          }
        </div>
      )}

      {tab === "Compliance" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title={tr("Controls")}>
            <KV
              k={tr("Receipt requirement")}
              v={receiptLabel(d.compliance.receipt_requirement)}
            />
            <KV
              k={tr("Justification required")}
              v={d.compliance.requires_justification ? tr("Yes") : tr("No")}
            />
            <KV
              k={tr("Proof source")}
              v={refLabel(proofSources.data, d.compliance.proof_source)}
            />
          </Panel>
          <Panel title={tr("Disbursement & VAT")}>
            <KV
              k={tr("Disbursement")}
              v={
                d.compliance.is_disbursement ? (
                  <span className="inline-flex items-center gap-1.5">
                    {tr("Yes (pass-through)")}
                    <InfoHint label={tr("About VAT on a disbursement")}>
                      {tr("Re-bills the VAT-inclusive amount and adds no VAT of ours.")}
                    </InfoHint>
                  </span>
                ) : (
                  tr("No")
                )
              }
            />
            <KV
              k={tr("Shows supplier VAT")}
              v={
                d.compliance.disbursement_vat_transparent
                  ? tr("Yes: client sees VAT paid on their behalf")
                  : tr("No")
              }
            />
          </Panel>
        </div>
      )}
    </div>
  );
}

function Panel({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-foreground">{title}</h3>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}
function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-2 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className="text-foreground">{v}</span>
    </div>
  );
}
