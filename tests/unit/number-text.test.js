/**
 * A number written for a person, read back (packages/shared/text/number-text).
 *
 * "1 250,50" is one thousand two hundred and fifty and a half in French, and was
 * read as 125 050: the Excel file made from a French answer carried amounts a
 * hundred times too large, and the panel sorted by them. The comma alone does
 * not say what it is, so the column it stands in does.
 */
"use strict";

const { commaIsDecimal, numberIn, readColumn } = require("@praxis/shared/text/number-text");

const read = (cell, comma) => numberIn(cell, comma);

describe("numberIn", () => {
  it.each([
    ["1 250,50", 1250.5],
    ["1\u202f250\u202f000,75", 1250000.75],
    ["1\u00a0250\u00a0000", 1250000],
    ["-3 000,5", -3000.5],
    ["(4 000)", -4000],
    ["12,500", 12.5],
  ])("reads %s with a decimal comma", (cell, value) => {
    expect(read(cell, true)).toEqual({ value, unit: null });
  });

  it.each([
    ["1,250,000", 1250000],
    ["1,250.5", 1250.5],
    ["12,500", 12500],
    ["(4,000)", -4000],
  ])("reads %s with a grouping comma", (cell, value) => {
    expect(read(cell, false)).toEqual({ value, unit: null });
  });

  it("keeps the unit apart, a percentage in points", () => {
    expect(read("19,25 %", true)).toEqual({ value: 19.25, unit: "%" });
    expect(read("1 250 000 XAF", true)).toMatchObject({ value: 1250000, unit: "XAF" });
    expect(read("1 250 000 FCFA", true)).toMatchObject({ value: 1250000 });
    expect(read("1\u202f250\u202f000 F CFA", true)).toEqual({ value: 1250000, unit: "FCFA" });
    expect(read("1 250,50 €", true)).toEqual({ value: 1250.5, unit: "EUR" });
    expect(read("(1 250) XAF", true)).toEqual({ value: -1250, unit: "XAF" });
  });

  it.each(["INV-2026-0031", "SBX-2026-0001", "03/07/2026", "", "Kribi Imports", "1.2.3", "40HC"])("is not taken in by %s", (cell) => {
    expect(read(cell, true)).toBeNull();
    expect(read(cell, false)).toBeNull();
  });
});

describe("commaIsDecimal", () => {
  it("lets one cell that can only be French decide for the column", () => {
    expect(commaIsDecimal(["12,500", "1 250,50"])).toBe(true);
    expect(commaIsDecimal(["12,500", "19,25 %"])).toBe(true);
    expect(commaIsDecimal(["0,5"])).toBe(true);
  });

  it("lets one that can only be English do the same", () => {
    expect(commaIsDecimal(["12,500", "1,250,000"], true)).toBe(false);
    expect(commaIsDecimal(["12,500", "1,250.75"], true)).toBe(false);
  });

  it("falls back to the language it is told when the column cannot say", () => {
    expect(commaIsDecimal(["12,500", "8,000"])).toBe(false);
    expect(commaIsDecimal(["12,500", "8,000"], true)).toBe(true);
    expect(commaIsDecimal(["Kribi Imports", "4"])).toBe(false);
  });
});

describe("readColumn", () => {
  const values = (cells, about) => { const r = readColumn(cells, about); return cells.map((c) => r(c)?.value ?? null); };

  it("reads three digits after a mark as thousands in an amount of money, whatever the language", () => {
    expect(values(["950,000 XAF", "450,000 XAF"], { french: true })).toEqual([950000, 450000]);
    expect(values(["950,000", "450,000"], { header: "Encours (XAF)", french: true })).toEqual([950000, 450000]);
    expect(values(["250.000", "950.000"], { header: "Montant (XAF)", french: true })).toEqual([250000, 950000]);
    expect(values(["1.250.000", "950.000"], { french: true })).toEqual([1250000, 950000]);
    expect(values(["1.250,50 €", "12,75 €"], { french: true })).toEqual([1250.5, 12.75]);
  });

  it("leaves what is not money to the language: tonnes have three decimals", () => {
    expect(values(["12,500", "8,250"], { header: "Tonnes", french: true })).toEqual([12.5, 8.25]);
    expect(values(["0.125", "2.500"], { header: "Weight (t)" })).toEqual([0.125, 2.5]);
    expect(values(["0.500", "2.125"], { header: "Rate (XAF)" })).toEqual([0.5, 2.125]);
  });
});
