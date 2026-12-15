/**
 * The bands a page card edits, as controlled pieces: the card holds the draft
 * and has one Save at its foot (D13), so none of these saves on its own.
 *
 * ── A BLANK BAND IS THE STANDARD WORDING ──────────────────────────────────
 *
 * Each field's placeholder is what a visitor reads while the field is blank:
 * the tenant's Wording, else the shipped sentence. Clearing every field of a
 * hero or a closing band removes the block, and the page goes back to that
 * wording, which is the only reset gesture these need.
 *
 * ── WHY A FIGURE HAS BOTH A VALUE AND A METRIC ────────────────────────────
 *
 * `value` is the literal; `metric_key` optionally binds it to the registry in
 * `site_content.metrics.js`, and the server replaces the literal with the live
 * number before the page sees it. The literal is what shows when the metric
 * cannot answer, so the form asks for both.
 */
import * as React from "react";
import { Field, Select } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Pill } from "@/components/ui/pill";
import { tr } from "@/lib/i18n";
import * as api from "@/lib/site-content-api";
import { useCan } from "@/lib/route-access";
import { languageName, requiredMessage, useRequiredSiteLanguage, type SiteLang } from "@/lib/site-languages";
import { HERO_FIGURE_COUNT } from "./website-registry";

/* ── shapes ───────────────────────────────────────────────────────────────── */

export type Bi = { fr: string; en: string };
export type HeroDraft = { kicker: Bi; title: Bi; lead: Bi; ctaLabel: Bi; href: string };
export type FigureDraft = { label: Bi; sublabel: Bi; unit: string; value: string; metric_key: string };
export type ListItemDraft = { title: Bi; text: Bi };
export type ListDraft = { title: Bi; items: ListItemDraft[] };
export type ClosingDraft = { title: Bi; text: Bi; ctaLabel: Bi; href: string };
export type SeoDraft = { title: Bi; description: Bi };

export const blankBi = (): Bi => ({ fr: "", en: "" });
const biOf = (v: unknown): Bi => {
  const r = (v ?? {}) as { fr?: string | null; en?: string | null };
  return { fr: r.fr ?? "", en: r.en ?? "" };
};
/** Either half written. Which half is REQUIRED is checked separately. */
export const hasBi = (v: Bi) => Boolean(v.fr.trim() || v.en.trim());
/** The wire shape: blank halves are null, never "". */
export const wireBi = (v: Bi) => ({ fr: v.fr.trim() || null, en: v.en.trim() || null });
const wireBiOpt = (v: Bi) => (hasBi(v) ? wireBi(v) : null);

export function heroFrom(content: Record<string, unknown> | null | undefined): HeroDraft {
  const c = (content ?? {}) as Record<string, unknown>;
  const cta = (c.cta ?? null) as { label?: unknown; href?: string } | null;
  return {
    kicker: biOf(c.kicker),
    title: biOf(c.title),
    lead: biOf(c.lead),
    ctaLabel: biOf(cta?.label),
    href: cta?.href ?? "",
  };
}

const ctaOf = (label: Bi, href: string) =>
  hasBi(label) && href.trim() ? { label: wireBi(label), href: href.trim() } : null;

/** null when every field is blank: the block goes and the wording returns. */
export function heroTo(d: HeroDraft): Record<string, unknown> | null {
  if (!hasBi(d.kicker) && !hasBi(d.title) && !hasBi(d.lead) && !hasBi(d.ctaLabel) && !d.href.trim()) return null;
  return { kicker: wireBiOpt(d.kicker), title: wireBi(d.title), lead: wireBiOpt(d.lead), cta: ctaOf(d.ctaLabel, d.href) };
}

