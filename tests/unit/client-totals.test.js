"use strict";
/**
 * What a client's total is made of (QUO-02): one line per family on the paper,
 * so the parts taxed and not taxed stand under the total, and they add up to
 * it to the franc.
 */
const { madeOf } = require("../../src/services/documents/templates/client-totals");
const { withVat } = require("../../src/services/documents/templates/vat-amounts");

const line = (amount, tax, extra = {}) => ({ label: "x", qty: 1, unit: amount, amount, tax, ...extra });
const paid = (amount, extra = {}) => line(amount, null, { is_disbursement: true, ...extra });
const rows = (lines, over = {}) => {
  const sum = (ls) => ls.reduce((n, l) => n + l.amount, 0);
  const totals = {
    services: sum(lines.filter((l) => !l.is_disbursement)),
    passedOn: sum(lines.filter((l) => l.is_disbursement)),
    vatTotal: Math.round(lines.reduce((n, l) => n + (l.amount * (l.tax || 0)) / 100, 0)),
    decimals: 0, ...over,
  };
  const made = madeOf({ lines: withVat(lines, { total: totals.vatTotal, decimals: 0 }) || lines, ...totals });
  // Whatever is said, it is what the total adds up from.
  expect(made.reduce((n, r) => n + r.amount, 0)).toBe(totals.services + totals.vatTotal + totals.passedOn);
  return made.map((r) => [r.label.en, r.amount]);
};

describe("the rows above the grand total", () => {
  test("our services, their VAT, and what we paid for the client", () => {
    expect(rows([line(100000, 19.25), paid(40000), line(60000, 19.25)])).toEqual([
      ["Services, taxed", 160000], ["VAT 19.25%", 30800], ["Paid on your behalf, no VAT", 40000],
    ]);
  });

  test("services with and without VAT stand apart, with or without charges passed on", () => {
    expect(rows([line(100000, 19.25), line(50000, 0), line(1000, null)])).toEqual([["Services, taxed", 100000], ["Services, no VAT", 51000], ["VAT 19.25%", 19250]]);
    expect(rows([line(50000, 0), paid(40000)])).toEqual([["Services, no VAT", 50000], ["VAT 0%", 0], ["Paid on your behalf, no VAT", 40000]]);
  });

  test("two rates of VAT each name what they are charged on", () => {
    expect(rows([line(100000, 19.25), line(50000, 10), paid(7)])).toEqual([
      ["Services, taxed at 19.25%", 100000], ["Services, taxed at 10%", 50000], ["VAT 19.25%", 19250], ["VAT 10%", 5000], ["Paid on your behalf, no VAT", 7],
    ]);
  });

  test("one kind alone, taxed one way, is a subtotal", () => {
    expect(rows([line(100000, 19.25)])).toEqual([["Subtotal", 100000], ["VAT 19.25%", 19250]]);
    expect(rows([paid(40000)])).toEqual([["Subtotal", 40000], ["VAT", 0]]);
    expect(rows([])).toEqual([["Subtotal", 0], ["VAT", 0]]);
  });

  test("a franc lost to rounding goes to the largest row; a real disagreement is not hidden", () => {
    expect(rows([line(100000.4, 19.25), line(50000.4, 0)], { services: 150001, vatTotal: 19250 })).toEqual([["Services, taxed", 100001], ["Services, no VAT", 50000], ["VAT 19.25%", 19250]]);
    expect(rows([line(100000, 19.25), line(50000, 0), paid(5)], { services: 170000, vatTotal: 19250 })[0]).toEqual(["Services", 170000]);
  });

  test("a paper that knows its totals and not each line's rate says no more than it knows", () => {
    const plain = [{ label: "Fee", amount: 100000 }, { label: "Duty", amount: 40000, is_disbursement: true }];
    expect(madeOf({ lines: plain, services: 100000, passedOn: 40000, vatTotal: 19250, decimals: 0 }).map((r) => [r.label.en, r.amount])).toEqual([
      ["Services", 100000], ["VAT", 19250], ["Paid on your behalf, no VAT", 40000],
    ]);
  });
});
