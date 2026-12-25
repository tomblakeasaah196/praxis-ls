/**
 * An amount somebody types (Empower QA PEO-44). A salary of 300 000 francs came
 * back into the edit form as "300000.00": two decimals the franc does not have
 * and no spaces to count the zeros by.
 */
import { rounding } from "@shared";
import { currentLocale } from "@/lib/i18n";

/**
 * What was typed as the plain number the API takes, or as it stands when it is
 * not one yet. Spaces, commas and points may all group thousands, so a lone
 * separator is a decimal mark only when three digits do not follow it:
 * "300 000", "300,000" and "300.000" are three hundred thousand, "1250,50" is
 * twelve hundred and fifty and a half.
 */
export function plainAmount(typed: string): string {
  const s = typed.replace(/[^\d.,]/g, "");
  const marks = s.match(/[.,]/g) || [];
  if (!marks.length) return s;
  const at = Math.max(s.lastIndexOf("."), s.lastIndexOf(","));
  const whole = s.slice(0, at).replace(/[.,]/g, "");
  const after = s.slice(at + 1);
  const groups = after.length === 3 && whole.length >= 1 && (marks.length > 1 || whole.length <= 3);
  if (groups) return whole + after;
  return after ? `${whole || "0"}.${after}` : whole;
}

/**
 * A weight, a volume or a count, as the plain number the API takes.
 *
 * Not the rule above: 12.345 is twelve cubic metres and a bit, never twelve
 * thousand, so a point is always a decimal point. A comma is one too, except
 * where English groups thousands with it (1,250). A minus sign is kept, so that
 * a negative weight is refused in words and not quietly made positive.
 */
export function plainMeasure(typed: string): string {
  const s = typed.replace("−", "-").replace(/\s/g, "");
  if (!currentLocale().startsWith("fr") && /^-?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return s.replace(/,/g, "");
  return s.replace(",", ".");
}

/** A stored amount without the decimals it does not use: "300000.00" is "300000". */
export function trimAmount(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  return Number.isFinite(n) ? String(n) : String(value);
}

/**
 * A typed amount with the decimals its currency has (E2E-83): "1234.6" is
 * "1235" in francs and stays as typed in euros. Not a number yet: as typed.
 */
export function roundedAmount(value: string, decimals: number): string {
  return value.trim() === "" || !Number.isFinite(Number(value)) ? value : String(rounding.round(value, decimals));
}

/** The same amount as it is read: grouped, decimals only when there are some.
 *  Two of them for money, three for a weight or a volume. */
export function groupedAmount(value: string, decimals = 2): string {
  if (value.trim() === "") return "";
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString(currentLocale(), { maximumFractionDigits: decimals }) : value;
}
