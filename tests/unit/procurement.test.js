"use strict";
const prRules = require("../../src/modules/procurement/purchase_request/purchase_request.rules");
const poRules = require("../../src/modules/procurement/purchase_order/purchase_order.rules");
const si = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.rules");

describe("PR lifecycle", () => {
  test("valid + invalid transitions", () => {
    expect(prRules.assertTransition("DRAFT", "SUBMITTED")).toBe(true);
    expect(prRules.assertTransition("SUBMITTED", "APPROVED")).toBe(true);
    expect(() => prRules.assertTransition("DRAFT", "APPROVED")).toThrow();
    expect(() => prRules.assertTransition("REJECTED", "ORDERED")).toThrow();
  });
});

describe("PO totals + lifecycle", () => {
  test("rejects empty / bad qty, and says which", () => {
    const total = (items) => poRules.computeTotals(items, () => 0, 0);
    expect(() => total([])).toThrow(expect.objectContaining({ code: "NO_ITEMS" }));
    expect(() => total([{ qty: 0, unit_price: 1 }])).toThrow(expect.objectContaining({ code: "INVALID_QTY" }));
  });
  test("transition guard", () => {
    expect(poRules.assertTransition("DRAFT", "ISSUED_LOCKED")).toBe(true);
    expect(() => poRules.assertTransition("DRAFT", "RECEIVED")).toThrow();
  });
});

describe("PO totals with VAT (10720)", () => {
  test("computeTotals splits HT / VAT / TTC per line tax rate", () => {
    const t = poRules.computeTotals(
      [
        { dictionary_item_id: "a", qty: 2, unit_price: 100 },
        { dictionary_item_id: "b", qty: 1, unit_price: 200 },
      ],
      (id) => (id === "a" ? 19.25 : 0),
      0,
    );
    expect(t.total_ht).toBe(400);
    expect(t.total_vat).toBe(39); // 2 × 100 × 19.25% is 38.50, in whole francs (E2E-83)
    expect(t.total_ttc).toBe(439);
  });
  test("an order in euros keeps its cents", () => {
    const t = poRules.computeTotals([{ qty: 2, unit_price: 100 }, { qty: 1, unit_price: 50.5 }], () => 19.25, 2);
    expect(t).toEqual({ total_ht: 250.5, total_vat: 48.22, total_ttc: 298.72 });
  });
  test("a line without a tax code is HT-only, never assumed 19.25%", () => {
    const t = poRules.computeTotals([{ qty: 1, unit_price: 1000 }], () => 0, 0);
    expect(t).toEqual({ total_ht: 1000, total_vat: 0, total_ttc: 1000 });
  });
  test("netPayable = TTC − withholding (air % of HT) − advance", () => {
    expect(
      poRules.netPayable({ total_ttc: 119250, total_ht: 100000, air_rate: 5.5, adv_paid: 10000 }, 0),
    ).toBe(103750); // 119,250 − 5,500 − 10,000
  });
  test("dueOn = delivery + pay days", () => {
    expect(poRules.dueOn("2026-08-05", 14)).toBe("2026-08-19");
    expect(poRules.dueOn("2026-08-05", 0)).toBe(null);
    expect(poRules.dueOn(null, 14)).toBe(null);
  });
});

