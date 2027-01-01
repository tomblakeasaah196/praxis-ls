"use strict";

/**
 * What falls due across every loan, what an overdraft costs, and the accounts
 * loans are booked on (BIL-11), against a REAL ledger.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema); self-skips
 * otherwise, like every suite in this directory.
 */
const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("loans: due soon, overdrafts and accounts (real Postgres)", () => {
  const t = loanCase();
  const { isolated, running, refused, one } = t;
  beforeAll(async () => {
    await t.setUp();
    jest.spyOn(require("../../src/modules/notification/notification.service"), "notifyMany").mockImplementation(async (c, ids) => ids.length);
  }, 60000);
  afterAll(() => t.tearDown());

  const get = (id) => t.loans.get(t.c, id);
  const agenda = (days) => t.loans.agenda(t.c, { days });
  const lines = [{ due_on: "2026-02-28", principal: 1000000, interest: 30000 }, { due_on: "2026-03-31", principal: 1000000, interest: 20000 }, { due_on: "2026-04-30", principal: 1000000, interest: 10000 }];
  const bank = { principal: 3000000, lines, due_on: "2026-04-30", bank_debits: true };
  const director = { facility: "PRIVATE_LOAN", party: { kind: "DIRECTOR", name: "A director" }, principal: 2500000, rate_period: "MONTH", interest_rate: 2, plan: "FREE", due_on: null };
  const mine = (a, id) => a.rows.filter((r) => r.debt_engagement_id === id).map((r) => [r.kind, r.no, r.due_on, r.amount, r.late, r.status]);

  test("every payment and fee of the coming days, the late ones first, and what they come to", isolated(async () => {
    const before = await agenda(30);
    const { debt_engagement_id: id, doc_number: number } = await running({
      ...bank, fees: [{ kind: "INSURANCE", basis: "AMOUNT", amount: 25000, taken: "APART", every: "MONTH", first_due_on: "2026-03-15" }],
    });
    const { debt_engagement_id: whole } = await running({ ...director, plan: "ONE_PAYMENT", interest_method: "NONE", interest_rate: null, due_on: "2026-04-01" });
    t.today = "2026-03-05";
    const now = await agenda(30);
    expect(mine(now, id)).toEqual([["PAYMENT", 1, "2026-02-28", 1030000, true, "LATE"], ["FEE", null, "2026-03-15", 25000, false, "DUE"], ["PAYMENT", 2, "2026-03-31", 1020000, false, "DUE"]]);
    // Its table is one payment, on its last day.
    expect(mine(now, whole)).toEqual([["PAYMENT", 1, "2026-04-01", 2500000, false, "DUE"]]);
    expect([now.to_pay - before.to_pay, now.late - before.late, now.to_receive - before.to_receive]).toEqual([4575000, 1030000, 0]);
    expect(now.rows.map((r) => r.due_on)).toEqual(now.rows.map((r) => r.due_on).sort());
    expect(now.rows.find((r) => r.debt_engagement_id === id)).toMatchObject({ doc_number: number, direction: "BORROWED", currency: "XAF", in_francs: 1030000 });
    // Further ahead, the next ones too: a payment and a fee of April, and no more.
    expect(mine(await agenda(60), id)).toHaveLength(5);
    // Asked for, a late payment is still late.
    await t.loans.ask(t.c, { id, data: { line_id: (await get(id)).schedule[0].debt_schedule_line_id, everything: false, amount: null, fees: null, on: null }, actor: t.clerk });
    expect((await agenda(30)).rows.find((r) => r.debt_engagement_id === id)).toMatchObject({ late: true, status: "ASKED", cash_request_id: expect.any(String), request_number: null });
  }));

  test("an account that will not hold what its loans take is named, with what is missing", isolated(async () => {
    const small = await t.account("BANK", "Small", "XAF", 0);
    await running({ ...bank }, { treasury_account_id: small.treasury_account_id });
    t.today = "2026-03-05";
    const balance = jest.spyOn(require("../../src/modules/finance/debt/debt.repo"), "balanceOf").mockResolvedValue(2000000);
    try {
      expect((await agenda(30)).short.filter((s) => s.account === small.label)).toEqual([{ account: small.label, short: 50000, needed: 2050000, currency: "XAF" }]);
      expect((await agenda(1)).short.filter((s) => s.account === small.label)).toEqual([]);
    } finally {
      balance.mockRestore();
    }
  }));

  test("an overdraft: the days below zero, how deep, and the interest they bear", isolated(async () => {
    const current = await t.account("BANK", "Current", "XAF", 1000000);
    const { debt_engagement_id: id } = await t.approved((await t.record({
      facility: "OVERDRAFT", principal: 1200000, interest_rate: 12, day_basis: "360", plan: "FREE", due_on: "2026-12-31", treasury_account_id: current.treasury_account_id,
    })).debt_engagement_id);
    // 2,500,000 leaves it on 10 February: 1,500,000 below zero from that day.
    const lender = await running(director);
    const asked = await t.loans.ask(t.c, { id: lender.debt_engagement_id, data: { line_id: null, everything: false, amount: 2500000, fees: null, on: null }, actor: t.clerk });
    const request = asked.requests[0].cash_request_id;
    await refused(() => t.payRequest(request, { on: "2026-02-10", from: current }), { code: "INSUFFICIENT_FUNDS" });
    // Agreed for more, it may be used; the day before it starts it could not.
    await t.c.query("UPDATE debt_engagement SET principal = 1500000 WHERE debt_engagement_id = $1", [id]);
    await refused(() => t.payRequest(request, { on: "2026-01-30", from: current }), { code: "INSUFFICIENT_FUNDS" });
    await t.payRequest(request, { on: "2026-02-10", from: current });
    await t.c.query("UPDATE debt_engagement SET principal = 1200000 WHERE debt_engagement_id = $1", [id]);
    t.today = "2026-03-05";
    const { overdraft } = await get(id);
    expect(overdraft).toMatchObject({ balance: -1500000, over: 300000 });
    expect(overdraft.months).toEqual([
      { from: "2026-03-01", to: "2026-03-05", days: 5, deepest: 1500000, interest: 2500 },
      { from: "2026-02-01", to: "2026-02-28", days: 19, deepest: 1500000, interest: 9500 },
      { from: "2026-01-31", to: "2026-01-31", days: 0, deepest: 0, interest: 0 },
    ]);
  }));

  test("the accounts loans are booked on are chosen, checked, and serve the next lender", isolated(async () => {
    const actor = t.boss;
    const list = () => t.loans.accountsUsed(t.c);
    expect((await list()).every((a) => a.code && a.problem === null)).toBe(true);
    const usual = Object.fromEntries((await list()).map((a) => [a.role, a.code]));

    await refused(() => t.loans.chooseAccounts(t.c, { data: { loan: "99999" }, actor }), { code: "VALIDATION_ERROR" });
    await refused(() => t.loans.chooseAccounts(t.c, { data: { loan: "601" }, actor }), { code: "VALIDATION_ERROR" });
    await refused(() => t.loans.chooseAccounts(t.c, { data: { loan_interest: "77" }, actor }), { code: "VALIDATION_ERROR" });

    await t.loans.chooseAccounts(t.c, { data: { loan: "168" }, actor });
    expect(Object.fromEntries((await list()).map((a) => [a.role, a.code]))).toEqual({ ...usual, loan: "168" });
    // The other accounts of the same setting are left as they were.
    expect((await one("SELECT value FROM setting WHERE section = 'finance' AND key = 'accounts'")).value).toMatchObject({ loan: "168", treasury: expect.any(String) });
    const loan = await running({ party: { kind: "BANK", name: `Another Bank ${t.tag}` } });
    expect(loan.coa_code).toMatch(/^168\d{4}$/);
  }));

  test("the dashboard's figure is the list's own total", isolated(async () => {
    await running(bank);
    t.today = "2026-03-05";
    const { valuesFor } = require("../../src/modules/dashboard/kpi_catalog");
    const { values } = require("../../src/modules/dashboard/kpi_catalog/money");
    expect(typeof valuesFor).toBe("function");
    const guards = require("../../src/modules/dashboard/kpi_catalog/guards");
    expect((await values(t.c, guards)).loans_due).toBe((await agenda(30)).to_pay);
  }));
});
