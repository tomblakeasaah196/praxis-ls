/**
 * Master Data · Currencies.
 *
 * A currency command centre modelled on the client / entity 360: a searchable
 * list on the left (base, most-used and active state at a glance), a rich
 * per-currency dossier on the right. Currencies are added from the ISO-4217
 * catalogue (searchable by country too — "Holland" finds EUR), edited,
 * activated/deactivated, deleted (FK-safe), and any one can be made the base.
 * Live rates sync from exchangerate-api.com on demand ("Sync now") and nightly;
 * the API key lives behind the page's Settings button. Manual overrides stay as-of dated
 * and STAND over every later feed row until someone releases them ("Follow the
 * feed again", meeting 6). XAF/XOF ↔ EUR is a fixed parity (655.957,
 * BEAC/BCEAO, @shared currencies.fixedParity): shown with a badge, never synced,
 * never typed.
 */

import { pageShell } from "@/lib/layout";
import { IndexRow } from "@/components/ui/index-row";
import { SortControl } from "@/components/list-order";
import { tr, trc, tn, tv, currentLocale } from "@/lib/i18n";
import { countryName, countryTerms, currencyName, currencyTerms } from "@/lib/names";
import { fold } from "@/lib/search-match";
import { serverWords } from "@/lib/server-words";
import * as React from "react";
import { useSearchParams } from "react-router-dom";
import { useListOrder } from "@/lib/list-order";
import { errMsg, useList, useResource } from "@/lib/use-resource";
import { tenant } from "@/lib/api-client";
import { currencies as ccyLib } from "@shared";
import { flagOf } from "@/components/smart-country-picker";
import { SmartCurrencyPicker } from "@/components/smart-currency-picker";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { DateField } from "@/components/ui/date-field";
import { EmptyState, ErrorState, LoadingRow } from "@/components/ui/states";
import { SkeletonTable } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { Callout } from "@/components/ui/callout";
import { SplitPane } from "@/components/ui/split-pane";
import { IndexList, IndexPane } from "@/components/ui/index-pane";
import { isDesktopNow } from "@/lib/use-media-query";
import { PageHeader } from "@/components/data-list";
import { HubCrumb, HubTabs } from "@/components/tabbed-hub";
import { Input } from "@/components/ui/input";
import { Modal, Field, Select, ConfirmDialog } from "@/components/ui/modal";
import { InfoHint } from "@/components/ui/info-hint";
import { useToast } from "@/components/ui/toast";
import { PageSettingsButton } from "@/components/page-settings-button";
import { RecordDetails } from "@/components/record-details";
import { num, dateTimeFmt, dateFmt, todayISO } from "@/lib/format";
import { useCan } from "@/lib/route-access";

/* ── Types ────────────────────────────────────────────────────────────────── */

