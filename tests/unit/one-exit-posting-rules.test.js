/**
 * The pure posting rules behind "payment requests are the only exit for money"
 * (Transact restructure §2.2, PR 2). The ledger-level proof is the integration
 * suite tests/integration/one-exit-for-money.test.js; these pin the shapes the
 * services hand to journal_entry, so a change to a rule fails here first.
 */

const cr = require("../../src/modules/costing/cash_request/cash_request.rules");
const regie = require("../../src/modules/costing/regie/regie.rules");
const recon = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.rules");

// Payments in francs, which have no cents (E2E-83).
const directPaymentLines = (input) => cr.directPaymentLines({ decimals: 0, ...input });
const receiptSplit = (input) => recon.receiptSplit({ decimals: 0, ...input });

const sum = (lines, side) => Math.round(lines.reduce((a, l) => a + Number(l[side] || 0), 0) * 100) / 100;

describe("cash_request source kinds", () => {
  test("only known kinds are accepted, case-insensitively", () => {
    expect(cr.assertSourceKind("payroll")).toBe("PAYROLL");
    expect(() => cr.assertSourceKind("WIRE")).toThrow(expect.objectContaining({ code: "BAD_SOURCE_KIND" }));
  });

  test("a manual request follows its category", () => {
    expect(cr.sourceKindForCategory("OVH")).toBe("MANUAL_ADMIN");
    expect(cr.sourceKindForCategory("OPS")).toBe("MANUAL_OPS");
    expect(cr.sourceKindForCategory(undefined)).toBe("MANUAL_OPS");
  });

  test("a manual request is a cash advance by default; a sourced one is not (TRX-31)", () => {
    expect(cr.defaultCashAdvance("MANUAL_OPS")).toBe(true);
    expect(cr.defaultCashAdvance("MANUAL_ADMIN")).toBe(true);
    for (const k of ["SUPPLIER_INVOICE", "PAYROLL", "SALARY_ADVANCE", "LOAN_REPAYMENT", "TAX", "CLIENT_REFUND", "DEPOSIT_REFUND", "ASSET_PURCHASE", "BANK_CHARGE"]) {
      expect(cr.defaultCashAdvance(k)).toBe(false);
    }
  });

  test("the cash-advance flag is fixed once approved", () => {
    expect(() => cr.assertCashAdvanceEditable("VALIDATED")).not.toThrow();
    expect(() => cr.assertCashAdvanceEditable("APPROVED")).toThrow(expect.objectContaining({ code: "CASH_ADVANCE_LOCKED" }));
  });
});

