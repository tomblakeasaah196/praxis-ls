"use strict";
/** "août" finds August, with or without accents, a prefix, or a year. */
const { frenchMonthSearch } = require("../../src/modules/hr/payroll/period-search");

describe("frenchMonthSearch", () => {
  it.each([
    ["août", ["08"], null],
    ["Aout", ["08"], null],
    ["AOÛT 2026", ["08"], "2026"],
    ["décembre 2025", ["12"], "2025"],
    ["mars", ["03"], null],
    ["ju", ["06", "07"], null],
  ])("reads %s", (text, months, year) => {
    expect(frenchMonthSearch(text)).toEqual({ months, year });
  });

  it.each(["j", "", "august", "2026-08", "2026", "mars avril"])("names no month in %p", (text) => {
    expect(frenchMonthSearch(text).months).toEqual([]);
  });
});
