/**
 * Tax codes as the screens read them (MOD-07): the families, the version in
 * force, and a short summary of a rate. Shared by the Tax screen and the
 * Payroll page's Rates window (PAY-06), which shows the same codes.
 */
import { num, percentFmt, todayISO } from "@/lib/format";
import { tr, tv } from "@/lib/i18n";

export const TAX_KINDS = ["VAT", "WHT", "INCOME", "PAYROLL", "OTHER"] as const;
export type Kind = (typeof TAX_KINDS)[number];

export type Code = Record<string, unknown>;

/**
 * The account a client's (4111) or supplier's (4011) own account sits under. It
 * stops being postable with its first client or supplier, yet it is what a tax
 * code names for "the client's side": the entry then carries that client's own
 * account. The server accepts the same two (tax_jurisdiction.repo).
 */
const CONTROL_ACCOUNTS: ReadonlySet<string> = new Set(["4111", "4011"]);
/** Whether a tax code may debit or credit this account of the chart. */
export const canPostTaxTo = (r: Record<string, unknown>): boolean =>
  r.is_postable !== false || CONTROL_ACCOUNTS.has(String(r.code));

const iso = (d: unknown): string => (d == null ? "" : String(d).slice(0, 10));

/** The version effective today, else the most recent by effective_from. */
export function currentVersion(versions: Code[]): Code | null {
  if (!versions.length) return null;
  const today = todayISO();
  const eff = versions.filter((v) => {
    const from = iso(v.effective_from);
    const to = iso(v.effective_to);
    return (!from || from <= today) && (!to || to >= today);
  });
  const pool = eff.length ? eff : versions;
  return (
    [...pool].sort((a, b) =>
      iso(a.effective_from) < iso(b.effective_from) ? 1 : -1,
    )[0] ?? null
  );
}

/** Group a flat code list into { code → versions[] (newest first) }. */
export function groupByCode(codes: Code[]): Map<string, Code[]> {
  const m = new Map<string, Code[]>();
  for (const c of codes) {
    const k = String(c.code ?? "");
    const arr = m.get(k) ?? [];
    arr.push(c);
    m.set(k, arr);
  }
  for (const [, arr] of m)
    arr.sort((a, b) =>
      iso(a.effective_from) < iso(b.effective_from) ? 1 : -1,
    );
  return m;
}

/** Compact human summary of a code's rate/scale. */
export function rateLabel(c: Code | null): string {
  if (!c) return "—";
  const parts: string[] = [];
  if (c.rate_percent != null) parts.push(percentFmt(c.rate_percent as number));
  const b = c.brackets as Record<string, unknown> | null;
  if (b && typeof b === "object") {
    // In the reader's language: "barème" printed in the English build and "cap" in the French one.
    if (Array.isArray(b.annual_brackets)) parts.push(tr("progressive scale"));
    if (b.cap_xaf != null) parts.push(tv("cap {{amount}}", { amount: num(b.cap_xaf as number) }));
    if (b.risk_classes) parts.push(tr("risk classes"));
    if (Array.isArray(b.amount_bands))
      parts.push(tr(b.amount_period === "year" ? "amounts by band, per year" : "amounts by band, per month"));
  }
  return parts.join(" · ") || "—";
}


/* ── Applies To and Base Rule (audit TX-04, decision D6) ────────────────────
 *
 * Pick lists of the values the posting engine reads, with plain names. The
 * values mirror src/modules/master/tax_jurisdiction/tax_jurisdiction.options.js,
 * which the server validates against; tests/unit/tax-jurisdiction-audit.test.js
 * pins that the two lists hold the same values. A value already stored that is
 * not in the list is still shown, as its raw value, and stays selectable. */
export type TaxOption = { value: string; label: string };

export const APPLIES_TO_OPTIONS: readonly TaxOption[] = [
  { value: "sales", label: "Sales" },
  { value: "purchases", label: "Purchases" },
  { value: "income", label: "Company Profit" },
  { value: "salary", label: "Salaries" },
  { value: "nonresident", label: "Non-Resident Suppliers" },
];

export const BASE_RULE_OPTIONS: readonly TaxOption[] = [
  { value: "service_ht", label: "Services Before Tax" },
  { value: "sale_ht", label: "Sales Before Tax" },
  { value: "purchase_ht", label: "Purchases Before Tax" },
  { value: "taxable_profit", label: "Taxable Profit" },
  { value: "turnover", label: "Turnover" },
  { value: "full_gross", label: "Gross Pay" },
  { value: "gross", label: "Monthly Gross Pay" },
  { value: "base_salary", label: "Base Salary" },
  { value: "capped_750000", label: "Gross Pay to the CNPS Ceiling" },
  { value: "taxable_salary", label: "Taxable Pay" },
  { value: "net_taxable", label: "Net Taxable Pay" },
  { value: "on_irpp", label: "IRPP Amount" },
];

/** The English name of a stored value, or the raw value when the list has none. */
export function optionLabel(options: readonly TaxOption[], value: unknown): string {
  if (value == null || value === "") return "";
  const v = String(value);
  return options.find((o) => o.value === v)?.label ?? v;
}

/** The list a picker offers: the known values, plus a stored one that is not. */
export function optionsWith(options: readonly TaxOption[], stored: string): TaxOption[] {
  if (!stored || options.some((o) => o.value === stored)) return [...options];
  return [...options, { value: stored, label: stored }];
}

/**
 * Today in Douala as an ISO day: Africa/Douala is UTC+1 all year, with no
 * daylight saving. Withdraw is offered on a version that has not started by
 * this day, which is the day the server decides it by
 * (tax_jurisdiction.service.doualaToday), whatever zone the browser is in.
 */
export function doualaToday(now: number = Date.now()): string {
  const d = new Date(now + 3600000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** The ISO day after an ISO day. */
export function dayAfter(isoDay: string): string {
  const d = new Date(Date.parse(`${isoDay.slice(0, 10)}T00:00:00Z`) + 86400000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * The earliest day an amendment may start (audit TX-01): the day after the
 * version it will close, which is the open-ended one, as the server's
 * `supersedeCode` closes the version with no end date. Without the versions
 * (the Payroll page's Rates window passes only the current one), the current
 * one. Null when there is nothing to order against.
 */
export function amendMinDate(
  target: { current: Code | null; versions?: Code[] } | null | undefined,
): string | null {
  if (!target) return null;
  const open = target.versions?.find((v) => !v.effective_to) ?? target.current;
  const from = open?.effective_from ? String(open.effective_from).slice(0, 10) : "";
  return from ? dayAfter(from) : null;
}
