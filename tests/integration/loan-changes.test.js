"use strict";

/**
 * A penalty added to a loan, and its rate changed (INV-39), on a real database:
 * one person records it, another approves it, and nothing is owed or in the
 * books before that. Everything happens in one transaction, rolled back.
 */

const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(180000);

d("loans: a penalty and a new rate take two people (real Postgres)", () => {
  const t = loanCase();
  const { isolated, holds, running, refused, waiting } = t;
  beforeAll(() => t.setUp());
  afterAll(() => t.tearDown());

  const director = { facility: "PRIVATE_LOAN", party: { kind: "DIRECTOR", name: "A director" }, principal: 2000000, rate_period: "MONTH", interest_rate: 2, plan: "FREE", due_on: null };
  const penalty = (id, over = {}, actor = t.clerk) => t.loans.addPenalty(t.c, { id, actor, data: { kind: "PENALTY", amount: 50000, charged_on: "2026-02-10", note: "Letter of 9 February", ...over } });
  const rate = (id, over = {}, actor = t.clerk) => t.loans.changeRate(t.c, { id, actor, data: { from_on: "2026-02-28", rate: 3, note: "New agreement", ...over } });
  const open = (loan) => loan.changes.filter((x) => x.status === "PENDING");
  const answer = (act, id, change, actor, more = {}) => t.loans[act](t.c, { id, changeId: change.debt_change_id, actor, ...more });

  test("a penalty waits: nothing is owed, nothing is in the books, and it is on the Approvals list", isolated(async () => {
    const loan = await running(director);
    const id = loan.debt_engagement_id;
    const now = await penalty(id);
    expect(now.owed).toEqual({ principal: 2000000, interest: 0, total: 2000000 });
    expect(await holds(loan.coa_code)).toEqual([-2000000, -2000000]);
    const [change] = open(now);
    expect(change).toMatchObject({ kind: "PENALTY", on_day: "2026-02-10", note: "Letter of 9 February", created_by: t.clerk.user_id });
    expect(Number(change.amount)).toBe(50000);
    expect(await waiting(`debt_change:${change.debt_change_id}`)).toMatchObject({ module_key: "MOD-53", requested_by: t.clerk.user_id, open_url: `/treasury/financing/${id}?tab=payments` });
  }));

  test("whoever recorded it cannot approve or refuse it; somebody else can, and then it is owed", isolated(async () => {
    const loan = await running(director);
    const id = loan.debt_engagement_id;
    const [change] = open(await penalty(id));
    await refused(() => answer("approveChange", id, change, t.clerk), { code: "SELF_APPROVAL", status: 403 });
    await refused(() => answer("rejectChange", id, change, t.clerk, { note: "No" }), { code: "SELF_APPROVAL", status: 403 });
    const now = await answer("approveChange", id, change, t.boss);
    expect(now.owed.interest).toBe(50000);
    expect(open(now)).toEqual([]);
    expect(await holds(loan.coa_code)).toEqual([-2050000, -2050000]);
    expect(await waiting(`debt_change:${change.debt_change_id}`)).toBeUndefined();
    await refused(() => answer("approveChange", id, change, t.boss), { code: "BAD_STATE", status: 409 });
  }));

  test("the CEO alone cannot do both either", isolated(async () => {
    const { debt_engagement_id: id } = await running(director);
    const ceo = { ...t.boss, is_ceo: true };
    const [change] = open(await penalty(id, {}, ceo));
    await refused(() => answer("approveChange", id, change, ceo), { code: "SELF_APPROVAL" });
  }));

  test("a new rate holds once it is approved, from its day, and what it changes is put right then", isolated(async () => {
    const { debt_engagement_id: id } = await running(director);
    t.today = "2026-03-31";
    await t.loans.recordInterest(t.c, { id, actor: t.clerk });
    const waits = await rate(id);
    expect([waits.rate_now, waits.owed.interest]).toEqual([2, 80000]);
    await refused(() => rate(id, { rate: 4 }), { code: "ALREADY_WAITING" });
    const now = await answer("approveChange", id, open(waits)[0], t.boss);
    expect([now.rate_now, now.owed.interest]).toEqual([3, 100000]);
    expect(now.rates).toEqual([expect.objectContaining({ from_on: "2026-02-28", note: "New agreement", created_by: t.clerk.user_id })]);
  }));

  test("refused, it says why; taken back, only by whoever recorded it", isolated(async () => {
    const { debt_engagement_id: id } = await running(director);
    const [first] = open(await penalty(id));
    const no = await answer("rejectChange", id, first, t.boss, { note: "The lender gave it up" });
    expect(no.changes).toEqual([expect.objectContaining({ status: "REJECTED", decision_note: "The lender gave it up", decided_by: t.boss.user_id })]);
    const [second] = open(await penalty(id));
    await refused(() => answer("withdrawChange", id, second, t.boss), { code: "NOT_YOURS", status: 403 });
    const back = await answer("withdrawChange", id, second, t.clerk);
    expect(open(back)).toEqual([]);
    expect(await waiting(`debt_change:${second.debt_change_id}`)).toBeUndefined();
    expect(back.owed.interest).toBe(0);
  }));

  test("its month was closed before the answer: it enters the books on the first open day", isolated(async () => {
    const { debt_engagement_id: id } = await running(director);
    t.today = "2026-03-05";
    const [change] = open(await penalty(id));
    await t.c.query("UPDATE accounting_period SET status = 'CLOSED' WHERE entity_id = $1 AND code IN ('2026-01', '2026-02')", [t.ENTITY]);
    const now = await answer("approveChange", id, change, t.boss);
    expect(now.charges.find((c) => c.kind === "PENALTY")).toMatchObject({ charged_on: "2026-02-10", booked_on: "2026-03-01" });
  }));

  test("what cannot be is refused before anybody is asked", isolated(async () => {
    const { debt_engagement_id: id } = await running(director);
    await refused(() => penalty(id, { charged_on: "2026-02-16" }), { code: "VALIDATION_ERROR" });
    await refused(() => rate(id, { from_on: "2026-01-01" }), { code: "VALIDATION_ERROR" });
    const bank = await running({ principal: 3000000, plan: "PRINCIPAL", due_on: "2026-04-30" });
    await refused(() => rate(bank.debt_engagement_id), { code: "FOLLOWS_A_TABLE" });
  }));
});
