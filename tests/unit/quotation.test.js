"use strict";
const {
  assertTransition,
  computeTotals,
} = require("../../src/modules/commercial/quotation/quotation.rules");

/** In francs, and the company's VAT for a line whose code carries no rate. */
const XAF = { vatRate: 19.25, decimals: 0 };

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
      XAF,
    );
    expect(t.total_ht).toBe(1700); // 1000 + 200 + 500
    expect(t.vat_total).toBe(193); // 19.25% of 1000 only, 192.50, and a franc has no cents
    expect(t.total_ttc).toBe(1893);
  });
  test("each line is taxed at its own code's rate: a 0 % line adds nothing, an unknown rate is the company's", () => {
    const line = (unit_price, tax_rate_percent) => ({ qty: 1, unit_price, tax_code_id: "code", tax_rate_percent, is_disbursement: false });
    expect(computeTotals([line(4000, 19.25), line(4000, 0)], XAF).vat_total).toBe(770);
    expect(computeTotals([line(4000, 19.25), line(1000, 10)], XAF).vat_total).toBe(870);
    expect(computeTotals([line(4000, "19.2500"), line(4000, null)], XAF).vat_total).toBe(1540);
  });
  test("whole line by line, as the invoice bills it: francs, or cents for euros (E2E-83)", () => {
    const line = (unit_price) => ({ qty: 1, unit_price, tax_code_id: "code", tax_rate_percent: 19.25 });
    // 192.50 is 193 on each line, so the page adds up to 386; the VAT on the sum would be 385.
    expect(computeTotals([line(1000), line(1000)], XAF)).toEqual({ total_ht: 2000, vat_total: 386, total_ttc: 2386 });
    expect(computeTotals([line(1000), line(1000)], { vatRate: 19.25, decimals: 2 })).toEqual({ total_ht: 2000, vat_total: 385, total_ttc: 2385 });
    // 12.50 a kilo is a price, and it keeps its cents: only what it comes to is whole.
    expect(computeTotals([{ qty: 3, unit_price: 12.5 }], XAF).total_ht).toBe(38);
  });
  test("zero-VAT when nothing taxed", () => {
    const t = computeTotals([{ qty: 3, unit_price: 100 }], XAF);
    expect(t.total_ht).toBe(300);
    expect(t.vat_total).toBe(0);
    expect(t.total_ttc).toBe(300);
  });
});
