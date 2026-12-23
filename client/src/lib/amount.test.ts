import { afterEach, describe, expect, test, vi } from "vitest";
import { groupedAmount, plainAmount, plainMeasure, trimAmount } from "./amount";
import * as i18n from "./i18n";

describe("an amount typed by hand", () => {
  test.each([
    ["300000", "300000"],
    ["300 000", "300000"],
    ["300\u202f000", "300000"],
    ["300,000", "300000"],
    ["300.000", "300000"],
    ["1,250,000", "1250000"],
    ["1250,50", "1250.50"],
    ["1250.5", "1250.5"],
    ["1,250,000.75", "1250000.75"],
    ["1250,", "1250"],
    ["abc", ""],
  ])("%s is %s", (typed, plain) => expect(plainAmount(typed)).toBe(plain));

  test("a stored amount loses the decimals it does not use", () => {
    expect(trimAmount("300000.00")).toBe("300000");
    expect(trimAmount("1250.50")).toBe("1250.5");
    expect(trimAmount(null)).toBe("");
  });

  test("it reads grouped", () => {
    expect(groupedAmount("300000").replace(/\D/g, "")).toBe("300000");
    expect(groupedAmount("300000")).not.toBe("300000");
    expect(groupedAmount("")).toBe("");
  });
});

/** A weight is not money: twelve tonnes and a bit is typed "12.345", and nobody
 *  groups it by thousands except an English spreadsheet. */
describe("a weight, a volume or a temperature typed by hand", () => {
  afterEach(() => vi.restoreAllMocks());
  const inEnglish: [string, string][] = [
    ["12.345", "12.345"],
    ["12,5", "12.5"],
    ["21,000", "21000"],
    ["21 000", "21000"],
    ["1,250.75", "1250.75"],
    ["-18", "-18"],
    ["−18,5", "-18.5"],
    ["", ""],
  ];
  test.each(inEnglish)("%s is %s", (typed, plain) => expect(plainMeasure(typed)).toBe(plain));

  test("in French a comma is always the decimal", () => {
    vi.spyOn(i18n, "currentLocale").mockReturnValue("fr-FR");
    expect(plainMeasure("21,000")).toBe("21.000");
    expect(plainMeasure("21\u202f000,5")).toBe("21000.5");
  });
});
