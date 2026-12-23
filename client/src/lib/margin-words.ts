/** How a margin is written, wherever it is shown (components/margin-figures.tsx draws it). */
import { num } from "@/lib/format";
import { currentLocale } from "@/lib/i18n";

export const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${num(v)}%`);

/** A loss is said in colour as well as by its minus sign. */
export const lossInk = (v: number) => (v < 0 ? "text-[rgb(var(--bad))]" : "text-foreground");

/** A service's or a client's name in the reader's language, or what to say when there is none. */
export function lineName(row: { name_en: string | null; name_fr: string | null }, missing: string): string {
  const fr = currentLocale().startsWith("fr");
  return (fr ? row.name_fr || row.name_en : row.name_en || row.name_fr) || missing;
}
