"use strict";

/**
 * A loan we grant whose money leaves in several parts (INV-37), on a real
 * database: it runs from the first part, each part bears its interest from the
 * day it left, and closed short it is a loan of what really went out.
 * Everything happens in one transaction, rolled back.
 */

const loanCase = require("./helpers/loan-case");

const DB = process.env.DATABASE_URL;
const d = DB ? describe : describe.skip;
jest.setTimeout(180000);

d("a loan granted, paid out in parts (real DB)", () => {
  const t = loanCase();
  const { isolated, holds, legs, refused, payRequest } = t;
  beforeAll(() => t.setUp());
  afterAll(() => t.tearDown());

  // Two parts in a hundred each month on 2,000,000, kept until it is paid back.
  const lent = {
    direction: "LENT", facility: "PRIVATE_LOAN", principal: 2000000, party: { kind: "OTHER", name: "Example borrower" },
    interest_method: "SIMPLE", interest_rate: 2, rate_period: "MONTH", day_basis: "MONTH", plan: "FREE", due_on: null, started_on: "2026-01-31",
  };
  const get = (id) => t.loans.get(t.c, id);
  const advance = async (id) => (await t.requests.stateForSource(t.c, { sourceKind: "LOAN_ADVANCE", sourceId: id })).requests[0].cash_request_id;
  const part = (request, amount, entryDate) => t.requests.disburse(t.c, { id: request, amount, entryDate, treasuryAccountId: t.bank.treasury_account_id, actor: t.payer });
  const interest = (loan) => loan.charges.filter((c) => c.kind !== "FEE" && c.owed).map((c) => [c.charged_on, Number(c.amount)]);
  /** Approved, and its payment request approved too: { id, request }. */
  async function granted(over = {}) {
    const { debt_engagement_id: id } = await t.approved((await t.record({ ...lent, ...over })).debt_engagement_id);
    const request = await advance(id);
    await t.approveRequest(request);
    return { id, request };
  }
  const caughtUp = (id) => t.loans.recordInterest(t.c, { id, actor: t.clerk });
  async function paidBack(id, amount, day) {
    const { repayments } = await t.loans.recordRepaid(t.c, { id, actor: t.clerk, data: { amount, paid_on: day, treasury_account_id: t.bank.treasury_account_id, account_amount: null, counterpart_account: null, note: null } });
    return t.loans.approveRepaid(t.c, { id, repaymentId: repayments.find((r) => r.status === "PENDING").debt_repayment_id, actor: t.boss });
  }

  test("the first part starts it: what went out is owed, and bears its interest", isolated(async () => {
    const { id, request } = await granted();
    await part(request, 500000, "2026-01-31");
    const first = await get(id);
    expect(first).toMatchObject({ status: "ACTIVE", received_on: "2026-01-31", owed: { principal: 500000, interest: 0, total: 500000 } });
    expect([Number(first.principal), Number(first.agreed_principal)]).toEqual([500000, 2000000]);
    expect(first.parts).toEqual([{ on: "2026-01-31", principal: 500000 }]);
    t.today = "2026-02-28";
    const later = await caughtUp(id);
    expect(interest(later)).toEqual([["2026-02-28", 10000]]);
    expect(await holds(later.coa_code)).toEqual([510000, 510000]);
  }));

  test("the second part bears interest from its own day, not from the first's", isolated(async () => {
    const { id, request } = await granted();
    await part(request, 500000, "2026-01-31");
    t.today = "2026-02-28";
    await caughtUp(id);
    // Fourteen of the thirty-one days from 28 February to 31 March are left.
    t.today = "2026-03-17";
    await part(request, 1500000, "2026-03-17");
    const whole = await get(id);
    expect(whole).toMatchObject({ owed: { principal: 2000000, interest: 10000 } });
    expect(whole.parts).toEqual([{ on: "2026-01-31", principal: 500000 }, { on: "2026-03-17", principal: 1500000 }]);
    t.today = "2026-04-30";
    const now = await caughtUp(id);
    expect(interest(now)).toEqual([["2026-02-28", 10000], ["2026-03-31", 23548], ["2026-04-30", 40000]]);
    expect(await holds(now.coa_code)).toEqual([2073548, 2073548]);
  }));

  test("a part recorded late: the interest it bore since is put right, once", isolated(async () => {
    const { id, request } = await granted();
    await part(request, 500000, "2026-01-31");
    t.today = "2026-03-31";
    await caughtUp(id);
    await part(request, 1500000, "2026-02-28");
    const now = await caughtUp(id);
    expect(now.owed).toEqual({ principal: 2000000, interest: 50000, total: 2050000 });
    expect(await holds(now.coa_code)).toEqual([2050000, 2050000]);
  }));

  test("closed short, it is a loan of what went out: it bears interest, is paid back and ends", isolated(async () => {
    const { id, request } = await granted();
    await part(request, 500000, "2026-01-31");
    await t.requests.closeBalance(t.c, { id: request, reason: "The rest is not needed", actor: t.boss });
    expect(await get(id)).toMatchObject({ status: "ACTIVE", owed: { principal: 500000 } });
    t.today = "2026-02-28";
    await caughtUp(id);
    const done = await paidBack(id, 510000, "2026-02-28");
    expect(done).toMatchObject({ status: "SETTLED", owed: { total: 0 } });
    expect(await holds(done.coa_code)).toEqual([0, 0]);
  }));

  test("our fee is kept back from each part in proportion, whole once all has left", isolated(async () => {
    const { id, request } = await granted({ principal: 1000000, fees: [{ kind: "ARRANGEMENT", basis: "LOAN", percent: 2, taken: "WITHHELD" }] });
    await part(request, 245000, "2026-01-31");
    const first = await get(id);
    expect([Number(first.principal), first.charges.map((c) => Number(c.amount))]).toEqual([250000, [5000]]);
    await part(request, 735000, "2026-02-10");
    const whole = await get(id);
    expect(Number(whole.principal)).toBe(1000000);
    expect(whole.charges.filter((c) => c.kind === "FEE").map((c) => Number(c.amount))).toEqual([5000, 15000]);
    expect(await holds(whole.coa_code)).toEqual([1000000, 1000000]);
  }));

  test("its table follows what has left, and repays exactly that", isolated(async () => {
    const { id, request } = await granted({ principal: 1200000, plan: "PRINCIPAL", payment_every: "MONTH", due_on: "2026-05-31" });
    await part(request, 400000, "2026-01-31");
    const principals = async () => (await get(id)).schedule.map((l) => l.principal);
    expect(await principals()).toEqual([100000, 100000, 100000, 100000]);
    t.today = "2026-02-28";
    await caughtUp(id);
    await paidBack(id, 108000, "2026-02-28");
    t.today = "2026-03-10";
    await part(request, 800000, "2026-03-10");
    const lines = await principals();
    expect(lines[0]).toBe(100000);
    expect(lines.reduce((a, n) => a + n, 0)).toBe(1200000);
    expect((await get(id)).schedule.map((l) => l.status)).toEqual(["PAID", "DUE", "DUE", "DUE"]);
  }));

  test("all of it paid back while the rest still has to leave: it ends when the rest is given up", isolated(async () => {
    const { id, request } = await granted({ interest_method: "NONE", interest_rate: 0 });
    await part(request, 500000, "2026-01-31");
    t.today = "2026-02-10";
    expect(await paidBack(id, 500000, "2026-02-10")).toMatchObject({ status: "ACTIVE", owed: { total: 0 } });
    await t.requests.closeBalance(t.c, { id: request, reason: "The rest is not needed", actor: t.boss });
    expect(await get(id)).toMatchObject({ status: "SETTLED", closed_on: "2026-02-10", owed: { total: 0 } });
  }));

  test("paid at once, nothing changes: no parts are named", isolated(async () => {
    const { debt_engagement_id: id } = await t.approved((await t.record(lent)).debt_engagement_id);
    await payRequest(await advance(id), { on: "2026-02-10" });
    const loan = await get(id);
    expect(loan).toMatchObject({ status: "ACTIVE", received_on: "2026-02-10", agreed_principal: null, parts: [] });
    expect(Number(loan.principal)).toBe(2000000);
    expect((await legs(loan.drawdown_entry_id)).map((l) => l[1])).toEqual([2000000, -2000000]);
  }));

  test("no more than was agreed can leave", isolated(async () => {
    const { request } = await granted();
    await part(request, 1500000, "2026-01-31");
    await refused(() => part(request, 600000, "2026-02-01"), { status: 422 });
  }));
});
