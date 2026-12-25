/**
 * The pages an answer about data opens onto: OVERVIEW (headline figures and up
 * to four charts) and TABLE (every row, sortable, with an Excel download).
 *
 * THE OWNER'S BRIEF (3 Dec 2026): "charts as MyCity does on the first page and
 * then tables on the second ... it must build all three or four without
 * stopping." So the figures and charts come first, the rows second, and the
 * words of the answer stay short above them.
 *
 * NOTHING HERE TRUSTS A NUMBER THE MODEL TYPED. Every figure, point and row
 * arrives computed by the server from the data the answer read
 * (`src/services/ai/answer-visuals.js`), so a chart cannot disagree with the
 * table under it. The table carries up to 200 rows inline; the download reads
 * the table again on the server, with this person's rights as they are now,
 * and holds every row (up to 25,000).
 *
 * Underneath the pages: Open buttons for the screens a "where do I" answer
 * pointed at (drawn only when this person can open them), and, on the newest
 * answer only, the follow-up questions the assistant suggested.
 */
import * as React from "react";
import { cn } from "@/lib/cn";
import { Tabs } from "@/components/ui/tabs";
import { Chart, AnswerChart } from "@/components/ui/chart";
import { KpiRow, KpiTile } from "@/components/ui/kpi-tile";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { AccessLink } from "@/components/ui/access-link";
import { ArrowRightIcon, ChevronIcon, DownloadIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import { amount, dateFmt, dateTimeFmt, moneyCompact, num, percentFmt } from "@/lib/format";
import { currentLocale, screenLang, tn, tr, trc, tv } from "@/lib/i18n";
import { serverWords } from "@/lib/server-words";
import { errMsg } from "@/lib/use-resource";
import { downloadAnswerTable, type AiChart, type AiVisuals, type AiVisualTable } from "@/lib/ai-api";
import type { AiTable } from "@/components/ai/grounding";
import { codeWords, columnWords, fileWords, linkWords, pointWords, titleWords } from "@/components/ai/words";

const CURRENCY = /^[A-Z]{3}$/;

/** A headline figure as a tile reads it: compact money, a percentage, or a count. */
function figureText(value: number | null, unit?: string | null): string {
  if (value === null || value === undefined) return tr("No data");
  if (unit && CURRENCY.test(unit)) return moneyCompact(value, unit);
  if (unit === "%") return percentFmt(Math.round(value * 10) / 10);
  return unit ? `${num(value)} ${unit}` : num(value);
}

/** Axis and tooltip numbers: short enough for an axis, unit kept. */
function compactNumber(v: number, unit?: string | null): string {
  const abs = Math.abs(v);
  // French sets the letter apart and has its own: "1,2 Md", "43 M", "12 k".
  const fr = screenLang() === "fr";
  const said = (n: number, digits: number) => n.toLocaleString(fr ? "fr-FR" : "en-GB", { maximumFractionDigits: digits });
  const in_ = (per: number, en: string, french: string) => (fr ? `${said(v / per, 1)}\u202f${french}` : `${said(v / per, 1)}${en}`);
  const short =
    // @french:keep "Md" is the French one
    abs >= 1e9 ? in_(1e9, "B", "Md")
      : abs >= 1e6 ? in_(1e6, "M", "M")
        : abs >= 1e4 ? in_(1e3, "K", "k")
          : said(v, 2);
  if (unit === "%") return fr ? `${short}\u202f%` : `${short}%`;
  return unit ? `${short} ${unit}` : short;
}

/** One table cell, by the column's type: day-first dates, grouped numbers. */
function cellText(v: unknown, type: string, column = ""): string {
  if (v === null || v === undefined || v === "") return "";
  if (type === "number") {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return String(v);
    return Number.isInteger(n) ? num(n) : amount(n);
  }
  if (type === "date") return dateFmt(v);
  if (type === "datetime") return dateTimeFmt(String(v));
  if (type === "boolean") return v === true || v === "true" ? tr("Yes") : tr("No");
  return codeWords(column, String(v));
}

/**
 * An answer's Table page as the answer panel's tables, cells written exactly as
 * the Table page writes them. The panel used to read only tables typed into the
 * answer's text, so an answer whose table came as data said "No tables in this
 * answer" beside the very table it was showing (found filming Praxis AI,
 * 09/12/2026).
 */
export function visualTablesAsText(tables: AiVisualTable[] | undefined): AiTable[] {
  return (tables ?? []).map((t) => ({
    title: titleWords(t.title),
    header: t.columns.map(columnWords),
    rows: t.rows.map((r) => t.columns.map((c) => cellText(r[c.key], c.type, c.key))),
  }));
}

/**
 * The Overview's chart layout on a two-column grid. Horizontal bars, lines and
 * areas take the full width (their labels and time axes need it). Compact
 * charts (bars, stacked bars, donuts) sit two to a row: one with no partner is
 * paired with the next compact chart the answer drew, and a compact chart left
 * with none at all takes the full width, so no card ever sits beside an empty
 * half of the page.
 */
type Placed = { chart: AiChart; span: boolean };
export function arrange(charts: AiChart[]): Placed[] {
  const wide = (c: AiChart) => c.kind === "horizontal_bar" || c.kind === "line" || c.kind === "area";
  if (charts.length < 2) return charts.map((chart) => ({ chart, span: true }));
  const pending = [...charts];
  const out: Placed[] = [];
  while (pending.length) {
    const c = pending.shift() as AiChart;
    if (wide(c)) {
      out.push({ chart: c, span: true });
      continue;
    }
    const mate = pending.findIndex((x) => !wide(x));
    if (mate >= 0) {
      const [m] = pending.splice(mate, 1);
      out.push({ chart: c, span: false }, { chart: m, span: false });
    } else {
      out.push({ chart: c, span: true });
    }
  }
  return out;
}

/** A chart with its categories, its fallback title and its note in the reader's language. */
function chartWords(c: AiChart): AiChart {
  return {
    ...c,
    note: c.note && serverWords(c.note),
    series: c.series.map((s) => ({ ...s, label: columnWords({ key: "", label: s.label }) })),
    points: c.points.map((p) => ({ ...p, x: pointWords(String(p.x), c.x_label) })),
  };
}

const compareCells = (a: unknown, b: unknown, type: string) => {
  const blank = (x: unknown) => x === null || x === undefined || x === "";
  if (blank(a) && blank(b)) return 0;
  if (blank(a)) return 1;
  if (blank(b)) return -1;
  if (type === "number") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), currentLocale(), { numeric: true, sensitivity: "base" });
};