export function figuresFrom(content: Record<string, unknown> | null | undefined): FigureDraft[] {
  const raw = (content ?? {}).items;
  return (Array.isArray(raw) ? raw : []).map((x) => {
    const r = (x ?? {}) as Partial<api.StatCounterItem>;
    return {
      label: biOf(r.label),
      sublabel: biOf(r.sublabel),
      unit: r.unit ?? "",
      // A string, so a cleared field is not published as 0.
      value: String(r.value ?? 0),
      metric_key: r.metric_key ?? "",
    };
  });
}

export const figuresTo = (items: FigureDraft[]) => ({
  items: items.map((i) => ({
    label: wireBi(i.label),
    sublabel: wireBiOpt(i.sublabel),
    unit: i.unit.trim() || null,
    value: Number(i.value),
    metric_key: i.metric_key || null,
  })),
});

export function listFrom(content: Record<string, unknown> | null | undefined): ListDraft {
  const c = (content ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(c.items) ? c.items : [];
  return {
    title: biOf(c.title),
    items: raw.map((x) => {
      const r = (x ?? {}) as { title?: unknown; text?: unknown };
      return { title: biOf(r.title), text: biOf(r.text) };
    }),
  };
}

/** A list keeps whatever else its stored block carried (a card grid's
 *  subtitle, an item's icon): only the title and the words are this form's. */
export function listTo(d: ListDraft, previous?: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!hasBi(d.title) && !d.items.length) return null;
  const prevItems = Array.isArray(previous?.items) ? (previous!.items as Record<string, unknown>[]) : [];
  return {
    ...(previous ?? {}),
    title: wireBiOpt(d.title),
    items: d.items.map((i, n) => ({ ...(prevItems[n] ?? {}), title: wireBi(i.title), text: wireBiOpt(i.text) })),
  };
}

export function closingFrom(content: Record<string, unknown> | null | undefined): ClosingDraft {
  const h = heroFrom(content);
  const c = (content ?? {}) as Record<string, unknown>;
  return { title: h.title, text: biOf(c.text), ctaLabel: h.ctaLabel, href: h.href };
}

export function closingTo(d: ClosingDraft): Record<string, unknown> | null {
  if (!hasBi(d.title) && !hasBi(d.text) && !hasBi(d.ctaLabel) && !d.href.trim()) return null;
  return { title: wireBi(d.title), text: wireBiOpt(d.text), cta: ctaOf(d.ctaLabel, d.href) };
}

/* ── validation ───────────────────────────────────────────────────────────── */

const hrefBad = (href: string) => Boolean(href.trim()) && !href.trim().startsWith("/");
const ctaHalf = (label: Bi, href: string) => hasBi(label) !== Boolean(href.trim());

/** The first thing wrong with a band, or null. `lang` is the required half. */
export function heroProblem(d: HeroDraft, lang: SiteLang): string | null {
  if (!heroTo(d)) return null;
  if (!d.title[lang].trim()) return tr("The headline is required.");
  if (hrefBad(d.href)) return tr("Start the button's page with a slash.");
  if (ctaHalf(d.ctaLabel, d.href)) return tr("A button needs both its words and its page.");
  return null;
}

export function closingProblem(d: ClosingDraft, lang: SiteLang): string | null {
  if (!closingTo(d)) return null;
  if (!d.title[lang].trim()) return tr("The heading is required.");
  if (hrefBad(d.href)) return tr("Start the button's page with a slash.");
  if (ctaHalf(d.ctaLabel, d.href)) return tr("A button needs both its words and its page.");
  return null;
}

export function figuresProblem(items: FigureDraft[], lang: SiteLang): string | null {
  if (items.some((i) => !i.label[lang].trim())) return tr("Every figure needs a label.");
  if (items.some((i) => !Number.isFinite(Number(i.value)) || i.value.trim() === "")) return tr("Every figure needs a number.");
  return null;
}

export function listProblem(d: ListDraft, lang: SiteLang): string | null {
  if (d.items.some((i) => !i.title[lang].trim())) return tr("Every item needs a title.");
  return null;
}

/* ── controls ─────────────────────────────────────────────────────────────── */

