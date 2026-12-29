"use strict";

/**
 * Outflows (MOD-77, Transact restructure §6.2): which family and sub-family
 * each outflow is reported under, how a direct payment splits across its lines,
 * what Finance's override changes (the label) and does not (the reconciliation
 * to the cash-flow statement). Pure; the real ledger is in
 * tests/integration/outflows.test.js.
 */

const rules = require("../../src/modules/finance/outflow/outflow.rules");

const fam = (row) => {
  const d = rules.deriveFamily(row);
  return [d.family, d.sub_family];
};

describe("deriveFamily (§6.2)", () => {
  test.each([
    ["a file's débours", { source_kind: "MANUAL_OPS", dossier_id: "d1", is_recoverable: true, account_code: "4731" }, ["OPERATING", "RECOVERABLE"]],
    ["a file's own cost", { source_kind: "MANUAL_OPS", dossier_id: "d1", account_code: "6053" }, ["OPERATING", "OWN_COST"]],
    ["a supplier invoice for a file's PO", { source_kind: "SUPPLIER_INVOICE", dossier_id: "d1", account_code: "4011" }, ["OPERATING", "OWN_COST"]],
    ["a supplier invoice for the office", { source_kind: "SUPPLIER_INVOICE", account_code: "4011" }, ["ADMINISTRATIVE", "OTHER"]],
    ["payroll", { source_kind: "PAYROLL", account_code: "422" }, ["ADMINISTRATIVE", "SALARIES"]],
    ["a salary advance", { source_kind: "SALARY_ADVANCE", account_code: "4211" }, ["ADMINISTRATIVE", "SALARIES"]],
    ["a tax return", { source_kind: "TAX", account_code: "4441" }, ["ADMINISTRATIVE", "TAXES"]],
    ["a bank charge after the fact", { source_kind: "BANK_CHARGE", account_code: "631" }, ["ADMINISTRATIVE", "BANK_CHARGES"]],
    ["office rent typed by hand", { source_kind: "MANUAL_ADMIN", account_code: "6221" }, ["ADMINISTRATIVE", "RENT_UTILITIES"]],
    ["a utility bill", { source_kind: "MANUAL_ADMIN", account_code: "6282" }, ["ADMINISTRATIVE", "RENT_UTILITIES"]],
    ["office supplies", { source_kind: "MANUAL_ADMIN", account_code: "6051" }, ["ADMINISTRATIVE", "OTHER"]],
    ["an old office expense filed under UTILITIES", { source_kind: "MANUAL_ADMIN", origin: "LEGACY_OFFICE_EXPENSE", legacy_category: "UTILITIES", account_code: "6051" }, ["ADMINISTRATIVE", "RENT_UTILITIES"]],
    ["a write-off of an advance raised for a file", { kind: "WRITE_OFF", source_kind: "MANUAL_OPS", dossier_id: "d1", account_code: "658" }, ["ADMINISTRATIVE", "WRITTEN_OFF"]],
    ["an asset purchase", { source_kind: "ASSET_PURCHASE", account_code: "2451" }, ["INVESTING", "VEHICLES"]],
    ["office furniture bought on a manual line", { source_kind: "MANUAL_ADMIN", account_code: "2441" }, ["INVESTING", "EQUIPMENT"]],
    ["a building", { source_kind: "ASSET_PURCHASE", account_code: "231" }, ["INVESTING", "BUILDINGS"]],
    ["software", { source_kind: "ASSET_PURCHASE", account_code: "213" }, ["INVESTING", "OTHER"]],
    ["a loan's principal", { source_kind: "LOAN_REPAYMENT", account_code: "162" }, ["FINANCING", "PRINCIPAL"]],
    ["a loan's interest (§10.8)", { source_kind: "LOAN_REPAYMENT", account_code: "671" }, ["FINANCING", "INTEREST"]],
    ["the interest owed on the lender's own account", { source_kind: "LOAN_REPAYMENT", account_code: "1621", description: "Interest" }, ["FINANCING", "INTEREST"]],
    ["the penalty paid with it", { source_kind: "LOAN_REPAYMENT", account_code: "1621", description: "Penalty" }, ["FINANCING", "INTEREST"]],
    ["the fee paid with an instalment", { source_kind: "LOAN_REPAYMENT", account_code: "6318", description: "Fees" }, ["FINANCING", "INTEREST"]],
    ["a credit note refunded", { source_kind: "CLIENT_REFUND", account_code: "4111" }, ["OPERATING", "CLIENT_REFUND"]],
    ["a client's deposit given back", { source_kind: "DEPOSIT_REFUND", account_code: "4191" }, ["OPERATING", "CLIENT_REFUND"]],
  ])("%s", (_name, row, want) => {
    expect(fam(row)).toEqual(want);
  });

  test("every derived pair is one the shared schema accepts", () => {
    const { outflow } = require("@praxis/shared");
    for (const kind of ["MANUAL_OPS", "MANUAL_ADMIN", "PAYROLL", "TAX", "BANK_CHARGE", "LOAN_REPAYMENT", "ASSET_PURCHASE", "CLIENT_REFUND", "DEPOSIT_REFUND"]) {
      for (const account_code of ["4731", "6221", "2451", "162", "671", "631", "422"]) {
        const d = rules.deriveFamily({ source_kind: kind, account_code });
        expect(outflow.isSubFamilyOf(d.family, d.sub_family)).toBe(true);
      }
    }
  });
});

