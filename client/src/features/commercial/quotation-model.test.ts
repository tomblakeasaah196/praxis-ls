/**
 * E2E-41 (owner, 17/12/2026: "Weight 254866.0000 kg"): numeric columns come
 * back from the database as text with their full scale. Nothing a person
 * reads shows those trailing zeros.
 */
import { describe, expect, it } from "vitest";
import { plainNumber, toQLine } from "./quotation-model";
import { withUnit } from "@/features/sales/request-facts";
import { num } from "@/lib/format";

describe("numbers read as typed, never with four decimals", () => {
  it("a weight reads 254,866 kg", () => {
    expect(withUnit("254866.0000", "kg")).toBe("254,866 kg");
    expect(num("254866.0000")).toBe("254,866");
  });

  it("an empty value stays empty", () => {
    expect(withUnit(null, "kg")).toBe("");
    expect(num(null)).toBe("—");
  });

  it("a worksheet line opens with its numbers as typed", () => {
    const l = toQLine({ quotation_line_id: "l1", label: "Fret", qty: "10.0000", unit_price: "1900000.0000", unit_cost: "1600000.5000" } as never);
    expect([l.qty, l.unit_price, l.unit_cost]).toEqual(["10", "1900000", "1600000.5"]);
  });

  it("text that is not a number is kept", () => {
    expect(plainNumber("abc")).toBe("abc");
    expect(plainNumber("0.250")).toBe("0.25");
  });
});
