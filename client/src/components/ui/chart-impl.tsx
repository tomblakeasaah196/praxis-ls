/**
 * The recharts-backed chart implementations — the ONLY module in the tree
 * that imports `recharts` (the screen-facing wrapper is `chart.tsx`, which
 * loads this lazily). Loaded on demand, attached to the lazy route chunk by
 * `ROUTE_LOCAL_VENDOR` (vite.config.ts): nobody who never opens a chart pays
 * for a d3 package.
 *
 * Colour discipline: nothing in here takes a literal. Every fill/stroke is a
 * `SERIES` / `CHART_INK` token from `chart.tsx`, which resolves to a CSS
 * custom property — so a tenant's brand re-tints the charts the same instant
 * it re-tints the buttons. `check:palette`'s scoped chart-file rule is the
 * gate that keeps it that way (a JS prop is invisible to its Tailwind scan;
 * the hex rule is not).
 */
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CHART_INK, SERIES, type AnswerChartData, type BarsPoint, type BarsSeries, type SeriesTone, type TrendPoint, type WaterfallPoint } from "@/components/ui/chart";
import { useIsCompact } from "@/lib/use-media-query";
import { percentFmt } from "@/lib/format";
import { tr, trc } from "@/lib/i18n";

/* ─── shared bits ───────────────────────────────────────────────────────── */

const AXIS_TICK = { fill: CHART_INK.axis, fontSize: 11 } as const;

/** An axis label a person can read — long line names truncate, the tooltip
 *  still carries the full one. */
const short = (s: string) => (s.length > 14 ? `${s.slice(0, 13)}…` : s);

/**
 * The themed tooltip. Recharts' default is a white box with its own palette —
 * one canvas of colour that would ignore dark mode and every tenant brand.
 * Classnames stay on surface/ink tokens; the per-series dot is a SERIES fill.
 */
function ChartTip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: Array<{ name?: string; value?: number | string; color?: string; payload?: Record<string, unknown> }>;
  label?: string;
  formatValue?: (v: number) => string;
}) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-sm shadow-[var(--shadow-m)]">
      {label && <div className="mb-1 text-micro uppercase text-muted-foreground">{label}</div>}
      <ul className="space-y-0.5">
        {payload.map((p, i) => {
          const v = typeof p.value === "number" ? p.value : Number(p.value) || 0;
          return (
            <li key={i} className="num flex items-center gap-2 tabular-nums text-foreground">
              <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: p.color }} />
              <span className="text-muted-foreground">{p.name}</span>
              <span className="ml-auto pl-3 font-medium">{formatValue ? formatValue(v) : v}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The text legend — every bar carries its name in ink, so no series identity
 *  is ever carried by colour alone (same rule the ConsumptionTrack obeys). */
function ChartLegend({ items }: { items: Array<{ label: string; color: string }> }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-hidden>
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: it.color }} />
          <span className="micro">{it.label}</span>
        </li>
      ))}
    </ul>
  );
}

const fmt = (formatValue?: (v: number) => string) => (v: number) =>
  formatValue ? formatValue(v) : String(v);

/**
 * Room for the figures of the left axis. Counts need little; an amount too long
 * for its gutter breaks over two lines, and the top one then leaves the picture
 * ("1,800,000 XAF"). The axis ends a little above the highest value, hence the
 * quarter added before measuring.
 */
function gutter(values: number[], formatValue?: (v: number) => string) {
  if (!formatValue) return 48;
  const ends = [Math.max(0, ...values), Math.min(0, ...values)].map((v) => formatValue(Math.round(v * 1.25)));
  return Math.max(84, Math.ceil(Math.max(...ends.map((s) => s.length)) * 6.2) + 12);
}

/* ─── grouped bars (spend by line) ──────────────────────────────────────── */

