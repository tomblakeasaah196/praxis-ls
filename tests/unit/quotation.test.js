"use strict";
const {
  assertTransition,
  computeTotals,
} = require("../../src/modules/commercial/quotation/quotation.rules");

describe("Quotation (MOD-27)", () => {
  test("lifecycle transitions", () => {
    expect(assertTransition("DRAFT", "SENT")).toBe(true);
    expect(assertTransition("SENT", "ACCEPTED")).toBe(true);
    expect(assertTransition("ACCEPTED", "CONVERTED")).toBe(true);
    expect(() => assertTransition("DRAFT", "ACCEPTED")).toThrow();
    expect(() => assertTransition("REJECTED", "SENT")).toThrow();
  });
  test("totals: VAT only on taxed non-débours lines", () => {
    const t = computeTotals(
      [
        {
          qty: 1,
          unit_price: 1000,
          tax_code_id: "vat",
          is_disbursement: false,
        }, // taxed service
        { qty: 2, unit_price: 100, tax_code_id: null, is_disbursement: false }, // untaxed
        { qty: 1, unit_price: 500, tax_code_id: "vat", is_disbursement: true }, // débours: no VAT
      ],
      19.25,
    );
    expect(t.total_ht).toBe(1700); // 1000 + 200 + 500
    expect(t.vat_total).toBe(192.5); // 19.25% of 1000 only
    expect(t.total_ttc).toBe(1892.5);
  });
  test("each line is taxed at its own code's rate: a 0 % line adds nothing, an unknown rate is the company's", () => {
    const line = (unit_price, tax_rate_percent) => ({ qty: 1, unit_price, tax_code_id: "code", tax_rate_percent, is_disbursement: false });
    expect(computeTotals([line(1000, 19.25), line(4000, 0)], 19.25).vat_total).toBe(192.5);
    expect(computeTotals([line(1000, 19.25), line(1000, 10)], 19.25).vat_total).toBe(292.5);
    expect(computeTotals([line(1000, "19.2500"), line(1000, null)], 19.25).vat_total).toBe(385);
  });
  test("zero-VAT when nothing taxed", () => {
    const t = computeTotals([{ qty: 3, unit_price: 100 }], 19.25);
    expect(t.total_ht).toBe(300);
    expect(t.vat_total).toBe(0);
    expect(t.total_ttc).toBe(300);
  });
});
