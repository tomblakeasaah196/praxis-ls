/**
 * Tax codes as the screens read them (MOD-07): the families, the version in
 * force, and a short summary of a rate. Shared by the Tax screen and the
 * Payroll page's Rates window (PAY-06), which shows the same codes.
 */
import { num, todayISO } from "@/lib/format";

export const TAX_KINDS = ["VAT", "WHT", "INCOME", "PAYROLL", "OTHER"] as const;
export type Kind = (typeof TAX_KINDS)[number];

export type Code = Record<string, unknown>;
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
  if (c.rate_percent != null) parts.push(`${num(c.rate_percent as number)}%`);
  const b = c.brackets as Record<string, unknown> | null;
  if (b && typeof b === "object") {
    if (Array.isArray(b.annual_brackets)) parts.push("barème");
    if (b.cap_xaf != null) parts.push(`cap ${num(b.cap_xaf as number)}`);
    if (b.risk_classes) parts.push("risk classes");
    if (Array.isArray(b.amount_bands))
      parts.push(b.amount_period === "year" ? "amounts by band, per year" : "amounts by band, per month");
  }
  return parts.join(" · ") || "—";
}

