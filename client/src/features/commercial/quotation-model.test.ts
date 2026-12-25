/**
 * E2E-41 (owner, 17/12/2026: "Weight 254866.0000 kg"): numeric columns come
 * back from the database as text with their full scale. Nothing a person
 * reads shows those trailing zeros.
 */
import { describe, expect, it } from "vitest";
import { blankLine, cleanLines, editLine, linesAtCost, plainNumber, toQLine, type QLine } from "./quotation-model";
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
    const l = toQLine({ quotation_line_id: "l1", label: "Fret", qty: "10.0000", unit_price: "1900000.0000", unit_cost: "1600000.5000" } as never, 0);
    expect([l.qty, l.unit_price, l.unit_cost]).toEqual(["10", "1900000", "1600000.5"]);
  });

  it("text that is not a number is kept", () => {
    expect(plainNumber("abc")).toBe("abc");
    expect(plainNumber("0.250")).toBe("0.25");
  });
});

/**
 * A charge paid for the client is billed at what it cost us, supplier VAT
 * included (QUO-04, QUO-05): its cost is the one figure a person types.
 */
const FRANCS = { vatRate: 19.25, decimals: 0 };

describe("a line that changes", () => {
  const passedOn = (over: Partial<QLine> = {}): QLine => ({
    ...blankLine(), dictionary_item_id: "d1", label: "Port Charges", qty: "2", unit_cost: "1000", unit_price: "1000", is_disbursement: true,
    supplier_vat_amount: "385", supplier_vat_rate: 19.25, ...over,
  });

  it("paid for the client: the price is the cost, and the VAT follows", () => {
    expect(editLine(passedOn(), { unit_cost: "3000" }, FRANCS)).toMatchObject({ unit_cost: "3000", unit_price: "3000", supplier_vat_amount: "1155" });
    expect(editLine(passedOn(), { qty: "1" }, FRANCS)).toMatchObject({ unit_price: "1000", supplier_vat_amount: "193" });
    expect(editLine(passedOn(), { qty: "1" }, { ...FRANCS, decimals: 2 })).toMatchObject({ supplier_vat_amount: "192.5" });
    // A price sent from anywhere else does not stand.
    expect(editLine(passedOn(), { unit_price: "9999" }, FRANCS).unit_price).toBe("1000");
  });

  it("becoming one, it takes its price as its cost when that is all there is, and the standard VAT", () => {
    const typed = { ...blankLine("tc-std"), label: "Port Charges", unit_price: "5000" };
    expect(editLine(typed, { is_disbursement: true }, FRANCS)).toMatchObject({ unit_cost: "5000", unit_price: "5000", supplier_vat_amount: "963", supplier_vat_rate: 19.25 });
    expect(editLine({ ...typed, unit_cost: "4000" }, { is_disbursement: true }, FRANCS)).toMatchObject({ unit_cost: "4000", unit_price: "4000" });
  });

  it("becoming a service, it keeps its price and loses the supplier's VAT", () => {
    expect(editLine(passedOn(), { is_disbursement: false }, FRANCS)).toMatchObject({ unit_cost: "1000", unit_price: "1000", supplier_vat_amount: "", supplier_vat_rate: 0 });
  });

  it("a service keeps the price typed", () => {
    expect(editLine({ ...blankLine(), label: "Fee", unit_cost: "50" }, { unit_price: "80" }, FRANCS)).toMatchObject({ unit_cost: "50", unit_price: "80" });
  });

  it("a draft that priced such a charge otherwise is put back at its cost; the rest is left alone", () => {
    const fee = { ...blankLine(), label: "Fee", unit_cost: "50", unit_price: "80" };
    const [a, b, c] = linesAtCost([passedOn({ unit_price: "1200" }), fee, passedOn({ unit_cost: "", unit_price: "1200" })]);
    expect(a.unit_price).toBe("1000");
    expect(b).toBe(fee);
    // Nobody said what it costs: there is nothing to put it back to.
    expect(c.unit_price).toBe("1200");
  });

  it("is saved with the supplier's VAT, and never with ours", () => {
    expect(cleanLines([passedOn({ tax_code_id: "tc-std" })])[0]).toMatchObject({ unit_price: 1000, unit_cost: 1000, supplier_vat_amount: 385, tax_code_id: null });
    expect(cleanLines([{ ...blankLine("tc-std"), label: "Fee", supplier_vat_amount: "385" }])[0]).toMatchObject({ supplier_vat_amount: null, tax_code_id: "tc-std" });
    expect(toQLine({ label: "Port Charges", qty: "2.0000", unit_cost: "1000.00", unit_price: "1000.00", is_disbursement: true, supplier_vat_amount: "385.00" } as never, 0)).toMatchObject({ supplier_vat_amount: "385", supplier_vat_rate: 19.25 });
  });
});