describe("supplier invoice three-way match", () => {
  test("matches within tolerance with GRN present", () => {
    const r = si.matchThreeWay({
      poTotal: 1000,
      invoiceTotalHt: 1000,
      grnExists: true,
      tolerancePercent: 0,
    });
    expect(r.matched).toBe(true);
    expect(r.variance_percent).toBe(0);
  });
  test("fails when no GRN", () => {
    const r = si.matchThreeWay({
      poTotal: 1000,
      invoiceTotalHt: 1000,
      grnExists: false,
    });
    expect(r.matched).toBe(false);
    expect(r.reasons.join()).toMatch(/goods-received/);
  });
  test("fails when variance exceeds tolerance", () => {
    const r = si.matchThreeWay({
      poTotal: 1000,
      invoiceTotalHt: 1100,
      grnExists: true,
      tolerancePercent: 5,
    });
    expect(r.variance_percent).toBe(10);
    expect(r.matched).toBe(false);
  });
  test("an order known before VAT is compared before VAT, whatever VAT each of them carries (BIL-07)", () => {
    const order = { poTotalHt: 1000000, poTotal: 1192500, grnExists: true };
    // The bill of that order, and the same bill from a supplier who charges none.
    for (const invoiceVat of [192500, 0]) {
      expect(si.matchThreeWay({ ...order, invoiceTotalHt: 1000000, invoiceVat })).toMatchObject({
        matched: true, variance_percent: 0, reasons: [], basis: "BEFORE_VAT", po_total: 1000000, invoice_total: 1000000,
      });
    }
    // Billed 192,500 too much and without VAT, it came to the same as the order with its VAT.
    const over = si.matchThreeWay({ ...order, invoiceTotalHt: 1192500, invoiceVat: 0 });
    expect(over).toMatchObject({ matched: false, variance_percent: 19.25 });
  });
  test("an order that only kept its total with VAT is compared with the bill's total with VAT", () => {
    const order = { poTotalHt: null, poTotal: 1192500, grnExists: true };
    expect(si.matchThreeWay({ ...order, invoiceTotalHt: 1000000, invoiceVat: 192500 })).toMatchObject({ matched: true, basis: "WITH_VAT", po_total: 1192500, invoice_total: 1192500 });
    expect(si.matchThreeWay({ ...order, invoiceTotalHt: 1000000, invoiceVat: 200000 })).toMatchObject({ matched: false, variance_percent: 0.63 });
    // Its other bills count with their VAT as well.
    expect(si.matchThreeWay({ ...order, invoiceTotalHt: 600000, invoiceVat: 115500, billedHt: 400000, billedVat: 77000 })).toMatchObject({ matched: true, billed_before: 477000 });
  });
  test("the request behind the order was estimated before VAT, so it is compared with the order before VAT", () => {
    const order = { poTotalHt: 1000000, poTotal: 1192500, grnExists: true, invoiceTotalHt: 1000000, invoiceVat: 192500 };
    expect(si.matchThreeWay({ ...order, prTotal: 1000000 }).matched).toBe(true);
    expect(si.matchThreeWay({ ...order, prTotal: 1192500 }).reasons.join()).toMatch(/purchase-request total/);
  });
  test("old-style calls still work — no PR/qty/currency inputs", () => {
    const r = si.matchThreeWay({ poTotal: 1000, invoiceTotalHt: 1000, grnExists: true });
    expect(r.matched).toBe(true);
  });
});

describe("three-way match — PR ↔ PO ↔ GRN ↔ invoice (10720)", () => {
  const base = {
    poTotal: 1000,
    invoiceTotalHt: 1000,
    grnExists: true,
    poLines: [{ dictionary_item_id: "a", label: "Ciment", qty: 10 }],
    grnLines: [{ dictionary_item_id: "a", label: "Ciment", qty: 10 }],
    invoiceLines: [{ dictionary_item_id: "a", label: "Ciment", qty: 10 }],
    poCurrency: "XAF",
    invoiceCurrency: "XAF",
  };
  test("matches when PR, qty and currency all agree", () => {
    const r = si.matchThreeWay({ ...base, prTotal: 1000 });
    expect(r.matched).toBe(true);
  });
  test("PR total far from the PO is a reason, not a silent pass", () => {
    const r = si.matchThreeWay({ ...base, prTotal: 1500, tolerancePercent: 0 });
    expect(r.matched).toBe(false);
    expect(r.reasons.join()).toMatch(/purchase-request total/);
  });
  test("invoicing more than was received fails by quantity", () => {
    const r = si.matchThreeWay({
      ...base,
      grnLines: [{ dictionary_item_id: "a", label: "Ciment", qty: 8 }],
      invoiceLines: [{ dictionary_item_id: "a", label: "Ciment", qty: 10 }],
    });
    expect(r.matched).toBe(false);
    expect(r.reasons.join()).toMatch(/invoiced qty 10 exceeds received 8/);
  });
  test("receiving more than was ordered fails by quantity", () => {
    const r = si.matchThreeWay({
      ...base,
      grnLines: [{ dictionary_item_id: "a", label: "Ciment", qty: 12 }],
    });
    expect(r.matched).toBe(false);
    expect(r.reasons.join()).toMatch(/over-received/);
  });
  test("currency mismatch is refused even when amounts agree", () => {
    const r = si.matchThreeWay({ ...base, invoiceCurrency: "EUR" });
    expect(r.matched).toBe(false);
    expect(r.reasons.join()).toMatch(/currency mismatch/);
  });
});

