/**
 * Financial dictionary 360 — the two money tabs.
 *
 *   Spend             what this line cost us over a period, through three lenses
 *   Cost & evolution  how its rate has moved, on the effective-dated history
 *
 * WHY THREE LENSES AND NOT ONE NUMBER. "How much does this line cost us?" has
 * three honest answers and they belong to different people: the planner's
 * (what a costing sheet estimated), the treasurer's (what has been committed to
 * a third party on an open PO or an approved cash request), and the
 * accountant's (what the ledger says was posted). The headline is ACTUAL,
 * because it is the only one that has happened; the gap to COMMITTED is the
 * useful signal — money promised and not yet posted is either work in flight or
 * a document nobody closed.
 *
 * THE CHART IS INLINE SVG, no chart library. It is a grouped bar per month with
 * a value axis, which is the whole requirement, and every colour is a theme
 * token (`rgb(var(--…))`) so it is correct in both themes without a second
 * palette. The precedent is the Sparkline in settings/currencies.tsx.
 *
 * ACCESSIBILITY. The chart is `role="img"` with a full `aria-label` summarising
 * the period, and the same numbers are ALSO in the month table below it — the
 * table is the accessible version of the chart, not a duplicate. Panels are
 * <h3> under the dossier's <h2> (heading-order, WCAG 1.3.1).
 */
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { localName, tr, tv, tn, trc } from "@/lib/i18n";
import { AccessLink } from "@/components/ui/access-link";
import { InfoHint } from "@/components/ui/info-hint";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Callout } from "@/components/ui/callout";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { useListPaged, useResource } from "@/lib/use-resource";
import {
  KpiDetailsModal,
  KPI_PAGE_SIZE,
  type KpiDetailRow,
} from "@/components/kpi-details-modal";
import { money, num, dateFmt, monthFmt, enumLabel, percentFmt } from "@/lib/format";
import * as api from "@/lib/masterdata-api";
import { recordedBy } from "@/features/costing/cost-words";
import { OperationsFilePicker, type PickedFile } from "@/components/operations/file-picker";
import {
  CASH_REQUEST_ROUTE,
  COSTING_ROUTE,
  PURCHASE_ORDER_ROUTE,
} from "./financial-dictionary-usage";
import { useCanOpenRoute } from "@/lib/route-access";

/* ── Period picker ────────────────────────────────────────────────────────── */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const startOfMonth = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/**
 * The presets an operator actually asks for, resolved to concrete days here so
 * the request is always explicit. "Custom" hands the two dates to the user.
 */
export type PeriodPreset = "month" | "quarter" | "year" | "custom";
const PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: "month", label: "This month" },
  { value: "quarter", label: "Quarter" },
  { value: "year", label: "12 months" },
  { value: "custom", label: "Custom" },
];

function presetRange(
  preset: PeriodPreset,
  today = new Date(),
): { from: string; to: string } {
  const to = iso(today);
  if (preset === "month") return { from: iso(startOfMonth(today)), to };
  if (preset === "quarter") {
    const q = Math.floor(today.getUTCMonth() / 3) * 3;
    return { from: iso(new Date(Date.UTC(today.getUTCFullYear(), q, 1))), to };
  }
  // 12 months = 11 back + the 1st, so the current month is the twelfth.
  return {
    from: iso(
      new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 11, 1)),
    ),
    to,
  };
}

function PeriodPicker({
  preset,
  from,
  to,
  onPreset,
  onFrom,
  onTo,
}: {
  preset: PeriodPreset;
  from: string;
  to: string;
  onPreset: (p: PeriodPreset) => void;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Segmented
        label={tr("Period")}
        value={preset}
        onChange={(v) => onPreset(v as PeriodPreset)}
        options={PRESETS.map((p) => ({ ...p, label: tr(p.label) }))}
      />
      {preset === "custom" && (
        <>
          <DateField
            aria-label={tr("Period From")}
            value={from}
            onChange={onFrom}
            className="w-40"
          />
          <span className="micro">{tr("to")}</span>
          <DateField
            aria-label={tr("Period To")}
            value={to}
            onChange={onTo}
            className="w-40"
          />
        </>
      )}
      {preset !== "custom" && (
        <span className="micro">
          {dateFmt(from)} {tr("to")} {dateFmt(to)}
        </span>
      )}
    </div>
  );
}

