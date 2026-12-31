/**
 * The worksheet's arithmetic and family helpers, apart from its components so
 * the screen file exports components only (fast refresh). The figures match
 * what the server computes (quotation.service.js): `decimals` are the
 * quotation's currency's.
 */
import { lineMoney, quotation as shared, rounding, type QuotationFamilyMode, type QuotationFamilyPriceRefusal, type QuotationFamilyUnits } from "@shared";
import { familyKeysInOrder, resolveHeading, type Heading, type HeadingRef } from "@/lib/client-headings";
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
export function familyBlocks(lines: QLine[], registry: HeadingRef[], order: string[] | null): FamilyBlock[] {
  const headings = familyKeysInOrder(lines, registry, order);
  return headings.map((heading) => ({
    heading,
    rows: lines.map((line, index) => ({ line, index })).filter((x) => resolveHeading(x.line, registry).key === heading.key),
  }));
}

/* ── the sheet, and the price of a family (QUO-07) ────────────────────────── */

/** What the worksheet holds, and saves in one go. */
export type Sheet = {
  lines: QLine[];
  familyOrder: string[] | null;
  billing: Record<string, QuotationFamilyMode>;
  /** The price typed for each family that prints as One Price, before VAT. */
  prices: Record<string, number>;
  /** How many of a family, where somebody typed it, and the price for one typed with it. */
  units: QuotationFamilyUnits;
};
/** What the figures depend on besides the sheet: the families' names, the VAT codes, the currency's decimals. */
export type SheetRules = { registry: HeadingRef[]; taxCodes: TaxCode[]; decimals: number };
export type Refusals = Record<string, QuotationFamilyPriceRefusal>;

/** What tells two VAT rates apart; a code this screen could not load is the server's to judge. */
function rateOf(taxCodes: TaxCode[]) {
  const rate = new Map(taxCodes.map((c) => [c.tax_code_id, num(c.rate_percent)]));
  return (l: QLine) => (l.tax_code_id ? (rate.get(l.tax_code_id) ?? "unknown") : 0);
}
const holding = ({ registry, taxCodes, decimals }: SheetRules) => ({
  keyOf: (l: QLine) => resolveHeading(l, registry).key,
  vatOf: rateOf(taxCodes),
  decimals,
});
const only = <T,>(map: Record<string, T>, keep: (key: string) => boolean) => Object.fromEntries(Object.entries(map).filter(([key]) => keep(key)));
/** A sheet restored from this browser may be from before a family had a price. */
const pricesIn = (s: Sheet) => only(s.prices || {}, (key) => s.billing[key] === "PRICE");

/** The families whose price does not stand with the lines as they are now, and why. */
export const refusedIn = (s: Sheet, rules: SheetRules): Refusals => shared.holdFamilyPrices(s.lines, pricesIn(s), holding(rules)).refused;

/**
 * The sheet after a change: every family sold at one price has it shared over
 * its services again, as the server will on saving. A family no longer sold so
 * has no price, and its lines keep the prices they were given.
 */
export function settle(s: Sheet, rules: SheetRules): Sheet {
  const prices = pricesIn(s);
  const own = s.lines.map((l) => (l.line_ht === null || l.line_ht === undefined ? l : { ...l, line_ht: null }));
  const { lines } = shared.holdFamilyPrices(own, prices, holding(rules));
  return { ...s, prices, lines: lines.map((l) => (typeof l.unit_price === "string" ? l : { ...l, unit_price: String(l.unit_price) })) };
}

/** Sell a family at one price; or why it cannot be, and the sheet is left alone. */
export function priceFamily(s: Sheet, key: string, price: number, rules: SheetRules): { sheet: Sheet } | { refused: QuotationFamilyPriceRefusal } {
  const opts = holding(rules);
  const { refused } = shared.shareFamilyPrice(s.lines.filter((l) => opts.keyOf(l) === key), price, opts);
  if (refused) return { refused };
  return { sheet: settle({ ...s, billing: { ...s.billing, [key]: "PRICE" }, prices: { ...s.prices, [key]: price } }, rules) };
}

/** How a family prints. One Price starts at what its lines come to. */
export function printFamily(s: Sheet, key: string, mode: QuotationFamilyMode, rules: SheetRules): { sheet: Sheet } | { refused: QuotationFamilyPriceRefusal } {
  if (mode !== "PRICE") return { sheet: settle({ ...s, billing: { ...s.billing, [key]: mode } }, rules) };
  const { keyOf } = holding(rules);
  return priceFamily(s, key, figuresOf(s.lines.filter((l) => keyOf(l) === key), rules.decimals).price, rules);
}

/* ── how many, and at what price for one (owner, 31/12/2026) ──────────────── */

