"use strict";
/**
 * The VAT a line starts with (row E2E-10 of the end-to-end test, retest of
 * 22/12/2026): the charge's own sale rule first, then the company's standard
 * rate. The queries themselves are proved on a real Postgres in
 * tests/integration/sales-vat.test.js.
 */
const vat = require("../../src/shared/finance/sales-vat");

const COMPANY = { charged: true, regime: "REEL", tax_code_id: "std", code: "TVA_STD", rate_percent: 19.25 };
const FRANCHISE = { charged: false, regime: "FRANCHISE", tax_code_id: null, code: null, rate_percent: null };
const answering = (row) => {
  const seen = [];
  return { seen, query: async (text, params) => { seen.push({ text, params }); return { rows: row ? [row] : [] }; } };
};

describe("the VAT one charge starts with", () => {
  test("is the one its own sale rule names, as a number", () => {
    const item = { is_disbursement: false, sale_tax_code_id: "exp", sale_tax_code: "TVA_EXPORT", sale_tax_rate_percent: "0.0000" };
    expect(vat.vatOf(item, COMPANY)).toEqual({ tax_code_id: "exp", code: "TVA_EXPORT", rate_percent: 0 });
  });

  test("is the company's standard rate when its rule names none", () => {
    expect(vat.vatOf({ is_disbursement: false, sale_tax_code_id: null }, COMPANY)).toEqual({ tax_code_id: "std", code: "TVA_STD", rate_percent: 19.25 });
    expect(vat.vatOf(null, COMPANY).tax_code_id).toBe("std");
  });

  test("is none on a disbursement, and none for a company that charges no VAT", () => {
    expect(vat.vatOf({ is_disbursement: true, sale_tax_code_id: "std" }, COMPANY)).toBeNull();
    expect(vat.vatOf({ is_disbursement: false, sale_tax_code_id: "std" }, FRANCHISE)).toBeNull();
    expect(vat.vatOf({ is_disbursement: false }, { ...COMPANY, tax_code_id: null })).toBeNull();
  });
});

describe("what a company charges", () => {
  const std = { tax_code_id: "std", code: "TVA_STD", rate_percent: "19.2500" };

  test("the standard rate of where it is registered", async () => {
    const c = answering({ registrations: 1, registered: 1, regime: "REEL", ...std });
    expect(await vat.companySalesVat(c, { entityId: "E1", onDate: "2026-12-22" })).toEqual(COMPANY);
    expect(c.seen[0].params).toEqual(["E1", "2026-12-22"]);
  });

  test("nothing on the franchise regime, nor once its registration has ended", async () => {
    expect(await vat.companySalesVat(answering({ registrations: 1, registered: 1, regime: "franchise", ...std }), { entityId: "E1" }))
      .toMatchObject({ charged: false, tax_code_id: null, rate_percent: null });
    expect(await vat.companySalesVat(answering({ registrations: 1, registered: 0, regime: null, ...std }), { entityId: "E1" }))
      .toMatchObject({ charged: false, tax_code_id: null });
  });

  test("a company whose registration nobody has entered yet is read as charging it", async () => {
    expect(await vat.companySalesVat(answering({ registrations: 0, registered: 0, regime: null, ...std }), { entityId: "E1" }))
      .toMatchObject({ charged: true, tax_code_id: "std", rate_percent: 19.25 });
  });

  test("no rate in force is said as none, never guessed", async () => {
    expect(await vat.companySalesVat(answering(null), { entityId: "E1" })).toEqual({ charged: true, regime: null, tax_code_id: null, code: null, rate_percent: null });
  });
});

test("the pieces of SQL take only a plain alias, and a parameter or today as the day", () => {
  expect(vat.saleVatJoin("di", { day: "$3" })).toContain("tc.effective_from <= $3::date");
  expect(() => vat.saleVatJoin("di; DROP TABLE x")).toThrow("bad alias");
  expect(() => vat.saleVatJoin("di", { day: "'2026-01-01'" })).toThrow("bad day");
  expect(() => vat.saleVatColumns("a.b")).toThrow("bad alias");
});