/* INV-61: on an operations file the cash is asked first and the supplier's invoice proves it. */
describe("the budget line a supplier invoice line is for", () => {
  const budget = [
    { costing_line_id: "haulage", dictionary_item_id: "H", budget_ttc: "400000", asked: "300000", billed: "0", exchange_rate_to_xaf: "1" },
    { costing_line_id: "port-20", dictionary_item_id: "P", budget_ttc: "90000", asked: "0", billed: "0", exchange_rate_to_xaf: "1" },
    { costing_line_id: "port-40", dictionary_item_id: "P", budget_ttc: "90000", asked: "90000", billed: "0", exchange_rate_to_xaf: "1" },
  ];
  const named = (line) => si.withBudgetLines([line], budget)[0];

  test("is the one it names, else the only one of its charge; otherwise somebody says it", () => {
    expect(named({ dictionary_item_id: "H" })).toMatchObject({ costing_line_id: "haulage", not_budgeted: false });
    expect(named({ dictionary_item_id: "P", costing_line_id: "port-40" })).toMatchObject({ costing_line_id: "port-40" });
    expect(() => named({ dictionary_item_id: "P", label: "Port" })).toThrow('Say which budget line of the file "Port" is for, or that it was not budgeted.');
    expect(() => named({ label: "Written by hand" })).toThrow(expect.objectContaining({ code: "COSTING_LINE_REQUIRED" }));
    expect(named({ dictionary_item_id: "H", not_budgeted: true })).toMatchObject({ costing_line_id: null, not_budgeted: true });
    expect(() => named({ costing_line_id: "of-another-file" })).toThrow(expect.objectContaining({ code: "COSTING_LINE_NOT_ON_FILE" }));
  });

  test("is not asked when the file has no approved costing", () => {
    expect(si.withBudgetLines([{ dictionary_item_id: "H", costing_line_id: "old" }], [])).toEqual([{ dictionary_item_id: "H", costing_line_id: null, not_budgeted: false }]);
  });

  test("a line a payment request covers can be invoiced for what is left of it, VAT included", () => {
    const covered = (amounts, more = {}) => si.coveredLine({ lines: amounts.map((unit_price) => ({ costing_line_id: "haulage", qty: 1, unit_price })), vats: amounts.map(() => 0), budget, decimals: 0, ...more });
    expect(covered([100000])).toBeNull();
    expect(covered([100002])).toMatchObject({ left: 100000, line: { costing_line_id: "haulage" } });
    // Two lines of one bill for the same budget line are one amount.
    expect(covered([60000, 60000])).toMatchObject({ left: 100000 });
    expect(covered([90000], { vats: [17325] })).toMatchObject({ left: 100000 });
    // What other bills took is no longer left; and a bill in euros is compared in francs.
    expect(covered([100000], { budget: [{ ...budget[0], billed: "50000" }] })).toMatchObject({ left: 50000 });
    expect(covered([200], { rate: 655.957, decimals: 2 })).toMatchObject({ left: 100000 });
    expect(covered([150], { rate: 655.957, decimals: 2 })).toBeNull();
  });

  test("a line no request covers is free: over its budget, the reconciliation asks why", () => {
    const lines = [{ costing_line_id: "port-20", qty: 1, unit_price: 500000 }, { costing_line_id: null, qty: 1, unit_price: 500000 }];
    expect(si.coveredLine({ lines, vats: [0, 0], budget, decimals: 0 })).toBeNull();
  });
});

