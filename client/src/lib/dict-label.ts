/**
 * A financial-dictionary line's name, in the reader's language.
 *
 * Every picker used to read `label_en || label_fr` — English first, whatever
 * the person was working in. A French-speaking operator who named a line
 * "Code Additionnel AEC" then searched, picked it, and got a different English
 * string on the sheet (meeting 5, 01:01:49 — "it's not showing the exact name
 * we had the other side"). The catalogue carries both names; show the one the
 * reader reads, and fall back to the other rather than to nothing.
 */
import i18n from "@/lib/i18n";

export type DictLabelled = {
  label_en?: string | null;
  label_fr?: string | null;
  code?: string | null;
};

export function dictLabel(h: DictLabelled, lang: string = i18n.language || "en"): string {
  const fr = lang.startsWith("fr");
  const first = fr ? h.label_fr : h.label_en;
  const second = fr ? h.label_en : h.label_fr;
  return (first && first.trim()) || (second && second.trim()) || h.code || "";
}

/**
 * A record's name in the reader's language: `readerName(r.name_en, r.name_fr)`.
 * The other language when theirs is missing, then `fallback`. Screens that read
 * `name_en || name_fr` showed a French reader English everywhere (22/12/2026).
 */
export const readerName = (
  en: string | null | undefined,
  fr: string | null | undefined,
  fallback: string | null | undefined = "",
): string => dictLabel({ label_en: en, label_fr: fr, code: fallback });

/**
 * A priced line's name: the catalogue's, in the reader's language, while the
 * line still carries one of the catalogue's own names; words typed over it stay
 * as typed. The printed sheets follow the same rule.
 */
export function lineName(l: { label?: string | null; item_label_en?: string | null; item_label_fr?: string | null }): string {
  const saved = (l.label || "").trim();
  const listed = [l.item_label_en, l.item_label_fr].map((n) => (n || "").trim());
  return saved && !listed.includes(saved) ? saved : readerName(l.item_label_en, l.item_label_fr, saved);
}

/**
 * A charge's description, as it is read. The reclassifications of the catalogue
 * wrote themselves into it, "[Reclassé #R014 → #D132 par audit interne. …]":
 * the form that edits the charge keeps the note, nobody else needs it (E2E-109).
 */
export const itemDescription = (stored: string | null | undefined): string =>
  (stored || "").replace(/\s*\[(?:Reclassé|Recodé) #\w+ → #\w+[^\]]*\]/g, "").trim();
