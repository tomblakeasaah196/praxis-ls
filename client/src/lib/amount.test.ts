import { describe, expect, test } from "vitest";
import { groupedAmount, plainAmount, trimAmount } from "./amount";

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
