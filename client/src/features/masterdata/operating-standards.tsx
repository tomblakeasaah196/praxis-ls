/**
 * Operating Standards (MOD-84): the lists every form picks from, on one page.
 *
 * They were a small window behind the gear of the Financial Dictionary, and the
 * carriers another behind Expense Rates. Operations, sales and the library use
 * them as much as finance does, so they stand on their own (owner, 29/12/2026),
 * and changing them is a right of its own: everyone reads, Finance and the CEO
 * change, and the company gives it to others on Roles.
 *
 * Each list has its address (`?tab=container-types`), so Ctrl+K, Praxis AI and a
 * link in another screen open the list itself. On a computer the lists stand on
 * the left; on a phone they are one box above the list.
 */
import * as React from "react";
import { customsRegime, marks } from "@praxis/shared";
import { DataList, PageHeader, type Column } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Button } from "@/components/ui/button";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { IndexRow } from "@/components/ui/index-row";
import { InfoHint } from "@/components/ui/info-hint";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/modal";
import { Pill } from "@/components/ui/pill";
import { RowActions } from "@/components/ui/row-actions";
import { Segmented } from "@/components/ui/segmented";
import { SplitPane } from "@/components/ui/split-pane";
import { useToast } from "@/components/ui/toast";
import { useConfirm } from "@/components/ui/use-confirm";
import { familyName } from "@/lib/container-types";
import { num } from "@/lib/format";
import { currentLocale, localName, screenLang, tr, tv } from "@/lib/i18n";
import * as api from "@/lib/masterdata-api";
import { useCan } from "@/lib/route-access";
import { useIsDesktop } from "@/lib/use-media-query";
import { useListOrder } from "@/lib/list-order";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import { useUrlTab } from "@/lib/use-url-tab";
import { PROVIDER_KINDS, STANDARD_GROUPS, STANDARD_LISTS, providerKindLabel, type StandardList, type StandardTab } from "./operating-standards-lists";
import { RateProviderDialog } from "./rate-provider-dialog";
import { shell } from "./shared";
import { StandardValueDialog } from "./standard-value-dialog";

const STANDARD_TABS: readonly StandardTab[] = [
  "customs-regimes", "incoterms", "container-types", "load-modes", "weight-units",
  "carriers", "provider-kinds",
  "document-types",
  "sub-categories", "units", "proof-sources", "client-headings",
];

