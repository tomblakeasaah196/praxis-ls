import { currentLocale, screenLang } from "@/lib/i18n";

/**
 * An amount in CFA, the way the owner reads it: whole francs, grouped, and the
 * word CFA (« FCFA » in French). Below 100 a question can cost a few francs and change, so the
 * cents stay there and only there, where they are the whole figure.
 *
 * Shared by AI Control and the Control Overview's AI spend card, so the two
 * never print the same figure two ways.
 */
export function cfa(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  const n = Number(value);
  if (!Number.isFinite(n)) return "-";
  const digits = n !== 0 && Math.abs(n) < 100 ? 2 : 0;
  return `${n.toLocaleString(currentLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} ${screenLang() === "fr" ? "FCFA" : "CFA"}`;
}
