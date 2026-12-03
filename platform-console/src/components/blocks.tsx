/**
 * The console's building blocks for monitoring and records.
 *
 * Built for the Monitoring area (Status, Performance, Faults, Backups) and used
 * by every other screen too. Each one is drawn the same way wherever it
 * appears, so a figure, a status or a share of a disk reads identically on
 * Home, on an organisation's page and in Monitoring. The live gallery of all of
 * them is the Building Blocks page (#/building-blocks).
 *
 * Status is never colour alone: every tone travels with a word.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, Info, MoreHorizontal, XCircle, type LucideIcon } from "lucide-react";
import { InfoHint, type Tone } from "@/components/ui";

/* ── KPI tile ─────────────────────────────────────────────────────────────── */

export type KpiTone = "ok" | "warn" | "bad";

/**
 * One figure a person acts on: its name, the number (in Newsreader), and a
 * short line under it. `onOpen` makes the whole tile the way into the records
 * behind the number.
 */
export function KpiTile({
  label,
  value,
  unit,
  caption,
  tone,
  about,
  onOpen,
}: {
  /** Title Case, at most four words: Checks Down, Open Faults. */
  label: string;
  value: ReactNode;
  /** A unit set smaller beside the number: "ms", "/ min". */
  unit?: string;
  /** At most five words: Target 99.90%, Peak 61 / min. */
  caption?: ReactNode;
  /** Only when the figure itself is good or bad news. */
  tone?: KpiTone;
  /** What the figure counts, behind the ⓘ. Not available on a tile that opens. */
  about?: ReactNode;
  onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="label">
        {label}
        {about && !onOpen && <InfoHint label={label}>{about}</InfoHint>}
      </span>
      <span className="value" style={{ display: "block" }}>
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {caption != null && <span className="caption">{caption}</span>}
      {onOpen && <ChevronRight className="open" size={18} aria-hidden="true" />}
    </>
  );
  const cls = "kpi" + (tone ? " " + tone : "") + (onOpen ? " link" : "");
  if (onOpen) {
    return (
      <button type="button" className={cls} onClick={onOpen} style={{ textAlign: "left", font: "inherit", color: "inherit", width: "100%" }}>
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}

/** Up to four tiles a row on desktop, two on a phone. */
export function KpiGrid({ children }: { children: ReactNode }) {
  return <div className="kpis" style={{ marginBottom: 16 }}>{children}</div>;
}

/* ── Health: Up / Degraded / Down ─────────────────────────────────────────── */

export type Health = "up" | "degraded" | "down" | "unknown";

const HEALTH: Record<Health, { tone: Tone; word: string }> = {
  up: { tone: "ok", word: "Up" },
  degraded: { tone: "warn", word: "Degraded" },
  down: { tone: "bad", word: "Down" },
  unknown: { tone: "mute", word: "Unknown" },
};

export function HealthPill({ state, label }: { state: Health; label?: string }) {
  const h = HEALTH[state];
  return (
    <span className={"pill " + h.tone}>
      <span className="dot" aria-hidden="true" />
      {label ?? h.word}
    </span>
  );
}

/** A whole system's one-word answer, for a page header: All Up, 2 Down. */
export function OverallHealth({ down, degraded }: { down: number; degraded?: number }) {
  if (down > 0) return <HealthPill state="down" label={`${down} Down`} />;
  if (degraded) return <HealthPill state="degraded" label={`${degraded} Degraded`} />;
  return <HealthPill state="up" label="All Up" />;
}

/** A list of checks, each with its state, what it is, a detail and an action. */
export function StatusList({ children, label }: { children: ReactNode; label: string }) {
  return (
    <ul className="status-list" aria-label={label}>
      {children}
    </ul>
  );
}

export function StatusRow({ state, name, detail, aside, action }: { state: Health; name: ReactNode; detail?: ReactNode; aside?: ReactNode; action?: ReactNode }) {
  return (
    <li className="status-row">
      <HealthPill state={state} />
      <div className="what">
        <b>{name}</b>
        {detail != null && <span>{detail}</span>}
      </div>
      {aside != null && <div className="aside">{aside}</div>}
      {action}
    </li>
  );
}

/* ── Parts of a whole ─────────────────────────────────────────────────────── */

export type StackPart = {
  key: string;
  /** Title Case: Production, Backups. */
  label: string;
  /** In the whole's units (MB, %). */
  value: number;
  /** As a person reads it: 1.9 GB, 12%. */
  figure: string;
  /** One of six series; the next one unless set. */
  series?: 1 | 2 | 3 | 4 | 5 | 6;
};

const pct = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0);

/**
 * A capacity shared out in real units, with the key under it: memory by
 * service, the disk by what fills it. More than six parts: group the small ones
 * as Other first.
 */
export function StackBar({ parts, total, rest, label }: { parts: StackPart[]; total: number; rest?: { label: string; figure: string }; label: string }) {
  const whole = total > 0 ? total : 1;
  let next = 0;
  const drawn = parts.map((p) => ({ ...p, series: p.series ?? (((next++ % 6) + 1) as StackPart["series"]), w: (p.value * 100) / whole }));
  return (
    <div className="stackbar">
      <div className="track" aria-hidden="true">
        {drawn.map((p) => (p.w > 0 ? <span key={p.key} className="part" style={{ width: pct(p.w) + "%", background: `var(--series-${p.series})` }} /> : null))}
      </div>
      <ul className="legend" aria-label={label}>
        {drawn.map((p) => (
          <li key={p.key}>
            <span className="sw" style={{ background: `var(--series-${p.series})` }} aria-hidden="true" />
            <span className="muted">{p.label}</span>
            <b>{p.figure}</b>
          </li>
        ))}
        {rest && (
          <li>
            <span className="sw rest" aria-hidden="true" />
            <span className="muted">{rest.label}</span>
            <b>{rest.figure}</b>
          </li>
        )}
      </ul>
    </div>
  );
}

/* ── One share of a whole ─────────────────────────────────────────────────── */

/**
 * A single share against its limit: a tenant's storage against its plan, a
 * backup window used. The tone comes from the thresholds, and the figure is
 * always written beside the bar.
 */
export function Meter({ label, value, max, figure, warnAt = 0.75, badAt = 0.9 }: { label: string; value: number; max: number; figure: string; warnAt?: number; badAt?: number }) {
  const share = max > 0 ? value / max : 0;
  const tone = share >= badAt ? "bad" : share >= warnAt ? "warn" : "ok";
  return (
    <div className={"meter " + tone}>
      <div className="meta">
        <span className="muted">{label}</span>
        <b>{figure}</b>
      </div>
      <div className="track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={figure}>
        <span className="fill" style={{ width: pct(share * 100) + "%" }} />
      </div>
    </div>
  );
}

/* ── Severity ─────────────────────────────────────────────────────────────── */

const SEVERITY: Record<string, { tone: Tone; word: string }> = {
  fatal: { tone: "bad", word: "Fatal" },
  error: { tone: "bad", word: "Error" },
  warning: { tone: "warn", word: "Warning" },
  notice: { tone: "info", word: "Notice" },
  info: { tone: "mute", word: "Info" },
  form: { tone: "mute", word: "Form" },
};

export function SeverityPill({ level }: { level: string }) {
  const s = SEVERITY[String(level).toLowerCase()] ?? { tone: "mute" as Tone, word: level };
  return (
    <span className={"pill " + s.tone}>
      <span className="dot" aria-hidden="true" />
      {s.word}
    </span>
  );
}

/* ── Segmented control (Hour, Day, Week, Month) ───────────────────────────── */

export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/* ── Key and value ────────────────────────────────────────────────────────── */

export function KeyValue({ items }: { items: ReadonlyArray<readonly [ReactNode, ReactNode]> }) {
  return (
    <dl className="kv">
      {items.map(([k, v], i) => (
        <div key={i} style={{ display: "contents" }}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ── Callout ──────────────────────────────────────────────────────────────── */

const CALLOUT_ICON: Record<"info" | "ok" | "warn" | "bad", LucideIcon> = { info: Info, ok: CheckCircle2, warn: AlertTriangle, bad: XCircle };

/** Something the person is reading on this screen and must not miss. */
export function Callout({ tone = "info", children, action }: { tone?: "info" | "ok" | "warn" | "bad"; children: ReactNode; action?: ReactNode }) {
  const Icon = CALLOUT_ICON[tone];
  return (
    <div className={"banner " + tone} role={tone === "bad" || tone === "warn" ? "alert" : undefined}>
      <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
      <div className="grow">{children}</div>
      {action}
    </div>
  );
}

/* ── Empty state ──────────────────────────────────────────────────────────── */

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <span className="glyph">
        <Icon size={22} strokeWidth={1.6} aria-hidden="true" />
      </span>
      <b>{title}</b>
      {children && <span>{children}</span>}
      {action}
    </div>
  );
}

/* ── Tabs inside a page ───────────────────────────────────────────────────── */

export function Tabs<T extends string>({ label, value, tabs, onChange }: { label: string; value: T; tabs: ReadonlyArray<{ key: T; label: string; count?: number }>; onChange: (v: T) => void }) {
  return (
    <div className="tabs-strip" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === value} onClick={() => onChange(t.key)}>
          {t.label}
          {t.count != null && <span className="count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ── Action menu ──────────────────────────────────────────────────────────── */

export type MenuItem =
  | { kind?: "item"; label: string; icon?: LucideIcon; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | { kind: "separator" };

/**
 * The record's other actions behind one button. Dangerous ones go last, after a
 * separator, in red, and every one of them still opens a confirmation.
 */
export function ActionMenu({ label = "Actions", items, up }: { label?: string; items: MenuItem[]; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    box.current?.querySelector<HTMLElement>(".menu button")?.focus();
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="menu-anchor" ref={box}>
      <button type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal size={18} aria-hidden="true" />
        {label}
      </button>
      {open && (
        <div className={"menu" + (up ? " up" : "")} role="menu">
          {items.map((it, i) =>
            it.kind === "separator" ? (
              <hr key={i} />
            ) : (
              <button
                key={i}
                type="button"
                role="menuitem"
                className={it.danger ? "danger" : undefined}
                disabled={it.disabled}
                onClick={() => {
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.icon && <it.icon size={17} strokeWidth={1.7} aria-hidden="true" />}
                {it.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
