"use strict";
/**
 * Costing math (KB §6.7 + §2.2): HT / VAT / TTC and STOP — no margin, no sell
 * price. Legacy costing never had a margin concept (api/costing/save.php has
 * zero margin references; the 54 'margin' hits in view costing-module.php are
 * CSS); margin belongs to the quotation. Débours are
 * pass-through: billed at cost, never taxed.
 */
const {
  computeCosting,
  reconcile,
} = require("../../src/modules/costing/costing/costing.rules");

describe("computeCosting", () => {
  const lines = [
    // last-mile service, VAT 19.25 from its own tax code (joined by the repo)
    {
      qty: 1,
      unit_cost: 1500000,
      is_disbursement: false,
      tax_rate_percent: 19.25,
    },
    // commission service, no tax code → no VAT
    { qty: 1, unit_cost: 500000, is_disbursement: false },
    // customs/port/shipping débours — at cost, never taxed (0640 DB rule)
    { qty: 1, unit_cost: 8000000, is_disbursement: true },
  ];

  it("the footer: before VAT, the suppliers' VAT on what is paid for the client, the planned cost", () => {
    const t = computeCosting(lines, 0);
    expect(t.service_cost).toBe(2000000);
    expect(t.disbursement_total).toBe(8000000);
    expect(t.total_ht).toBe(10000000);
    expect(t.vat_total).toBe(0); // 19.25 % of 1,500,000 is ours to charge: the quotation adds it (16640)
    expect(t.total_ttc).toBe(10000000);
  });

  it("has NO margin or sell fields (§2.2 — margin is a pricing question)", () => {
    const t = computeCosting(lines, 0);
    for (const gone of [
      "margin_percent",
      "margin_amount",
      "sell_ht",
      "service_sell_ht",
    ]) {
      expect(t).not.toHaveProperty(gone);
    }
  });

  it("a supplier's VAT is a cost on what is paid for the client, and only cash on a cost of our own", () => {
    const t = computeCosting([
      { qty: 2, unit_cost: 100000, is_disbursement: false, upstream_vat_amount: 38500 },
      { qty: 1, unit_cost: 50000, is_disbursement: true, upstream_vat_amount: 9625 },
    ], 0);
    expect(t).toMatchObject({ total_ht: 250000, vat_total: 9625, total_ttc: 259625, recoverable_vat: 38500, cash_budget: 298125 });
  });

  it("keeps total_cost for readers that summed the old shape", () => {
    const t = computeCosting(lines, 0);
    expect(t.total_cost).toBe(t.total_ht);
  });
});

describe("reconcile", () => {
  it("computes variance and over-budget flag", () => {
    const r = reconcile(2000000, 2300000);
    expect(r.variance).toBe(-300000);
    expect(r.variance_percent).toBe(-15);
    expect(r.over_budget).toBe(true);
  });
  it("under budget, what is left is above zero", () => {
    expect(reconcile(2000000, 1800000)).toMatchObject({ variance: 200000, variance_percent: 10, over_budget: false });
  });
  it("reads the same as the file's Budget Reconciliation: budget less actual (E2E-107)", () => {
    const { summarise } = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.rules");
    for (const [budget, actual] of [[2000000, 2300000], [2000000, 1800000], [500, 500]]) {
      expect(reconcile(budget, actual).variance).toBe(summarise([{ budget_ttc: budget, actual_ttc: actual }]).totals.variance);
    }
  });
});
