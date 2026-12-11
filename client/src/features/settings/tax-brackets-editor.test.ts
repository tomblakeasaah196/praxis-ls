/**
 * The band editor's fixed-amounts section (RAV, TDL: PAY-06). What it builds is
 * what seed 909994 stores and what the payroll engine reads
 * (services/accounting/payroll-rates.readAmountBands), so a rate amended on
 * screen keeps the shape the server accepts.
 */
import { describe, it, expect } from "vitest";
import { buildBrackets, parseBrackets, emptyBracketsState } from "./tax-brackets-editor";

const TDL = {
  amount_bands: [
    { upto: 75000, amount: 3000 },
    { upto: 100000, amount: 6000 },
    { above: 100000, amount: 30000 },
  ],
  amount_period: "year",
  floor: 62000,
};

describe("fixed amounts by band", () => {
  it("round-trips a TDL table: bands, top band, per year and the floor", () => {
    const s = parseBrackets(TDL);
    expect(s.bandsOn).toBe(true);
    expect(s.bands).toEqual([
      { limit: "75000", amount: "3000" },
      { limit: "100000", amount: "6000" },
    ]);
    expect(s.topAmount).toBe("30000");
    expect(s.amountPeriod).toBe("year");
    expect(buildBrackets(s)).toEqual(TDL);
  });

  it("the top band opens at the highest limit, and per month is the default", () => {
    const s = {
      ...emptyBracketsState(),
      bandsOn: true,
      bands: [
        { limit: "100000", amount: "750" },
        { limit: "50000", amount: "0" },
      ],
      topAmount: "1950",
    };
    expect(buildBrackets(s)).toEqual({
      amount_bands: [
        { upto: 100000, amount: 750 },
        { upto: 50000, amount: 0 },
        { above: 100000, amount: 1950 },
      ],
      amount_period: "month",
    });
  });

  it("switched off, it adds nothing to a code", () => {
    expect(buildBrackets({ ...parseBrackets(TDL), bandsOn: false })).toBeNull();
  });
});