const linesOf = (s: Sheet, key: string, rules: SheetRules) => s.lines.filter((l) => resolveHeading(l, rules.registry).key === key);
/** A sheet restored from this browser may be from before a family had a quantity. */
const unitsIn = (s: Sheet) => s.units || {};
const without = (s: Sheet, key: string) => only(unitsIn(s), (k) => k !== key);

/** How many of a family, and what one is sold at: as typed, else as its lines say. The papers read the same. */
export function unitOf(lines: QLine[], typed: QuotationFamilyUnits[string] | null, decimals: number) {
  const rows = lines.map((l) => ({ qty: l.qty, unit: lineMoney.unitBilled(l, lineMoney.lineAmount(l, decimals)) }));
  return shared.familyUnit(rows, figuresOf(lines, decimals).price, { typed, decimals });
}
const unitIn = (s: Sheet, key: string, rules: SheetRules) => unitOf(linesOf(s, key, rules), unitsIn(s)[key] ?? null, rules.decimals);
/** What is kept of a quantity with no price typed for one: nothing when the lines already say it. */
function unitsWith(s: Sheet, key: string, qty: number, rules: SheetRules): QuotationFamilyUnits {
  const said = unitOf(linesOf(s, key, rules), null, rules.decimals).qty;
  return qty === said ? without(s, key) : { ...unitsIn(s), [key]: { qty, unit_price: null } };
}

type Asked = { sheet: Sheet } | { refused: QuotationFamilyPriceRefusal };

/** Sell a family at a price for one: its quantity times that is its price. */
export function priceUnit(s: Sheet, key: string, unit: number, rules: SheetRules): Asked {
  const { qty } = unitIn(s, key, rules);
  const out = priceFamily(s, key, rounding.round(qty * unit, rules.decimals), rules);
  return "refused" in out ? out : { sheet: { ...out.sheet, units: { ...unitsIn(s), [key]: { qty, unit_price: unit } } } };
}

/** Sell a family at a total. Its quantity stays, and the price for one follows. */
export function priceTotal(s: Sheet, key: string, price: number, rules: SheetRules): Asked {
  const { qty } = unitIn(s, key, rules);
  const out = priceFamily(s, key, price, rules);
  return "refused" in out ? out : { sheet: { ...out.sheet, units: unitsWith(out.sheet, key, qty, rules) } };
}

/**
 * Another quantity of a family; null goes back to the one its lines say. Its
 * total stays until a price for one has been typed: from then on that price is
 * what holds, and the total follows. What it costs us never moves.
 */
export function countFamily(s: Sheet, key: string, typed: number | null, rules: SheetRules): Asked {
  const lines = linesOf(s, key, rules);
  const qty = typed ?? unitOf(lines, null, rules.decimals).qty;
  const held = unitsIn(s)[key];
  const unit = held?.unit_price ?? null;
  const holds = unit !== null && rounding.round(held.qty * unit, rules.decimals) === figuresOf(lines, rules.decimals).price;
  if (!holds) return { sheet: { ...s, units: unitsWith(s, key, qty, rules) } };
  return priceUnit({ ...s, units: { ...unitsIn(s), [key]: { qty, unit_price: unit } } }, key, unit, rules);
}

/* ── one reason for no VAT a family (owner, 31/12/2026) ───────────────────── */

/**
 * The reason all the lines of a family give for having no VAT, "" when none has
 * one yet. Null when they give different ones, as on a quotation written before:
 * each then keeps its own box. `asking`: the lines that have to give one.
 */
export function reasonOf(asking: QLine[]): string | null {
  const said = new Set(asking.map((l) => l.vat_reason ?? ""));
  return said.size === 1 ? [...said][0] : null;
}

/**
 * A costing's lines in the place of this sheet's: a price typed for a family
 * stays where it still can be, and `cleared` names the families it left, by key.
 */
export function importLines(s: Sheet, lines: QLine[], rules: SheetRules): { sheet: Sheet; kept: string[]; cleared: string[] } {
  const typed = Object.keys(pricesIn(s));
  const { keyOf } = holding(rules);
  const here = new Set(lines.map(keyOf));
  const refused = refusedIn({ ...s, lines }, rules);
  const kept = typed.filter((key) => here.has(key) && !refused[key]);
  const cleared = typed.filter((key) => !kept.includes(key));
  const billing = Object.fromEntries(Object.entries(s.billing).map(([key, mode]) => [key, cleared.includes(key) ? shared.DEFAULT_FAMILY_MODE : mode]));
  // A family that left, or whose price went, is counted by its lines again.
  const units = only(unitsIn(s), (key) => here.has(key) && !cleared.includes(key));
  return { sheet: settle({ ...s, lines, billing, units }, rules), kept, cleared };
}