describe("rowsFromPayments", () => {
  const payment = (amount) => ({
    cash_request_payment_id: "p1", cash_request_id: "r1", amount, paid_on: "2026-12-10",
    entry_id: "e1", source_kind: "MANUAL_OPS", dossier_id: "d1", beneficiary: "Port handling", doc_number: "DEC-1", decimals: 0,
  });
  const lines = [
    { cash_request_line_id: "l1", label: "Port dues", budget_amount: 100000, vat_percent: 19.25, is_disbursement: true, disbursement_vat_transparent: true, account_code: "4731" },
    { cash_request_line_id: "l2", label: "Handling", budget_amount: 50000, vat_percent: 0, account_code: "6053" },
  ];

  test("an instalment splits across the lines as disbursing split it, VAT with its line", () => {
    const rows = rules.rowsFromPayments([payment(169250)], new Map([["r1", lines]]));
    expect(rows.map((r) => [r.line_key, r.amount])).toEqual([["line:l1", 119250], ["line:l2", 50000]]);
    // The supplier's VAT on a débours passes through: shown, never taken off.
    expect(rows[0].passed_through_vat).toBe(19250);
    expect(rows[0].is_recoverable).toBe(true);
    expect(rows[1].passed_through_vat).toBe(0);
  });

  test("a part payment splits pro rata and the parts add up to it", () => {
    const rows = rules.rowsFromPayments([payment(100000)], new Map([["r1", lines]]));
    expect(rows.reduce((a, r) => a + r.amount, 0)).toBe(100000);
    expect(rows.flatMap((r) => [r.amount, r.passed_through_vat]).every(Number.isInteger)).toBe(true);
  });

  test("a second instalment takes what the first left, as disbursing did", () => {
    const loan = [{ cash_request_line_id: "p", label: "Principal", budget_amount: 333333 }, { cash_request_line_id: "i", label: "Interest", budget_amount: 6250 }];
    const parts = [[0, 100001], [100001, 100001], [200002, 139581]];
    const rows = rules.rowsFromPayments(parts.map(([before, amount]) => ({ ...payment(amount), paid_before: before })), new Map([["r1", loan]]));
    const of = (id) => rows.filter((r) => r.line_key === "line:" + id).reduce((n, r) => n + r.amount, 0);
    expect([of("p"), of("i")]).toEqual([333333, 6250]);
  });

  test("a débours whose item does not pass VAT through discloses none", () => {
    const rows = rules.rowsFromPayments([payment(119250)], new Map([["r1", [{ ...lines[0], disbursement_vat_transparent: false }]]]));
    expect(rows[0].passed_through_vat).toBe(0);
  });
});