type Currency = {
  code: string;
  name: string;
  symbol: string | null;
  is_base: boolean;
  is_active: boolean;
  decimals: number;
  usage_count?: number;
  most_used?: boolean;
  created_at?: string;
  updated_at?: string;
  changed_at?: string | null;
};
type Rate = {
  base_code?: string;
  quote_code?: string;
  rate: number | string;
  as_of_date: string;
  source: string;
  is_override?: boolean;
  fetched_at?: string;
  set_by_user_id?: string | null;
  set_by_name?: string | null;
  /** Manual overrides: when someone chose "Follow the feed again". */
  released_at?: string | null;
  /** The resolver's verdict: a manual override still in force today. */
  standing?: boolean;
  is_fixed?: boolean;
  authority?: string;
};
type FixedParity = {
  base: string;
  quote: string;
  rate: number;
  authority: string;
  anchor: string;
  source: string;
};
type UsageRow = { table: string; label: string; count: number };
type Dossier = {
  currency: Currency;
  base: string | null;
  is_base: boolean;
  catalogue: {
    code: string;
    name: string;
    symbol: string;
    decimals: number;
    numeric: string;
  } | null;
  countries: { code: string; name: string }[];
  rate_history: Rate[];
  rate_history_total?: number;
  rate_history_page_size?: number;
  rate_history_has_more?: boolean;
  latest_rate: Rate | null;
  /** What a transaction is stamped with today (a standing override, the peg,
   *  or the newest feed row) — not simply the newest row. */
  working_rate?: Rate | null;
  fixed_parity?: FixedParity | null;
  standing_override?: Rate | null;
  last_sync: Rate | null;
  overrides: Rate[];
  usage: UsageRow[];
  usage_total: number;
  /** D3: true once a journal entry is posted. Set as Base is then gone, and
   *  the server refuses it (BASE_CURRENCY_LOCKED). */
  base_locked?: boolean;
};
type SyncResult = {
  skipped?: boolean;
  reason?: string;
  base?: string;
  updated?: { quote: string; rate: number }[];
  unsupported?: string[];
  /** Pairs at a treaty parity: reported, never written. */
  fixed?: { quote: string; rate: number; authority: string }[];
  fetched_at?: string;
  source?: string;
};
type SyncRun = {
  base_code: string | null;
  trigger: "manual" | "cron";
  status: "ok" | "skipped" | "partial" | "error";
  updated_count: number;
  unsupported: string[];
  reason: string | null;
  started_at: string;
  finished_at: string | null;
};
type SyncStatus = {
  key_configured: boolean;
  scheduler_enabled: boolean;
  base: string | null;
  last_run: SyncRun | null;
};
type RateHistoryPage = {
  data: Rate[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
};

/* ── Small helpers ────────────────────────────────────────────────────────── */

/*
 * Numbers follow the app's one locale rule (lib/i18n currentLocale, the same
 * one money() and num() use), never a hard-coded "en-US" (audit C-07).
 */
const SAMPLE = 1234567.89;
const fmtSample = (decimals: number) =>
  SAMPLE.toLocaleString(currentLocale(), {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
const rateNum = (r: Rate | null | undefined) =>
  r == null ? null : Number(r.rate);

/** FX rates span many magnitudes (655.957, 0.00163) — keep the significant
 *  digits `num()`'s 3-decimal default would round away, without trailing zeros. */
function fmtRate(v: number | string) {
  const n = Number(v);
  return Number.isFinite(n)
    ? n.toLocaleString(currentLocale(), {
        minimumFractionDigits: 0,
        maximumFractionDigits: 8,
      })
    : "—";
}

/*
 * Rates are STORED base-first — `fx_rate_daily.rate` means "1 base = rate
 * quote" — but people read them the way banks and BEAC quote them: foreign
 * first. With XAF as base, the row holds 0.00152449 for EUR and the screen
 * says "1 EUR = 655.957 XAF". Every rate this page shows goes through
 * `quoted()`, and the Set-rate form takes the quoted figure and inverts it
 * back with `storedFromQuoted()`, so the stored convention never changes.
 */

/** Stored "1 base = r quote" → quoted "1 quote = x base". */
function quoted(v: number | string): number {
  const n = Number(v);
  return n > 0 ? 1 / n : NaN;
}

/** A quoted figure is an inverse of an 8-dp number, so its tail digits are
 *  noise (1 / 0.00152449 = 655.95707…). Six significant digits reads back
 *  exactly what was typed (655.957). */
function fmtQuoted(v: number | string) {
  return fmtSig(quoted(v));
}

function fmtSig(n: number) {
  return Number.isFinite(n)
    ? n.toLocaleString(currentLocale(), { maximumSignificantDigits: 6 })
    : "—";
}

/** The inverse of `quoted`, rounded to the column's numeric(28,16) scale so
 *  the form can show what will actually be saved. At eight places (the column
 *  before migration 15380) 1 / 615 kept six digits and read back as 614.999. */
function storedFromQuoted(v: number): number {
  return v > 0 ? Number((1 / v).toFixed(16)) : NaN;
}

/** A partial/array payload (e.g. an unmocked test route) is not a dossier. */
function asDossier(data: unknown): Dossier | null {
  if (!data || Array.isArray(data) || typeof data !== "object") return null;
  return "currency" in (data as Record<string, unknown>)
    ? (data as Dossier)
    : null;
}

/**
 * Interactive trend chart — no chart lib (audit #4). Each point carries its
 * date and exact rate, so a viewer can hover OR keyboard-focus any point to see
 * "date · exact rate" in a tooltip, instead of a decorative line with no dates.
 * Points are oldest→newest left-to-right. Green when the latest ≥ the oldest.
 * `onPick(index)` drills through to the matching history row.
 *
 * Hover stability (production feedback): pointer events are owned by the SVG
 * SURFACE, not by the dots — the pointer position is mapped to the NEAREST
 * point. Per-dot hit areas (a 4px circle) were near-impossible to land on and
 * flickered between neighbours; growing the hovered dot also changed the hit
 * geometry under the cursor, which read as the chart "moving". The dots stay a
 * constant size and the active point gets a pointer-transparent halo instead.
 */
type SparkPoint = { date: string; value: number; source?: string; override?: boolean };
function Sparkline({
  points,
  quote,
  base,
  onPick,
}: {
  points: SparkPoint[];
  quote: string;
  base: string;
  onPick?: (index: number) => void;
}) {
  const [active, setActive] = React.useState<number | null>(null);
  if (points.length < 2) return null;
  const w = 220;
  const h = 44;
  const pad = 5;
  const values = points.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const xy = (i: number, v: number) => ({
    x: pad + (i / (points.length - 1)) * (w - 2 * pad),
    y: h - pad - ((v - min) / span) * (h - 2 * pad),
  });
  const line = points.map((p, i) => {
    const { x, y } = xy(i, p.value);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const up = values[values.length - 1] >= values[0];
  const cur = active != null ? points[active] : null;
  const first = points[0];
  const last = points[points.length - 1];
  /** "01/12/2026: 1 EUR = 655.957 XAF" */
  const said = (p: SparkPoint) =>
    tv("{{label}}: {{value}}", { label: dateFmt(p.date), value: `1 ${quote} = ${fmtSig(p.value)} ${base}` });

  /** Map a pointer event on the SVG to the nearest point index (viewBox units). */
  const nearest = (e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>): number | null => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const x = ((e.clientX - rect.left) / rect.width) * w;
    const t = (x - pad) / (w - 2 * pad);
    const i = Math.round(t * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, i));
  };

  return (
    <div className="shrink-0">
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={tv("Rate trend for {{pair}}, {{n}} points from {{from}} to {{to}}", {
          pair: `${base}→${quote}`,
          n: points.length,
          from: dateFmt(first.date),
          to: dateFmt(last.date),
        })}
        className="overflow-visible"
        onMouseMove={(e) => setActive(nearest(e))}
        onMouseLeave={() => setActive(null)}
        onClick={(e) => {
          // Surface clicks pick the nearest point; clicks that landed on a dot
          // are handled by the dot itself (and would bubble here too).
          if (e.target !== e.currentTarget) return;
          const i = nearest(e);
          if (i != null) onPick?.(i);
        }}
      >
        <polyline
          points={line.join(" ")}
          fill="none"
          stroke={up ? "rgb(var(--ok))" : "rgb(var(--bad))"}
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          style={{ pointerEvents: "none" }}
        />
        {active != null && (
          <circle
            cx={xy(active, points[active].value).x}
            cy={xy(active, points[active].value).y}
            r={4.5}
            fill="none"
            stroke="var(--primary)"
            strokeWidth={1.5}
            style={{ pointerEvents: "none" }}
          />
        )}
        {points.map((p, i) => {
          const { x, y } = xy(i, p.value);
          return (
            <circle
              key={i}
              cx={x}
              cy={y}
              r={2}
              tabIndex={0}
              role="button"
              aria-label={p.override ? tv("{{point}} (manual override)", { point: said(p) }) : said(p)}
              className="cursor-pointer fill-primary outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onFocus={() => setActive(i)}
              onBlur={() => setActive((a) => (a === i ? null : a))}
              onClick={() => onPick?.(i)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onPick?.(i);
                }
              }}
            />
          );
        })}
      </svg>
      {/* Endpoint date labels so the axis is readable without hovering. */}
      <div className="mt-0.5 flex justify-between text-[10px] text-muted-foreground">
        <span>{dateFmt(first.date)}</span>
        <span>{dateFmt(last.date)}</span>
      </div>
      {/* Live tooltip: exact date + rate for the focused/hovered point.
          Single line, clipped — a wrapping tooltip used to reflow the panel. */}
      <div
        aria-live="polite"
        className="mt-0.5 h-4 overflow-hidden text-[11px] text-muted-foreground"
      >
        {cur ? (
          <span className="num whitespace-nowrap">
            {said(cur)}
            {cur.override ? ` · ${tr("manual")}` : cur.source ? ` · ${cur.source}` : ""}
          </span>
        ) : (
          <span className="whitespace-nowrap">
            {tr("Hover or focus a point for its date and exact rate.")}
          </span>
        )}
      </div>
    </div>
  );
}

/* ── Country list (audit #1 — every "more" is reachable) ──────────────────── */

const COUNTRY_PREVIEW = 14;

/**
 * The countries that trade in a currency. Shows a preview row of chips, then an
 * accessible "Show all / N more" TOGGLE (not a dead-end label) that expands the
 * full, searchable set. Keyboard reachable, announces the hidden count, and
 * never truncates the backend array — the whole point of audit #1.
 */
function CountryChips({
  countries,
}: {
  countries: { code: string; name: string }[];
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [q, setQ] = React.useState("");
  const total = countries.length;
  const hidden = Math.max(0, total - COUNTRY_PREVIEW);

  const shown = React.useMemo(() => {
    if (!expanded) return countries.slice(0, COUNTRY_PREVIEW);
    const needle = fold(q);
    if (!needle) return countries;
    return countries.filter((c) => countryTerms(c.code).includes(needle));
  }, [countries, expanded, q]);

  const Chip = (co: { code: string; name: string }) => (
    <span
      key={co.code}
      className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
    >
      <span aria-hidden>{flagOf(co.code)}</span>
      {countryName(co.code)}
    </span>
  );

  return (
    <div className="mt-4">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          {tn(total, "Used in {{n}} country", "Used in {{n}} countries")}
        </div>
        {hidden > 0 && (
          <button
            type="button"
            className="text-xs font-medium text-primary-ink underline"
            aria-expanded={expanded}
            onClick={() => {
              setExpanded((v) => !v);
              setQ("");
            }}
          >
            {expanded ? tr("Show Fewer") : tv("Show All {{n}}", { n: total })}
          </button>
        )}
      </div>
      {expanded && hidden > 0 && (
        <Input
          type="search"
          className="mb-2"
          placeholder={tr("Search countries…")}
          aria-label={tr("Search countries")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      <div
        className={
          expanded
            ? "flex max-h-56 flex-wrap gap-1.5 overflow-auto rounded-lg border p-2"
            : "flex flex-wrap gap-1.5"
        }
      >
        {shown.length === 0 ? (
          <span className="px-1 py-0.5 text-xs text-muted-foreground">
            {tv("No country matches “{{q}}”.", { q: q.trim() })}
          </span>
        ) : (
          shown.map(Chip)
        )}
        {!expanded && hidden > 0 && (
          <button
            type="button"
            className="rounded-full border px-2 py-0.5 text-xs text-primary-ink underline"
            aria-expanded={false}
            onClick={() => setExpanded(true)}
          >
            {tv("+{{n}} more", { n: hidden })}
          </button>
        )}
      </div>
    </div>
  );
}

function SectionCard({
  title,
  right,
  children,
}: {
  title: string;
  right?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border bg-card p-5 shadow-sm">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-muted-foreground">{title}</h3>
        {right}
      </div>
      {children}
    </div>
  );
}

/** Where a rate comes from: the feed, by its own name, or a person. */
const sourceName = (source?: string | null): string => (source === "manual" ? tr("Manual") : source || "—");

/**
 * The name to save. Left as the form offered it, it stays Praxis's own, so each reader has the currency in
 * their language; only a name somebody typed is the company's.
 */
const keptName = (code: string, typed: string, stored?: string | null): string =>
  typed.trim() === currencyName(code, stored) ? stored || ccyLib.byCode(code)?.name || typed.trim() : typed.trim();

/* ── Add currency (from the ISO-4217 catalogue) ───────────────────────────── */

function AddCurrencyModal({
  open,
  onClose,
  onSaved,
  existing,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (code: string) => void;
  existing: string[];
}) {
  const [code, setCode] = React.useState("");
  const [name, setName] = React.useState("");
  const [symbol, setSymbol] = React.useState("");
  const [decimals, setDecimals] = React.useState(2);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setCode("");
    setName("");
    setSymbol("");
    setDecimals(2);
    setError(null);
  }, [open]);

  // Prefill the editable fields from the catalogue the moment a currency is picked.
  function pick(c: string) {
    setCode(c);
    const cat = ccyLib.byCode(c);
    if (cat) {
      setName(currencyName(c));
      setSymbol(cat.symbol || "");
      setDecimals(cat.decimals);
    }
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await tenant("/currencies", {
        method: "POST",
        body: {
          code,
          name: keptName(code, name),
          symbol: symbol || null,
          decimals: Number(decimals),
        },
      });
      onSaved(code);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = !!code && !!name.trim() && !busy;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Add Currency")}
      description={tr("Search the ISO-4217 library by currency or by country ('Holland' finds EUR). Details prefill from the catalogue and stay editable.")}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {tr("Add Currency")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={tr("Currency")}
          about={tr("Type a currency code or name, or a country to look it up.")}
          required
        >
          <SmartCurrencyPicker
            value={code}
            onChange={pick}
            exclude={existing}
          />
        </Field>
        {code && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={tr("Name")} required>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label={tr("Symbol")}>
              <Input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                placeholder={tr("e.g. €")}
              />
            </Field>
            <Field
              label={tr("Decimals")}
              about={tr("Minor units: 0 for XAF and JPY, 2 for most, 3 for the Gulf dinars.")}
            >
              <Input
                type="number"
                min="0"
                max="6"
                className="num"
                value={decimals}
                onChange={(e) => setDecimals(Number(e.target.value))}
              />
            </Field>
            <Field label={tr("Preview")}>
              <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 num text-sm">
                {symbol ? `${symbol} ` : ""}
                {fmtSample(Number(decimals) || 0)}
              </div>
            </Field>
          </div>
        )}
        {error && <ErrorState message={error} />}
      </div>
    </Modal>
  );
}

/* ── Edit currency ────────────────────────────────────────────────────────── */

function EditCurrencyModal({
  row,
  inUse = false,
  onClose,
  onSaved,
}: {
  row: Currency | null;
  /** Used by a record: its decimals are fixed (audit C-06, the API refuses too). */
  inUse?: boolean;
  onClose: () => void;
  onSaved: (code: string) => void;
}) {
  const open = !!row;
  const [name, setName] = React.useState("");
  const [symbol, setSymbol] = React.useState("");
  const [decimals, setDecimals] = React.useState(2);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!row) return;
    setName(currencyName(row.code, row.name));
    setSymbol(row.symbol ?? "");
    setDecimals(row.decimals ?? 2);
    setError(null);
  }, [row]);

  async function submit() {
    if (!row) return;
    setBusy(true);
    setError(null);
    try {
      // Decimals travel only when they changed, and never on a currency in
      // use: the server refuses that (CURRENCY_DECIMALS_LOCKED).
      const changedDecimals = !inUse && Number(decimals) !== Number(row.decimals);
      await tenant(`/currencies/${row.code}`, {
        method: "PATCH",
        body: {
          name: keptName(row.code, name, row.name),
          symbol: symbol || null,
          ...(changedDecimals ? { decimals: Number(decimals) } : {}),
        },
      });
      onSaved(row.code);
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={row ? tv("Edit {{code}}", { code: row.code }) : tr("Edit Currency")}
      description={tr("Change how this currency is named and formatted. The code is fixed.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button
            onClick={submit}
            loading={busy}
            disabled={!name.trim() || busy}
          >
            {tr("Save")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={tr("Name")} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={tr("Symbol")}>
          <Input value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        </Field>
        <Field
          label={
            inUse ? (
              <>
                {tr("Decimals")} <Pill tone="mute">{tr("Permanent")}</Pill>
              </>
            ) : (
              tr("Decimals")
            )
          }
          about={
            inUse
              ? tr("Records already use this currency, and every stored amount is read with these decimals.")
              : undefined
          }
        >
          <Input
            type="number"
            min="0"
            max="6"
            className="num"
            value={decimals}
            disabled={inUse}
            onChange={(e) => setDecimals(Number(e.target.value))}
          />
        </Field>
        <Field label={tr("Preview")}>
          <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 num text-sm">
            {symbol ? `${symbol} ` : ""}
            {fmtSample(Number(decimals) || 0)}
          </div>
        </Field>
        {error && (
          <div className="sm:col-span-2">
            <ErrorState message={error} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ── Set FX rate (manual override, as-of dated) ───────────────────────────── */

function SetRateForm({
  open,
  onClose,
  onSaved,
  codes,
  initialBase,
  initialQuote,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (pair: { base: string; quote: string }) => void;
  codes: string[];
  initialBase?: string;
  initialQuote?: string;
}) {
  const [base, setBase] = React.useState("");
  const [quote, setQuote] = React.useState("");
  const [rate, setRate] = React.useState("");
  const [asOf, setAsOf] = React.useState(todayISO());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setBase(initialBase ?? "");
    setQuote(initialQuote ?? "");
    setRate("");
    setAsOf(todayISO());
    setError(null);
  }, [open, initialBase, initialQuote]);

  // The operator types the rate foreign-first ("1 EUR = 655.957 XAF", as the
  // bank quotes it); the API stores it base-first, so it is inverted on save.
  const stored = storedFromQuoted(Number(rate));
  const tooLarge = Number(rate) > 0 && !(stored > 0);
  // A treaty parity is not a rate anyone sets (meeting 6, F1). Refused here so
  // nobody types a figure to be told off by a 422; the API refuses it too.
  const fixed = base && quote ? ccyLib.fixedParity(quote, base) : null;
  const canSubmit =
    !!base && !!quote && base !== quote && !fixed && stored > 0 && !busy;
  const baseName = base || trc("base", "currency");
  const quoteName = quote || trc("quote", "currency");

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await tenant("/currencies/rates", {
        method: "POST",
        body: { base, quote, rate: stored, as_of_date: asOf },
      });
      onSaved({ base, quote });
      onClose();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Set FX Rate")}
      description={tr("Record a manual rate for a currency pair (as-of dated). It stands over the daily feed until a newer rate replaces it or you choose “Follow the feed again”.")}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={busy}>
            {tr("Cancel")}
          </Button>
          <Button onClick={submit} loading={busy} disabled={!canSubmit}>
            {trc("Save Rate", "fx")}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={trc("Base", "fx")} required>
          <Select value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="">{tr("Select…")}</option>
            {codes.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={trc("Quote", "fx")}
          required
          error={
            base && quote && base === quote
              ? tr("Base and quote must differ")
              : fixed
                ? tv("Fixed parity ({{authority}}): {{rate}}. It cannot be set by hand.", {
                    authority: fixed.authority,
                    rate: `1 ${quote} = ${fmtSig(fixed.rate)} ${base}`,
                  })
                : undefined
          }
        >
          <Select value={quote} onChange={(e) => setQuote(e.target.value)}>
            <option value="">{tr("Select…")}</option>
            {codes.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={tr("Rate")}
          hint={
            stored > 0
              ? tv("{{typed}} · saved as {{stored}}", {
                  typed: `1 ${quoteName} = ${rate} ${baseName}`,
                  stored: `1 ${baseName} = ${fmtRate(stored)} ${quoteName}`,
                })
              : `1 ${quoteName} = ? ${baseName}`
          }
          error={
            tooLarge
              ? tr("Too large to store: set this pair the other way round")
              : undefined
          }
          required
        >
          <Input
            type="number"
            min="0"
            step="0.000001"
            className="num text-right"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder="655.957"
          />
        </Field>
        <Field label={tr("As Of")} required>
          <DateField
            value={asOf}
            onChange={setAsOf}
          />
        </Field>
        {error && (
          <div className="sm:col-span-2">
            <ErrorState message={error} />
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ── Automatic FX sync key, behind the page's Settings button ─────────────── */

function FxSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { rows, reload } = useList("/settings/integration_secret");
  const fx = (rows || []).find((r) => String(r.key) === "fx_exchangerate");
  const last4 = (fx?.value as { last4?: string } | undefined)?.last4;
  const isSet = !!last4;
  const [secret, setSecret] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(
    null,
  );

  React.useEffect(() => {
    if (!open) {
      setSecret("");
      setMsg(null);
    }
  }, [open]);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await tenant("/settings/integration_secret/fx_exchangerate", {
        method: "PUT",
        body: {
          value: {
            provider: "exchangerate-api",
            key_name: "EXCHANGERATE_API_KEY",
            secret,
          },
        },
      });
      setSecret("");
      reload();
      setMsg({ ok: true, text: tr("Key saved.") });
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setTesting(true);
    setMsg(null);
    try {
      const r = await tenant<{ ok?: boolean; error?: string }>(
        "/settings/integration_secret/fx_exchangerate/test",
        { method: "POST" },
      );
      setMsg({
        ok: r.ok === true,
        text: r.ok ? tr("Connected.") : tr("The provider did not accept this key."),
      });
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e) });
    } finally {
      setTesting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={tr("Automatic FX Sync")}
      description={tr("Daily rates from exchangerate-api.com, against every active currency, every night. The key is encrypted. Only the last 4 characters are ever shown.")}
      headerRight={
        <Pill tone={isSet ? "ok" : "mute"}>
          <span>{isSet ? `${tr("Key Set")} …${last4}` : tr("No Key")}</span>
        </Pill>
      }
      footer={
        <>
          <Button
            variant="outline"
            loading={testing}
            onClick={test}
            disabled={!isSet && !secret}
          >
            {trc("Test", "action")}
          </Button>
          <Button loading={busy} onClick={save} disabled={!secret}>
            {tr("Save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field
          label={tr("API Key")}
          hint={
            isSet
              ? tr("Leave blank to keep the current key.")
              : tr("Paste your exchangerate-api.com key.")
          }
        >
          <Input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={isSet ? `•••••• (${tr("unchanged")})` : tr("Paste the key")}
          />
        </Field>
        {msg && (
          <div className={`text-sm ${msg.ok ? "text-ok" : "text-destructive"}`}>
            {msg.text}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ── Currency 360 dossier ─────────────────────────────────────────────────── */

function CurrencyDossier({
  code,
  onChanged,
  onDeleted,
  onEdit,
  onSetRate,
  allCodes,
  syncTick = 0,
}: {
  code: string;
  /** Changes after every sync or edit on the page: the panel re-reads. */
  syncTick?: number;
  onChanged: () => void;
  /** The currency is gone: the page lets go of it BEFORE re-reading, so the
   *  deleted code's 360 is not asked for again (audit C-05: two 404s). */
  onDeleted: (code: string) => void;
  onEdit: (c: Currency, inUse: boolean) => void;
  onSetRate: (base: string, quote: string) => void;
  allCodes: string[];
}) {
  const res = useResource<Dossier | null>(
    () => tenant<Dossier>(`/currencies/${code}/360`),
    [code, syncTick],
    { fresh: true },
  );
  const d = asDossier(res.data);
  // Every write here is MOD-08: `edit` for base, edit, activate and rates,
  // `delete` for Delete (currency.routes.js).
  const can = useCan("MOD-08");
  const mayEdit = can("edit");
  const mayDelete = can("delete");
  const [confirm, setConfirm] = React.useState<
    null | "base" | "deactivate" | "activate" | "delete" | "release"
  >(null);
  const [busy, setBusy] = React.useState(false);
  const [actionErr, setActionErr] = React.useState<string | null>(null);
  const toast = useToast();
  // Rate-history "load more" appends pages fetched under the Gate-0 contract on
  // top of the first page the dossier already embedded. Reset when the currency
  // changes, or a stale page from the previous currency would show.
  const [moreHistory, setMoreHistory] = React.useState<Rate[]>([]);
  const [loadingMore, setLoadingMore] = React.useState(false);
  // Chart drill-down: which history row to flash/scroll to when a point is picked.
  const [highlightIdx, setHighlightIdx] = React.useState<number | null>(null);
  const historyRef = React.useRef<HTMLTableSectionElement>(null);
  React.useEffect(() => {
    setMoreHistory([]);
    setHighlightIdx(null);
  }, [code]);

  const reloadAll = () => {
    res.reload();
    setMoreHistory([]);
    onChanged();
  };

  async function run(
    kind: "base" | "deactivate" | "activate" | "delete" | "release",
  ) {
    setBusy(true);
    setActionErr(null);
    try {
      // Every action names what happened (audit A-04): the page used to just
      // redraw.
      if (kind === "release") {
        await tenant("/currencies/rates/release", {
          method: "POST",
          body: { base: d?.base, quote: code },
        });
        toast.success(
          tr("The manual rate is released: the daily feed applies from today."),
        );
      } else if (kind === "base") {
        const r = await tenant<{
          base?: string;
          previous_base?: string | null;
          rebased?: { quote: string; rate: number }[];
        }>("/currencies/base", { method: "POST", body: { code } });
        const n = r.rebased?.length ?? 0;
        toast.success(
          n > 0
            ? tn(
                n,
                "{{code}} is now the base currency. {{n}} rate was converted.",
                "{{code}} is now the base currency. {{n}} rates were converted.",
                { code },
              )
            : tv("{{code}} is now the base currency", { code }),
        );
      } else if (kind === "delete") {
        await tenant(`/currencies/${code}`, { method: "DELETE" });
        setConfirm(null);
        toast.success(tv("{{code}} deleted", { code }));
        onDeleted(code);
        return;
      } else {
        await tenant(`/currencies/${code}`, {
          method: "PATCH",
          body: { is_active: kind === "activate" },
        });
        toast.success(
          kind === "activate"
            ? tv("{{code}} activated", { code })
            : tv("{{code}} deactivated", { code }),
        );
      }
      setConfirm(null);
      reloadAll();
    } catch (e) {
      setActionErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadMoreHistory(base: string) {
    setLoadingMore(true);
    try {
      const offset =
        (d?.rate_history?.length ?? 0) + moreHistory.length;
      const page = await tenant<RateHistoryPage>(
        `/currencies/rate-history?base=${encodeURIComponent(base)}&quote=${encodeURIComponent(code)}&offset=${offset}`,
      );
      setMoreHistory((prev) => [...prev, ...(page.data || [])]);
    } catch (e) {
      setActionErr(errMsg(e));
    } finally {
      setLoadingMore(false);
    }
  }

  if (res.error) return <ErrorState message={res.error} />;
  if (!d)
    return (
      <div className="rounded-2xl border bg-card p-8">
        <LoadingRow label={tr("Loading currency…")} />
      </div>
    );

  const c = d.currency;
  const cat = d.catalogue;
  const decimals = c.decimals ?? cat?.decimals ?? 2;
  const symbol = c.symbol || cat?.symbol || "";
  const flag = flagOf(ccyLib.representativeCountry(code));
  const history = [...(d.rate_history || []), ...moreHistory];
  const historyTotal = d.rate_history_total ?? history.length;
  const hasMoreHistory = history.length < historyTotal;
  // Chart points oldest→newest, carrying date/source for tooltips + drill-down.
  // `histIndex` maps a chart point back to its row in the (newest-first) table.
  const points: (SparkPoint & { histIndex: number })[] = [];
  history.forEach((r, i) => {
    const stored = rateNum(r);
    if (stored == null) return;
    // Plotted foreign-first, like every other rate on the page, so the line
    // rises when the foreign currency strengthens against the base.
    const value = quoted(stored);
    if (!Number.isFinite(value)) return;
    points.push({
      date: r.as_of_date,
      value,
      source: r.source,
      override: r.is_override === true,
      histIndex: i,
    });
  });
  points.reverse();
  // The rate in force, not merely the newest row: a standing override or the
  // peg can differ from the last feed figure (meeting 6, 3.1).
  const latest = d.working_rate ?? d.latest_rate;
  const fixed = d.fixed_parity ?? null;
  const standing = d.standing_override ?? null;
  // In use by any record: Delete is not offered (Deactivate is) and the
  // decimals are fixed (audit C-05, C-06). The API refuses both too.
  const inUse = (d.usage_total ?? 0) > 0;
  // D3: Set as Base only before the first posted entry.
  const baseLocked = d.base_locked === true;
  const offerBase = mayEdit && !c.is_base && !baseLocked;
  const offerDelete = mayDelete && !c.is_base && !inUse;

  return (
    <div className="space-y-4">
      {/* Header + actions */}
      <div className="rounded-2xl border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span aria-hidden className="text-2xl">
              {flag}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span className="num text-lg font-semibold">{c.code}</span>
                {c.is_base && <Pill tone="blue">{tr("Base")}</Pill>}
                <Pill tone={c.is_active ? "ok" : "mute"}>
                  {c.is_active ? trc("Active", "feminine") : trc("Inactive", "feminine")}
                </Pill>
                {c.most_used && <Pill tone="orange">{tr("Most Used")}</Pill>}
              </div>
              <p className="text-sm text-muted-foreground">{currencyName(c.code, c.name)}</p>
            </div>
          </div>
          {(mayEdit || offerDelete) && (
            <div className="flex flex-wrap gap-2">
              {offerBase && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setConfirm("base")}
                >
                  {tr("Set as Base")}
                </Button>
              )}
              {mayEdit && (
                <Button size="sm" variant="outline" onClick={() => onEdit(c, inUse)}>
                  {tr("Edit")}
                </Button>
              )}
              {mayEdit &&
                !c.is_base &&
                (c.is_active ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirm("deactivate")}
                  >
                    {tr("Deactivate")}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setConfirm("activate")}
                  >
                    {tr("Activate")}
                  </Button>
                ))}
              {offerDelete && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirm("delete")}
                >
                  {tr("Delete")}
                </Button>
              )}
            </div>
          )}
        </div>
        {mayEdit && !c.is_base && baseLocked && (
          /* D3: the action is gone, and the page says why in one line. */
          <p className="mt-2 text-xs text-muted-foreground">
            {tr("The base currency cannot change once entries are posted.")}
          </p>
        )}
        {actionErr && (
          <div className="mt-3">
            <ErrorState message={actionErr} />
          </div>
        )}
      </div>

      {/* Overview & format */}
      <SectionCard title={tr("Overview & Format")}>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label={tr("Symbol")} value={symbol || "—"} />
          <Stat label={tr("Decimals")} value={String(decimals)} />
          <Stat label={tr("ISO Numeric")} value={cat?.numeric ?? "—"} />
          <Stat
            label={tr("Amount Preview")}
            value={`${symbol ? symbol + " " : ""}${fmtSample(decimals)}`}
            mono
          />
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Stat
            label={trc("Added", "date")}
            value={c.created_at ? dateFmt(c.created_at) : "—"}
          />
          <Stat
            label={tr("Last Changed")}
            value={c.updated_at ? dateTimeFmt(c.updated_at) : "—"}
          />
        </div>
        {d.countries.length > 0 && <CountryChips countries={d.countries} />}
      </SectionCard>

      <RecordDetails kind="currency" id={c.code} readWith={d} />

      {/* Rate history & trend */}
      <SectionCard
        title={d.base ? tv("Rate History vs {{base}}", { base: d.base }) : trc("Rate History", "fx")}
        right={
          points.length >= 2 && d.base ? (
            <Sparkline
              points={points}
              base={d.base}
              quote={code}
              onPick={(i) => {
                const idx = points[i]?.histIndex ?? null;
                setHighlightIdx(idx);
                historyRef.current
                  ?.querySelector(`[data-hist-row="${idx}"]`)
                  ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
              }}
            />
          ) : undefined
        }
      >
        {c.is_base ? (
          /* @prose:keep says why a base currency has no rate to set. */
          <p className="text-sm text-muted-foreground">
            {tr("This is the base currency. Every amount is expressed relative to it.")}
          </p>
        ) : !d.base ? (
          <p className="text-sm text-muted-foreground">
            {tr("No base currency is set yet.")}
          </p>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-baseline gap-x-6 gap-y-1">
              <div>
                <div className="text-xs text-muted-foreground">
                  {tr("Rate in Force")}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="num text-lg font-semibold">
                    {fixed
                      ? `1 ${code} = ${fmtSig(ccyLib.fixedParity(code, d.base)?.rate ?? quoted(fixed.rate))} ${d.base}`
                      : latest
                        ? `1 ${code} = ${fmtQuoted(latest.rate)} ${d.base}`
                        : "—"}
                  </span>
                  {fixed && (
                    <>
                      <Pill tone="blue">
                        {tr("Fixed Parity")} ({fixed.authority})
                      </Pill>
                      {/* A sibling of the pill, never inside it (rule five). */}
                      <InfoHint label={tr("About the fixed parity")}>
                        {tr(
                          "Set by treaty: the daily feed never updates it and it cannot be set by hand.",
                        )}
                      </InfoHint>
                    </>
                  )}
                  {standing && <Pill tone="warn">{tr("Manual Rate Stands")}</Pill>}
                </div>
              </div>
              {fixed ? null : (
                latest && (
                  <div className="text-xs text-muted-foreground">
                    {sourceName(latest.source)} · {dateFmt(latest.as_of_date)}
                    {latest.fetched_at
                      ? ` · ${tv("fetched {{when}}", { when: dateTimeFmt(latest.fetched_at) })}`
                      : ""}
                  </div>
                )
              )}
              {!fixed && mayEdit && (
                <div className="ml-auto">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onSetRate(d.base as string, code)}
                  >
                    {trc("Set Rate", "fx")}
                  </Button>
                </div>
              )}
            </div>
            {standing && (
              <Callout
                tone="warn"
                className="mb-3"
                action={
                  mayEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setConfirm("release")}
                    >
                      {tr("Follow the Feed Again")}
                    </Button>
                  )
                }
              >
                {tv("A manual rate stands: {{rate}} ({{set}}). The daily feed does not replace it until you release it.", {
                  rate: `1 ${code} = ${fmtQuoted(standing.rate)} ${d.base}`,
                  set: [dateFmt(standing.as_of_date), standing.set_by_name].filter(Boolean).join(" · "),
                })}
              </Callout>
            )}
            {fixed && history.length > 0 && (
              <div className="mb-2 flex items-center gap-1 text-xs text-muted-foreground">
                <span>{tr("Past Feed Figures")}</span>
                <InfoHint label={tr("About past feed figures")}>
                  {tr(
                    "Past feed figures for this pair are kept below for the record; none of them is used.",
                  )}
                </InfoHint>
              </div>
            )}
            {history.length === 0 ? (
              fixed ? null : (
                <EmptyState
                  title={tr("No rates yet")}
                  hint={mayEdit ? tr("Use Sync Now, or set a rate by hand.") : undefined}
                />
              )
            ) : (
              <div className="space-y-3">
                <div className="overflow-x-auto">
                  <Table>
                    <THead>
                      <TR>
                        <TH>{tr("As Of")}</TH>
                        <TH className="text-right">
                          {tv("Rate ({{base}} per 1 {{code}})", { base: d.base, code })}
                        </TH>
                        <TH>{tr("Source")}</TH>
                        <TH>{tr("Override")}</TH>
                        <TH>{tr("Set By")}</TH>
                        <TH>{tr("Fetched")}</TH>
                      </TR>
                    </THead>
                    <TBody ref={historyRef}>
                      {history.map((r, i) => (
                        <TR
                          key={i}
                          data-hist-row={i}
                          className={
                            highlightIdx === i
                              ? "bg-primary/10 transition-colors"
                              : undefined
                          }
                        >
                          <TD className="text-sm">{dateFmt(r.as_of_date)}</TD>
                          <TD className="num text-right text-sm">
                            {fmtQuoted(r.rate)}
                          </TD>
                          <TD className="text-sm">{sourceName(r.source)}</TD>
                          <TD className="text-sm">
                            {r.is_override ? (
                              <Pill tone={r.released_at ? "mute" : "warn"}>
                                {r.released_at ? trc("Released", "rate") : tr("Manual")}
                              </Pill>
                            ) : (
                              "—"
                            )}
                          </TD>
                          <TD className="text-sm text-muted-foreground">
                            {r.is_override
                              ? r.set_by_name || tr("Unknown")
                              : "—"}
                          </TD>
                          <TD className="text-sm text-muted-foreground">
                            {r.fetched_at ? dateTimeFmt(r.fetched_at) : "—"}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </div>
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>
                    {tv("Showing {{n}} of {{total}}", { n: history.length, total: historyTotal })}
                  </span>
                  {hasMoreHistory && d.base && (
                    <Button
                      size="sm"
                      variant="outline"
                      loading={loadingMore}
                      onClick={() => loadMoreHistory(d.base as string)}
                    >
                      {tr("Load More")}
                    </Button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </SectionCard>

      {/* Usage across the system */}
      <SectionCard
        title={tr("Usage Across the System")}
        right={
          <Pill tone={d.usage_total > 0 ? "blue" : "mute"}>
            <span>{tn(d.usage_total, "{{n}} record", "{{n}} records")}</span>
          </Pill>
        }
      >
        {d.usage.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {tr("Not used by any record yet.")}
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {d.usage.map((u) => (
              <div
                key={u.table}
                className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm"
              >
                <span>{tr(u.label)}</span>
                <span className="num font-medium">{num(u.count)}</span>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      {/* Sync & audit */}
      <SectionCard title={tr("Sync & Audit")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <div className="text-xs text-muted-foreground">{tr("Last Live Sync")}</div>
            {d.last_sync ? (
              <div className="text-sm">
                <span className="num font-medium">
                  1 {code} = {fmtQuoted(d.last_sync.rate)} {d.base}
                </span>{" "}
                · {sourceName(d.last_sync.source)}
                <div className="text-xs text-muted-foreground">
                  {d.last_sync.fetched_at
                    ? dateTimeFmt(d.last_sync.fetched_at)
                    : dateFmt(d.last_sync.as_of_date)}
                </div>
              </div>
            ) : (
              <div className="text-sm text-muted-foreground">
                {c.is_base
                  ? tr("Base currency: nothing to sync.")
                  : tr("Never synced.")}
              </div>
            )}
          </div>
          <div>
            <div className="text-xs text-muted-foreground">
              {tr("Manual Overrides")}
            </div>
            {!d.overrides || d.overrides.length === 0 ? (
              <div className="text-sm text-muted-foreground">
                {tr("No manual overrides.")}
              </div>
            ) : (
              <ul className="space-y-1 text-sm">
                {d.overrides.slice(0, 6).map((o, i) => (
                  <li
                    key={i}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="num">
                      1 {code} = {fmtQuoted(o.rate)} {d.base}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {dateFmt(o.as_of_date)}
                      {o.set_by_name ? ` · ${o.set_by_name}` : ""}
                      {o.fetched_at ? ` · ${dateTimeFmt(o.fetched_at)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </SectionCard>

      {/* D3: destructive, and it names the outcome. Offered only before the
          first posted entry; after that the server refuses it too. */}
      <ConfirmDialog
        open={confirm === "base"}
        onClose={() => setConfirm(null)}
        onConfirm={() => run("base")}
        busy={busy}
        destructive
        title={tv("Make {{code}} the base currency?", { code })}
        body={
          <>
            {tv(
              "Every amount and rate will be read in {{code}}. Current rates are converted through the {{base}} to {{code}} rate, and dated history is kept.",
              { code, base: d.base ?? tr("Base") },
            )}{" "}
            <b>
              {tr("Once an entry is posted, the base currency cannot change again.")}
            </b>
          </>
        }
        confirmLabel={tr("Set as Base")}
      />
      <ConfirmDialog
        open={confirm === "release"}
        onClose={() => setConfirm(null)}
        onConfirm={() => run("release")}
        busy={busy}
        title={tv("Release the manual rate for {{code}}?", { code })}
        body={
          <>
            {tr(
              "From today, new transactions use the newest daily feed rate. Documents already priced keep their rate, and the manual rate stays in the history.",
            )}
          </>
        }
        confirmLabel={tr("Follow the Feed Again")}
      />
      <ConfirmDialog
        open={confirm === "deactivate"}
        onClose={() => setConfirm(null)}
        onConfirm={() => run("deactivate")}
        busy={busy}
        title={tv("Deactivate {{code}}?", { code })}
        body={tr(
          "It leaves new transactions and pickers. Existing records keep it, and you can activate it again at any time.",
        )}
        confirmLabel={tr("Deactivate")}
      />
      <ConfirmDialog
        open={confirm === "activate"}
        onClose={() => setConfirm(null)}
        onConfirm={() => run("activate")}
        busy={busy}
        title={tv("Activate {{code}}?", { code })}
        body={tr("It is offered again in new transactions and currency pickers.")}
        confirmLabel={tr("Activate")}
      />
      <ConfirmDialog
        open={confirm === "delete"}
        onClose={() => setConfirm(null)}
        onConfirm={() => run("delete")}
        busy={busy}
        destructive
        title={tv("Delete {{code}}?", { code })}
        body={
          <>
            {tr("No record uses this currency. It is removed from the list for good.")}{" "}
            {allCodes.length <= 1 && tr("This is the only currency.")}
          </>
        }
        confirmLabel={tr("Delete Currency")}
      />
    </div>
  );
}

function Stat({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-sm font-medium ${mono ? "num" : ""}`}>{value}</div>
    </div>
  );
}

/* ── Sync freshness banner (audit #6) ─────────────────────────────────────── */

/** Rates older than this (no successful run since) read as "stale". */
const STALE_HOURS = 36;

function SyncStatusBanner({
  status,
  canSync,
  canSettings,
}: {
  status: SyncStatus | null;
  /** Holds MOD-08 edit, so Sync Now is on the page. */
  canSync: boolean;
  /** Holds the Settings grant, so the Settings button is on the page. */
  canSettings: boolean;
}) {
  if (!status) return null;
  const run = status.last_run;
  const lastAt = run?.finished_at || run?.started_at || null;
  const ageMs = lastAt ? Date.now() - new Date(lastAt).getTime() : null;
  const stale = ageMs != null && ageMs > STALE_HOURS * 3600_000;

  // Plain words only (audit C-03): no setting, variable or secret name, and a
  // pointer only to a control this reader actually has. The run's reason is
  // already the plain line the server allows to be shown (publicReason).

  // No key configured: the sync cannot run at all. Most actionable state first.
  if (!status.key_configured) {
    return (
      <Callout tone="warn" className="mb-3">
        {canSettings
          ? tr("Automatic rates are off: no provider key is set. Add one in Settings, or set rates by hand.")
          : tr("Automatic rates are off: no provider key is set. Rates can still be set by hand.")}
      </Callout>
    );
  }

  const okRun = run && (run.status === "ok" || run.status === "partial");
  const bits: string[] = [];
  if (!status.scheduler_enabled)
    bits.push(
      canSync
        ? tr("Rates do not update by themselves each night: use Sync Now.")
        : tr("Rates do not update by themselves each night."),
    );
  if (run) {
    const when = lastAt ? dateTimeFmt(lastAt) : null;
    const reason = run.reason ? serverWords(run.reason) : null;
    if (run.status === "error")
      bits.push(
        when
          ? reason
            ? tv("Last sync failed {{when}}: {{reason}}", { when, reason })
            : tv("Last sync failed {{when}}.", { when })
          : reason
            ? tv("Last sync failed: {{reason}}", { reason })
            : tr("Last sync failed."),
      );
    else if (run.status === "skipped")
      bits.push(reason ? tv("Last sync was skipped: {{reason}}", { reason }) : tr("Last sync was skipped."));
    else if (okRun) {
      const rates = tn(run.updated_count, "{{n}} rate", "{{n}} rates");
      const parts = [
        when
          ? tv("Last synced {{when}} ({{rates}})", { when, rates: run.trigger === "cron" ? tv("{{rates}}, nightly", { rates }) : rates })
          : tv("Last synced recently ({{rates}})", { rates }),
        run.unsupported?.length ? tv("no rate for {{list}}", { list: run.unsupported.join(", ") }) : null,
        reason,
      ];
      bits.push(`${parts.filter(Boolean).join(" · ").replace(/\.$/, "")}.`);
    }
    if (stale && okRun) bits.push(tr("Rates may be out of date."));
  } else {
    bits.push(tr("No sync has run yet."));
  }
  if (bits.length === 0) return null;
  // "Not yet" is neither a success nor a fault: neutral (audit C-03).
  const tone =
    run && run.status === "error"
      ? "bad"
      : stale || !status.scheduler_enabled || run?.status === "skipped"
        ? "warn"
        : run
          ? "ok"
          : "info";
  return (
    <Callout tone={tone} className="mb-3">
      {bits.join(" ")}
    </Callout>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export function CurrenciesPage() {
  const can = useCan("MOD-08");
  const mayEdit = can("edit");
  const mayEditSettings = can("edit", "MOD-70");
  const toast = useToast();
  const { sort, ...order } = useListOrder("/currencies", "code", {
    also: [{ by: "code", label: tr("Code"), as: "name" }],
  });
  const cur = useList<Currency>("/currencies?all=1&usage=1", { sort });
  // Sync-status drives the freshness banner (audit #6). The old unused
  // `/currencies/rates` prefetch (audit #10) was removed — the page never
  // rendered it; the dossier owns rate history.
  // `tenant()` already unwraps the `{ data }` envelope. Unwrapping it again
  // handed React Query `undefined` ("data is undefined", faults of 09/12/2026),
  // so this banner never loaded.
  const status = useResource<SyncStatus | null>(() => tenant<SyncStatus>("/currencies/sync-status"), []);
  /*
   * A DEEP LINK OPENS A CURRENCY (audit C-09): `?open=EUR`, which is what a ⌘K
   * result (currency.search.js) and a link from elsewhere carry. A pick in the
   * list writes it back (replace, not push), so a reload or a shared link
   * lands on the same currency. The automatic first pick on a desktop does not
   * write it: opening the page must not rewrite its address.
   */
  const [params, setParams] = useSearchParams();
  const openParam = (params.get("open") || "").trim().toUpperCase() || null;
  const [selId, setSelIdState] = React.useState<string | null>(openParam);
  React.useEffect(() => {
    if (openParam) setSelIdState(openParam);
  }, [openParam]);
  const writeOpen = React.useCallback(
    (code: string | null) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (code) next.set("open", code);
          else next.delete("open");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  const pick = React.useCallback(
    (code: string | null) => {
      setSelIdState(code);
      writeOpen(code);
    },
    [writeOpen],
  );
  const [q, setQ] = React.useState("");
  const [addOpen, setAddOpen] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<{ row: Currency; inUse: boolean } | null>(null);
  const [rateForm, setRateForm] = React.useState<{
    base?: string;
    quote?: string;
  } | null>(null);
  const [syncing, setSyncing] = React.useState(false);
  const [syncMsg, setSyncMsg] = React.useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const rows = React.useMemo(() => {
    const list = cur.rows || [];
    // Base first, then most-used (usage desc), then code — so "which is used
    // most" reads straight off the top of the list.
    return [...list].sort(
      (a, b) =>
        Number(b.is_base) - Number(a.is_base) ||
        (b.usage_count ?? 0) - (a.usage_count ?? 0) ||
        String(a.code).localeCompare(String(b.code)),
    );
  }, [cur.rows]);

  const filtered = React.useMemo(() => {
    const needle = fold(q);
    if (!needle) return rows;
    return rows.filter((c) => `${currencyTerms(String(c.code))} ${fold(String(c.name ?? ""))}`.includes(needle));
  }, [rows, q]);

  const codes = rows.map((c) => String(c.code)).filter(Boolean);
  const baseCode = rows.find((c) => c.is_base)?.code ?? null;
  const activeCodes = rows
    .filter((c) => c.is_active)
    .map((c) => String(c.code));

  // Beside a desktop's detail pane the first currency opens by itself, and a
  // currency that leaves the list hands its pane to the first one. On a phone
  // the currency is a full-screen sheet over the list (SplitPane onClose):
  // nothing opens unasked, and a currency that disappears closes its sheet
  // rather than swapping a different one in under the reader. A `?open=` that
  // names no currency on the list is let go of the same way.
  React.useEffect(() => {
    const desktop = isDesktopNow();
    if (!selId && rows.length && desktop) setSelIdState(rows[0].code);
    if (selId && rows.length && !rows.some((r) => r.code === selId)) {
      setSelIdState(desktop ? (rows[0]?.code ?? null) : null);
      if (openParam === selId) writeOpen(null);
    }
  }, [rows, selId, openParam, writeOpen]);

  const openCurrency = rows.find((r) => r.code === selId) ?? null;

  // Bumped by every sync, so the open currency panel re-reads its rates.
  const [syncTick, setSyncTick] = React.useState(0);
  function reloadAll() {
    cur.reload();
    status.reload();
    setSyncTick((n) => n + 1);
  }

  async function syncNow() {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const r = await tenant<SyncResult>("/currencies/sync", {
        method: "POST",
      });
      // Strict `=== true`: the server's `skipped` is a sentinel boolean, not
      // the per-quote list. Loose truthiness once mis-read a successful run's
      // (unrelated) empty-array field as a skip and permanently rendered
      // a "Sync skipped" note over green syncs. The reason is the server's
      // plain line (currency.sync MESSAGES), never a setting or variable name.
      if (r.skipped === true)
        setSyncMsg({
          ok: false,
          text: r.reason ? serverWords(r.reason) : tr("The sync was skipped."),
        });
      else {
        const n = r.updated?.length ?? 0;
        const missing = r.unsupported?.length ?? 0;
        const tail = missing
          ? ` (${tv("no rate from the provider for {{list}}", { list: r.unsupported!.join(", ") })})`
          : "";
        const fixedTail = r.fixed?.length
          ? ` ${tv("{{list}} at fixed parity: not synced.", { list: r.fixed.map((f) => `${f.quote} (${f.authority})`).join(", ") })}`
          : "";
        const base = r.base ?? "";
        const synced = r.fetched_at
          ? tn(n, "Synced {{n}} rate for {{base}} at {{when}}", "Synced {{n}} rates for {{base}} at {{when}}", { base, when: dateTimeFmt(r.fetched_at) })
          : tn(n, "Synced {{n}} rate for {{base}}", "Synced {{n}} rates for {{base}}", { base });
        setSyncMsg({ ok: true, text: `${synced}${tail}.${fixedTail}` });
      }
      reloadAll();
    } catch (e) {
      // A coded refusal (FX_KEY_REFUSED, FX_PROVIDER_UNAVAILABLE…) carries its
      // own plain sentence (audit C-01).
      setSyncMsg({ ok: false, text: errMsg(e) });
      status.reload();
    } finally {
      setSyncing(false);
    }
  }

  return (
    <section className={pageShell.wide}>
      <PageHeader
        eyebrow={<HubCrumb area="Master Data" to="/master" />}
        title={tr("Currencies")}
        description={tr("Add currencies from the world library, set your base, sync live rates, and open a 360 on any one. A manual rate stands until you release it; the CFA franc and euro parity is fixed.")}
        action={
          (mayEdit || mayEditSettings) && (
            <div className="flex flex-wrap items-center gap-2">
              {mayEdit && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={syncing}
                  onClick={syncNow}
                  disabled={activeCodes.length < 2}
                >
                  {tr("Sync Now")}
                </Button>
              )}
              {can("edit") && <Button onClick={() => setAddOpen(true)}>{tr("Add Currency")}</Button>}
              {/* The provider key is a Settings hub value: PUT and Test are MOD-70 edit. */}
              {mayEditSettings && (
                <PageSettingsButton label={tr("Settings")} onClick={() => setSettingsOpen(true)} />
              )}
            </div>
          )
        }
      />
      <HubTabs />

      <SyncStatusBanner status={status.data ?? null} canSync={mayEdit} canSettings={mayEditSettings} />

      {syncMsg && (
        <Callout
          tone={syncMsg.ok ? "ok" : "bad"}
          className="mb-3"
          action={
            <button
              type="button"
              className="text-sm underline"
              onClick={() => setSyncMsg(null)}
            >
              {tr("Dismiss")}
            </button>
          }
        >
          {syncMsg.text}
        </Callout>
      )}

      {cur.error ? (
        <ErrorState message={cur.error} />
      ) : cur.rows === null ? (
        <SkeletonTable />
      ) : rows.length === 0 ? (
        <EmptyState
          title={tr("No currencies yet")}
          hint={mayEdit ? tr("Add your first currency from the world library.") : undefined}
        />
      ) : (
        <SplitPane
          storageKey="settings.currencies"
          label={tr("Currency list width")}
          defaultSize={300}
          min={240}
          max={520}
          activeKind={tr("Currency")}
          active={!!selId}
          recordKey={selId}
          onClose={() => pick(null)}
          sheetTitle={openCurrency ? `${openCurrency.code} · ${currencyName(openCurrency.code, openCurrency.name)}` : selId}
        >
          <IndexPane>
            <Input
              type="search"
              aria-label={tr("Search Currencies")}
              placeholder={tr("Code or name")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <SortControl order={order} />
            <IndexList>
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-sm text-muted-foreground">
                  {tv("No currency matches “{{q}}”.", { q: q.trim() })}
                </div>
              ) : (
                filtered.map((c) => (
                  <IndexRow
                    key={c.code}
                    selected={c.code === selId}
                    onClick={() => pick(c.code)}
                    changedAt={c.changed_at}
                    className="items-center gap-2"
                  >
                    <span aria-hidden className="w-5 text-center">
                      {flagOf(ccyLib.representativeCountry(c.code))}
                    </span>
                    <span className="num w-10 font-medium">{c.code}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      {currencyName(c.code, c.name)}
                    </span>
                    {/* One pill vocabulary with the 360 (audit C-08). */}
                    {c.is_base && <Pill tone="blue">{tr("Base")}</Pill>}
                    {!c.is_base &&
                      baseCode &&
                      ccyLib.isFixedPair(c.code, baseCode) && (
                        <Pill tone="blue">{tr("Fixed")}</Pill>
                      )}
                    {c.most_used && !c.is_base && (
                      <Pill tone="orange">{tr("Most Used")}</Pill>
                    )}
                    {!c.is_active && <Pill tone="mute">{trc("Inactive", "feminine")}</Pill>}
                  </IndexRow>
                ))
              )}
            </IndexList>
          </IndexPane>
          {selId ? (
            <CurrencyDossier
              code={selId}
              syncTick={syncTick}
              allCodes={codes}
              onChanged={reloadAll}
              onDeleted={() => {
                // Let go first, then re-read the list: the deleted code's 360
                // is never asked for again (audit C-05).
                pick(null);
                cur.reload();
                status.reload();
              }}
              onEdit={(c, inUse) => setEditing({ row: c, inUse })}
              onSetRate={(base, quote) => setRateForm({ base, quote })}
            />
          ) : (
            <EmptyState
              title={tr("No currency selected")}
              hint={tr("Choose a currency from the list.")}
            />
          )}
        </SplitPane>
      )}

      <AddCurrencyModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        existing={codes}
        onSaved={(code) => {
          toast.success(tv("{{code}} added", { code }));
          pick(code);
          reloadAll();
          /*
           * Meeting 5 (21 Sep 2026): CAD was added, "Sync now" was pressed, and
           * CAD's panel kept saying "Never synced" until the page was refreshed.
           * A new currency now syncs at once — the person who adds it wants its
           * rate, not a second button — and every sync re-reads the open panel.
           * Only when a provider key is configured; otherwise the banner
           * already says the sync cannot run.
           */
          if (status.data?.key_configured !== false) void syncNow();
        }}
      />
      <EditCurrencyModal
        row={editing?.row ?? null}
        inUse={editing?.inUse ?? false}
        onClose={() => setEditing(null)}
        onSaved={(code) => {
          toast.success(tv("{{code}} saved", { code }));
          reloadAll();
        }}
      />
      {/* Mounted only when open, and only for a reader who may use it: it
          reads the integration secrets, which Finance may not, and was
          answering 403 on every visit (audit C-02). */}
      {settingsOpen && mayEditSettings && (
        <FxSettingsModal open onClose={() => setSettingsOpen(false)} />
      )}
      <SetRateForm
        open={!!rateForm}
        onClose={() => setRateForm(null)}
        onSaved={({ quote }) => {
          toast.success(tv("Rate saved for {{code}}", { code: quote }));
          reloadAll();
        }}
        codes={codes}
        initialBase={rateForm?.base}
        initialQuote={rateForm?.quote}
      />
    </section>
  );
}
