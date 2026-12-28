"use strict";

/**
 * A loan from the day it is recorded to the day its money is in (BIL-11),
 * against a REAL ledger, through the services a person's click goes through:
 * recorded, sent to its chain, approved or refused, received with what the bank
 * keeps back, taken back when recorded by mistake; and the credits where no
 * money comes in.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema); self-skips
 * otherwise, like every suite in this directory.
 */
const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("loans: approved, then received (real Postgres)", () => {
  const t = loanCase();
  const { isolated, refused, legs, holds, record, approved, received, running, one } = t;
  beforeAll(() => t.setUp(), 60000);
  afterAll(() => t.tearDown());

  const entries = async (id) => (await t.c.query("SELECT entry_id FROM journal_entry WHERE source_doc_ref = $1 ORDER BY entry_date, created_at", [`debt_engagement:${id}`])).rows;
  const fee = (over) => ({ kind: "ARRANGEMENT", basis: "LOAN", percent: 1, ...over });

  test("recorded, it has a number, waits on its chain, and nothing is in the books", isolated(async () => {
    const loan = await record();
    expect(loan).toMatchObject({ status: "PENDING", party_kind: "BANK", interest_on: "TABLE", created_by: t.clerk.user_id });
    expect(loan.doc_number).toMatch(/LOAN/);
    expect(loan.schedule).toHaveLength(12);
    expect(loan.reminders.map((r) => [r.timing, r.days_before])).toEqual([["BEFORE", 7], ["BEFORE", 3], ["BEFORE", 1]]);
    expect(loan.people).toEqual([expect.objectContaining({ user_id: t.reminded.user_id, active: true })]);
    expect(await t.waiting(`debt_engagement:${loan.debt_engagement_id}`)).toMatchObject({ status: "PENDING" });
    expect(await entries(loan.debt_engagement_id)).toEqual([]);
    // Nobody says the money came in before it is approved, nor approves around the chain.
    await refused(() => received(loan.debt_engagement_id), { code: "BAD_STATE" });
    await refused(() => t.loans.approve(t.c, { id: loan.debt_engagement_id, actor: t.boss }), { code: "APPROVAL_PENDING" });
  }));

  test("the bank keeps its fees back: our account gets the rest, and the whole loan is owed", isolated(async () => {
    const loan = await running({ facility: "SPOT_LOAN", principal: 20000000, plan: "ONE_PAYMENT", started_on: "2026-01-31", due_on: "2026-04-30", fees: [fee({ minimum: 100000 }), fee({ kind: "INSURANCE", basis: "AMOUNT", percent: null, amount: 50000 })] });
    expect(loan).toMatchObject({ status: "ACTIVE", received_on: "2026-01-31", owed: { principal: 20000000, interest: 0, total: 20000000 } });
    expect(loan.coa_code).toMatch(/^561\d{4}$/);
    // A short credit is owed on 56, a class 5 account: a debt growing is not money leaving.
    expect(await legs(loan.drawdown_entry_id)).toEqual([[t.bank.coa_code, 19750000, 19750000], [loan.coa_code, -20000000, -20000000], ["631", 250000, 250000]]);
    expect(loan.charges.map((x) => [x.kind, Number(x.amount), x.owed])).toEqual([["FEE", 200000, false], ["FEE", 50000, false]]);
    expect(loan.figures).toMatchObject({ received: 19750000, fees_kept: 250000 });
    expect(loan.figures.yearly_cost).toBeGreaterThan(12);
  }));

  test("the bank kept another fee than agreed: what it really kept is booked", isolated(async () => {
    const { debt_engagement_id: id, fees } = await approved((await record({ principal: 5000000, fees: [fee()] })).debt_engagement_id);
    const loan = await received(id, { fees: [{ debt_fee_id: fees[0].debt_fee_id, amount: 59600 }] });
    expect(await legs(loan.drawdown_entry_id)).toEqual([[t.bank.coa_code, 4940400, 4940400], [loan.coa_code, -5000000, -5000000], ["631", 59600, 59600]]);
  }));

  test("money that comes later than planned moves our table with it, and leaves the bank's alone", isolated(async () => {
    const mine = await approved((await record()).debt_engagement_id);
    expect(mine.schedule[0].due_on).toBe("2026-02-28");
    const later = await received(mine.debt_engagement_id, { received_on: "2026-02-15" });
    expect(later.schedule[0].due_on).toBe("2026-03-15");

    const lines = [{ due_on: "2026-06-30", principal: 6000000, interest: 400000 }, { due_on: "2026-12-31", principal: 6000000, interest: 200000, fees: 5000 }];
    const bank = await running({ lines }, { received_on: "2026-02-15" });
    expect(bank).toMatchObject({ schedule_source: "BANK", interest_on: "TABLE" });
    expect(bank.schedule.map((l) => [l.due_on, l.principal, l.interest, l.fees])).toEqual([["2026-06-30", 6000000, 400000, 0], ["2026-12-31", 6000000, 200000, 5000]]);
  }));

  test("a discounted bill: the bank keeps its interest at once, and only the bill is owed", isolated(async () => {
    const loan = await running({ facility: "DISCOUNT", principal: 10000000, interest_method: "UPFRONT", interest_rate: 9, day_basis: "360", plan: "ONE_PAYMENT", due_on: "2026-04-30" });
    // 89 days at 9% over 360.
    expect(await legs(loan.drawdown_entry_id)).toEqual([[t.bank.coa_code, 9777500, 9777500], [loan.coa_code, -10000000, -10000000], ["675", 222500, 222500]]);
    expect(loan.coa_code).toMatch(/^565\d{4}$/);
    expect(loan.owed).toEqual({ principal: 10000000, interest: 0, total: 10000000 });
  }));

  test("a lease: the thing comes in, not money", isolated(async () => {
    const { rows: [asset] } = await t.c.query("SELECT code FROM chart_of_accounts WHERE code LIKE '245%' AND is_postable AND is_active ORDER BY code LIMIT 1");
    const loan = await running({ facility: "LEASE", principal: 30000000, counterpart_account: asset.code, down_payment: 3000000, residual_amount: 300000 }, { treasury_account_id: null });
    expect(loan.coa_code).toMatch(/^173\d{4}$/);
    expect(await legs(loan.drawdown_entry_id)).toEqual([[asset.code, 30000000, 30000000], [loan.coa_code, -30000000, -30000000]]);
  }));

  test("a loan from before enters the books with its approval, against the account it sits on", isolated(async () => {
    const { debt_engagement_id: id } = await record({ facility: "PRIVATE_LOAN", party: { kind: "DIRECTOR", name: "A director" }, principal: 900000, plan: "FREE", due_on: null, origin: "OPENING", counterpart_account: "131", rate_period: "MONTH", interest_rate: 2 });
    const loan = await approved(id);
    expect(loan).toMatchObject({ status: "ACTIVE", received_on: "2026-01-31", interest_on: "BALANCE" });
    expect(loan.coa_code).toMatch(/^4621\d{4}$/);
    expect(await legs(loan.drawdown_entry_id)).toEqual([["131", 900000, 900000], [loan.coa_code, -900000, -900000]]);
  }));

  test("a credit line: no money comes in, and its drawings never pass its limit", isolated(async () => {
    const line = await approved((await record({ facility: "CREDIT_LINE", principal: 50000000, plan: "FREE", due_on: "2026-12-31" })).debt_engagement_id);
    expect(line).toMatchObject({ status: "ACTIVE", available: 50000000, drawn: 0 });
    expect(await entries(line.debt_engagement_id)).toEqual([]);
    const draw = (principal) => record({ facility: "CUSTOMS_ADVANCE", line_id: line.debt_engagement_id, party_id: line.party_id, principal, plan: "ONE_PAYMENT", due_on: "2026-04-30" });
    await received((await approved((await draw(30000000)).debt_engagement_id)).debt_engagement_id);
    await refused(() => draw(20000001), { code: "OVER_THE_LINE" });
    expect(await t.loans.get(t.c, line.debt_engagement_id)).toMatchObject({ drawn: 30000000, available: 20000000, drawings: [expect.objectContaining({ owed: { principal: 30000000, interest: 0, total: 30000000 } })] });
    await refused(() => t.loans.close(t.c, { id: line.debt_engagement_id, data: { closed_on: "2026-12-20", note: null }, actor: t.boss }), { code: "STILL_DRAWN" });
    // Two drawings that each fitted alone: the second approval is refused.
    const a = await draw(15000000);
    const b = await draw(15000000);
    await approved(a.debt_engagement_id);
    await refused(() => approved(b.debt_engagement_id), { code: "OVER_THE_LINE" });
  }));

  test("a bank guarantee runs from its approval and is never counted as owed", isolated(async () => {
    const before = await t.loans.summary(t.c);
    const loan = await approved((await record({ facility: "GUARANTEE", principal: 40000000, interest_method: "NONE", interest_rate: null, plan: "FREE", guarantee_kind: "CUSTOMS_CREDIT", beneficiary: "Customs", due_on: "2026-12-31" })).debt_engagement_id);
    expect(loan).toMatchObject({ status: "ACTIVE", owed: { principal: 0, interest: 0, total: 0 }, figures: null });
    const after = await t.loans.summary(t.c);
    expect(after.guaranteed - before.guaranteed).toBe(40000000);
    expect(after.we_owe).toBe(before.we_owe);
  }));

  test("a loan we grant: its money leaves by an approved payment request, less our fee, and the borrower owes it all", isolated(async () => {
    const loan = await approved((await record({ direction: "LENT", facility: "PRIVATE_LOAN", party: { kind: "OTHER", name: "A borrower" }, principal: 2000000, rate_period: "MONTH", interest_rate: 2, plan: "FREE", due_on: null, fees: [fee({ percent: 2.5 })] })).debt_engagement_id);
    expect(loan.status).toBe("APPROVED");
    const [request] = await t.requests.stateForSource(t.c, { sourceKind: "LOAN_ADVANCE", sourceId: loan.debt_engagement_id }).then((s) => s.requests);
    expect(request).toMatchObject({ status: "SUBMITTED", amount: "1950000.00" });
    const paid = await t.payRequest(request.cash_request_id, { on: "2026-02-10" });
    expect(await legs(paid.entry_id)).toEqual([[loan.coa_code, 1950000, 1950000], [t.bank.coa_code, -1950000, -1950000]]);
    const now = await t.loans.get(t.c, loan.debt_engagement_id);
    expect(now).toMatchObject({ status: "ACTIVE", received_on: "2026-02-10", owed: { principal: 2000000 } });
    expect(await holds(loan.coa_code)).toEqual([2000000, 2000000]);
    expect(await legs(now.charges[0].entry_id)).toEqual([[loan.coa_code, 50000, 50000], ["771", -50000, -50000]]);
  }));

  test("refused, it says why, is corrected and goes back to its approver", isolated(async () => {
    const { debt_engagement_id: id } = await record();
    await t.answer(`debt_engagement:${id}`, "reject", "The rate is too high");
    expect(await t.loans.get(t.c, id)).toMatchObject({ status: "REJECTED", decision_note: "The rate is too high" });
    const again = await t.loans.revise(t.c, { id, data: t.form({ interest_rate: 9 }), actor: t.clerk });
    expect(again).toMatchObject({ status: "PENDING", decision_note: null, interest_rate: "9.0000" });
    expect(await approved(id)).toMatchObject({ status: "APPROVED" });
    await refused(() => t.loans.revise(t.c, { id, data: t.form(), actor: t.clerk }), { code: "BAD_STATE" });
  }));

  test("changed while it waits, the old question is closed and one is open", isolated(async () => {
    const { debt_engagement_id: id } = await record();
    await t.loans.revise(t.c, { id, data: t.form({ principal: 8000000 }), actor: t.clerk });
    const { rows } = await t.c.query("SELECT status FROM approval_task WHERE entity_ref = $1 ORDER BY created_at", [`debt_engagement:${id}`]);
    expect(rows.filter((r) => r.status === "PENDING")).toHaveLength(1);
    expect(rows).toHaveLength(2);
  }));

  test("recorded by mistake: the receipt is reversed, the lender's account is at zero, and it can be received again", isolated(async () => {
    const loan = await running({ fees: [fee()] });
    await t.loans.undoReceive(t.c, { id: loan.debt_engagement_id, note: "Wrong account", actor: t.boss });
    expect(await holds(loan.coa_code)).toEqual([0, 0]);
    const back = await t.loans.get(t.c, loan.debt_engagement_id);
    expect(back).toMatchObject({ status: "APPROVED", received_on: null, charges: [] });
    await received(loan.debt_engagement_id, { received_on: "2026-02-02" });
    expect(await holds(loan.coa_code)).toEqual([-12000000, -12000000]);
  }));

  test("a loan in dollars received on the account in francs, fee kept back: owed at the day's rate, no false difference", isolated(async () => {
    await t.c.query("DELETE FROM fx_rate_daily WHERE 'USD' IN (base_code, quote_code)");
    await t.c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', 600.5, '2026-01-01', 'manual')");
    const loan = await running({ currency: "USD", principal: 10000, fees: [fee({ percent: 1.25 })] });
    const lines = await legs(loan.drawdown_entry_id);
    expect(lines).toHaveLength(3);
    expect(await holds(loan.coa_code)).toEqual([-10000, -6005000]);
    expect(lines.find((l) => l[0] === "631")).toEqual(["631", 125, 75062]);
    expect(lines.reduce((a, l) => a + l[2], 0)).toBe(0);
  }));

  test("only a lender's own account may be credited in class 5: our bank never is, from a loan", isolated(async () => {
    const loan = await running();
    const { buildAndInsert } = require("../../src/modules/finance/journal_entry/journal_entry.service");
    await refused(async () => {
      await buildAndInsert(t.c, {
        journalCode: "BQ", entityId: t.ENTITY, entryDate: "2026-03-01", description: "Repaid around the request", source: "SYSTEM_RULE", validate: true, actor: t.boss,
        sourceDocRef: `debt_engagement:${loan.debt_engagement_id}`,
        lines: [{ account_code: loan.coa_code, debit: 100, credit: 0 }, { account_code: t.bank.coa_code, debit: 0, credit: 100 }],
      });
      await t.checkLedger();
    }, { message: expect.stringContaining("ONE_EXIT") });
  }));

  test("what cannot be: a closed account, someone who has left, a file that uses too much", isolated(async () => {
    await t.c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [t.reminded.user_id]);
    await refused(() => record(), { code: "VALIDATION_ERROR", details: { remind: [expect.any(String)] } });
    await t.c.query("UPDATE app_user SET status = 'ACTIVE' WHERE user_id = $1", [t.reminded.user_id]);
    await refused(() => record({ party: { kind: "DIRECTOR", name: "A director" } }), { code: "VALIDATION_ERROR" });
    const { debt_engagement_id: id } = await approved((await record()).debt_engagement_id);
    await refused(() => received(id, { received_on: "2026-12-21" }), { code: "VALIDATION_ERROR" });
    await t.c.query("UPDATE treasury_account SET is_active = false WHERE treasury_account_id = $1", [t.euros.treasury_account_id]);
    await refused(() => received(id, { treasury_account_id: t.euros.treasury_account_id }), { code: "VALIDATION_ERROR" });
  }));

  test("the bank's table replaces ours, and what differs is kept to be seen", isolated(async () => {
    const loan = await running({ principal: 6000000, plan: "PRINCIPAL", due_on: "2026-07-31" });
    expect(loan.schedule).toHaveLength(6);
    const lines = loan.schedule.map((l) => ({ due_on: l.due_on, principal: l.principal, interest: l.interest + 100, fees: 0 }));
    const now = await t.loans.followBankTable(t.c, { id: loan.debt_engagement_id, lines, actor: t.clerk });
    expect(now).toMatchObject({ schedule_source: "BANK" });
    expect(now.schedule[0]).toMatchObject({ interest: loan.schedule[0].interest + 100, our_interest: loan.schedule[0].interest });
    await refused(() => t.loans.followBankTable(t.c, { id: loan.debt_engagement_id, lines: lines.slice(1), actor: t.clerk }), { code: "BAD_TABLE" });
  }));

  test("cancelled before its money moved: its approval closes and nothing is in the books", isolated(async () => {
    const { debt_engagement_id: id } = await record();
    await t.loans.cancel(t.c, { id, note: "The bank changed its mind", actor: t.clerk });
    expect(await t.waiting(`debt_engagement:${id}`)).toBeUndefined();
    const lent = await approved((await record({ direction: "LENT", facility: "PRIVATE_LOAN", party: { kind: "OTHER", name: "A borrower" }, principal: 100000, plan: "FREE", due_on: null })).debt_engagement_id);
    await t.loans.cancel(t.c, { id: lent.debt_engagement_id, note: "No longer needed", actor: t.clerk });
    expect((await one("SELECT status FROM cash_request WHERE source_kind = 'LOAN_ADVANCE' AND source_id = $1", [lent.debt_engagement_id])).status).toBe("REJECTED");
  }));
});