/** Move `from` to `to` in a copy. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = list.slice();
  const [row] = next.splice(from, 1);
  next.splice(to, 0, row);
  return next;
}

/**
 * Both languages of one field. The required half comes first; on an English
 * only site the French half is not drawn, because the site never shows it
 * (what was written in French is kept, untouched).
 */
export function BiRow({
  label,
  value,
  onChange,
  required,
  placeholder,
  maxLength,
  multiline,
}: {
  label: string;
  value: Bi;
  onChange: (v: Bi) => void;
  required?: boolean;
  /** What a visitor reads while the field is blank. */
  placeholder?: Partial<Bi>;
  maxLength?: number;
  multiline?: boolean;
}) {
  const lang = useRequiredSiteLanguage();
  const can = useCan("MOD-80");
  const halves: SiteLang[] = lang === "fr" ? ["fr", "en"] : ["en"];
  const Control = multiline ? Textarea : Input;
  return (
    <div className={halves.length > 1 ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
      {halves.map((half) => {
        const isRequired = half === lang;
        const text = value[half] ?? "";
        const name = halves.length > 1 ? `${label} (${languageName(half)}${isRequired ? "" : `, ${tr("Optional")}`})` : label;
        return (
          <Field
            key={half}
            label={name}
            required={required && isRequired}
            error={required && isRequired && !text.trim() ? requiredMessage(half) : undefined}
          >
            <Control
              value={text}
              readOnly={!can("edit")}
              rows={multiline ? 3 : undefined}
              onChange={(e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                onChange({ ...value, [half]: e.target.value })
              }
              placeholder={placeholder?.[half] || undefined}
              maxLength={maxLength}
            />
          </Field>
        );
      })}
    </div>
  );
}

/** A button's words and the page it opens. Only a rooted path: the renderer
 *  draws a router link, and an absolute URL would become `/public/https://…`. */
function LinkFields({
  label,
  href,
  onLabel,
  onHref,
  placeholder,
  placeholderHref,
}: {
  label: Bi;
  href: string;
  onLabel: (v: Bi) => void;
  onHref: (v: string) => void;
  placeholder?: Partial<Bi>;
  placeholderHref?: string;
}) {
  const can = useCan("MOD-80");
  return (
    <>
      <BiRow label={tr("Button")} value={label} onChange={onLabel} placeholder={placeholder} maxLength={80} />
      <Field
        label={tr("Button Goes To")}
        hint={tr("A page on your own site: /quote, /services, /contact.")}
        error={hrefBad(href) ? tr("Start it with a slash.") : undefined}
      >
        <Input
          className="font-mono"
          value={href}
          readOnly={!can("edit")}
          onChange={(e) => onHref(e.target.value)}
          placeholder={placeholderHref ?? "/quote"}
        />
      </Field>
    </>
  );
}

/** One titled band on a card. Not a `<SettingsCard>`: the card is the card. */
export function Band({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 border-t border-[var(--border)] pt-5 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function HeroBand({
  value,
  onChange,
  placeholder,
  withButton = true,
}: {
  value: HeroDraft;
  onChange: (v: HeroDraft) => void;
  placeholder?: { kicker?: Partial<Bi>; title?: Partial<Bi>; lead?: Partial<Bi>; ctaLabel?: Partial<Bi> };
  /** Partners and Trust draw no hero button. */
  withButton?: boolean;
}) {
  const set = (k: keyof HeroDraft) => (v: Bi | string) => onChange({ ...value, [k]: v });
  return (
    <>
      <BiRow label={tr("Eyebrow")} value={value.kicker} onChange={set("kicker")} placeholder={placeholder?.kicker} maxLength={120} />
      <BiRow label={tr("Headline")} value={value.title} onChange={set("title")} placeholder={placeholder?.title} maxLength={200} />
      <BiRow label={tr("Lead")} value={value.lead} onChange={set("lead")} placeholder={placeholder?.lead} maxLength={400} multiline />
      {withButton && (
        <LinkFields
          label={value.ctaLabel}
          href={value.href}
          onLabel={set("ctaLabel")}
          onHref={set("href")}
          placeholder={placeholder?.ctaLabel}
        />
      )}
    </>
  );
}

export function ClosingBand({
  value,
  onChange,
  placeholder,
}: {
  value: ClosingDraft;
  onChange: (v: ClosingDraft) => void;
  placeholder?: { title?: Partial<Bi>; text?: Partial<Bi>; ctaLabel?: Partial<Bi> };
}) {
  const set = (k: keyof ClosingDraft) => (v: Bi | string) => onChange({ ...value, [k]: v });
  return (
    <>
      <BiRow label={tr("Heading")} value={value.title} onChange={set("title")} placeholder={placeholder?.title} maxLength={200} />
      <BiRow label={tr("Lead")} value={value.text} onChange={set("text")} placeholder={placeholder?.text} maxLength={400} multiline />
      <LinkFields
        label={value.ctaLabel}
        href={value.href}
        onLabel={set("ctaLabel")}
        onHref={set("href")}
        placeholder={placeholder?.ctaLabel}
      />
    </>
  );
}

/** One item in a list, with its order controls. */
function ItemFrame({
  index,
  total,
  onMove,
  onRemove,
  badge,
  children,
}: {
  index: number;
  total: number;
  onMove: (delta: number) => void;
  onRemove: () => void;
  badge?: React.ReactNode;
  children: React.ReactNode;
}) {
  const can = useCan("MOD-80");
  return (
    <div className="rounded-lg border bg-muted/30 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-2 font-mono text-[11px] text-muted-foreground">
          {String(index + 1).padStart(2, "0")}
          {badge}
        </span>
        {can("edit") && (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => onMove(-1)} aria-label={tr("Move up")}>
              ↑
            </Button>
            <Button size="sm" variant="ghost" disabled={index === total - 1} onClick={() => onMove(1)} aria-label={tr("Move down")}>
              ↓
            </Button>
            <Button size="sm" variant="ghost" onClick={onRemove}>
              {tr("Remove")}
            </Button>
          </div>
        )}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  );
}

export function FiguresBand({
  value,
  onChange,
  metrics,
}: {
  value: FigureDraft[];
  onChange: (v: FigureDraft[]) => void;
  metrics: { key: string; unit: string | null }[];
}) {
  const can = useCan("MOD-80");
  const patch = (i: number, next: Partial<FigureDraft>) =>
    onChange(value.map((it, n) => (n === i ? { ...it, ...next } : it)));
  return (
    <div className="flex flex-col gap-3">
      {value.map((item, i) => (
        <ItemFrame
          key={i}
          index={i}
          total={value.length}
          badge={i < HERO_FIGURE_COUNT ? <Pill tone="orange">{tr("Hero")}</Pill> : null}
          onMove={(d) => onChange(moved(value, i, i + d))}
          onRemove={() => onChange(value.filter((_, n) => n !== i))}
        >
          <BiRow label={tr("Label")} required value={item.label} onChange={(v) => patch(i, { label: v })} maxLength={120} />
          <BiRow label={tr("Note")} value={item.sublabel} onChange={(v) => patch(i, { sublabel: v })} maxLength={200} />
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={tr("Live Figure")} about={tr("Bound to the ledger and recomputed on every page view. The number beside it shows only when the live figure cannot be computed.")}>
              <Select
                value={item.metric_key}
                disabled={!can("edit")}
                onChange={(e) => {
                  const key = e.target.value;
                  const unit = metrics.find((m) => m.key === key)?.unit;
                  patch(i, { metric_key: key, unit: item.unit || unit || "" });
                }}
              >
                <option value="">{tr("Not bound: use the number")}</option>
                {metrics.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.key}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={tr("Number")}
              required
              error={Number.isFinite(Number(item.value)) && item.value.trim() !== "" ? undefined : tr("Must be a number.")}
            >
              <Input
                inputMode="numeric"
                value={item.value}
                readOnly={!can("edit")}
                onChange={(e) => patch(i, { value: e.target.value })}
                className="font-mono"
              />
            </Field>
            <Field label={tr("Unit")}>
              <Input value={item.unit} readOnly={!can("edit")} onChange={(e) => patch(i, { unit: e.target.value })} placeholder="CBM" />
            </Field>
          </div>
        </ItemFrame>
      ))}
      {can("edit") && (
        <div>
          <Button
            variant="outline"
            onClick={() =>
              onChange([...value, { label: blankBi(), sublabel: blankBi(), unit: "", value: "0", metric_key: "" }])
            }
          >
            {tr("Add a Figure")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A titled list: How It Works, What We Handle, How to Nominate, Looking For. */
export function ListBand({
  value,
  onChange,
  headingPlaceholder,
  itemPlaceholders,
  itemLabel,
  addLabel,
  itemExtra,
}: {
  value: ListDraft;
  onChange: (v: ListDraft) => void;
  headingPlaceholder?: Partial<Bi>;
  /** The standard items, shown in the first rows while the list is the
   *  standard one. */
  itemPlaceholders?: { title?: Partial<Bi>; text?: Partial<Bi> }[];
  itemLabel: string;
  addLabel: string;
  /** Something drawn under an item: the How It Works step photographs. */
  itemExtra?: (index: number) => React.ReactNode;
}) {
  const can = useCan("MOD-80");
  const patch = (i: number, next: Partial<ListItemDraft>) =>
    onChange({ ...value, items: value.items.map((it, n) => (n === i ? { ...it, ...next } : it)) });
  return (
    <div className="flex flex-col gap-3">
      <BiRow
        label={tr("Section Heading")}
        value={value.title}
        onChange={(v) => onChange({ ...value, title: v })}
        placeholder={headingPlaceholder}
        maxLength={200}
      />
      {value.items.map((it, i) => (
        <ItemFrame
          key={i}
          index={i}
          total={value.items.length}
          onMove={(d) => onChange({ ...value, items: moved(value.items, i, i + d) })}
          onRemove={() => onChange({ ...value, items: value.items.filter((_, n) => n !== i) })}
        >
          <BiRow
            label={itemLabel}
            required
            value={it.title}
            onChange={(v) => patch(i, { title: v })}
            placeholder={itemPlaceholders?.[i]?.title}
            maxLength={120}
          />
          <BiRow
            label={tr("Detail")}
            value={it.text}
            onChange={(v) => patch(i, { text: v })}
            placeholder={itemPlaceholders?.[i]?.text}
            maxLength={600}
            multiline
          />
          {itemExtra?.(i)}
        </ItemFrame>
      ))}
      {can("edit") && (
        <div>
          <Button variant="outline" onClick={() => onChange({ ...value, items: [...value.items, { title: blankBi(), text: blankBi() }] })}>
            {addLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The page's one search title and sentence (D10), also its share text. */
export function SeoBand({
  value,
  onChange,
  placeholder,
}: {
  value: SeoDraft;
  onChange: (v: SeoDraft) => void;
  placeholder?: { title?: Partial<Bi>; description?: Partial<Bi> };
}) {
  return (
    <>
      <BiRow
        label={tr("Search Title")}
        value={value.title}
        onChange={(v) => onChange({ ...value, title: v })}
        placeholder={placeholder?.title}
        maxLength={api.SITE_PAGE_LIMITS.META_TITLE_MAX}
      />
      <BiRow
        label={tr("Search Description")}
        value={value.description}
        onChange={(v) => onChange({ ...value, description: v })}
        placeholder={placeholder?.description}
        maxLength={api.SITE_PAGE_LIMITS.META_DESCRIPTION_MAX}
        multiline
      />
    </>
  );
}
