"use strict";

/**
 * What Finance pays for a payroll, and who it reaches (PAY-09, PAY-10, PAY-11),
 * and what stops an advance being recovered before it is handed over (PAY-06).
 */
jest.mock("../../src/modules/hr/payroll/payroll.repo");
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(), audit: jest.fn(), resolveActorId: jest.fn(async (_c, id) => id || null) }));

const repo = require("../../src/modules/hr/payroll/payroll.repo");
const { audit } = require("../../src/shared/events/emit");
const list = require("../../src/modules/hr/payroll/payroll.paylist");
const advances = require("../../src/modules/hr/payroll/salary_advance.service");
const cash = require("../../src/modules/costing/cash_request/cash_request.service");
const cashRepo = require("../../src/modules/costing/cash_request/cash_request.repo");
const decisions = require("../../src/services/workflow/decisions");

describe("the Pay List", () => {
  const person = (over = {}) => ({ employee_id: "e", employee_name: "Awa", staff_no: "007", net_pay: "240000.00", payment_method: "BANK_TRANSFER", bank_block: { bank_name: "Bank", account_number: "0001234567" }, ...over });
  beforeEach(() => {
    jest.clearAllMocks();
    repo.findRun.mockResolvedValue({ payroll_run_id: "r", entity_id: "e1", period_code: "2027-01", status: "VALIDATED" });
    repo.listItems.mockResolvedValue([]);
  });

  it("gives each person's account in full, and says who has none", async () => {
    repo.payListRows.mockResolvedValue([
      person(),
      person({ employee_name: "Ben", payment_method: "MOBILE_MONEY", bank_block: { mobile_money_operator: "MTN", mobile_money_number: "677001122" } }),
      person({ employee_name: "Cyr", payment_method: "BANK_TRANSFER", bank_block: null }),
      person({ employee_name: "Dan", payment_method: "CASH", bank_block: {} }),
      person({ employee_name: "Eva", net_pay: "0.00" }),
    ]);
    const out = await list.payList({}, { id: "r" });
    expect(out.rows.map((r) => [r.employee_name, r.bank, r.account, r.missing])).toEqual([
      ["Awa", "Bank", "0001234567", false],
      ["Ben", "MTN", "677001122", false],
      ["Cyr", null, null, true],
      ["Dan", null, null, false],
    ]);
    expect(out.total).toBe(960000);
    // The raw bank block never travels beside the four fields it was read for.
    expect(out.rows.some((r) => "bank_block" in r)).toBe(false);
  });

  it("is an internal paper on the payslip's look: it follows the internal language, not the staff one (LAN-01)", async () => {
    repo.payListRows.mockResolvedValue([person()]);
    const pdf = jest.spyOn(require("../../src/services/pdf.service"), "renderHtml").mockResolvedValue(Buffer.from("%PDF"));
    const db = (rows) => ({ query: async (sql) => ({ rows: /paper_language/.test(sql) ? rows : [] }) });
    const title = async (rows, language) => {
      await list.exportList(db(rows), { id: "r", format: "pdf", language });
      return pdf.mock.calls.pop()[0];
    };
    expect(await title([{ family: "INTERNAL", languages: ["en"] }, { family: "STAFF", languages: ["fr"] }], "fr")).toContain("January 2027");
    expect(await title([{ family: "STAFF", languages: ["fr"] }], "en")).toContain("January 2027");
    expect(await title([], "fr")).toMatch(/janvier 2027/i);
    pdf.mockRestore();
  });

  it("is not there until the figures are final", async () => {
    repo.findRun.mockResolvedValue({ status: "APPROVED" });
    await expect(list.payList({}, { id: "r" })).rejects.toMatchObject({ code: "RUN_NOT_VALIDATED" });
    await expect(list.exportList({}, { id: "r" })).rejects.toMatchObject({ code: "RUN_NOT_VALIDATED" });
    expect(audit).not.toHaveBeenCalled();
  });
});

describe("the payment request's lines", () => {
  const parts = [{ label: "Net pay", amount: 900 }, { label: "Court attachment", amount: 100 }];
  const amounts = (o) => cash.sharedOut(parts, o).map((l) => [l.label, l.budget_amount]);
  it("keeps each beneficiary on its own line", () => {
    expect(amounts({ total: 1000 })).toEqual([["Net pay", 900], ["Court attachment", 100]]);
  });
  it("starts where the last request stopped", () => {
    expect(amounts({ total: 500 })).toEqual([["Net pay", 500]]);
    expect(amounts({ already: 500, total: 500 })).toEqual([["Net pay", 400], ["Court attachment", 100]]);
  });
  it("asks for a source with one line as a whole", () => {
    expect(cash.sharedOut([{ label: "Loan" }], { total: 70 })).toEqual([{ label: "Loan", budget_amount: 70 }]);
  });
});

describe("withdrawing a source's payment requests", () => {
  afterEach(() => jest.restoreAllMocks());
  it("is refused as soon as one of them has paid", async () => {
    jest.spyOn(cashRepo, "requestsForSource").mockResolvedValue([{ cash_request_id: "a", doc_number: "REG-9", status: "PARTIALLY_DISBURSED", disbursed_amount: "5000" }]);
    const cancel = jest.spyOn(decisions, "cancel").mockResolvedValue();
    await expect(cash.withdrawForSource({}, { sourceKind: "PAYROLL", sourceId: "r", reason: "x" }))
      .rejects.toMatchObject({ code: "ALREADY_PAID", message: expect.stringContaining("REG-9") });
    expect(cancel).not.toHaveBeenCalled();
  });
});

describe("an advance is taken back only once it is handed over", () => {
  const plan = (over = {}) => ({
    salary_advance_id: "p", employee_id: "e", kind: "ADVANCE", status: "ACTIVE", amount: "60000", instalment_amount: "30000",
    outstanding: "60000", recovered: "0", paid_out: "0", payment_state: "NOT_PAID", created_at: "2026-12-01", ...over,
  });
  const due = async (rows) => {
    const out = await advances.plansForPeriod({ query: jest.fn(async () => ({ rows })) }, { periodCode: "2027-01" });
    return { due: out.due.map((p) => p.due), waiting: out.waiting.length };
  };
  it("waits while nobody has paid it, asked for or not", async () => {
    expect(await due([plan(), plan({ payment_state: "REQUESTED" })])).toEqual({ due: [], waiting: 2 });
  });
  it("is taken once paid, by its request or outside it", async () => {
    expect(await due([plan({ payment_state: "PAID", paid_out: "60000" }), plan({ payment_state: "PAID_OUTSIDE" })])).toEqual({ due: [30000, 30000], waiting: 0 });
  });
  it("paid in part, recovers no more than that part", async () => {
    expect(await due([plan({ payment_state: "PART_PAID", paid_out: "10000" })])).toEqual({ due: [10000], waiting: 0 });
  });
  it("money already owed waits for nothing", async () => {
    expect(await due([plan({ kind: "DAMAGE", payment_state: "NONE" })])).toEqual({ due: [30000], waiting: 0 });
  });
});
