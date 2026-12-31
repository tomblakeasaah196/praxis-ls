"use strict";

/**
 * How a loan is repaid (BIL-11, BIL-09), against a REAL ledger: a whole life,
 * borrowed and lent, from its approval to zero; a payment asked for two days
 * before it is due; the bank that takes it by itself; paying early, more than
 * was due, or everything at once; a fee paid apart; a debt that ends without
 * money.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema); self-skips
 * otherwise, like every suite in this directory.
 */
const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("loans: repayments (real Postgres)", () => {
  const t = loanCase();
  const { isolated, legs, holds, running, refused, one } = t;
  let daily;
  beforeAll(async () => {
    await t.setUp();
    daily = require("../../src/modules/finance/debt/debt.daily");
    jest.spyOn(require("../../src/modules/notification/notification.service"), "notifyMany").mockImplementation(async (c, ids) => ids.length);
  }, 60000);
  afterAll(() => t.tearDown());

  /** The job, on a day. */
  const on = async (day) => { t.today = day; return daily.run(t.c); };
  const get = (id) => t.loans.get(t.c, id);
  const ask = async (id, data) => (await t.loans.ask(t.c, { id, data: { line_id: null, everything: false, amount: null, fees: null, on: null, ...data }, actor: t.clerk })).requests[0];
  const pay = async (request, day, from) => { t.today = day > t.today ? day : t.today; return t.payRequest(request.cash_request_id, { on: day, from }); };
  const parts = (loan) => loan.repayments.map((r) => [r.paid_on, Number(r.principal_part), Number(r.interest_part), Number(r.fee_part)]);
  const interest = (loan) => loan.charges.filter((c) => c.owed).map((c) => [c.charged_on, Number(c.amount)]);
  const table = (loan) => loan.schedule.map((l) => [l.due_on, l.principal, l.interest, l.status]);
  const director = { facility: "PRIVATE_LOAN", party: { kind: "DIRECTOR", name: "A director" }, principal: 2000000, rate_period: "MONTH", interest_rate: 2, plan: "FREE", due_on: null };
  const penalised = (id, amount, day) => t.agreed("addPenalty", id, { kind: "PENALTY", amount, charged_on: day, note: null });
  const cost = async () => (await one("SELECT value->>'loan_interest' AS code FROM setting WHERE section = 'finance' AND key = 'accounts'"))?.code || "671";

  test("a whole life, borrowed: three months of interest, a part, the last one, and the lender's account at zero", isolated(async () => {
    const loan = await running(director);
    const id = loan.debt_engagement_id;
    await on("2026-04-30");
    expect((await get(id)).owed).toEqual({ principal: 2000000, interest: 120000, total: 2120000 });

    // The interest owed first, then the principal.
    const first = await ask(id, { amount: 820000 });
    const paid = await pay(first, "2026-05-05");
    expect(await legs(paid.entry_id)).toEqual([[loan.coa_code, 700000, 700000], [loan.coa_code, 120000, 120000], [t.bank.coa_code, -820000, -820000]]);
    expect(await holds(loan.coa_code)).toEqual([-1300000, -1300000]);

    // The next month bears its rate on what is left.
    await on("2026-05-31");
    expect(await get(id)).toMatchObject({ status: "ACTIVE", owed: { principal: 1300000, interest: 26000, total: 1326000 } });
    expect(await on("2026-05-31")).toMatchObject({ booked: 0, asked: 0 });

    const last = await ask(id, { everything: true });
    expect(Number(last.amount)).toBe(1326000);
    await pay(last, "2026-06-02");
    const done = await get(id);
    expect(done).toMatchObject({ status: "SETTLED", owed: { principal: 0, interest: 0, total: 0 } });
    expect(parts(done)).toEqual([["2026-05-05", 700000, 120000, 0], ["2026-06-02", 1300000, 26000, 0]]);
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
    // Closed, it bears nothing more and asks for nothing.
    expect(await on("2026-09-30")).toMatchObject({ booked: 0, asked: 0, failed: [] });
    await refused(() => ask(id, { amount: 1000 }), { code: "NOT_ACTIVE" });
  }));

  test("a whole life, lent: the borrower's money is recorded by one, approved by another, and closes his account", isolated(async () => {
    const { debt_engagement_id: id } = await t.approved((await t.record({ ...director, direction: "LENT", party: { kind: "OTHER", name: "A borrower" } })).debt_engagement_id);
    const [request] = (await t.requests.stateForSource(t.c, { sourceKind: "LOAN_ADVANCE", sourceId: id })).requests;
    await t.payRequest(request.cash_request_id, { on: "2026-02-10" });
    await on("2026-05-10");
    const { coa_code: borrower } = await get(id);
    expect(await holds(borrower)).toEqual([2120000, 2120000]);

    const back = async (amount, paid_on, who = t.clerk) => {
      const loan = await t.loans.recordRepaid(t.c, { id, actor: who, data: { amount, paid_on, treasury_account_id: t.bank.treasury_account_id, counterpart_account: null, note: null } });
      return loan.repayments.find((r) => r.status === "PENDING").debt_repayment_id;
    };
    const first = await back(420000, "2026-05-10");
    // Nothing moves before a second person's yes, and it is spoken for.
    expect(await get(id)).toMatchObject({ owed: { total: 2120000 } });
    expect(await one("SELECT decision_label, module_key, requested_by FROM approval_task WHERE entity_ref = $1 AND status = 'PENDING'", [`debt_repayment:${first}`])).toEqual({ decision_label: "Loan repayment received", module_key: "MOD-53", requested_by: t.clerk.user_id });
    await refused(() => t.loans.approveRepaid(t.c, { id, repaymentId: first, actor: t.clerk }), { code: "SELF_APPROVAL" });
    await refused(() => back(1800000, "2026-05-10"), { code: "OVER_PRINCIPAL" });
    const after = await t.loans.approveRepaid(t.c, { id, repaymentId: first, actor: t.boss });
    expect(parts(after)).toEqual([["2026-05-10", 300000, 120000, 0]]);
    expect(await legs(after.repayments[0].entry_id)).toEqual([[t.bank.coa_code, 420000, 420000], [borrower, -420000, -420000]]);

    const refusedOne = await back(100000, "2026-05-10");
    const kept = await t.loans.rejectRepaid(t.c, { id, repaymentId: refusedOne, note: "Not on our statement", actor: t.boss });
    expect(kept.repayments.map((r) => r.status).sort()).toEqual(["POSTED", "REJECTED"]);
    const mine = await back(100000, "2026-05-10");
    await refused(() => t.loans.withdrawRepaid(t.c, { id, repaymentId: mine, actor: t.boss }), { code: "NOT_YOURS" });
    await t.loans.withdrawRepaid(t.c, { id, repaymentId: mine, actor: t.clerk });
    expect(await one("SELECT COUNT(*)::int AS n FROM approval_task WHERE entity_ref LIKE 'debt_repayment:%' AND status = 'PENDING'")).toEqual({ n: 0 });

    await on("2026-06-10");
    t.today = "2026-06-12";
    const last = await t.loans.approveRepaid(t.c, { id, repaymentId: await back(1734000, "2026-06-12"), actor: t.boss });
    expect(last).toMatchObject({ status: "SETTLED", owed: { total: 0 } });
    expect(await holds(borrower)).toEqual([0, 0]);
  }));

  const lines = [{ due_on: "2026-02-28", principal: 1000000, interest: 30000 }, { due_on: "2026-03-31", principal: 1000000, interest: 20000 }, { due_on: "2026-04-30", principal: 1000000, interest: 10000 }];
  const bank = { principal: 3000000, lines, due_on: "2026-04-30", bank_debits: true };

  test("two days before, its request is raised by itself, once; the bank takes it, a person says so", isolated(async () => {
    const loan = await running(bank);
    const id = loan.debt_engagement_id;
    // 28 February 2026 is a Saturday: two days before is Thursday the 26th.
    expect(await on("2026-02-25")).toMatchObject({ asked: 0 });
    expect(await on("2026-02-26")).toMatchObject({ asked: 1, failed: [] });
    expect(await on("2026-02-26")).toMatchObject({ asked: 0 });
    const asked = await get(id);
    expect(asked.schedule[0]).toMatchObject({ status: "ASKED", left: 1030000, request_status: "SUBMITTED" });
    const [request] = asked.requests;
    expect(Number(request.amount)).toBe(1030000);
    expect(await one("SELECT requested_by, overhead_justification AS why FROM cash_request WHERE cash_request_id = $1", [request.cash_request_id])).toEqual({ requested_by: t.clerk.user_id, why: expect.stringContaining("instalment of 28/02/2026") });
    await refused(() => ask(id, { line_id: asked.schedule[0].debt_schedule_line_id }), { code: "ALREADY_ASKED" });

    t.today = "2026-03-02";
    const took = (data = {}) => t.loans.bankTook(t.c, { id, requestId: request.cash_request_id, actor: t.boss, data: { paid_on: "2026-02-28", treasury_account_id: t.bank.treasury_account_id, amount: null, ...data } });
    await refused(() => took(), { code: "NOT_APPROVED" });
    await t.approveRequest(request.cash_request_id);
    await refused(() => took({ amount: 1040000 }), { code: "OVER_APPROVED" });
    const { loan: now, payment } = await took();
    expect(payment.cash_request_payment_id).toBeTruthy();
    expect(now.schedule[0]).toMatchObject({ status: "PAID", paid_on: "2026-02-28", left: 0 });
    expect(now.owed).toEqual({ principal: 2000000, interest: 0, total: 2000000 });
    expect(await holds(loan.coa_code)).toEqual([-2000000, -2000000]);
    // The next one is due on a Tuesday: its Sunday goes back to Friday.
    expect(await on("2026-03-26")).toMatchObject({ asked: 0 });
    expect(await on("2026-03-27")).toMatchObject({ asked: 1 });
  }));

  test("a request refused is asked again by a person, never by itself", isolated(async () => {
    const { debt_engagement_id: id } = await running(bank);
    await on("2026-02-26");
    const [request] = (await get(id)).requests;
    await t.requests.transition(t.c, { id: request.cash_request_id, to: "REJECTED", reason: "Wrong account", actor: t.boss });
    expect(await on("2026-02-27")).toMatchObject({ asked: 0 });
    const loan = await get(id);
    expect(loan.schedule[0].status).toBe("DUE");
    const again = await ask(id, { line_id: loan.schedule[0].debt_schedule_line_id });
    expect(again.cash_request_id).not.toBe(request.cash_request_id);
    expect((await get(id)).schedule[0]).toMatchObject({ status: "ASKED", cash_request_id: again.cash_request_id });
  }));

  test("an account the bank left below zero does not stop the fact from being recorded", isolated(async () => {
    const { debt_engagement_id: id } = await running(bank);
    const small = await t.account("BANK", "Small", "XAF", 5000);
    await on("2026-02-26");
    const [request] = (await get(id)).requests;
    await t.approveRequest(request.cash_request_id);
    t.today = "2026-02-28";
    const { loan: now } = await t.loans.bankTook(t.c, { id, requestId: request.cash_request_id, actor: t.boss, data: { paid_on: "2026-02-28", treasury_account_id: small.treasury_account_id, amount: null } });
    expect(now.schedule[0].status).toBe("PAID");
    expect(await holds(small.coa_code)).toEqual([-1030000, -1030000]);
  }));

  test("everything repaid before its time: the days run so far, the fee agreed, and zero", isolated(async () => {
    const loan = await running({ ...bank, early_fee_percent: 1 });
    const id = loan.debt_engagement_id;
    await on("2026-02-26");
    await pay((await get(id)).requests[0], "2026-02-28");
    t.today = "2026-03-10";
    // Ten days of the 31 to the next one, and one percent of the principal that was not due.
    const p = await t.loans.proposal(t.c, { id, everything: true });
    expect(p).toMatchObject({ principal: 2000000, interest: Math.round((20000 * 10) / 31), fees: 20000, on: "2026-03-10" });
    const request = await ask(id, { everything: true });
    const paid = await pay(request, "2026-03-10");
    expect((await legs(paid.entry_id)).map((l) => l[1])).toEqual([2000000, 6452, 20000, -2026452]);
    const done = await get(id);
    expect(done.status).toBe("SETTLED");
    expect(table(done)).toEqual([["2026-02-28", 1000000, 30000, "PAID"], ["2026-03-10", 2000000, 6452, "PAID"]]);
    expect(interest(done)).toEqual([["2026-02-28", 30000], ["2026-03-10", 6452]]);
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
    expect(done.charges.find((c) => c.kind === "FEE")).toMatchObject({ amount: "20000.00", owed: false });
  }));

  test("more than was due lowers the payments to come, their dates kept", isolated(async () => {
    const loan = await running(bank);
    const id = loan.debt_engagement_id;
    await on("2026-02-26");
    await pay((await get(id)).requests[0], "2026-02-28");
    t.today = "2026-03-10";
    await pay(await ask(id, { amount: 1006452 }), "2026-03-10");
    const now = await get(id);
    expect(now).toMatchObject({ status: "ACTIVE", schedule_source: "OURS", owed: { principal: 1000000, interest: 0 } });
    // Half the principal gone: half of the 21 days left of March, and half of April.
    expect(table(now)).toEqual([
      ["2026-02-28", 1000000, 30000, "PAID"], ["2026-03-10", 1000000, 6452, "PAID"], ["2026-03-31", 500000, 6774, "DUE"], ["2026-04-30", 500000, 5000, "DUE"],
    ]);
    // It runs on to zero by its new table.
    await on("2026-03-31");
    await pay((await get(id)).requests[0], "2026-03-31");
    await on("2026-04-30");
    await pay((await get(id)).requests[0], "2026-04-30");
    expect(await get(id)).toMatchObject({ status: "SETTLED", owed: { total: 0 } });
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
  }));

  test("an instalment paid before its day still carries its own interest, and nothing twice", isolated(async () => {
    const loan = await running(bank);
    const id = loan.debt_engagement_id;
    t.today = "2026-02-20";
    await pay(await ask(id, { line_id: (await get(id)).schedule[0].debt_schedule_line_id }), "2026-02-20");
    expect(parts(await get(id))).toEqual([["2026-02-20", 1000000, 30000, 0]]);
    await on("2026-02-28");
    const now = await get(id);
    expect(now.owed).toEqual({ principal: 2000000, interest: 0, total: 2000000 });
    expect(now.schedule.map((l) => l.status)).toEqual(["PAID", "DUE", "DUE"]);
    expect(await holds(loan.coa_code)).toEqual([-2000000, -2000000]);
  }));

  test("an instalment paid in two parts shows what is left, and a request says no to more than is owed", isolated(async () => {
    const { debt_engagement_id: id } = await running(bank);
    await on("2026-02-28");
    const [request] = (await get(id)).requests;
    await t.approveRequest(request.cash_request_id);
    const part = (amount) => t.requests.disburse(t.c, { id: request.cash_request_id, amount, entryDate: "2026-02-28", treasuryAccountId: t.bank.treasury_account_id, actor: t.payer });
    await part(400000);
    expect((await get(id)).schedule[0]).toMatchObject({ status: "ASKED", paid: 400000, left: 630000 });
    await refused(() => ask(id, { amount: 2700000 }), { code: "OVER_PRINCIPAL" });
    await part(630000);
    const now = await get(id);
    expect(now.schedule[0]).toMatchObject({ status: "PAID", left: 0 });
    expect(parts(now).sort((a, b) => a[1] - b[1])).toEqual([["2026-02-28", 370000, 30000, 0], ["2026-02-28", 630000, 0, 0]]);
  }));

  test("recorded late, a repayment puts the interest charged since right", isolated(async () => {
    const loan = await running(director);
    const id = loan.debt_engagement_id;
    await on("2026-04-30");
    await pay(await ask(id, { amount: 1040000 }), "2026-02-28");
    // March and April bore 40,000 on 2,000,000; it was 1,000,000 from the last day of February.
    const now = await get(id);
    expect(parts(now)).toEqual([["2026-02-28", 1000000, 40000, 0]]);
    expect(now.owed).toEqual({ principal: 1000000, interest: 40000, total: 1040000 });
    expect(interest(now).at(-1)).toEqual(["2026-04-30", -40000]);
    expect(await holds(loan.coa_code)).toEqual([-1040000, -1040000]);
  }));

  test("a loan with a last day and no table is asked for in full, once", isolated(async () => {
    const { debt_engagement_id: id } = await running({ ...director, due_on: "2026-04-30" });
    expect(await on("2026-04-28")).toMatchObject({ asked: 1, failed: [] });
    expect(await on("2026-04-29")).toMatchObject({ asked: 0 });
    const loan = await get(id);
    expect(Number(loan.requests[0].amount)).toBe(2120000);
    expect(loan.reminders_sent.every((r) => !r.reminder_key.startsWith("ASKED"))).toBe(true);
    await pay(loan.requests[0], "2026-04-30");
    expect((await get(id)).status).toBe("SETTLED");
  }));

  test("a loan in dollars closes its account at zero in dollars and in francs, whatever the rates", isolated(async () => {
    await t.c.query("DELETE FROM fx_rate_daily WHERE 'USD' IN (base_code, quote_code)");
    const rate = (day, r) => t.c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', $2, $1, 'manual')", [day, r]);
    await rate("2026-01-31", 600);
    await rate("2026-02-28", 620);
    await rate("2026-03-31", 610);
    const loan = await running({ ...director, principal: 10000, currency: "USD" }, { treasury_account_id: t.bank.treasury_account_id });
    const id = loan.debt_engagement_id;
    await on("2026-02-28");
    await pay(await ask(id, { amount: 5200 }), "2026-02-28");
    await on("2026-03-31");
    await pay(await ask(id, { everything: true }), "2026-03-31");
    expect(await get(id)).toMatchObject({ status: "SETTLED", owed: { total: 0 } });
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
  }));

  test("a loan we granted in dollars and paid back in euros: the euros really received enter the account, its own ends at zero", isolated(async () => {
    await t.c.query("DELETE FROM fx_rate_daily WHERE 'USD' IN (base_code, quote_code)");
    await t.c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', 600, '2026-01-31', 'manual')");
    const { debt_engagement_id: id } = await t.approved((await t.record({ ...director, interest_method: "NONE", interest_rate: 0, principal: 10000, currency: "USD", direction: "LENT", party: { kind: "OTHER", name: "A borrower" } })).debt_engagement_id);
    const [request] = (await t.requests.stateForSource(t.c, { sourceKind: "LOAN_ADVANCE", sourceId: id })).requests;
    await t.payRequest(request.cash_request_id, { on: "2026-02-10" });
    t.today = "2026-05-10";
    const { coa_code: borrower } = await get(id);
    expect(await holds(borrower)).toEqual([10000, 6000000]);
    const { repayments } = await t.loans.recordRepaid(t.c, { id, actor: t.clerk, data: { amount: 10000, paid_on: "2026-05-10", treasury_account_id: t.euros.treasury_account_id, account_amount: 9200, counterpart_account: null, note: null } });
    const done = await t.loans.approveRepaid(t.c, { id, repaymentId: repayments[0].debt_repayment_id, actor: t.boss });
    expect(done).toMatchObject({ status: "SETTLED", owed: { total: 0 } });
    expect(await holds(borrower)).toEqual([0, 0]);
    expect(await holds(t.euros.coa_code)).toEqual([9200, Math.round(9200 * 655.957)]);
    await t.checkLedger();
  }));

  test("a commission paid apart comes round by itself: its own request, a cost, shared by the files", isolated(async () => {
    const guarantee = await t.approved((await t.record({
      facility: "GUARANTEE", guarantee_kind: "CUSTOMS", beneficiary: "Customs", interest_method: "NONE", principal: 10000000, plan: "FREE",
      fees: [{ kind: "GUARANTEE", basis: "LIMIT", percent: 0.5, taken: "APART", every: "QUARTER", first_due_on: null }],
    })).debt_engagement_id);
    const id = guarantee.debt_engagement_id;
    expect(guarantee.fees_due).toEqual([expect.objectContaining({ due_on: "2026-04-30", amount: 50000, status: "DUE" })]);
    expect(await on("2026-04-28")).toMatchObject({ asked: 1, failed: [] });
    expect(await on("2026-04-28")).toMatchObject({ asked: 0 });
    const [request] = (await get(id)).requests;
    const paid = await pay(request, "2026-04-30");
    expect((await legs(paid.entry_id)).map((l) => l[1])).toEqual([50000, -50000]);
    const now = await get(id);
    expect(now.fees_due.map((f) => [f.due_on, f.status])).toEqual([["2026-04-30", "PAID"], ["2026-07-31", "DUE"]]);
    expect(Number(now.cost)).toBe(50000);
  }));

  test("a discounted bill its client paid to the bank ends without money, against the client's account", isolated(async () => {
    const loan = await running({ facility: "DISCOUNT", interest_method: "UPFRONT", day_basis: "360", principal: 3000000, plan: "ONE_PAYMENT", due_on: "2026-05-01" });
    const id = loan.debt_engagement_id;
    t.today = "2026-05-01";
    const settle = (counterpart_account) => t.loans.recordRepaid(t.c, { id, actor: t.clerk, data: { amount: 3000000, paid_on: "2026-05-01", treasury_account_id: null, counterpart_account, note: "Its client paid the bank" } });
    await refused(() => settle(loan.coa_code), { code: "VALIDATION_ERROR" });
    await refused(() => settle(t.bank.coa_code), { code: "VALIDATION_ERROR" });
    const waiting = await settle("4112");
    const done = await t.loans.approveRepaid(t.c, { id, repaymentId: waiting.repayments[0].debt_repayment_id, actor: t.boss });
    expect(done.status).toBe("SETTLED");
    expect(await legs(done.repayments[0].entry_id)).toEqual([[loan.coa_code, 3000000, 3000000], ["4112", -3000000, -3000000]]);
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
  }));

  test("a penalty is owed to the lender like interest, and paid with the next payment", isolated(async () => {
    const loan = await running({ ...bank, penalty_rate: 36 });
    const id = loan.debt_engagement_id;
    await on("2026-03-10");
    const late = await get(id);
    expect(late.penalty).toEqual({ amount: 10300, days: 10, lines: 1 });
    const charged = await penalised(id, 10300, "2026-03-10");
    expect(charged.owed.interest).toBe(40300);
    expect((await legs(charged.charges.at(-1).entry_id)).map((l) => l[0])).toEqual([await cost(), loan.coa_code]);
    await pay(await ask(id, { everything: true }), "2026-03-10");
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
  }));

  describe("a payment that is late is asked for with its penalty (INV-38)", () => {
    /** The bank's loan, its first payment ten days late, and nobody having asked for it. */
    async function late(over = {}) {
      const loan = await running({ ...bank, penalty_rate: 36, ...over });
      t.today = "2026-03-10";
      return { loan, id: loan.debt_engagement_id, line: async (k = 0) => ({ line_id: (await get(loan.debt_engagement_id)).schedule[k].debt_schedule_line_id }) };
    }
    const asked = async (request) => (await t.c.query("SELECT label, budget_amount FROM cash_request_line WHERE cash_request_id = $1 ORDER BY line_no", [request.cash_request_id])).rows.map((r) => [r.label, Number(r.budget_amount)]);
    const penalties = (loan) => loan.charges.filter((c) => c.kind === "PENALTY" && c.entry_id).map((c) => [c.charged_on, Number(c.amount)]);

    test("by the rate agreed: on the request, and in the books the day it is paid", isolated(async () => {
      const { loan, id, line } = await late();
      expect(await t.loans.proposal(t.c, { id, lineId: (await line()).line_id })).toMatchObject({ principal: 1000000, interest: 30000, penalty: 10300, amount: 1040300, total: 1040300 });
      const request = await ask(id, await line());
      expect(Number(request.amount)).toBe(1040300);
      expect(await asked(request)).toEqual([["Principal", 1000000], ["Interest", 30000], ["Penalty", 10300]]);
      expect(penalties(await get(id))).toEqual([]);
      await pay(request, "2026-03-10");
      const paid = await get(id);
      expect(penalties(paid)).toEqual([["2026-03-10", 10300]]);
      expect(parts(paid)).toEqual([["2026-03-10", 1000000, 40300, 0]]);
      // The next payment owes all of itself: the penalty paid none of it.
      expect(paid.schedule.map((l) => [l.status, l.paid])).toEqual([["PAID", 1030000], ["DUE", 0], ["DUE", 0]]);
      expect(await holds(loan.coa_code)).toEqual([-2000000, -2000000]);
    }));

    test("the lender's own figure takes its place, or none", isolated(async () => {
      const { id, line } = await late();
      const request = await ask(id, { ...(await line()), penalty: 12000 });
      expect((await asked(request)).at(-1)).toEqual(["Penalty", 12000]);
      await t.requests.transition(t.c, { id: request.cash_request_id, to: "REJECTED", reason: "The bank gave it up", actor: t.boss });
      expect((await get(id)).charges.filter((c) => c.kind === "PENALTY")).toEqual([]);
      const again = await ask(id, { ...(await line()), penalty: 0 });
      expect(await asked(again)).toEqual([["Principal", 1000000], ["Interest", 30000]]);
    }));

    test("a penalty already recorded goes with the next payment, once, and the rate asks for no other", isolated(async () => {
      const { loan, id, line } = await late();
      await penalised(id, 15000, "2026-03-10");
      const request = await ask(id, await line());
      expect(await asked(request)).toEqual([["Principal", 1000000], ["Interest", 30000], ["Penalty", 15000]]);
      // Asked for already, it is not asked for again with everything else.
      expect(await t.loans.proposal(t.c, { id, everything: true })).toMatchObject({ principal: 2000000, penalty: 0 });
      await pay(request, "2026-03-10");
      expect(penalties(await get(id))).toEqual([["2026-03-10", 15000]]);
      expect(await holds(loan.coa_code)).toEqual([-2000000, -2000000]);
    }));

    test("paid in two parts, the penalty is in the books once", isolated(async () => {
      const { loan, id, line } = await late();
      const request = await ask(id, await line());
      await t.approveRequest(request.cash_request_id);
      const part = (amount) => t.requests.disburse(t.c, { id: request.cash_request_id, amount, entryDate: "2026-03-10", treasuryAccountId: t.bank.treasury_account_id, actor: t.payer });
      await part(500000);
      expect(penalties(await get(id))).toEqual([["2026-03-10", 10300]]);
      await part(540300);
      const now = await get(id);
      expect(penalties(now)).toEqual([["2026-03-10", 10300]]);
      expect(now.schedule.map((l) => [l.status, l.paid])).toEqual([["PAID", 1030000], ["DUE", 0], ["DUE", 0]]);
      expect(now.owed).toEqual({ principal: 2000000, interest: 0, total: 2000000 });
      expect(await holds(loan.coa_code)).toEqual([-2000000, -2000000]);
    }));

    test("two late payments: each has its own, for its own days", isolated(async () => {
      const { id, line } = await late();
      t.today = "2026-04-05";
      // 1,030,000 for 36 days, then 1,020,000 for the 5 since 31 March.
      expect((await asked(await ask(id, await line(0)))).at(-1)).toEqual(["Penalty", 37080]);
      expect((await asked(await ask(id, await line(1)))).at(-1)).toEqual(["Penalty", 5100]);
    }));

    test("everything repaid: every late payment's penalty goes with it, and the account ends at zero", isolated(async () => {
      const { loan, id } = await late();
      const p = await t.loans.proposal(t.c, { id, everything: true });
      expect(p.penalty).toBe(10300);
      await pay(await ask(id, { everything: true }), "2026-03-10");
      expect(await get(id)).toMatchObject({ status: "SETTLED", owed: { total: 0 } });
      expect(await holds(loan.coa_code)).toEqual([0, 0]);
    }));

    test("with no table, everything asked for after the last day is one late payment", isolated(async () => {
      const loan = await running({ facility: "PRIVATE_LOAN", party: { kind: "DIRECTOR", name: "A director" }, principal: 1000000, interest_method: "NONE", interest_rate: null, plan: "FREE", due_on: "2026-03-10", penalty_rate: 36 });
      const id = loan.debt_engagement_id;
      t.today = "2026-03-20";
      // A part of it, typed by hand, carries what the person typed and nothing more.
      expect(await t.loans.proposal(t.c, { id, amount: 400000 })).toMatchObject({ principal: 400000, penalty: 0 });
      expect(await asked(await ask(id, { everything: true }))).toEqual([["Principal", 1000000], ["Penalty", 10000]]);
    }));

    test("asked for by itself some days late, it has its penalty too; in time, or with no penalty agreed, none", isolated(async () => {
      const first = await running({ ...bank, penalty_rate: 36 });
      const none = await running({ ...bank, penalty_rate: null });
      await on("2026-03-03");
      const [request] = (await get(first.debt_engagement_id)).requests;
      expect(await asked(request)).toEqual([["Principal", 1000000], ["Interest", 30000], ["Penalty", 3090]]);
      expect((await asked((await get(none.debt_engagement_id)).requests[0])).map((l) => l[0])).toEqual(["Principal", "Interest"]);
      await on("2026-03-30");
      expect((await asked((await get(first.debt_engagement_id)).requests[0])).map((l) => l[0])).toEqual(["Principal", "Interest"]);
    }));
  });
});
