/**
 * The price of a family on the worksheet (launch review, QUO-07). The sharing
 * itself is tested where it lives (tests/unit/quotation-worksheet.test.js); here
 * is what a person's changes do to it, before anything is saved.
 */
import { describe, expect, it } from "vitest";
import type { TaxCode } from "@/lib/masterdata-api";
import { blankLine, toQLine, type QLine } from "./quotation-model";
import { figuresOf, importLines, priceFamily, printFamily, refusedIn, settle, type Sheet } from "./quotation-worksheet-model";

const taxCodes = [{ tax_code_id: "std", rate_percent: "19.25" }, { tax_code_id: "zero", rate_percent: "0" }] as unknown as TaxCode[];
const rules = { registry: [], taxCodes, decimals: 0 };
const line = (label: string, unit_cost: string, over: Partial<QLine> = {}): QLine => ({ ...blankLine("std"), label, unit_cost, client_heading: "Agency", ...over });
const paid = (cost: string) => line("Port dues", cost, { unit_price: cost, is_disbursement: true, tax_code_id: null });
const KEY = "custom:agency";
const sheet = (lines: QLine[]): Sheet => ({ lines, familyOrder: null, billing: {}, prices: {} });
const at = (s: Sheet, price: number) => {
  const out = priceFamily(s, KEY, price, rules);
  if ("refused" in out) throw new Error(out.refused);
  return out.sheet;
};
const comesTo = (s: Sheet) => figuresOf(s.lines, 0).price;

describe("a family sold at one price", () => {
  const family = () => at(sheet([line("File", "60000"), line("Storage", ""), line("Kilos", "4.8", { qty: "12500" }), paid("200000")]), 1_000_001);

  it("comes to the price typed, to the franc, and what we pay for the client is left alone", () => {
    const s = family();
    expect(comesTo(s)).toBe(1_000_001);
    expect(s.billing[KEY]).toBe("PRICE");
    expect(s.lines.map((l) => l.line_ht ?? null)).toEqual([266_667, 266_667, 266_667, null]);
    expect(s.lines[3].unit_price).toBe("200000");
  });

  it("stays at it when a line is added, taken away or costed again", () => {
    const s = family();
    for (const lines of [[...s.lines, line("Late", "90000")], s.lines.slice(1), s.lines.map((l, i) => (i ? l : { ...l, unit_cost: "999" }))]) {
      expect(comesTo(settle({ ...s, lines }, rules))).toBe(1_000_001);
    }
  });

  it("printed another way, it has no price of its own and its lines keep the ones they were given", () => {
    const out = printFamily(at(sheet([line("File", "60000"), line("Storage", "20000")]), 200_000), KEY, "LINES", rules);
    const open = "sheet" in out ? out.sheet : null;
    expect(open?.prices).toEqual({});
    expect(open?.lines.map((l) => [l.unit_price, l.line_ht])).toEqual([["150000", null], ["50000", null]]);
  });

  it("with a service at another VAT its price no longer stands, and its lines keep what they had", () => {
    const s = at(sheet([line("File", "60000"), line("Storage", "20000")]), 200_000);
    const mixed = settle({ ...s, lines: [...s.lines, line("Export", "10000", { tax_code_id: "zero", unit_price: "15000" })] }, rules);
    expect(refusedIn(mixed, rules)).toEqual({ [KEY]: "DIFFERENT_VAT" });
    expect(mixed.lines.map((l) => l.unit_price)).toEqual(["150000", "50000", "15000"]);
  });

  it("asked of a family it cannot be, the sheet is not touched", () => {
    expect(priceFamily(sheet([paid("200000")]), KEY, 300_000, rules)).toEqual({ refused: "ONLY_PASSED_ON" });
    expect(priceFamily(sheet([line("File", "1"), paid("200000")]), KEY, 1000, rules)).toEqual({ refused: "BELOW_PASSED_ON" });
  });

  it("a draft kept in this browser before families had a price opens as it was", () => {
    const old = { ...sheet([line("File", "60000", { unit_price: "70000" })]), billing: { [KEY]: "PRICE" as const } };
    const { prices: _none, ...before } = old;
    expect(settle(before as unknown as Sheet, rules).lines[0].unit_price).toBe("70000");
  });

  it("reads back from the server with its share, and any other line without one", () => {
    const stored = { label: "Kilos", qty: "12500.0000", unit_cost: "4.80", unit_price: "21.33", line_ht: "266667.00" };
    expect(toQLine(stored as never, 0).line_ht).toBe(266_667);
    expect(toQLine({ ...stored, qty: "10", line_ht: "213.00" } as never, 0).line_ht).toBeNull();
  });
});

describe("a costing imported over the worksheet", () => {
  const s = at(sheet([line("File", "60000")]), 200_000);

  it("keeps the price typed for a family that is on it", () => {
    const out = importLines(s, [line("File", "50000"), line("Survey", "50000")], rules);
    expect([out.kept, out.cleared]).toEqual([[KEY], []]);
    expect(out.sheet.lines.map((l) => l.unit_price)).toEqual(["100000", "100000"]);
  });

  it("names the families whose price goes: not on it, or it can no longer stand", () => {
    expect(importLines(s, [line("Truck", "1", { client_heading: "Transport" })], rules)).toMatchObject({ kept: [], cleared: [KEY], sheet: { prices: {} } });
    const dear = importLines(s, [line("File", "1", { unit_price: "1" }), paid("900000")], rules);
    expect(dear).toMatchObject({ kept: [], cleared: [KEY], sheet: { prices: {}, billing: { [KEY]: "TOTAL" } } });
    expect(comesTo(dear.sheet)).toBe(900_001);
  });
});