export function SeriesBarsChart({
  data,
  series,
  height = 240,
  formatValue,
  counts,
  onPointClick,
  selectedLabel,
}: {
  data: BarsPoint[];
  series: BarsSeries[];
  height?: number;
  formatValue?: (v: number) => string;
  counts?: boolean;
  onPointClick?: (point: BarsPoint, index: number) => void;
  selectedLabel?: string | null;
}) {
  const compact = useIsCompact();
  const crowdedAxis = compact && data.length >= 4 && data.length <= 8;
  const rows = data.map((p) => ({ ...p, label: p.label }));
  return (
    <div
      className="flex h-full min-w-0 max-w-full flex-col overflow-hidden"
      style={{ height }}
    >
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
          <XAxis
            dataKey="label"
            tickFormatter={short}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            // Four to eight categories fit a phone only when every label is
            // angled into its own lane. Larger series keep Recharts' sampling
            // rather than painting thirty unreadable dates on top of each other.
            interval={crowdedAxis ? 0 : "preserveStartEnd"}
            angle={crowdedAxis ? -35 : 0}
            textAnchor={crowdedAxis ? "end" : "middle"}
            height={crowdedAxis ? 58 : 30}
          />
          <YAxis
            tickFormatter={fmt(formatValue)}
            allowDecimals={!counts}
            tick={AXIS_TICK}
            axisLine={false}
            tickLine={false}
            width={gutter(data.flatMap((p) => series.map((s) => p.values[s.key] ?? 0)), formatValue)}
          />
          <RTooltip
            cursor={{ fill: CHART_INK.cursor }}
            content={<ChartTip formatValue={formatValue} />}
          />
          {series.map((s) => (
            <Bar
              key={s.key}
              name={s.label}
              dataKey={(p: BarsPoint) => p.values[s.key] ?? 0}
              fill={SERIES[s.tone]}
              radius={[3, 3, 0, 0]}
              maxBarSize={28}
              className={onPointClick ? "cursor-pointer" : undefined}
              onClick={
                onPointClick
                  ? (_entry, index) => {
                      const point = data[index];
                      if (point) onPointClick(point, index);
                    }
                  : undefined
              }
            >
              {rows.map((p, i) => {
                const selected = !selectedLabel || p.label === selectedLabel;
                return (
                  <Cell
                    key={i}
                    fill={SERIES[p.tones?.[s.key] ?? s.tone]}
                    fillOpacity={selected ? 1 : 0.3}
                    stroke={
                      p.label === selectedLabel ? CHART_INK.axis : undefined
                    }
                    strokeWidth={p.label === selectedLabel ? 2 : 0}
                  />
                );
              })}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
      <ChartLegend
        items={series.map((s) => ({ label: s.label, color: SERIES[s.tone] }))}
      />
    </div>
  );
}

/* ─── the variance waterfall ────────────────────────────────────────────── */

/**
 * A starting total (the budget), the signed contribution of each line (its
 * variance), and the closing total — "where did +4% go". Positive deltas
 * (under budget) go up in ok, negative (overspend) down in bad; totals are
 * neutral context. The invisible `base` bar floats each delta to where the
 * running total stood, which is the whole shape of a waterfall.
 */
export function WaterfallChart({
  data,
  height = 240,
  formatValue,
  seriesTone,
  legendLabels,
}: {
  data: WaterfallPoint[];
  height?: number;
  formatValue?: (v: number) => string;
  seriesTone?: { positive?: SeriesTone; negative?: SeriesTone; total?: SeriesTone };
  legendLabels?: { positive?: string; negative?: string; total?: string };
}) {
  const tones = { positive: "ok", negative: "bad", total: "neutral", ...(seriesTone || {}) } as {
    positive: SeriesTone;
    negative: SeriesTone;
    total: SeriesTone;
  };
  let running = 0;
  const rows = data.map((p) => {
    if (p.kind === "total") {
      running = p.value;
      const lo = Math.min(0, p.value);
      return { label: p.label, base: lo, span: Math.abs(p.value), tone: tones.total, shown: p.value };
    }
    const next = running + p.value;
    const lo = Math.min(running, next);
    const row = { label: p.label, base: lo, span: Math.abs(p.value), tone: p.value >= 0 ? tones.positive : tones.negative, shown: p.value };
    running = next;
    return row;
  });
  return (
    <div className="flex h-full flex-col" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
          <XAxis dataKey="label" tickFormatter={short} tick={AXIS_TICK} axisLine={false} tickLine={false} />
          <YAxis tickFormatter={fmt(formatValue)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={gutter(rows.flatMap((r) => [r.base, r.base + r.span]), formatValue)} />
          <RTooltip cursor={{ fill: CHART_INK.cursor }} content={<WaterfallTip formatValue={formatValue} />} />
          <ReferenceLine y={0} stroke={CHART_INK.grid} />
          <Bar dataKey="base" stackId="wf" fill="transparent" isAnimationActive={false} />
          <Bar dataKey="span" stackId="wf" radius={[3, 3, 0, 0]} maxBarSize={36}>
            {rows.map((r, i) => (
              <Cell key={i} fill={SERIES[r.tone]} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <ChartLegend
        items={[
          { label: legendLabels?.positive ?? trc("Up", "trend"), color: SERIES[tones.positive] },
          { label: legendLabels?.negative ?? trc("Down", "trend"), color: SERIES[tones.negative] },
          { label: legendLabels?.total ?? tr("Totals"), color: SERIES[tones.total] },
        ]}
      />
    </div>
  );
}

function WaterfallTip({
  active,
  payload,
  label,
  formatValue,
}: {
  active?: boolean;
  payload?: Array<{ payload?: { shown?: number; tone?: SeriesTone; label?: string } }>;
  label?: string;
  formatValue?: (v: number) => string;
}) {
  if (!active || !payload || !payload.length) return null;
  const row = payload.find((p) => p.payload && typeof p.payload.shown === "number")?.payload;
  if (!row) return null;
  const v = Number(row.shown) || 0;
  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-sm shadow-[var(--shadow-m)]">
      <div className="mb-1 text-micro uppercase text-muted-foreground">{label}</div>
      <div className="num flex items-center gap-2 tabular-nums text-foreground">
        {row.tone && <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ background: SERIES[row.tone] }} />}
        <span className="font-medium">{v > 0 ? "+" : ""}{formatValue ? formatValue(v) : v}</span>
      </div>
    </div>
  );
}

/* ─── accumulation against a benchmark (spend over the file's life) ─────── */

export function TrendChart({
  data,
  height = 240,
  formatValue,
  counts,
  valueLabel = tr("Cumulative"),
  benchmarkLabel = tr("Budget"),
}: {
  data: TrendPoint[];
  height?: number;
  formatValue?: (v: number) => string;
  counts?: boolean;
  valueLabel?: string;
  benchmarkLabel?: string;
}) {
  const hasBenchmark = data.some((p) => p.benchmark !== undefined && p.benchmark !== null);
  return (
    <div className="flex h-full flex-col" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 8 }}>
          <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
          <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} />
          <YAxis allowDecimals={!counts} tickFormatter={fmt(formatValue)} tick={AXIS_TICK} axisLine={false} tickLine={false} width={gutter(data.flatMap((p) => [p.value, p.benchmark ?? 0]), formatValue)} />
          <RTooltip cursor={{ fill: CHART_INK.cursor }} content={<ChartTip formatValue={formatValue} />} />
          <Area
            name={valueLabel}
            type="monotone"
            dataKey="value"
            stroke={SERIES.accent}
            fill={SERIES.accent}
            fillOpacity={0.18}
            strokeWidth={2}
          />
          {hasBenchmark && (
            <Line
              name={benchmarkLabel}
              type="monotone"
              dataKey="benchmark"
              stroke={SERIES.neutral}
              strokeDasharray="5 4"
              strokeWidth={2}
              dot={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
      <ChartLegend
        items={[
          { label: valueLabel, color: SERIES.accent },
          ...(hasBenchmark ? [{ label: benchmarkLabel, color: SERIES.neutral }] : []),
        ]}
      />
    </div>
  );
}

/* ─── a Praxis AI answer's chart ────────────────────────────────────────── */

/**
 * One chart from an AI answer's Overview page: bar, horizontal bar, stacked
 * bar, line, area or donut, drawn from points the SERVER computed from the
 * answer's data (src/services/ai/answer-visuals.js), never from figures a
 * model typed.
 *
 * ONE HUE. An answer can plot up to four series or six donut slices, and the
 * tenant's brand is one colour. Series are told apart by SHADE of that colour
 * (full, 70%, 48%, 30%) plus a text legend, and the folded "Other" slice is the
 * neutral tone: no new colour vocabulary, so a white-labelled tenant's charts
 * stay in its brand, and identity never rides on colour alone.
 */
const SHADES = [1, 0.7, 0.48, 0.3, 0.2, 0.12];
const shadeOf = (i: number) => SHADES[i % SHADES.length];

function ShadeLegend({ items }: { items: Array<{ label: string; shade: number; neutral?: boolean; value?: string }> }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1">
      {items.map((it) => (
        <li key={it.label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: it.neutral ? SERIES.neutral : SERIES.accent, opacity: it.neutral ? 1 : it.shade }}
          />
          <span className="micro">{it.label}</span>
          {it.value && <span className="micro num tabular-nums text-foreground">{it.value}</span>}
        </li>
      ))}
    </ul>
  );
}

export function AnswerChartImpl({
  chart,
  height = 240,
  formatValue,
}: {
  chart: AnswerChartData;
  height?: number;
  formatValue?: (v: number) => string;
}) {
  const compact = useIsCompact();
  const f = fmt(formatValue);
  const rows: Array<Record<string, string | number | null> & { x: string }> = chart.points.map((p) => ({ ...p, x: String(p.x) }));
  const legend = chart.series.map((sr, i) => ({ label: sr.label, shade: shadeOf(i) }));
  const tip = <ChartTip formatValue={formatValue} />;

  if (chart.kind === "donut") {
    const key = chart.series[0]?.key ?? "s0";
    const total = rows.reduce((a, r) => a + (Number(r[key]) || 0), 0);
    return (
      <div className="flex h-full min-w-0 flex-col gap-2 overflow-hidden" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <RTooltip content={tip} />
            <Pie data={rows} dataKey={key} nameKey="x" innerRadius="55%" outerRadius="85%" paddingAngle={1} stroke="none" isAnimationActive={false}>
              {rows.map((r, i) => (
                <Cell key={i} fill={r.x === "Other" ? SERIES.neutral : SERIES.accent} fillOpacity={r.x === "Other" ? 1 : shadeOf(i)} />
              ))}
            </Pie>
          </PieChart>
        </ResponsiveContainer>
        <ShadeLegend
          items={rows.map((r, i) => {
            const v = Number(r[key]) || 0;
            const pct = total ? Math.round((v / total) * 100) : 0;
            return { label: r.x, shade: shadeOf(i), neutral: r.x === "Other", value: `${f(v)} (${percentFmt(pct)})` };
          })}
        />
      </div>
    );
  }

  if (chart.kind === "line" || chart.kind === "area") {
    const area = chart.kind === "area";
    const body = (
      <>
        <CartesianGrid stroke={CHART_INK.grid} vertical={false} />
        <XAxis dataKey="x" tickFormatter={short} tick={AXIS_TICK} axisLine={false} tickLine={false} interval="preserveStartEnd" />
        <YAxis tickFormatter={f} tick={AXIS_TICK} axisLine={false} tickLine={false} width={formatValue ? 84 : 48} />
        <RTooltip content={tip} />
      </>
    );
    return (
      <div className="flex h-full min-w-0 flex-col overflow-hidden" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {area ? (
            <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              {body}
              {chart.series.map((sr, i) => (
                <Area key={sr.key} name={sr.label} type="monotone" dataKey={sr.key} stroke={SERIES.accent} strokeOpacity={shadeOf(i)} fill={SERIES.accent} fillOpacity={0.14} strokeWidth={2} isAnimationActive={false} />
              ))}
            </AreaChart>
          ) : (
            <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              {body}
              {chart.series.map((sr, i) => (
                <Line key={sr.key} name={sr.label} type="monotone" dataKey={sr.key} stroke={SERIES.accent} strokeOpacity={shadeOf(i)} strokeWidth={2} dot={rows.length <= 24} isAnimationActive={false} />
              ))}
            </LineChart>
          )}
        </ResponsiveContainer>
        {chart.series.length > 1 && <ShadeLegend items={legend} />}
      </div>
    );
  }

  const horizontal = chart.kind === "horizontal_bar";
  const stacked = chart.kind === "stacked_bar";
  // Every category gets its label: more than four bars (or four on a phone)
  // and the labels are angled into their own lanes rather than skipped.
  const crowded = !horizontal && rows.length <= 24 && (rows.length > 4 || (compact && rows.length >= 4));
  const h = horizontal ? Math.max(height, rows.length * 26 + 32) : height;
  const longTick = (v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v);
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden" style={{ height: h }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout={horizontal ? "vertical" : "horizontal"} margin={{ top: 8, right: 8, bottom: 0, left: crowded ? 24 : 0 }}>
          <CartesianGrid stroke={CHART_INK.grid} horizontal={!horizontal} vertical={horizontal} />
          {horizontal ? (
            <XAxis type="number" tickFormatter={f} tick={AXIS_TICK} axisLine={false} tickLine={false} />
          ) : (
            <XAxis dataKey="x" tickFormatter={short} tick={AXIS_TICK} axisLine={false} tickLine={false} interval={crowded ? 0 : "preserveStartEnd"} angle={crowded ? -35 : 0} textAnchor={crowded ? "end" : "middle"} height={crowded ? 66 : 30} />
          )}
          {horizontal ? (
            <YAxis type="category" dataKey="x" width={compact ? 96 : 140} tickFormatter={longTick} tick={AXIS_TICK} axisLine={false} tickLine={false} interval={0} />
          ) : (
            <YAxis tickFormatter={f} tick={AXIS_TICK} axisLine={false} tickLine={false} width={formatValue ? 84 : 48} />
          )}
          <RTooltip cursor={{ fill: CHART_INK.cursor }} content={tip} />
          {chart.series.map((sr, i) => (
            <Bar
              key={sr.key}
              name={sr.label}
              dataKey={sr.key}
              fill={SERIES.accent}
              fillOpacity={shadeOf(i)}
              stackId={stacked ? "stack" : undefined}
              radius={horizontal ? [0, 3, 3, 0] : [3, 3, 0, 0]}
              maxBarSize={horizontal ? 18 : 28}
              isAnimationActive={false}
            >
              {rows.map((r, j) => (
                <Cell key={j} fill={r.x === "Other" ? SERIES.neutral : SERIES.accent} />
              ))}
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
      {chart.series.length > 1 && <ShadeLegend items={legend} />}
    </div>
  );
}
