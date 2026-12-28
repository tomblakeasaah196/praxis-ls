"use strict";

/**
 * What a loan does by itself (BIL-11), against a REAL ledger: its interest
 * enters the books on its day of each month, the files that used its money
 * carry their part, and the people picked are reminded of what is due.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema); self-skips
 * otherwise, like every suite in this directory.
 */
const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("loans: interest, files and reminders (real Postgres)", () => {
  const t = loanCase();
  const { isolated, legs, holds, running, one } = t;
  let daily;
  let sent;
  beforeAll(async () => {
    await t.setUp();
    daily = require("../../src/modules/finance/debt/debt.daily");
    jest.spyOn(require("../../src/modules/notification/notification.service"), "notifyMany").mockImplementation(async (c, ids, alert) => { sent.push({ ids, ...alert }); return ids.length; });
  }, 60000);
  afterAll(() => t.tearDown());
  beforeEach(() => { sent = []; });

  /** The job, on a day. */
  const on = async (day) => { t.today = day; return daily.run(t.c); };
  const get = (loan) => t.loans.get(t.c, loan.debt_engagement_id);
  const interest = async (loan) => (await get(loan)).charges.filter((c) => c.owed).map((c) => [c.kind, c.charged_on, Number(c.amount)]);
  const director = { facility: "PRIVATE_LOAN", party: { kind: "DIRECTOR", name: "A director" }, principal: 2000000, rate_period: "MONTH", interest_rate: 2, plan: "FREE", due_on: null };

  test("a director's loan bears its interest on its day of each month, once, on the director's own account", isolated(async () => {
    const loan = await running(director);
    expect(await interest(loan)).toEqual([]);
    expect(await on("2026-02-27")).toMatchObject({ booked: 0, failed: [] });
    expect(await on("2026-02-28")).toMatchObject({ booked: 1, failed: [] });
    expect(await on("2026-02-28")).toMatchObject({ booked: 0 });
    // The server slept through March: April catches both up, each on its own day.
    expect(await on("2026-04-30")).toMatchObject({ booked: 2 });
    expect(await interest(loan)).toEqual([["INTEREST", "2026-02-28", 40000], ["INTEREST", "2026-03-31", 40000], ["INTEREST", "2026-04-30", 40000]]);
    const now = await get(loan);
    expect(now.owed).toEqual({ principal: 2000000, interest: 120000, total: 2120000 });
    expect(await legs(now.charges[0].entry_id)).toEqual([[(await one("SELECT code FROM chart_of_accounts WHERE code LIKE '67%' AND code = $1", [(await legs(now.charges[0].entry_id))[0][0]])).code, 40000, 40000], [loan.coa_code, -40000, -40000]]);
    expect(await holds(loan.coa_code)).toEqual([-2120000, -2120000]);
    expect((await one("SELECT entry_date::text AS day, description FROM journal_entry WHERE entry_id = $1", [now.charges[1].entry_id]))).toEqual({ day: "2026-03-31", description: expect.stringContaining("Interest to 31/03/2026 on the loan from A director") });
  }));

  test("compound: what was not paid bears interest too", isolated(async () => {
    const loan = await running({ ...director, principal: 300000, interest_rate: 1.5, interest_method: "COMPOUND" });
    await on("2026-04-30");
    expect((await interest(loan)).map((r) => r[2])).toEqual([4500, 4568, 4636]);
  }));

  test("a bank loan takes each month's part of what its table asks", isolated(async () => {
    const lines = [{ due_on: "2026-04-30", principal: 6000000, interest: 361000 }, { due_on: "2026-07-31", principal: 6000000, interest: 180500 }];
    const loan = await running({ lines, due_on: "2026-07-31" });
    await on("2026-04-30");
    const months = await interest(loan);
    expect(months.map((m) => m[1])).toEqual(["2026-02-28", "2026-03-31", "2026-04-30"]);
    expect(months.reduce((a, m) => a + m[2], 0)).toBe(361000);
    await on("2026-12-31");
    expect((await interest(loan)).reduce((a, m) => a + m[2], 0)).toBe(541500);
  }));

  test("a loan we grant: the borrower owes the interest, and it is our income", isolated(async () => {
    const { debt_engagement_id: id } = await t.approved((await t.record({ ...director, direction: "LENT", party: { kind: "OTHER", name: "A borrower" } })).debt_engagement_id);
    const [request] = (await t.requests.stateForSource(t.c, { sourceKind: "LOAN_ADVANCE", sourceId: id })).requests;
    await t.payRequest(request.cash_request_id, { on: "2026-02-10" });
    await on("2026-03-10");
    const loan = await get({ debt_engagement_id: id });
    expect(await legs(loan.charges[0].entry_id)).toEqual([[loan.coa_code, 40000, 40000], [expect.stringMatching(/^77/), -40000, -40000]]);
    expect(await holds(loan.coa_code)).toEqual([2040000, 2040000]);
  }));

  test("a month already closed: its interest is dated the first open day, and says which month it is", isolated(async () => {
    const loan = await running(director);
    await t.c.query("UPDATE accounting_period SET status = 'CLOSED' WHERE entity_id = $1 AND code IN ('2026-02', '2026-03')", [t.ENTITY]);
    await on("2026-04-10");
    const now = await get(loan);
    expect(now.charges.map((c) => [c.charged_on, c.booked_on])).toEqual([["2026-02-28", "2026-04-01"], ["2026-03-31", "2026-04-01"]]);
  }));

  test("money received some time ago bears its past months at once; taken back, all of it goes", isolated(async () => {
    t.today = "2026-04-05";
    const file = await dossier();
    const loan = await running({ ...director, files: [{ dossier_id: file, amount_used: 1000000 }] });
    expect(await interest(loan)).toHaveLength(2);
    expect(await cost(file)).toBe(40000);
    await t.loans.undoReceive(t.c, { id: loan.debt_engagement_id, note: "Wrong account", actor: t.boss });
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
    expect(await cost(file)).toBe(0);
    expect(await get(loan)).toMatchObject({ status: "APPROVED", charges: [] });
  }));

  test("the rate changes from a day on; said late, one correction puts it right", isolated(async () => {
    const loan = await running(director);
    await on("2026-04-30");
    const now = await t.loans.changeRate(t.c, { id: loan.debt_engagement_id, data: { from_on: "2026-02-28", rate: 3, note: "New agreement" }, actor: t.boss });
    // March and April at 3% instead of 2%: 20 000 more each.
    expect(await interest(loan)).toEqual([["INTEREST", "2026-02-28", 40000], ["INTEREST", "2026-03-31", 40000], ["INTEREST", "2026-04-30", 40000], ["CORRECTION", "2026-04-30", 40000]]);
    expect(now.owed.interest).toBe(160000);
    expect(await on("2026-04-30")).toMatchObject({ booked: 0 });
    await on("2026-05-31");
    expect((await interest(loan)).at(-1)).toEqual(["INTEREST", "2026-05-31", 60000]);
    const bank = await running();
    await t.refused(() => t.loans.changeRate(t.c, { id: bank.debt_engagement_id, data: { from_on: "2026-06-01", rate: 9, note: null }, actor: t.boss }), { code: "FOLLOWS_A_TABLE" });
  }));

  test("the bank's table entered after some months: the difference is recorded, never the months again", isolated(async () => {
    const loan = await running({ principal: 6000000, plan: "PRINCIPAL", due_on: "2026-07-31" });
    await on("2026-04-30");
    const before = (await interest(loan)).reduce((a, m) => a + m[2], 0);
    // April is due today, so its payment is already asked for: it stays as it is.
    const lines = (await get(loan)).schedule.filter((l) => l.status !== "ASKED").map((l) => ({ due_on: l.due_on, principal: l.principal, interest: l.interest - 100, fees: 0 }));
    expect(lines).toHaveLength(5);
    await t.loans.followBankTable(t.c, { id: loan.debt_engagement_id, lines, actor: t.clerk });
    expect((await get(loan)).schedule.map((l) => [l.no, l.status])).toEqual([[1, "LATE"], [2, "LATE"], [3, "ASKED"], [4, "DUE"], [5, "DUE"], [6, "DUE"]]);
    const rows = await interest(loan);
    expect(rows.at(-1)).toEqual(["CORRECTION", "2026-04-30", -200]);
    expect(await holds(loan.coa_code)).toEqual([-(6000000 + before - 200), -(6000000 + before - 200)]);
  }));

  /* ── The files ───────────────────────────────────────────────────────────── */

  const dossier = async () => (await one("INSERT INTO dossier (ref, entity_id, status) VALUES ($1, $2, 'OPEN') RETURNING dossier_id", [`LOAN-T-${Math.random()}`, t.ENTITY])).dossier_id;
  const { netAmountSql } = require("../../src/shared/finance/cost-entry-sql");
  const cost = async (id) => Number((await one(`SELECT COALESCE(${netAmountSql()}, 0) AS n FROM cost_entry WHERE dossier_id = $1`, [id])).n);

  test("each file carries the interest and the fees of what it used, and the rest stays with the company", isolated(async () => {
    const [a, b] = [await dossier(), await dossier()];
    const loan = await running({ ...director, party: { kind: "BANK", name: "Example Bank" }, facility: "SPOT_LOAN", plan: "FREE", due_on: "2026-12-31", fees: [{ kind: "ARRANGEMENT", basis: "LOAN", percent: 1 }], files: [{ dossier_id: a, amount_used: 1000000 }, { dossier_id: b, amount_used: 500000 }] });
    expect([await cost(a), await cost(b)]).toEqual([10000, 5000]); // the fee: 20 000 on 2 000 000
    await on("2026-02-28");
    await on("2026-02-28");
    expect([await cost(a), await cost(b)]).toEqual([30000, 15000]);
    const { rows } = await t.c.query("SELECT category, document_ref, spent_on::text AS day, amount FROM cost_entry WHERE dossier_id = $1 ORDER BY spent_on", [a]);
    expect(rows).toEqual([
      { category: "financing", document_ref: loan.doc_number, day: "2026-01-31", amount: "10000.00" },
      { category: "financing", document_ref: loan.doc_number, day: "2026-02-28", amount: "20000.00" },
    ]);
    // It used less than was said: what it carried follows, and so does the other file.
    const now = await t.loans.setFiles(t.c, { id: loan.debt_engagement_id, files: [{ dossier_id: a, amount_used: 200000 }], actor: t.clerk });
    expect([await cost(a), await cost(b)]).toEqual([6000, 0]);
    expect(now.files).toEqual([expect.objectContaining({ dossier_id: a, cost: 6000 })]);
  }));

  test("a loan in dollars puts francs on the file, at the rate its interest is booked", isolated(async () => {
    await t.c.query("DELETE FROM fx_rate_daily WHERE 'USD' IN (base_code, quote_code)");
    await t.c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', 600, '2026-01-01', 'manual')");
    const file = await dossier();
    const loan = await running({ ...director, currency: "USD", principal: 10000, files: [{ dossier_id: file, amount_used: 10000 }] });
    await on("2026-02-28");
    expect(await holds(loan.coa_code)).toEqual([-10200, -6120000]);
    expect(await cost(file)).toBe(120000);
  }));

  /* ── When it cannot ──────────────────────────────────────────────────────── */

  test("one loan that cannot be recorded says why to its people, and does not stop the others", isolated(async () => {
    const stuck = await running({ ...director, party: { kind: "RELATED", name: "A partner" } });
    const fine = await running(director);
    const { rows: [mine] } = await t.c.query("UPDATE chart_of_accounts SET is_active = false WHERE code = $1 RETURNING code", [stuck.coa_code]);
    const out = await on("2026-02-28");
    expect(out).toMatchObject({ booked: 1, failed: [{ loan: stuck.debt_engagement_id, reason: expect.stringContaining(mine.code) }] });
    expect(await interest(fine)).toHaveLength(1);
    expect(sent.filter((s) => s.eventTypeKey === "debt.interest_not_booked")).toEqual([expect.objectContaining({ ids: [t.reminded.user_id], title: `The interest of ${stuck.doc_number} could not be recorded` })]);
    expect(await get(stuck)).toMatchObject({ interest_missing: { months: 1, amount: 40000, since: "2026-02-28" } });
    // Put right, it is recorded from the loan's page.
    await t.c.query("UPDATE chart_of_accounts SET is_active = true WHERE code = $1", [stuck.coa_code]);
    expect(await t.loans.recordInterest(t.c, { id: stuck.debt_engagement_id, actor: t.clerk })).toMatchObject({ interest_missing: null, owed: { interest: 40000 } });
  }));

  /* ── Reminders ───────────────────────────────────────────────────────────── */

  const said = () => sent.filter((s) => s.eventTypeKey === "debt.reminder");

  test("the people picked are told seven, three and one day before, once each, and what is missing on the account", isolated(async () => {
    const loan = await running({ principal: 60000000, due_on: "2026-06-30", plan: "ONE_PAYMENT" });
    for (const day of ["2026-06-22", "2026-06-23", "2026-06-23", "2026-06-25", "2026-06-27", "2026-06-29", "2026-06-30"]) await on(day);
    expect(said()).toHaveLength(3);
    const [first] = said();
    expect(first).toMatchObject({ ids: [t.reminded.user_id], force: true, entityRef: `debt_engagement:${loan.debt_engagement_id}`, priority: "NORMAL", about: { due: "2026-06-30", days: 7, currency: "XAF", variant: "before" } });
    expect(said()[2]).toMatchObject({ priority: "HIGH", about: { days: 1 } });
    // 50 000 000 to start with, 60 000 000 received, and more than that to pay with the interest: enough.
    expect(first.about.state).toBeUndefined();
    expect((await get(loan)).reminders_sent.map((r) => r.reminder_key)).toEqual(expect.arrayContaining(["BEFORE:2026-06-30:7", "BEFORE:2026-06-30:3", "BEFORE:2026-06-30:1"]));
  }));

  test("two loans paid from one account: each is covered alone, and together they are not", isolated(async () => {
    const terms = { plan: "ONE_PAYMENT", interest_method: "NONE", interest_rate: null, due_on: "2026-06-30", principal: 60000000 };
    const a = await running(terms, { treasury_account_id: t.bank.treasury_account_id });
    await running(terms, { treasury_account_id: t.bank.treasury_account_id });
    // 170 000 000 on the account; 100 000 000 leaves it another way.
    jest.spyOn(require("../../src/modules/finance/debt/debt.repo"), "balanceOf").mockResolvedValue(70000000);
    await on("2026-06-23");
    require("../../src/modules/finance/debt/debt.repo").balanceOf.mockRestore();
    expect(said()).toHaveLength(2);
    expect(said()[0]).toMatchObject({ priority: "HIGH", body: expect.stringContaining("short by 50,000,000"), about: { state: [expect.stringContaining("50,000,000"), expect.stringMatching(/50.000.000/)] } });
    expect((await get(a)).cover).toMatchObject({ short: 0, needed: 120000000 });
  }));

  test("nobody picked can sign in any more: whoever may approve a loan is told instead", isolated(async () => {
    await running({ due_on: "2026-06-30", plan: "ONE_PAYMENT" });
    await t.c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [t.reminded.user_id]);
    const { rows: [role] } = await t.c.query("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [`LOANS_${t.tag}`, `Loans ${t.tag}`]);
    await t.c.query("INSERT INTO permission (role_id, module_key, can_read, can_approve) VALUES ($1, 'MOD-53', true, true)", [role.role_id]);
    await t.c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [t.boss.user_id, role.role_id]);
    await on("2026-06-23");
    expect(said()).toHaveLength(1);
    expect(said()[0].ids).toContain(t.boss.user_id);
    expect(said()[0].ids).not.toContain(t.reminded.user_id);
  }));

  test("a guarantee has no payment: its people are told before it ends, and on a date they chose", isolated(async () => {
    await t.approved((await t.record({
      facility: "GUARANTEE", principal: 40000000, interest_method: "NONE", interest_rate: null, plan: "FREE", guarantee_kind: "CUSTOMS_CREDIT", beneficiary: "Customs", due_on: "2026-06-30",
      remind: { user_ids: [t.reminded.user_id], reminders: [{ timing: "BEFORE", days_before: 30 }, { timing: "DATE", remind_on: "2026-05-04", note: "Ask for the renewal papers" }] },
    })).debt_engagement_id);
    await on("2026-05-04");
    await on("2026-05-31");
    expect(said().map((s) => [s.about.variant, s.about.amount])).toEqual([["date", undefined], ["ends", undefined]]);
    expect(said()[0].body).toContain("Ask for the renewal papers");
  }));
});
