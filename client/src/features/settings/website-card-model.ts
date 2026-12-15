/** The website cards' drafts: the shapes a card edits and how they map to and
 *  from the stored block content. Pure, so it lives apart from the controls. */
import { tr } from "@/lib/i18n";
import * as api from "@/lib/site-content-api";
import type { SiteLang } from "@/lib/site-languages";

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

export const hrefBad = (href: string) => Boolean(href.trim()) && !href.trim().startsWith("/");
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
