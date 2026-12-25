/**
 * The worksheet's arithmetic and family helpers, apart from its components so
 * the screen file exports components only (fast refresh). The figures match
 * what the server computes (quotation.service.js): `decimals` are the
 * quotation's currency's.
 */
import { lineMoney, quotation as shared, rounding, type QuotationFamilyMode } from "@shared";
import { familyKeysInOrder, resolveHeading, type Heading } from "@/lib/client-headings";
import { useFamilyRegistry } from "@/lib/client-families-state";
import type { TaxCode } from "@/lib/masterdata-api";
import { rateText } from "@/lib/vat";
import type { QLine } from "./quotation-model";

/* ── the numbers ──────────────────────────────────────────────────────────── */

export const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const hasCost = (l: QLine) => String(l.unit_cost ?? "").trim() !== "";

export type Figures = ReturnType<typeof shared.figuresOf>;

/** Cost, price, margin and margin on the price, of some lines. A line nobody
 *  costed counts at 0 and is counted. `ownCost` is what the costing counted and
 *  nobody is billed: on the whole quotation it comes off the margin. The
 *  server's own function. */
export const figuresOf = (lines: QLine[], decimals: number, ownCost = 0): Figures => shared.figuresOf(lines, { ownCost, decimals });

/** VAT as the server computes it: each taxed, non-disbursement line at its tax code's rate, rounded line by line. */
export function vatOf(lines: QLine[], taxCodes: TaxCode[], decimals: number): number {
  const rate = new Map(taxCodes.map((c) => [c.tax_code_id, num(c.rate_percent)]));
  const vat = (l: QLine) =>
    l.is_disbursement || !l.tax_code_id ? 0 : rounding.percentOf(lineMoney.lineAmount(l, decimals), rate.get(l.tax_code_id) ?? 0, decimals);
  return round2(lines.reduce((sum, l) => sum + vat(l), 0));
}

export const pct = (p: number | null) => rateText(p, 1);

/* ── the families ─────────────────────────────────────────────────────────── */

export const FAMILY_MODE_LABEL: Record<QuotationFamilyMode, string> = {
  LINES: "Show Lines",
  TOTAL: "One Total",
  PRICE: "One Price",
};
export const modeOf = (billing: Record<string, QuotationFamilyMode> | null | undefined, key: string): QuotationFamilyMode =>
  (billing && billing[key]) || shared.DEFAULT_FAMILY_MODE;

export type FamilyBlock = { heading: Heading; rows: { line: QLine; index: number }[] };

/** One block per family, in print order; a family's fees and disbursements together. */
export function familyBlocks(lines: QLine[], registry: ReturnType<typeof useFamilyRegistry>, order: string[] | null): FamilyBlock[] {
  const headings = familyKeysInOrder(lines, registry, order);
  return headings.map((heading) => ({
    heading,
    rows: lines.map((line, index) => ({ line, index })).filter((x) => resolveHeading(x.line, registry).key === heading.key),
  }));
}