describe("supplier invoice posting lines balance", () => {
  test("Dr expense + VAT, Cr supplier net of WHT + WHT", () => {
    const built = si.buildPostingLines({
      lines: [{ expense_account: "601", qty: 1, unit_price: 100000 }],
      vatTotal: 19250,
      whtTotal: 5500,
      supplierAccount: "40110007", vatAccounts: ["4452"], whtAccount: "4474", decimals: 0,
    });
    const debit = built.lines.reduce((s, l) => s + l.debit, 0);
    const credit = built.lines.reduce((s, l) => s + l.credit, 0);
    expect(debit).toBe(119250); // 100,000 expense + 19,250 VAT
    expect(credit).toBe(119250); // 113,750 supplier + 5,500 withheld
    expect(built.totals).toEqual({ amount_ht: 100000, vat_total: 19250, wht_total: 5500, amount_ttc: 119250 });
    expect(built.lines.find((l) => l.account_code === "40110007").credit).toBe(113750);
    expect(built.lines.find((l) => l.account_code === "4474").credit).toBe(5500);
  });

  const legsOf = (built) => built.lines.map((l) => [l.account_code, l.debit, l.credit]);
  const post = (over) => si.buildPostingLines({ supplierAccount: "40110007", whtAccount: "4474", disbursementAccount: "4731", decimals: 0, ...over });

  test("every amount is whole francs, and the totals are what was posted (E2E-83)", () => {
    // 3 × 333.33 is 999.99, its VAT 192.50, and 5.5% withheld is 55.
    const built = post({ lines: [{ expense_account: "6051", qty: 3, unit_price: 333.33, vat_amount: 192.5 }], vatTotal: 192.5, whtTotal: 55, vatAccounts: ["4452"] });
    expect(legsOf(built)).toEqual([["6051", 1000, 0], ["4452", 193, 0], ["40110007", 0, 1138], ["4474", 0, 55]]);
    expect(built.totals).toEqual({ amount_ht: 1000, vat_total: 193, wht_total: 55, amount_ttc: 1193 });
  });

  test("each line's VAT is deducted on the account its charge names", () => {
    const built = post({
      lines: [
        { expense_account: "6131", qty: 1, unit_price: 300000, vat_amount: 57750 },
        { expense_account: "6051", qty: 2, unit_price: 50000, vat_amount: 19250 },
        { expense_account: "6321", qty: 1, unit_price: 40000, vat_amount: 0 },
      ],
      vatTotal: 77000, vatAccounts: ["4453", "4452", "4452"],
    });
    expect(legsOf(built)).toEqual([
      ["6131", 300000, 0], ["6051", 100000, 0], ["6321", 40000, 0],
      ["4453", 57750, 0], ["4452", 19250, 0], ["40110007", 0, 517000],
    ]);
    expect(built.totals).toMatchObject({ amount_ht: 440000, amount_ttc: 517000 });
  });

  test("the VAT on a charge paid for the client is not ours to deduct: it stays with the charge", () => {
    const built = post({
      lines: [
        { expense_account: "4731", qty: 1, unit_price: 200000, vat_amount: 38500 },
        { expense_account: "6051", qty: 1, unit_price: 100000, vat_amount: 19250 },
      ],
      vatTotal: 57750, dossierId: "d1", vatAccounts: ["4452", "4452"],
    });
    expect(legsOf(built)).toEqual([["4731", 238500, 0], ["6051", 100000, 0], ["4452", 19250, 0], ["40110007", 0, 357750]]);
    expect(built.lines[0]).toMatchObject({ is_disbursement: true, dossier_id: "d1" });
    expect(built.totals).toMatchObject({ amount_ht: 300000, amount_ttc: 357750 });
  });

  test("a bill that gives one VAT for all of it has it shared by line, to the franc", () => {
    const lines = [{ unit_price: 100, qty: 1 }, { unit_price: 100, qty: 1 }, { unit_price: 100, qty: 1 }];
    expect(si.vatByLine(lines, 100, 0)).toEqual([33, 34, 33]);
    expect(si.vatByLine(lines, 100, 2)).toEqual([33.33, 33.34, 33.33]);
    expect(si.vatByLine(lines, 0, 0)).toEqual([0, 0, 0]);
    const built = post({ lines: lines.map((l, i) => ({ ...l, expense_account: "605" + i })), vatTotal: 100, vatAccounts: ["4452", "4452", "4453"] });
    expect(built.totals.amount_ttc).toBe(400);
    expect(built.lines.reduce((s, l) => s + l.debit - l.credit, 0)).toBeCloseTo(0, 5);
  });

  test("the bill's VAT is the sum of its lines', and one that contradicts them is refused", () => {
    const lines = [{ vat_amount: 57750 }, { vat_amount: "19250.00" }, { vat_amount: null }];
    expect(si.billVat(lines, null, 0)).toBe(77000);
    expect(si.billVat(lines, 77000, 0)).toBe(77000);
    expect(() => si.billVat(lines, 80000, 0)).toThrow(expect.objectContaining({ code: "VAT_TOTAL_MISMATCH", message: expect.stringContaining("77000") }));
    expect(si.billVat([{ unit_price: 1000 }], 192.5, 0)).toBe(193);
    expect(si.billVat([{ unit_price: 1000 }], 192.5, 2)).toBe(192.5);
    expect(si.billVat([{ unit_price: 1000 }], null, 0)).toBe(0);
    // Two lines typed in cents: a caller that adds the cents up says the same thing.
    expect(si.billVat([{ vat_amount: 0.5 }, { vat_amount: 0.5 }], 1, 0)).toBe(2);
  });
  test("never falls back to the general supplier account (E2E-77)", () => {
    expect(() => si.buildPostingLines({ lines: [{ expense_account: "601", qty: 1, unit_price: 1000 }], decimals: 0 })).toThrow(/own account is required/);
  });
  test("rejects line without expense account", () => {
    expect(() => post({ lines: [{ qty: 1, unit_price: 100 }] })).toThrow(expect.objectContaining({ code: "NO_EXPENSE_ACCOUNT" }));
  });
});

describe("supplier invoice AP payment (10720)", () => {
  test("a supplier is paid the total less the tax withheld from them", () => {
    // What the posting credits them, so their account closes when it is paid.
    expect(si.netPayable({ amount_ttc: "119250.00", wht_total: "5500.00" })).toBe(113750);
    expect(si.netPayable({ amount_ttc: "119250.00", wht_total: null })).toBe(119250);
  });
  // buildPaymentLines is gone (15530): an invoice is paid by a payment
  // request, whose posting is cash_request.rules.directPaymentLines.
  test("payState derives PAID only when payments cover the invoice", () => {
    expect(si.payState(1000, 0)).toBe("POSTED_LOCKED");
    expect(si.payState(1000, 400)).toBe("POSTED_LOCKED");
    expect(si.payState(1000, 1000)).toBe("PAID");
  });
  test("over-payment is refused, not clamped", () => {
    expect(() => si.payState(1000, 1000.01)).toThrow();
  });
});