/* ── The grouped bar chart ────────────────────────────────────────────────── */

const LENSES: { key: api.SpendLens; label: string; stroke: string }[] = [
  {
    key: "estimated",
    label: "Estimated",
    stroke: "var(--muted-foreground)",
  },
  { key: "committed", label: "Committed", stroke: "rgb(var(--warn))" },
  { key: "actual", label: "Actual", stroke: "var(--primary)" },
];

/**
 * Grouped bars, one group per month, three bars per group.
 *
 * Bars rather than lines because the months are discrete buckets, not samples
 * of a continuous quantity — a line implies a value between March and April and
 * there isn't one. Widths are computed from the month count so twelve months
 * and three months both fill the frame.
 */
function SpendChart({
  months,
  currency,
}: {
  months: api.SpendMonth[];
  currency: string;
}) {
  const w = 720;
  const h = 200;
  const padL = 8;
  const padB = 26;
  const padT = 10;
  const max = Math.max(
    1,
    ...months.flatMap((m) => [m.estimated, m.committed, m.actual]),
  );
  const plotH = h - padB - padT;
  const groupW = (w - padL * 2) / Math.max(months.length, 1);
  const barW = Math.max(2, Math.min(14, (groupW - 6) / 3));

  const label =
    `${tv("Spend by month, {{currency}}.", { currency })} ` +
    months
      .map((m) =>
        tv("{{month}}: actual {{actual}}, committed {{committed}}, estimated {{estimated}}", {
          month: monthFmt(m.month),
          actual: num(Math.round(m.actual)),
          committed: num(Math.round(m.committed)),
          estimated: num(Math.round(m.estimated)),
        }),
      )
      .join("; ");

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full"
      role="img"
      aria-label={label}
      preserveAspectRatio="none"
    >
      {/* Baseline + a single mid gridline: two references are enough to read a
          bar against, and more would crowd a 200px frame. */}
      <line
        x1={padL}
        y1={padT + plotH}
        x2={w - padL}
        y2={padT + plotH}
        stroke="var(--border)"
        strokeWidth="1"
      />
      <line
        x1={padL}
        y1={padT + plotH / 2}
        x2={w - padL}
        y2={padT + plotH / 2}
        stroke="var(--border)"
        strokeWidth="0.5"
        strokeDasharray="3 3"
      />
      {months.map((m, i) => {
        const gx = padL + i * groupW;
        return (
          <g key={m.month}>
            {LENSES.map((lens, j) => {
              const v = m[lens.key];
              const barH = max === 0 ? 0 : (v / max) * plotH;
              return (
                <rect
                  key={lens.key}
                  x={gx + (groupW - barW * 3 - 4) / 2 + j * (barW + 2)}
                  y={padT + plotH - barH}
                  width={barW}
                  height={Math.max(barH, v > 0 ? 1 : 0)}
                  fill={lens.stroke}
                  opacity={lens.key === "actual" ? 1 : 0.55}
                  rx="1"
                />
              );
            })}
            {/* Every other label when the axis is crowded, so they never overlap. */}
            {(months.length <= 8 || i % 2 === 0) && (
              <text
                x={gx + groupW / 2}
                y={h - 8}
                textAnchor="middle"
                fontSize="9"
                fill="var(--muted-foreground)"
              >
                {monthFmt(m.month)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground">
      {LENSES.map((l) => (
        <li key={l.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{
              background: l.stroke,
              opacity: l.key === "actual" ? 1 : 0.55,
            }}
          />
          {tr(l.label)}
        </li>
      ))}
    </ul>
  );
}

/* ── Spend tab ────────────────────────────────────────────────────────────── */

/**
 * Deep-link + label per document type — `Map`s, not object literals, and looked
 * up with an explicit fallback.
 *
 * `doc_type` arrives from the server, and TypeScript's union type is a
 * compile-time claim about it, not a runtime guarantee. Two things follow from
 * indexing a plain object with it:
 *
 *   - a value outside the four keys yields `undefined`, and `DOC_ROUTE[t](doc)`
 *     then throws "is not a function", taking down the whole tab over one
 *     unrecognised row — a new document type added server-side would do it;
 *   - the lookup walks the prototype chain, so `doc_type: "constructor"`
 *     resolves to `Object` and CALLS it. That is the dynamic-method-call class
 *     CodeQL's security-extended pack flags, and it is a real hole rather than
 *     a theoretical one: this value crosses a trust boundary.
 *
 * A `Map` has no prototype chain to walk into, and `?? fallback` degrades an
 * unknown type to an inert link instead of an exception.
 */
const DOC_ROUTE = new Map<string, (d: api.SpendDocument) => string>([
  // The record 360s, the same place the usage tiles open. (This used to be
  // `/costing/sheets?focus=`, which is no section of the costing hub — the link
  // landed on the costing list with the sheet nowhere in it.)
  ["costing", (d) => `${COSTING_ROUTE}/${encodeURIComponent(d.doc_id)}`],
  [
    "purchase_order",
    (d) => `${PURCHASE_ORDER_ROUTE}?focus=${encodeURIComponent(d.doc_id)}`,
  ],
  [
    "cash_request",
    (d) => `${CASH_REQUEST_ROUTE}/${encodeURIComponent(d.doc_id)}`,
  ],
  [
    "cost_entry",
    (d) =>
      d.dossier_id
        ? `/operations/files?focus=${d.dossier_id}`
        : "/costing/cost-tracking",
  ],
]);
const DOC_LABEL = new Map<string, string>([
  ["costing", "Costing"],
  ["purchase_order", "Purchase Order"],
  ["cash_request", "Payment Request"],
  ["cost_entry", "Cost Entry"],
]);
/** Where a drill-in row points. An unknown type gets no link target, not a crash. */
const docHref = (d: api.SpendDocument) =>
  DOC_ROUTE.get(String(d.doc_type))?.(d);
const docLabel = (d: api.SpendDocument) =>
  tr(DOC_LABEL.get(String(d.doc_type)) ?? "Document");

/** What stands under a document's name: a cost says what recorded it. */
const docWords = (d: api.SpendDocument) =>
  d.doc_type === "cost_entry" ? recordedBy({ category: d.label }) : d.label;

const LENS_NAME: Record<api.SpendLens, string> = {
  actual: "Actual",
  committed: "Committed",
  estimated: "Estimated",
};
const lensName = (l: api.SpendLens) => tr(LENS_NAME[l]);

/** Where the document stands. A recorded cost has no status of its own. */
const docState = (d: api.SpendDocument) =>
  (d.doc_type === "cost_entry" ? "" : d.status) || lensName(d.lens);

/** A document's amount in its own currency, and in the base when it differs
 *  (services audit FD-10: the totals are in the base, so the rows say so). */
function DocAmount({ doc, base }: { doc: api.SpendDocument; base: string }) {
  const own = doc.currency || base;
  return (
    <>
      {money(doc.amount, own)}
      {own !== base && doc.amount_base != null ? (
        <span className="block text-muted-foreground">
          {money(doc.amount_base, base)}
        </span>
      ) : null}
    </>
  );
}

/** Pill tone for a document's lens — the same three the chart's legend uses. */
const lensTone = (lens: api.SpendLens) =>
  lens === "actual" ? "ok" : lens === "committed" ? "warn" : "mute";

/** What each Spend tile opens. `lens` absent is every lens (Documents). */
type SpendDrillKind = "actual" | "committed" | "estimated" | "all";
const SPEND_DRILL: Record<
  SpendDrillKind,
  {
    title: string;
    description: string;
    viewAll?: { label: string; href: string };
  }
> = {
  actual: {
    title: "Actual",
    description: "Ledger cost entries in this period: what was really posted.",
    viewAll: { label: "View More in Cost Tracking", href: "/costing/cost-tracking" },
  },
  committed: {
    title: "Committed",
    description:
      "Purchase-order lines and approved cash-request lines in this period: promised to a third party, posted or not.",
  },
  estimated: {
    title: "Estimated",
    description: "Costing-sheet lines in this period: what was planned.",
    viewAll: { label: "View More in Costing", href: COSTING_ROUTE },
  },
  all: {
    title: "Documents",
    description: "Every document behind this period's figures, all three lenses.",
  },
};

/**
 * The documents behind a Spend tile, a page at a time.
 *
 * The list under the chart stops at the 100 newest; a tile's figure does not,
 * so the tiles read GET /:id/spend/documents — the same rows, the same window
 * and file filter, one lens, with the true total. "Committed · of 340" is then
 * the 340 lines that figure was added up from.
 */
function SpendDocsDrill({
  id,
  code,
  kind,
  range,
  dossierId,
  currency,
  onClose,
}: {
  id: string;
  code: string;
  kind: SpendDrillKind;
  range: { from: string; to: string };
  dossierId: string | null;
  currency: string;
  onClose: () => void;
}) {
  const spec = SPEND_DRILL[kind];
  const [page, setPage] = React.useState(0);
  const list = useListPaged<api.SpendDocument>(api.dictSpendDocsPath(id), {
    page,
    pageSize: KPI_PAGE_SIZE,
    from: range.from,
    to: range.to,
    dossier_id: dossierId ?? undefined,
    lens: kind === "all" ? undefined : kind,
  });
  const rows: KpiDetailRow[] = (list.rows || []).map((doc, i) => ({
    id: `${doc.doc_type}-${doc.doc_id}-${page}-${i}`,
    href: docHref(doc),
    cells: [
      <span key="n">
        <span className="num whitespace-nowrap font-medium">
          {doc.doc_number || docLabel(doc)}
        </span>
        {docWords(doc) ? (
          <>
            <br />
            <span className="inline-block text-xs font-normal text-muted-foreground">
              {docWords(doc)}
            </span>
          </>
        ) : null}
      </span>,
      <span key="d" className="whitespace-nowrap">
        {dateFmt(doc.doc_date)}
      </span>,
      <span key="f" className="num whitespace-nowrap">
        {doc.dossier_ref || "—"}
      </span>,
      <Pill key="s" tone={lensTone(doc.lens)}>
        {docState(doc)}
      </Pill>,
      <span key="a" className="num whitespace-nowrap">
        <DocAmount doc={doc} base={currency} />
      </span>,
    ],
  }));
  return (
    <KpiDetailsModal
      open
      onClose={onClose}
      title={`${tr(spec.title)} · ${code}`}
      description={`${tr(spec.description)} ${tv("From {{from}} to {{to}}.", { from: dateFmt(range.from), to: dateFmt(range.to) })}`}
      headers={[
        { label: tr("Document") },
        { label: tr("Date") },
        { label: tr("File") },
        { label: tr("Status") },
        { label: tr("Amount"), right: true },
      ]}
      rows={rows}
      emptyLabel={tr("No documents in this period.")}
      loading={list.loading}
      error={list.error}
      paging={{
        page,
        pageSize: KPI_PAGE_SIZE,
        total: list.total,
        onPageChange: setPage,
      }}
      viewAll={
        spec.viewAll
          ? { ...spec.viewAll, label: tr(spec.viewAll.label) }
          : undefined
      }
      size="wide"
    />
  );
}

export function SpendTab({ id }: { id: string }) {
  const [preset, setPreset] = React.useState<PeriodPreset>("year");
  const [range, setRange] = React.useState(() => presetRange("year"));
  const [lensFilter, setLensFilter] = React.useState<"" | api.SpendLens>("");
  // One operations file only (meeting 5, 01:23:15 — "filter per file, so you
  // see everything spent on that file"). Null = every file.
  const [file, setFile] = React.useState<PickedFile | null>(null);
  // Which tile's documents are open, if any.
  const [drill, setDrill] = React.useState<SpendDrillKind | null>(null);

  // A preset writes concrete dates so the request is always explicit; custom
  // leaves whatever the user typed alone.
  const choosePreset = (p: PeriodPreset) => {
    setPreset(p);
    if (p !== "custom") setRange(presetRange(p));
  };

  const spend = useResource(
    () => api.dictSpend(id, { from: range.from, to: range.to, dossier_id: file?.dossier_id ?? null }),
    [id, range.from, range.to, file?.dossier_id],
  );

  if (spend.loading) return <LoadingRow label={tr("Loading spend…")} />;
  if (spend.error) return <ErrorState message={spend.error} />;
  if (!spend.data)
    return (
      <EmptyState
        title={tr("No spend data")}
        hint={tr("This item has not been used on a document yet.")}
      />
    );

  const d = spend.data;
  // Every figure is in the company's base currency (services audit FD-10):
  // the server converts each document before it adds them up.
  const cur = d.currency || d.item.currency || "XAF";
  const hidden = new Set(d.hidden ?? []);
  const docs = lensFilter
    ? d.documents.filter((x) => x.lens === lensFilter)
    : d.documents;
  const nothing =
    d.totals.estimated === 0 &&
    d.totals.committed === 0 &&
    d.totals.actual === 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PeriodPicker
          preset={preset}
          from={range.from}
          to={range.to}
          onPreset={choosePreset}
          onFrom={(v) => {
            setPreset("custom");
            setRange((r) => ({ ...r, from: v }));
          }}
          onTo={(v) => {
            setPreset("custom");
            setRange((r) => ({ ...r, to: v }));
          }}
        />
        <div className="min-w-[15rem]">
          <OperationsFilePicker
            id={`spend-file-${id}`}
            label={tr("Operations file")}
            placeholder={tr("Every file: search ref, client, B/L…")}
            value={file?.dossier_id ?? null}
            onSelect={(f) => setFile(f)}
            onClear={() => setFile(null)}
          />
        </div>
        <Legend />
      </div>

      {/* Headline = actual. The other two tiles are context for it, which is why
          the variance is stated on the committed tile rather than as a fourth.
          Every tile opens the documents it was added up from (SpendDocsDrill). */}
      {hidden.size > 0 && (
        <Callout tone="info" title={tr("Some figures are not in your access")}>
          {tv("Not shown: {{lenses}}.", {
            lenses: [...hidden].map(lensName).join(", "),
          })}
        </Callout>
      )}
      {d.unconverted && d.unconverted.count > 0 && (
        <Callout tone="warn" title={tr("Some documents are left out of the totals")}>
          {tv(
            "{{n}} document(s) in {{currencies}} have no exchange rate to {{base}} for their date.",
            {
              n: d.unconverted.count,
              currencies: d.unconverted.currencies.join(", "),
              base: cur,
            },
          )}
        </Callout>
      )}
      <KpiRow stack>
        {!hidden.has("actual") && (
          <KpiTile
            label={tv("Actual ({{cur}})", { cur })}
            value={money(d.totals.actual, cur)}
            hint={tv("{{n}} ledger entries", { n: num(d.totals.actual_count) })}
            onClick={() => setDrill("actual")}
          />
        )}
        {!hidden.has("committed") && (
          <KpiTile
            label={tr("Committed")}
            value={money(d.totals.committed, cur)}
            // Below zero, more was posted than ever promised (a bill with no purchase order).
            hint={
              hidden.has("actual") || d.totals.variance_committed_actual <= 0
                ? undefined
                : tv("{{amount}} not yet posted", {
                    amount: money(d.totals.variance_committed_actual, cur),
                  })
            }
            onClick={() => setDrill("committed")}
          />
        )}
        {!hidden.has("estimated") && (
          <KpiTile
            label={tr("Estimated")}
            value={money(d.totals.estimated, cur)}
            hint={tv("{{n}} costing lines", {
              n: num(d.totals.estimated_count),
            })}
            onClick={() => setDrill("estimated")}
          />
        )}
        {/* The three lenses' counts, not the list's length: the list below
            stops at the 100 newest, and this tile used to say 100 for a period
            with 340 documents in it. */}
        <KpiTile
          label={tr("Documents")}
          value={num(
            d.totals.actual_count +
              d.totals.committed_count +
              d.totals.estimated_count,
          )}
          hint={`${dateFmt(d.period.from)} ${tr("to")} ${dateFmt(d.period.to)}`}
          onClick={() => setDrill("all")}
        />
      </KpiRow>
      {drill && (
        <SpendDocsDrill
          id={id}
          code={d.item.code}
          kind={drill}
          range={d.period}
          dossierId={file?.dossier_id ?? null}
          currency={cur}
          onClose={() => setDrill(null)}
        />
      )}

      {nothing ? (
        <EmptyState
          title={tr("No spend in this period")}
          hint={tr(
            "Widen the period, or this line has not been costed, ordered or posted yet.",
          )}
        />
      ) : (
        <div className="rounded-xl border bg-card p-4">
          <h3 className="mb-3 text-sm font-semibold text-foreground">
            {tr("By Month")}
          </h3>
          <SpendChart months={d.months} currency={cur} />
          <div className="mt-3 max-h-56 overflow-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {tv("Spend per month for {{code}}, in {{cur}}", {
                  code: d.item.code,
                  cur,
                })}
              </caption>
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <th scope="col" className="px-3 py-2">
                    {tr("Month")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {tr("Estimated")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {tr("Committed")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {tr("Actual")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.months.map((m) => (
                  <tr
                    key={m.month}
                    className={
                      m.actual === 0 && m.committed === 0 && m.estimated === 0
                        ? "text-muted-foreground"
                        : ""
                    }
                  >
                    <td className="px-3 py-1.5 num text-xs">{monthFmt(m.month)}</td>
                    <td className="px-3 py-1.5 num text-right text-xs">
                      {money(m.estimated, cur)}
                    </td>
                    <td className="px-3 py-1.5 num text-right text-xs">
                      {money(m.committed, cur)}
                    </td>
                    <td className="px-3 py-1.5 num text-right text-xs font-semibold text-foreground">
                      {money(m.actual, cur)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Drill-in. Rows deep-link to the module that OWNS the document rather
          than opening a modal here — the convention party-360.tsx documents. */}
      <div className="rounded-xl border bg-card p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-foreground">
            {tr("Underlying Documents")}
          </h3>
          <Segmented
            label={tr("Lens Filter")}
            value={lensFilter}
            onChange={(v) => setLensFilter(v as "" | api.SpendLens)}
            options={[
              { value: "", label: tr("All") },
              ...LENSES.filter((l) => !hidden.has(l.key)).map((l) => ({
                value: l.key,
                label: tr(l.label),
              })),
            ]}
          />
        </div>
        {docs.length === 0 ? (
          <p className="micro">
            {lensFilter
              ? tr("No documents in this period for this lens.")
              : tr("No documents in this period.")}
          </p>
        ) : (
          <div className="max-h-72 overflow-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {tr("Documents behind the spend figures")}
              </caption>
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <th scope="col" className="px-3 py-2">
                    {tr("Date")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {tr("Document")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {tr("File")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {tr("Status")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {tr("Amount")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {docs.map((doc, i) => {
                  const href = docHref(doc);
                  const name = doc.doc_number || docLabel(doc);
                  return (
                    <tr key={`${doc.doc_type}-${doc.doc_id}-${i}`}>
                      <td className="px-3 py-1.5 num text-xs">
                        {dateFmt(doc.doc_date)}
                      </td>
                      <td className="px-3 py-1.5 text-xs">
                        {/* Plain text when the type has no known route — an <a>
                          with no href is not a link, and announcing one to a
                          screen reader that goes nowhere is worse than a label. */}
                        {/* A reader without the owning module reads the
                            number as text (services audit FD-10). */}
                        {href ? (
                          <AccessLink
                            to={href}
                            whenDenied="text"
                            className="font-medium text-primary-ink underline-offset-2 hover:underline"
                          >
                            {name}
                          </AccessLink>
                        ) : (
                          <span className="font-medium">{name}</span>
                        )}
                        {docWords(doc) ? (
                          <span className="block text-muted-foreground">
                            {docWords(doc)}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-1.5 num text-xs">
                        {doc.dossier_ref || "—"}
                      </td>
                      <td className="px-3 py-1.5">
                        <Pill
                          tone={
                            doc.lens === "actual"
                              ? "ok"
                              : doc.lens === "committed"
                                ? "warn"
                                : "mute"
                          }
                        >
                          {docState(doc)}
                        </Pill>
                      </td>
                      <td className="px-3 py-1.5 num text-right text-xs">
                        <DocAmount doc={doc} base={cur} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Cost & evolution tab ─────────────────────────────────────────────────── */

/** A rate series as a step line — a rate holds until it is superseded, so a
 *  straight interpolation between two effective dates would draw a change that
 *  never happened. Steps are the honest shape for effective-dated data. */
function RateStepLine({
  points,
  currency,
}: {
  points: api.RatePoint[];
  currency: string;
}) {
  const w = 320;
  const h = 56;
  const pad = 4;
  if (points.length < 2) return null;
  const vals = points.map((p) => Number(p.rate));
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / (points.length - 1)) * (w - 2 * pad);
  const y = (v: number) => h - pad - ((v - min) / span) * (h - 2 * pad);

  let dPath = `M ${x(0).toFixed(1)} ${y(vals[0]).toFixed(1)}`;
  for (let i = 1; i < vals.length; i += 1) {
    dPath += ` L ${x(i).toFixed(1)} ${y(vals[i - 1]).toFixed(1)} L ${x(i).toFixed(1)} ${y(vals[i]).toFixed(1)}`;
  }
  const up = vals[vals.length - 1] >= vals[0];
  const label = tv("Rate history in {{currency}}: {{points}}", { currency, points: points.map((p) => `${dateFmt(p.effective_from)} ${num(p.rate)}`).join(", ") });

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="w-full max-w-[320px]"
      role="img"
      aria-label={label}
    >
      <path
        d={dPath}
        fill="none"
        stroke={up ? "rgb(var(--warn))" : "rgb(var(--ok))"}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {points.map((p, i) => (
        <circle
          key={p.expense_rate_id}
          cx={x(i)}
          cy={y(vals[i])}
          r={p.in_force ? 3 : 1.8}
          fill={
            p.in_force ? "var(--primary)" : "var(--muted-foreground)"
          }
        />
      ))}
    </svg>
  );
}

function TrendPill({
  trend,
  currency,
}: {
  trend: api.RateTrend;
  currency: string;
}) {
  if (trend.points < 2) return <Pill tone="mute">{tr("No movement yet")}</Pill>;
  const tone =
    trend.direction === "up"
      ? "warn"
      : trend.direction === "down"
        ? "ok"
        : "mute";
  const arrow =
    trend.direction === "up" ? "▲" : trend.direction === "down" ? "▼" : "▬";
  const pct =
    trend.delta_pct === null
      ? ""
      : ` ${trend.delta_pct > 0 ? "+" : ""}${percentFmt(trend.delta_pct)}`;
  return (
    <Pill tone={tone}>
      {arrow} {money(trend.delta ?? 0, currency)}
      {pct}
    </Pill>
  );
}

export function CostEvolutionTab({ id }: { id: string }) {
  const hist = useResource(() => api.dictRateHistory(id), [id]);

  if (hist.loading) return <LoadingRow label={tr("Loading rate history…")} />;
  if (hist.error) return <ErrorState message={hist.error} />;
  if (!hist.data)
    return (
      <EmptyState
        title={tr("No rate history")}
        hint={tr("This item has no rate cards yet.")}
      />
    );

  const d = hist.data;
  if (d.series.length === 0) {
    return (
      <EmptyState
        title={tr("No rate cards")}
        hint={tr("Add an expense rate for this line and its history builds here.")}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted-foreground">
          {tr("Overall Movement")}
        </span>
        <InfoHint label={tr("About rate history")}>
          {tr(
            "Rates are superseded, never edited. Amending a rate expires the open row the day before the new one opens, so the history stays continuous and a back-dated document still resolves the rate that was really in force.",
          )}
        </InfoHint>
        <TrendPill trend={d.trend} currency={d.item.currency} />
        <span className="micro">
          {tn(d.trend.points, "{{n}} rate version across {{series}} series", "{{n}} rate versions across {{series}} series", { series: d.series.length })}
        </span>
      </div>

      {d.series.map((s) => (
        <div key={s.key} className="rounded-xl border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-foreground">
                {s.provider_name ||
                  (s.provider_kind && enumLabel(s.provider_kind)) ||
                  tr("Standard rate")}
                {s.container_type_code ? (
                  <span className="ml-2 micro">
                    {localName(s.container_type_name, s.container_type_name_fr) || s.container_type_code}
                  </span>
                ) : null}
              </h3>
              <p className="micro">
                {s.current
                  ? tv("Currently {{amount}} since {{date}}", { amount: money(s.current.rate, s.currency), date: dateFmt(s.current.effective_from) })
                  : tr("No rate is in force today")}
              </p>
            </div>
            <TrendPill trend={s.trend} currency={s.currency} />
          </div>

          <RateStepLine points={s.points} currency={s.currency} />

          <div className="mt-3 overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">
                {tr("Effective-dated rate versions")}
              </caption>
              <thead>
                <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                  <th scope="col" className="px-3 py-2">
                    {trc("From", "date")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {trc("To", "date")}
                  </th>
                  <th scope="col" className="px-3 py-2 text-right">
                    {trc("Rate", "price")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {tr("State")}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    {tr("Note")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[...s.points].reverse().map((p) => (
                  <tr key={p.expense_rate_id}>
                    <td className="px-3 py-1.5 num text-xs">
                      {dateFmt(p.effective_from)}
                    </td>
                    <td className="px-3 py-1.5 num text-xs">
                      {p.effective_to ? dateFmt(p.effective_to) : "—"}
                    </td>
                    <td className="px-3 py-1.5 num text-right text-xs font-semibold">
                      {money(p.rate, p.currency || s.currency)}
                    </td>
                    <td className="px-3 py-1.5">
                      {p.in_force ? (
                        <Pill tone="ok">{tr("In force")}</Pill>
                      ) : p.superseded ? (
                        <Pill tone="mute">{trc("Superseded", "rate")}</Pill>
                      ) : (
                        <Pill tone="blue">{tr("Scheduled")}</Pill>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-xs text-muted-foreground">
                      {p.note || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Exported for the dossier's action bar — a deep link rather than a form here,
 *  because expense rates are MOD-10's to own and this tab is the read. */
export function ManageRatesLink() {
  // Expense rates are their own module (MOD-10): not offered without it.
  const canOpen = useCanOpenRoute();
  const navigate = useNavigate();
  if (!canOpen("/master/expense-rates")) return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => navigate("/master/expense-rates")}
    >
      {tr("Manage rates")}
    </Button>
  );
}
