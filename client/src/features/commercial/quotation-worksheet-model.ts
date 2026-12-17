/**
 * The worksheet's arithmetic and family helpers, apart from its components so
 * the screen file exports components only (fast refresh). The figures match
 * what the server computes (quotation.service.js).
 */
import * as React from "react";
import { quotation as shared, type QuotationFamilyMode } from "@shared";
import { familyKeysInOrder, resolveHeading, type Heading } from "@/lib/client-headings";
import { useFamilyRegistry } from "@/lib/client-families-state";
import { listSalesTaxCodes, type TaxCode } from "@/lib/masterdata-api";
import type { QLine } from "./quotation-model";

/* ── the numbers ──────────────────────────────────────────────────────────── */

export const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const hasCost = (l: QLine) => String(l.unit_cost ?? "").trim() !== "";

export type Figures = { cost: number; price: number; margin: number; percent: number | null; uncosted: number };

/** Cost, price, margin and margin on the price, of some lines. A line nobody costed counts at 0 and is counted. */
export function figuresOf(lines: QLine[]): Figures {
  let cost = 0;
  let price = 0;
  let uncosted = 0;
  for (const l of lines) {
    const q = num(l.qty);
    price += q * num(l.unit_price);
    cost += q * num(l.unit_cost);
    if (!hasCost(l) && l.label.trim()) uncosted += 1;
  }
  const margin = round2(price - cost);
  return { cost: round2(cost), price: round2(price), margin, percent: price > 0 ? Math.round((margin / price) * 1000) / 10 : null, uncosted };
}

/** VAT as the server computes it: each taxed, non-disbursement line at its tax code's rate. */
export function vatOf(lines: QLine[], taxCodes: TaxCode[]): number {
  const rate = new Map(taxCodes.map((c) => [c.tax_code_id, num(c.rate_percent)]));
  return round2(
    lines.reduce((a, l) => (l.is_disbursement || !l.tax_code_id ? a : a + num(l.qty) * num(l.unit_price) * ((rate.get(l.tax_code_id) ?? 0) / 100)), 0),
  );
}

export const pct = (p: number | null) => (p === null ? "" : `${p.toLocaleString(undefined, { maximumFractionDigits: 1 })} %`);

/** The sales tax codes, once per page. A partial list says so (class E). */
export function useSalesTaxCodes(enabled = true) {
  const [codes, setCodes] = React.useState<TaxCode[]>([]);
  const [degraded, setDegraded] = React.useState(false);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    listSalesTaxCodes()
      .then((r) => {
        if (!live) return;
        setCodes(r.codes);
        setDegraded(r.degraded);
      })
      .catch(() => {
        // Degraded read (class E): the note under the lines says the picker is partial.
        if (!live) return;
        setCodes([]);
        setDegraded(true);
      });
    return () => {
      live = false;
    };
  }, [enabled]);
  return { codes, degraded };
}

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