describe("classify and the override", () => {
  const row = { line_key: "line:l9", source_kind: "MANUAL_ADMIN", account_code: "6051", amount: 1000, date: "2026-12-01" };

  test("an override moves the label, not the derived family", () => {
    const [r] = rules.classify([row], new Map([["line:l9", { family: "OPERATING", sub_family: "OWN_COST", reason: "Spent for a client file" }]]));
    expect([r.family, r.sub_family]).toEqual(["OPERATING", "OWN_COST"]);
    expect([r.derived_family, r.derived_sub_family]).toEqual(["ADMINISTRATIVE", "OTHER"]);
    expect(r.override.reason).toBe("Spent for a client file");
  });

  test("the reconciliation reads the derived family", () => {
    const classified = rules.classify([{ ...row, amount: 500, account_code: "2441" }], new Map([["line:l9", { family: "ADMINISTRATIVE", sub_family: "OTHER", reason: "x" }]]));
    const [op, inv] = rules.reconcile(classified, { operating: 0, investing: 500, financing: 0 }, []);
    expect(op.outflows).toBe(0);
    expect(inv).toMatchObject({ outflows: 500, statement: 500, unexplained: 0 });
  });
});

describe("summarise", () => {
  test("totals by family and sub-family, by month, and the top payees", () => {
    const rows = rules.classify([
      { line_key: "a", source_kind: "PAYROLL", account_code: "422", amount: 800, date: "2026-11-30", payee: "Staff" },
      { line_key: "b", source_kind: "MANUAL_ADMIN", account_code: "6221", amount: 200, date: "2026-12-01", payee: "Landlord" },
      { line_key: "c", source_kind: "LOAN_REPAYMENT", account_code: "671", amount: 50, date: "2026-12-05", payee: "Bank" },
    ]);
    const s = rules.summarise(rows);
    expect(s.total).toBe(1050);
    const admin = s.by_family.find((f) => f.family === "ADMINISTRATIVE");
    expect(admin.total).toBe(1000);
    expect(admin.sub_families.find((x) => x.sub_family === "SALARIES").total).toBe(800);
    expect(s.by_month).toEqual([
      { month: "2026-11", OPERATING: 0, ADMINISTRATIVE: 800, INVESTING: 0, FINANCING: 0 },
      { month: "2026-12", OPERATING: 0, ADMINISTRATIVE: 200, INVESTING: 0, FINANCING: 50 },
    ]);
    expect(s.top_payees[0]).toEqual({ payee: "Staff", amount: 800 });
  });
});

describe("reconcile", () => {
  test("an advance aged into a staff receivable explains the operating gap", () => {
    const rows = rules.classify([{ line_key: "a", source_kind: "PAYROLL", account_code: "422", amount: 800, date: "2026-12-01" }]);
    const [op] = rules.reconcile(rows, { operating: 900 }, [{ section: "operating", reason: "AGED_ADVANCE", amount: 100, entries: 1 }]);
    expect(op).toMatchObject({ outflows: 800, statement: 900, unexplained: 0 });
    expect(op.explained).toHaveLength(1);
  });
});

test("line keys are a request line or a journal leg, nothing else", () => {
  expect(rules.isLineKey(rules.lineKey.requestLine("6b2a1f0e-1111-4c2d-9e3f-0a1b2c3d4e5f"))).toBe(true);
  expect(rules.isLineKey("jl:6b2a1f0e-1111-4c2d-9e3f-0a1b2c3d4e5f")).toBe(true);
  expect(rules.isLineKey("entry:6b2a1f0e-1111-4c2d-9e3f-0a1b2c3d4e5f")).toBe(false);
  expect(rules.isLineKey("line:1; DROP TABLE x")).toBe(false);
});

describe("a treasury transfer's costs (#939)", () => {
  it("reads the bank's fee as a bank charge", () => {
    expect(rules.deriveFamily({ kind: "PAYMENT", source_kind: "TREASURY_TRANSFER", account_code: "631" }))
      .toMatchObject({ family: "ADMINISTRATIVE", sub_family: "BANK_CHARGES", basis: "Bank fee on a transfer" });
  });

  it("reads cash counted short as money written off", () => {
    expect(rules.deriveFamily({ kind: "PAYMENT", source_kind: "TREASURY_TRANSFER", account_code: "658" }))
      .toMatchObject({ family: "ADMINISTRATIVE", sub_family: "WRITTEN_OFF", basis: "Cash short on a transfer" });
  });
});
