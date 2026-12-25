/**
 * Months as the API writes them, "YYYY-MM": how one is said to a person, the
 * one a few months on, and the run of them between two. Payroll, advances and
 * the month list (`components/ui/month-select`) read the same three.
 */
import { currentLocale } from "@/lib/i18n";

/** "December 2026" or "décembre 2026". Month and year only, so no day order to get wrong. */
export function monthYear(code?: string | null): string {
  const [y, m] = String(code || "").split("-").map(Number);
  if (!y || !m) return String(code || "");
  const locale = currentLocale() === "fr-FR" ? "fr-FR" : "en-GB";
  return new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

/** "2026-12" and 1 give "2027-01"; a negative count goes back. */
export function addMonths(code: string, count: number): string {
  const [y, m] = code.split("-").map(Number);
  const at = y * 12 + (m - 1) + count;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, "0")}`;
}

/** Every month from the first to the last, both included. Empty when they are the wrong way round. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** "March", "mars": a month by its number, 1 to 12, in the reader's language. */
export function monthName(month: number, form: "long" | "short" = "long"): string {
  return new Intl.DateTimeFormat(currentLocale(), { month: form, timeZone: "UTC" }).format(new Date(Date.UTC(2000, month - 1, 1)));
}