export function AnswerPages({
  visuals,
  messageId,
  compact,
  isLast,
  busy,
  onAsk,
}: {
  visuals: AiVisuals;
  messageId?: string | null;
  compact?: boolean;
  isLast?: boolean;
  busy?: boolean;
  /** Ask a follow-up question in this thread. Absent: suggestions are not drawn. */
  onAsk?: (question: string) => void;
}) {
  const figures = visuals.figures ?? [];
  const charts = visuals.charts ?? [];
  const tables = visuals.tables ?? [];
  const hasOverview = figures.length > 0 || charts.length > 0;
  const [page, setPage] = React.useState(hasOverview ? "overview" : "table");

  const overview = hasOverview ? (
    <div className="space-y-4">
      {figures.length > 0 && (
        <KpiRow fit={figures.length > 2 ? "content" : "equal"} stack>
          {figures.map((f) => (
            <KpiTile key={f.label} label={f.label} value={figureText(f.value, f.unit)} />
          ))}
        </KpiRow>
      )}
      {charts.length > 0 && (
        <div className={cn("grid gap-4", !compact && charts.length > 1 && "sm:grid-cols-2")}>
          {arrange(charts).map(({ chart, span }) => {
            const c = chartWords(chart);
            // A horizontal bar grows with its categories; everything else is one height.
            const height = c.kind === "horizontal_bar" ? Math.max(220, c.points.length * 26 + 32) : 220;
            return (
              <Chart
                key={c.id}
                title={c.title}
                description={c.note}
                ariaLabel={tn(c.points.length, "{{title}}: {{n}} point.", "{{title}}: {{n}} points.", { title: c.title })}
                height={height}
                className={cn("rounded-[var(--radius)] border bg-card p-3", span && "sm:col-span-2")}
                titleAs="h5"
              >
                <AnswerChart chart={c} height={height} formatValue={(v) => compactNumber(v, c.unit)} />
              </Chart>
            );
          })}
        </div>
      )}
    </div>
  ) : null;

  const tablePage = tables.length ? (
    <div className="space-y-5">
      {tables.map((t) => (
        <AnswerTable key={t.n} table={t} messageId={messageId} />
      ))}
    </div>
  ) : null;

  const tabs = [
    ...(overview ? [{ value: "overview", label: tr("Overview"), content: overview }] : []),
    ...(tablePage ? [{ value: "table", label: trc("Table", "pane"), count: tables.length > 1 ? tables.length : undefined, content: tablePage }] : []),
  ];

  return (
    <div className="mt-3 space-y-3">
      {tabs.length > 0 && (
        <div className="rounded-[var(--radius)] border bg-card/40 px-3 pb-3 pt-1">
          <Tabs value={page} onValueChange={setPage} tabs={tabs} label={tr("Answer pages")} listClassName="mb-3" />
        </div>
      )}

      {visuals.links && visuals.links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {visuals.links.map((l) => (
            <AccessLink
              key={l.route}
              to={l.route}
              className="inline-flex items-center gap-1.5 rounded-md border bg-card px-3 py-1.5 text-sm font-medium text-primary-ink hover:bg-accent"
            >
              {linkWords(l)}
              <ArrowRightIcon width={14} height={14} aria-hidden />
            </AccessLink>
          ))}
        </div>
      )}

      {isLast && onAsk && visuals.follow_ups && visuals.follow_ups.length > 0 && (
        <ul aria-label={tr("Suggested follow-up questions")} className="flex flex-wrap gap-2">
          {visuals.follow_ups.map((q) => (
            <li key={q}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onAsk(q)}
                className="inline-flex items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--primary)_35%,transparent)] px-3 py-1 text-left text-sm text-primary-ink transition-colors hover:bg-[color-mix(in_srgb,var(--primary)_8%,transparent)] disabled:opacity-50"
              >
                <ChevronIcon width={12} height={12} aria-hidden className="-rotate-90" />
                {q}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * One table of the answer: sortable by any column, the first 200 rows inline,
 * and the download for all of them.
 */
function AnswerTable({ table, messageId }: { table: AiVisualTable; messageId?: string | null }) {
  const toast = useToast();
  const [sort, setSort] = React.useState<{ key: string; desc: boolean } | null>(null);
  const [downloading, setDownloading] = React.useState(false);
  const rows = React.useMemo(() => {
    if (!sort) return table.rows;
    const col = table.columns.find((c) => c.key === sort.key);
    const type = col ? col.type : "text";
    const out = [...table.rows].sort((a, b) => compareCells(a[sort.key], b[sort.key], type));
    return sort.desc ? out.reverse() : out;
  }, [table, sort]);
  const more = table.total > table.rows.length;
  const title = titleWords(table.title);

  const download = async () => {
    if (!messageId) return;
    setDownloading(true);
    try {
      await downloadAnswerTable(messageId, table.n, title, fileWords([table]));
    } catch (e) {
      toast.error(tv("Could not download the table: {{reason}}", { reason: errMsg(e) }));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h5 className="text-sm font-medium text-foreground">{title}</h5>
        <div className="flex items-center gap-3">
          <span className="micro num tabular-nums text-muted-foreground">
            {more
              ? tv("{{n}} of {{total}} rows", { n: num(table.rows.length), total: num(table.total) })
              : tn(table.total, "{{n}} row", "{{n}} rows")}
          </span>
          {messageId && (
            <Button variant="outline" size="sm" onClick={download} loading={downloading}>
              <DownloadIcon width={14} height={14} aria-hidden />
              {tr("Download Excel")}
            </Button>
          )}
        </div>
      </div>
      <Table sticky maxHeight="26rem" density="compact">
        <THead>
          <TR>
            {table.columns.map((c) => {
              const active = sort && sort.key === c.key;
              return (
                <TH
                  key={c.key}
                  aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}
                  className={c.type === "number" ? "text-right" : undefined}
                >
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 uppercase hover:text-foreground"
                    onClick={() => setSort((s) => (s && s.key === c.key ? { key: c.key, desc: !s.desc } : { key: c.key, desc: c.type === "number" }))}
                  >
                    {columnWords(c)}
                    {active && <ChevronIcon width={10} height={10} aria-hidden className={sort.desc ? "" : "rotate-180"} />}
                  </button>
                </TH>
              );
            })}
          </TR>
        </THead>
        <TBody>
          {rows.map((r, i) => (
            <TR key={i}>
              {table.columns.map((c) => (
                <TD key={c.key} className={c.type === "number" ? "num text-right tabular-nums" : undefined}>
                  {cellText(r[c.key], c.type, c.key)}
                </TD>
              ))}
            </TR>
          ))}
        </TBody>
      </Table>
      {!table.complete && (
        <p className="micro text-muted-foreground">{tr("Read from the first 5,000 records.")}</p>
      )}
    </section>
  );
}