/** Without accents or capitals: "depot" finds "Dépôt". */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const matches = (q: string, ...texts: (string | null | undefined)[]) => {
  const hay = fold(texts.filter(Boolean).join(" "));
  return fold(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

/** The name in the reader's language, with the other one under it: both are printed. */
function BothNames({ en, fr, children }: { en?: string | null; fr: string; children?: React.ReactNode }) {
  const mine = localName(en, fr);
  const other = screenLang() === "fr" ? en : fr;
  return (
    <span className="block min-w-0">
      <span className="font-medium text-foreground">{mine}</span>
      {other && other !== mine && <span className="block text-xs text-muted-foreground">{other}</span>}
      {children}
    </span>
  );
}

const State = ({ row }: { row: { is_system?: boolean; is_active?: boolean } }) => (
  <span className="flex flex-wrap justify-end gap-1 sm:justify-start">
    {row.is_active === false ? <Pill tone="mute">{tr("Inactive")}</Pill> : <Pill tone="ok">{tr("Active")}</Pill>}
    {row.is_system && <Pill tone="mute">{tr("System")}</Pill>}
  </span>
);

/** What stands above every list: its name, what it is for, the search, and the button that adds one. */
function ListHead({ list, count, q, onSearch, filters, onAdd }: {
  list: StandardList;
  count: number | null;
  q: string;
  onSearch: (q: string) => void;
  filters?: React.ReactNode;
  onAdd?: () => void;
}) {
  const name = tr(list.label);
  return (
    <div className="mb-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <h2 className="text-lg font-semibold text-foreground">{name}</h2>
          <InfoHint label={tv("About {{name}}", { name })}>{tr(list.about)}</InfoHint>
          {count !== null && <span className="micro num ml-1">{num(count)}</span>}
        </div>
        {onAdd && <Button onClick={onAdd}>{tr(list.add)}</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label={tv("Search {{name}}", { name })}
          placeholder={tr("Code or name")}
          value={q}
          onChange={(e) => onSearch(e.target.value)}
          className="w-full sm:max-w-xs"
        />
        {filters}
      </div>
    </div>
  );
}

const nothing = (q: string, canAdd: boolean) =>
  q
    ? { title: tv("Nothing matches “{{q}}”.", { q }) }
    : { title: tr("Nothing yet"), hint: canAdd ? tr("Add your first value.") : undefined }; // @prose:keep what an empty list says, a sentence here as everywhere

const WHAT_STOPS = "Forms stop offering it. What already uses it keeps it, and you can activate it again.";

/** A list of `dictionary_ref`: the regimes, the containers, the documents, the units. */
function RefList({ list }: { list: StandardList & { kind: api.DictRefKind } }) {
  const { kind } = list;
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const can = useCan("MOD-84");
  const res = useResource(() => api.listDictRefs(kind, true), [kind]);
  const [q, setQ] = React.useState("");
  const [dir, setDir] = React.useState("");
  const [editing, setEditing] = React.useState<api.DictRef | "new" | null>(null);
  const isRegime = kind === "CUSTOMS_REGIME";
  const isContainer = kind === "CONTAINER_TYPE";
  const isIncoterm = kind === "INCOTERM";
  const isWeight = kind === "WEIGHT_UNIT";
  const all = React.useMemo(() => res.data || [], [res.data]);
  const way = (r: api.DictRef) => customsRegime.direction(r.code, r.extra);
  const rows = all.filter(
    (r) =>
      (!dir || way(r) === dir) &&
      matches(q, r.code, r.name_fr, r.name_en, r.extra?.camcis, r.extra?.when_en, r.extra?.when_fr, r.extra?.size, ...(r.extra?.aliases ?? [])),
  );
  // Only this list has an order a client reads (meeting 6, G2).
  const ordered = kind === "CLIENT_HEADING" && !q && can("edit");

  async function toggle(r: api.DictRef) {
    const on = r.is_active !== false;
    const name = localName(r.name_en, r.name_fr);
    if (on && !(await confirm({ title: tv("Deactivate {{name}}?", { name }), body: tr(WHAT_STOPS), confirmLabel: tr("Deactivate") }))) return;
    try {
      await api.updateDictRef(r.ref_id, { is_active: !on });
      res.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  /** Every row is renumbered in steps of 10, so a move is exact even where two tied. */
  async function shift(r: api.DictRef, by: -1 | 1) {
    const next = [...all];
    const from = next.indexOf(r);
    [next[from], next[from + by]] = [next[from + by], next[from]];
    try {
      for (const [i, x] of next.entries()) {
        if (x.sort_order !== (i + 1) * 10) await api.updateDictRef(x.ref_id, { sort_order: (i + 1) * 10 });
      }
      toast.success(tr("Family order saved"));
      res.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  const columns: Column<api.DictRef>[] = [
    ...(isRegime
      ? [
          { key: "camcis", label: "CAMCIS", className: "num font-semibold", render: (r: api.DictRef) => r.extra?.camcis || "—" },
          { key: "code", label: tr("Old Code"), className: "num", render: (r: api.DictRef) => (r.code === r.extra?.camcis ? "—" : r.code) },
        ]
      : [{ key: "code", label: tr("Code"), className: "num", render: (r: api.DictRef) => r.code }]),
    { key: "name", label: tr("Name"), render: (r) => <BothNames en={r.name_en} fr={r.name_fr} /> },
    ...(isRegime
      ? [{ key: "direction", label: tr("Direction"), className: "whitespace-nowrap", render: (r: api.DictRef) => (way(r) === "IMPORT" ? tr("Import") : way(r) === "EXPORT" ? tr("Export") : "—") }]
      : []),
    ...(isIncoterm
      ? [{ key: "sea", label: tr("Transport"), render: (r: api.DictRef) => (r.extra?.sea_only ? tr("Sea and Inland Waterway Only") : tr("Any Transport")) }]
      : []),
    ...(isWeight
      ? [
          { key: "symbol", label: tr("Symbol"), className: "num", render: (r: api.DictRef) => r.extra?.symbol || "—" },
          { key: "kg", label: tr("Kilograms in One"), className: "num text-right", render: (r: api.DictRef) => (r.extra?.kg ? r.extra.kg.toLocaleString(currentLocale(), { maximumFractionDigits: 8 }) : "—") },
        ]
      : []),
    ...(isRegime || isIncoterm
      ? [
          {
            key: "when", label: tr("When to Use It"), className: "min-w-[14rem] max-w-md whitespace-normal text-muted-foreground",
            render: (r: api.DictRef) => localName(r.extra?.when_en, r.extra?.when_fr) || "—",
          },
        ]
      : []),
    ...(isContainer
      ? [
          {
            // A wrong TEU is otherwise invisible until a capacity report is wrong.
            key: "teu", label: tr("TEU"), className: "num text-right",
            render: (r: api.DictRef) => (r.extra?.teu ? num(r.extra.teu) : <span className="text-destructive">{tr("no TEU")}</span>),
          },
          { key: "size", label: tr("Size Key"), className: "num", render: (r: api.DictRef) => r.extra?.size || "—" },
          { key: "family", label: tr("Family"), render: (r: api.DictRef) => (r.extra?.family ? familyName(r.extra.family) : "—") },
          { key: "marks", label: tr("Marks Token"), className: "num", render: (r: api.DictRef) => marks.marksTokenFor(r) },
        ]
      : []),
    { key: "state", label: tr("Status"), render: (r) => <State row={r} /> },
    ...(can("edit")
      ? [
          {
            key: "_a", label: "",
            render: (r: api.DictRef) => {
              const name = localName(r.name_en, r.name_fr);
              const at = all.indexOf(r);
              return (
                <RowActions>
                  {ordered && (
                    <>
                      <Button size="sm" variant="ghost" disabled={at === 0} aria-label={tv("{{label}}: {{value}}", { label: tr("Move Up"), value: name })} onClick={() => void shift(r, -1)}>
                        ↑
                      </Button>
                      <Button size="sm" variant="ghost" disabled={at === all.length - 1} aria-label={tv("{{label}}: {{value}}", { label: tr("Move Down"), value: name })} onClick={() => void shift(r, 1)}>
                        ↓
                      </Button>
                    </>
                  )}
                  <Button size="sm" variant="outline" aria-label={tv("{{label}}: {{value}}", { label: tr("Edit"), value: name })} onClick={() => setEditing(r)}>
                    {tr("Edit")}
                  </Button>
                  <Button size="sm" variant="ghost" aria-label={tv("{{label}}: {{value}}", { label: r.is_active === false ? tr("Activate") : tr("Deactivate"), value: name })} onClick={() => void toggle(r)}>
                    {r.is_active === false ? tr("Activate") : tr("Deactivate")}
                  </Button>
                </RowActions>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <>
      {confirmDialog}
      <ListHead
        list={list}
        count={res.data ? rows.length : null}
        q={q}
        onSearch={setQ}
        onAdd={can("create") ? () => setEditing("new") : undefined}
        filters={
          isRegime && (
            <Segmented
              label={tr("Direction Filter")}
              value={dir}
              onChange={setDir}
              options={[
                { value: "", label: tr("All") },
                { value: "IMPORT", label: tr("Import") },
                { value: "EXPORT", label: tr("Export") },
              ]}
            />
          )
        }
      />
      <DataList
        columns={columns}
        rows={res.data ? rows : null}
        loading={res.loading && !res.data}
        error={res.error}
        rowKey={(r) => r.ref_id}
        empty={nothing(q, can("create"))}
      />
      {editing && (
        <StandardValueDialog
          kind={kind}
          row={editing === "new" ? null : editing}
          families={all.map((r) => r.extra?.family).filter((x): x is string => !!x)}
          onClose={() => setEditing(null)}
          onSaved={() => res.reload()}
        />
      )}
    </>
  );
}

/** The carriers and the authorities: who a rate can be set for. */
function CarrierList({ list }: { list: StandardList }) {
  const toast = useToast();
  const [confirm, confirmDialog] = useConfirm();
  const can = useCan("MOD-84");
  const { sort, ...order } = useListOrder("/rate-providers", "", { opensAs: tr("By Kind") });
  const res = useList<api.RateProvider>("/rate-providers", { sort });
  const [q, setQ] = React.useState("");
  const [kind, setKind] = React.useState<api.RateProviderKind | "">("");
  const [editing, setEditing] = React.useState<api.RateProvider | "new" | null>(null);
  const rows = (res.rows || []).filter((r) => (!kind || r.kind === kind) && matches(q, r.code, r.name, r.carrier_code, r.country_code, tr(providerKindLabel(r.kind))));

  async function toggle(r: api.RateProvider) {
    const on = r.is_active !== false;
    // Deactivating stops new costings using its rates, so it asks first and says so (services audit D2).
    if (on && !(await confirm({
      title: tv("Deactivate {{name}}?", { name: r.name }),
      body: tr("New costings stop using its rates. Costings already made keep their figures."),
      confirmLabel: tr("Deactivate"),
    }))) return;
    try {
      await api.updateRateProvider(r.rate_provider_id, { is_active: !on });
      res.reload();
    } catch (e) {
      toast.error(errMsg(e));
    }
  }

  const columns: Column<api.RateProvider>[] = [
    { key: "name", label: tr("Name"), sort: "name", sortAs: "name", className: "font-medium", render: (r) => r.name },
    { key: "kind", label: tr("Kind"), render: (r) => tr(providerKindLabel(r.kind)) },
    { key: "code", label: tr("Code"), className: "num", render: (r) => r.code },
    { key: "carrier_code", label: tr("Carrier Code"), className: "num", render: (r) => r.carrier_code || "—" },
    { key: "country_code", label: tr("Country"), className: "num", render: (r) => r.country_code || "—" },
    { key: "state", label: tr("Status"), render: (r) => <State row={r} /> },
    ...(can("edit")
      ? [
          {
            key: "_a", label: "",
            render: (r: api.RateProvider) => (
              <RowActions>
                <Button size="sm" variant="outline" aria-label={tv("{{label}}: {{value}}", { label: tr("Edit"), value: r.name })} onClick={() => setEditing(r)}>
                  {tr("Edit")}
                </Button>
                <Button size="sm" variant="ghost" aria-label={tv("{{label}}: {{value}}", { label: r.is_active === false ? tr("Activate") : tr("Deactivate"), value: r.name })} onClick={() => void toggle(r)}>
                  {r.is_active === false ? tr("Activate") : tr("Deactivate")}
                </Button>
              </RowActions>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      {confirmDialog}
      <ListHead
        list={list}
        count={res.rows ? rows.length : null}
        q={q}
        onSearch={setQ}
        onAdd={can("create") ? () => setEditing("new") : undefined}
        filters={
          <div className="w-full sm:w-52">
            <Select aria-label={tr("Kind")} value={kind} onChange={(e) => setKind(e.target.value as api.RateProviderKind | "")}>
              <option value="">{tr("Every kind")}</option>
              {PROVIDER_KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {tr(k.label)}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      <DataList
        columns={columns}
        rows={res.rows ? rows : null}
        loading={res.loading}
        error={res.error}
        order={order}
        rowKey={(r) => r.rate_provider_id}
        empty={nothing(q, can("create"))}
      />
      {editing && (
        <RateProviderDialog
          row={editing === "new" ? null : editing}
          kind={kind || undefined}
          onClose={() => setEditing(null)}
          onSaved={() => res.reload()}
        />
      )}
    </>
  );
}

export function OperatingStandardsPage() {
  const [tab, setTab] = useUrlTab<StandardTab>(STANDARD_TABS, "customs-regimes");
  const isDesktop = useIsDesktop();
  const can = useCan("MOD-84");
  const list = STANDARD_LISTS.find((l) => l.tab === tab)!;
  // Keyed by the list, so a search typed on one is not carried to the next.
  const open = list.kind ? <RefList key={tab} list={{ ...list, kind: list.kind }} /> : <CarrierList key={tab} list={list} />;

  return (
    <section className={shell}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Operating Standards")}
        description={
          can("edit")
            ? tr("The lists every form picks from. A change here shows on every file, quotation and rate at once.")
            : tr("The lists every form picks from. You can read them; whoever holds the Operating Standards right changes them.")
        }
      />
      <HubTabs />
      {isDesktop ? (
        <SplitPane storageKey="master.standards" label={tr("Width of the lists")} defaultSize={240} min={200} max={360} recordKey={tab}>
          <IndexPane>
            <IndexList>
              {STANDARD_GROUPS.map((g) => (
                <div key={g.label} role="group" aria-label={tr(g.label)} className="pb-2">
                  <p className="micro px-3 pb-1 pt-2">{tr(g.label)}</p>
                  {g.lists.map((l) => (
                    <IndexRow key={l.tab} selected={l.tab === tab} onClick={() => setTab(l.tab)}>
                      {tr(l.label)}
                    </IndexRow>
                  ))}
                </div>
              ))}
            </IndexList>
          </IndexPane>
          <div className="min-w-0">{open}</div>
        </SplitPane>
      ) : (
        <div className="space-y-4">
          <Select
            aria-label={tr("List")}
            value={tab}
            onValueChange={(v) => setTab(v as StandardTab)}
            options={STANDARD_GROUPS.flatMap((g) => g.lists.map((l) => ({ value: l.tab, label: tr(l.label), group: tr(g.label) })))}
          />
          {open}
        </div>
      )}
    </section>
  );
}