describe("directPaymentLines: money straight to the settled account (§2.2)", () => {
  test("supplier invoice: Dr 4011 / Cr the paying bank's own account", () => {
    const lines = directPaymentLines({
      lines: [{ label: "Invoice F-12", budget_amount: 590000 }],
      accounts: ["4011"], pay: 590000, creditAccount: "521001",
    });
    expect(lines).toEqual([
      expect.objectContaining({ account_code: "4011", debit: 590000, credit: 0 }),
      { account_code: "521001", debit: 0, credit: 590000 },
    ]);
  });

  test("loan repayment: Dr 162 principal and Dr 671 interest / Cr bank", () => {
    const lines = directPaymentLines({
      lines: [{ label: "Principal", budget_amount: 400000 }, { label: "Interest", budget_amount: 25000 }],
      accounts: ["162", "671"], pay: 425000, creditAccount: "521001",
    });
    expect(lines.map((l) => [l.account_code, l.debit, l.credit])).toEqual([
      ["162", 400000, 0], ["671", 25000, 0], ["521001", 0, 425000],
    ]);
  });

  test("a line with VAT splits the deductible VAT to its own account", () => {
    const lines = directPaymentLines({
      lines: [{ label: "Stationery", budget_amount: 100000, vat_percent: 19.25 }],
      accounts: ["6051"], pay: 119250, creditAccount: "571101", vatAccounts: ["4452"],
    });
    expect(lines.map((l) => [l.account_code, l.debit])).toEqual([["6051", 100000], ["4452", 19250], ["571101", 0]]);
    expect(sum(lines, "debit")).toBe(sum(lines, "credit"));
  });

  test("two taxed lines each put their VAT where their own charge says", () => {
    const lines = directPaymentLines({
      lines: [{ label: "Haulage", budget_amount: 100000, vat_percent: 19.25 }, { label: "Stationery", budget_amount: 100000, vat_percent: 19.25 }],
      accounts: ["6131", "6051"], pay: 238500, creditAccount: "521001", vatAccounts: ["4453", "4452"],
    });
    expect(lines.map((l) => [l.account_code, l.debit])).toEqual([["6131", 100000], ["4453", 19250], ["6051", 100000], ["4452", 19250], ["521001", 0]]);
  });

  test("a débours line carries no VAT split and keeps the file tag", () => {
    const dossier = "00000000-0000-4000-8000-000000000001";
    const lines = directPaymentLines({
      lines: [{ label: "Port dues", budget_amount: 50000, vat_percent: 19.25, is_disbursement: true }],
      accounts: ["4731"], pay: 59625, creditAccount: "521001", vatAccounts: ["4452"], dossierId: dossier,
    });
    expect(lines[0]).toEqual(expect.objectContaining({ account_code: "4731", debit: 59625, dossier_id: dossier, is_disbursement: true }));
    expect(lines).toHaveLength(2);
  });

  test("a partial payment is shared pro rata in whole francs and still balances", () => {
    const lines = directPaymentLines({
      lines: [{ budget_amount: 100000 }, { budget_amount: 200000 }, { budget_amount: 33333 }],
      accounts: ["6221", "624", "625"], pay: 100001, creditAccount: "521001",
    });
    expect(sum(lines, "debit")).toBe(100001);
    expect(sum(lines, "credit")).toBe(100001);
    expect(lines.every((l) => Number.isInteger(l.debit) && Number.isInteger(l.credit))).toBe(true);
  });

  test("the instalments of a taxed purchase add up to its price and its VAT, to the franc", () => {
    const got = {};
    let before = 0;
    for (const pay of [333, 335, 525]) {
      const legs = directPaymentLines({ lines: [{ budget_amount: 1000, vat_percent: 19.25 }], accounts: ["6051"], before, pay, creditAccount: "521001", vatAccounts: ["4452"] });
      expect(sum(legs, "debit")).toBe(pay);
      for (const l of legs) got[l.account_code] = (got[l.account_code] || 0) + l.debit;
      before += pay;
    }
    expect([got["6051"], got["4452"]]).toEqual([1000, 193]);
  });

  test("a line without an account is refused, and so is a paying account with no ledger account", () => {
    expect(() => directPaymentLines({ lines: [{ budget_amount: 10 }], accounts: [null], pay: 10, creditAccount: "521001" }))
      .toThrow(expect.objectContaining({ code: "LINE_ACCOUNT_REQUIRED" }));
    expect(() => directPaymentLines({ lines: [{ budget_amount: 10 }], accounts: ["631"], pay: 10, creditAccount: null }))
      .toThrow(expect.objectContaining({ code: "NO_PAYING_ACCOUNT" }));
  });
});

