/**
 * The price of a family on the worksheet (launch review, QUO-07). The sharing
 * itself is tested where it lives (tests/unit/quotation-worksheet.test.js); here
 * is what a person's changes do to it, before anything is saved.
 */
import { describe, expect, it } from "vitest";
import type { TaxCode } from "@/lib/masterdata-api";
import { blankLine, toQLine, type QLine } from "./quotation-model";
import { countFamily, figuresOf, importLines, priceFamily, priceTotal, priceUnit, printFamily, reasonOf, refusedIn, settle, unitOf, type Sheet } from "./quotation-worksheet-model";

const taxCodes = [{ tax_code_id: "std", rate_percent: "19.25" }, { tax_code_id: "zero", rate_percent: "0" }] as unknown as TaxCode[];
const rules = { registry: [], taxCodes, decimals: 0 };
const line = (label: string, unit_cost: string, over: Partial<QLine> = {}): QLine => ({ ...blankLine("std"), label, unit_cost, client_heading: "Agency", ...over });
const paid = (cost: string) => line("Port dues", cost, { unit_price: cost, is_disbursement: true, tax_code_id: null });
const KEY = "custom:agency";
const sheet = (lines: QLine[]): Sheet => ({ lines, familyOrder: null, billing: {}, prices: {}, units: {} });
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

describe("how many of a family, and at what price for one", () => {
  type Out = ReturnType<typeof priceUnit>;
  const got = (out: Out) => {
    if ("refused" in out) throw new Error(out.refused);
    return out.sheet;
  };
  const read = (s: Sheet) => {
    const { qty, unit, exact } = unitOf(s.lines, s.units[KEY] ?? null, 0);
    return [qty, unit, comesTo(s), ...(exact ? [] : ["inexact"])];
  };
  const boxes = () => sheet([line("Haulage", "300000", { qty: "4", unit_price: "350000" }), line("Escort", "20000", { qty: "4", unit_price: "25000" })]);

  it("is the quantity its lines share, at their prices together; one, at the total, where they count different things", () => {
    expect(read(boxes())).toEqual([4, 375_000, 1_500_000]);
    expect(read(sheet([line("Staff", "8000", { qty: "5", unit_price: "10000" }), line("Fee", "0", { unit_price: "300000" }), line("File", "0", { unit_price: "20000" })]))).toEqual([1, 370_000, 370_000]);
  });

  it("another quantity shares the same total until a price for one is typed, and from then on moves it", () => {
    const five = got(countFamily(boxes(), KEY, 5, rules));
    expect(read(five)).toEqual([5, 300_000, 1_500_000]);
    expect(five.billing).toEqual({});
    const mine = got(priceUnit(five, KEY, 400_000, rules));
    expect(read(mine)).toEqual([5, 400_000, 2_000_000]);
    expect(read(got(countFamily(mine, KEY, 4, rules)))).toEqual([4, 400_000, 1_600_000]);
    // What it costs us is counted by its lines, whatever the client is told.
    expect(figuresOf(mine.lines, 0).cost).toBe(1_280_000);
  });

  it("a total typed after takes over: the quantity stays, and no longer moves it", () => {
    const s = got(priceTotal(got(priceUnit(boxes(), KEY, 400_000, rules)), KEY, 1_800_000, rules));
    expect(read(s)).toEqual([4, 450_000, 1_800_000]);
    expect(s.units).toEqual({});
    expect(read(got(countFamily(s, KEY, 3, rules)))).toEqual([3, 600_000, 1_800_000]);
  });

  it("left blank it is the lines' own again, and a price typed for one is kept with its cents", () => {
    const five = got(countFamily(boxes(), KEY, 5, rules));
    expect(got(countFamily(five, KEY, null, rules)).units).toEqual({});
    const litres = got(priceUnit(got(countFamily(boxes(), KEY, 12_500, rules)), KEY, 12.55, rules));
    expect(read(litres)).toEqual([12_500, 12.55, 156_875]);
  });

  it("says so when no price for one comes to the total", () => {
    const s = got(countFamily(boxes(), KEY, 700_000, rules));
    expect(read(s)).toEqual([700_000, 2.14, 1_500_000, "inexact"]);
  });

  it("that cannot be sold so is refused, and the sheet is not touched", () => {
    expect(priceUnit(sheet([line("File", "1"), paid("200000")]), KEY, 1000, rules)).toEqual({ refused: "BELOW_PASSED_ON" });
  });

  it("a costing imported counts again a family whose price went, and leaves one that stays", () => {
    const mine = got(priceUnit(boxes(), KEY, 400_000, rules));
    expect(importLines(mine, boxes().lines, rules).sheet.units).toEqual({ [KEY]: { qty: 4, unit_price: 400_000 } });
    expect(importLines(mine, [line("Truck", "1", { client_heading: "Transport" })], rules).sheet.units).toEqual({});
  });

  it("one reason for no VAT when they give the same, and none to show when they differ", () => {
    const says = (...reasons: (string | null)[]) => reasonOf(reasons.map((vat_reason) => line("File", "1", { vat_reason })));
    expect([says(null, ""), says("Exempt", "Exempt"), says("Exempt", null), says()]).toEqual(["", "Exempt", null, null]);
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