describe("regie retirementLines: justifying, returning and writing off a cash advance", () => {
  const accounts = { regie: "5811", dossier_mandant: "4731", cash: "571", write_off: "658" };

  test("a receipt split across expense accounts credits 581 once", () => {
    const lines = regie.retirementLines({
      kind: "RECEIPT", amount: 150000,
      debitLines: [{ account_code: "6221", amount: 100000 }, { account_code: "4452", amount: 50000 }],
    }, accounts);
    expect(lines.map((l) => [l.account_code, l.debit, l.credit])).toEqual([
      ["6221", 100000, 0], ["4452", 50000, 0], ["5811", 0, 150000],
    ]);
  });

  test("a split that does not add up is refused", () => {
    expect(() => regie.retirementLines({ kind: "RECEIPT", amount: 150000, debitLines: [{ account_code: "6221", amount: 100000 }] }, accounts))
      .toThrow(expect.objectContaining({ code: "SPLIT_MISMATCH" }));
    expect(() => regie.retirementLines({ kind: "RECEIPT", amount: 10, debitLines: [{ amount: 10 }] }, accounts))
      .toThrow(expect.objectContaining({ code: "LINE_ACCOUNT_REQUIRED" }));
  });

  test("unspent cash returned: Dr the chosen cash box / Cr 581", () => {
    const lines = regie.retirementLines({ kind: "CASH_RETURN", amount: 20000, debitAccount: "571101" }, accounts);
    expect(lines.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["571101", 20000, 0], ["5811", 0, 20000]]);
  });

  test("write-off: Dr 658 / Cr 581", () => {
    const lines = regie.retirementLines({ kind: "WRITE_OFF", amount: 5000 }, accounts);
    expect(lines.map((l) => [l.account_code, l.debit, l.credit])).toEqual([["658", 5000, 0], ["5811", 0, 5000]]);
  });
});

describe("regie advanceKpis", () => {
  test("held, overdue and due this week from the open balance", () => {
    const today = "2026-12-17";
    const rows = [
      { amount: 100000, justified_amount: 40000, returned_amount: 0, state: "PARTIALLY_JUSTIFIED", issued_on: "2026-12-15", policy_window_days: 7 },
      { amount: 50000, justified_amount: 0, returned_amount: 0, state: "ISSUED", issued_on: "2026-11-01", policy_window_days: 7 },
      { amount: 30000, justified_amount: 0, returned_amount: 0, state: "AGED_UNJUSTIFIED", issued_on: "2026-12-16", policy_window_days: 30 },
      { amount: 10000, justified_amount: 10000, returned_amount: 0, state: "JUSTIFIED", issued_on: "2026-10-01", policy_window_days: 7 },
      { amount: 70000, justified_amount: 0, returned_amount: 0, state: "ISSUED", issued_on: "2026-12-17", policy_window_days: 30 },
    ];
    expect(regie.advanceKpis(rows, today)).toEqual({
      held: 210000, held_count: 4, overdue: 80000, overdue_count: 2, due_this_week: 60000, due_this_week_count: 1,
    });
  });
});

describe("dossier reconciliation receiptSplit", () => {
  test("shares the retirement over the spent lines, VAT split off non-débours lines", () => {
    const lines = receiptSplit({
      amount: 119250 + 50000,
      lines: [
        { actual_ttc: 119250, budget_ttc: 119250, net: 100000, dictionary_item_id: "a" },
        { actual_ttc: 50000, budget_ttc: 50000, net: 50000, is_disbursement: true, dictionary_item_id: "b" },
        { actual_ttc: 0, budget_ttc: 1000, net: 1000 },
      ],
      accountOf: (l) => (l.is_disbursement ? "4731" : "6221"),
      vatAccountOf: () => "4452", dossierId: "d1",
    });
    expect(lines.map((l) => [l.account_code, l.amount])).toEqual([["6221", 100000], ["4452", 19250], ["4731", 50000]]);
    expect(lines.find((l) => l.account_code === "4452").dossier_id).toBeNull();
  });

  test("each line's VAT goes to the account its own charge names", () => {
    const lines = receiptSplit({
      amount: 238500,
      lines: [
        { actual_ttc: 119250, budget_ttc: 119250, net: 100000, dictionary_item_id: "haulage" },
        { actual_ttc: 119250, budget_ttc: 119250, net: 100000, dictionary_item_id: "stationery" },
      ],
      accountOf: () => "6131",
      vatAccountOf: (l) => (l.dictionary_item_id === "haulage" ? "4453" : "4452"),
    });
    expect(lines.map((l) => [l.account_code, l.amount])).toEqual([["6131", 100000], ["4453", 19250], ["6131", 100000], ["4452", 19250]]);
  });

  test("nothing spent, nothing split", () => {
    expect(receiptSplit({ amount: 0, lines: [{ actual_ttc: 5 }], accountOf: () => "6221" })).toEqual([]);
  });
});
