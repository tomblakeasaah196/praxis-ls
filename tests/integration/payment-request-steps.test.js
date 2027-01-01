"use strict";

/**
 * Who does what on a payment request (CST-23, decision D4 of 31/12/2026), on a
 * real database: one person checks it, another approves it, a third pays it.
 * Nobody pays what they were the last to approve, nor approves what they asked
 * for; the CEO may, and the audit log says so. And the two chains say which
 * step each one is. Everything happens in one transaction, rolled back.
 */

const fs = require("fs");
const path = require("path");
const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120000);

d("the steps of a payment request (real Postgres)", () => {
  const t = loanCase();
  const { isolated, chainOn, answer, refused } = t;
  beforeAll(async () => {
    await t.setUp();
    // Who asks for money has a company: their request is numbered there.
    const { rows: [clerk] } = await t.c.query("INSERT INTO employee (full_name, entity_id) VALUES ('Clerk Example', $1) RETURNING employee_id", [t.ENTITY]);
    await t.c.query("UPDATE app_user SET employee_id = $2 WHERE user_id = $1", [t.clerk.user_id, clerk.employee_id]);
  });
  afterAll(() => t.tearDown());

  async function sent(actor = t.clerk) {
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      category: "OVH", costCenter: "OFFICE", overheadJustification: "Printer paper for the month", beneficiary: "Stationery shop",
      disbursementMethod: "CASH", lines: [{ label: "Paper", qty: 1, unit_cost: 20000, budget_amount: 20000 }], actor,
    });
    await t.requests.transition(t.c, { id, to: "SUBMITTED", entityId: t.ENTITY, actor });
    return id;
  }
  const move = (id, to, actor) => t.requests.transition(t.c, { id, to, actor });
  const pay = (id, actor, over = {}) => t.requests.disburse(t.c, { id, entryDate: "2026-02-15", treasuryAccountId: t.bank.treasury_account_id, actor, ...over });
  const status = async (id) => (await t.requests.get(t.c, id)).status;
  const overrides = async (id) => (await t.c.query("SELECT after_json->>'rule' AS rule FROM immutable_ledger WHERE action = 'approval.ceo_override' AND entity_ref = $1", [`cash_request:${id}`])).rows.map((r) => r.rule);

  test("whoever approved it last does not pay it: somebody else does", isolated(async () => {
    const id = await sent();
    await move(id, "VALIDATED", t.payer);
    await move(id, "APPROVED", t.boss);
    await refused(() => pay(id, t.boss), { code: "SELF_PAYMENT", status: 403 });
    expect(await status(id)).toBe("APPROVED");
    // Checking it is not approving it: the person of step 1 may pay.
    await pay(id, t.payer, { amount: 5000 });
    await refused(() => pay(id, t.boss), { code: "SELF_PAYMENT" });
    await pay(id, t.payer);
    expect(await status(id)).toBe("DISBURSED");
  }));

  test("approved in its chain, the last approver is known too", isolated(async () => {
    await chainOn("disbursal.requested");
    await chainOn("disbursal.validated");
    const id = await sent();
    await answer(`cash_request:${id}`, "approve");
    await answer(`cash_request:${id}`, "approve");
    expect(await status(id)).toBe("APPROVED");
    await refused(() => pay(id, t.boss), { code: "SELF_PAYMENT" });
    await pay(id, t.payer);
  }));

  test("whoever asked for the money is not its last approver", isolated(async () => {
    const id = await sent();
    await move(id, "VALIDATED", t.boss);
    await refused(() => move(id, "APPROVED", t.clerk), { code: "SELF_APPROVAL", status: 403 });
    expect(await status(id)).toBe("VALIDATED");
    // They may be handed the cash, and pay it out themselves.
    await move(id, "APPROVED", t.boss);
    await pay(id, t.clerk);
  }));

  test("the CEO may do both, and the audit log says so", isolated(async () => {
    const ceo = { ...t.boss, is_ceo: true };
    // Who asks works for a company: the request takes its number there.
    await t.c.query(
      "WITH e AS (INSERT INTO employee (full_name, entity_id) VALUES ('The CEO', $2) RETURNING employee_id) UPDATE app_user SET employee_id = (SELECT employee_id FROM e) WHERE user_id = $1",
      [ceo.user_id, t.ENTITY],
    );
    const id = await sent(ceo);
    await move(id, "VALIDATED", t.payer);
    await move(id, "APPROVED", ceo);
    await pay(id, ceo);
    expect(await status(id)).toBe("DISBURSED");
    expect((await overrides(id)).sort()).toEqual(["SELF_APPROVAL", "SELF_PAYMENT"]);
  }));

  test("what the bank already took is recorded by anyone: nobody paid it", isolated(async () => {
    const id = await sent();
    await move(id, "VALIDATED", t.payer);
    await move(id, "APPROVED", t.boss);
    await pay(id, t.boss, { afterTheFact: true });
    expect(await status(id)).toBe("DISBURSED");
  }));

  test("each chain says its step, and a name somebody chose stays", isolated(async () => {
    const chain = async (key, name) => (await t.c.query(
      "INSERT INTO workflow (event_type_id, name, is_active) SELECT event_type_id, $2, false FROM event_type WHERE key = $1 RETURNING workflow_id", [key, name])).rows[0].workflow_id;
    const made = [
      await chain("disbursal.requested", "Cash request"),
      await chain("disbursal.validated", "Cash request, second approval"),
      await chain("disbursal.approved", "Cash request, before payment"),
      await chain("disbursal.requested", "Money for the port"),
    ];
    const sql = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "tenant", "16650_payment_request_step_names.sql"), "utf8");
    await t.raw.query(sql);
    await t.raw.query(sql);
    const { rows } = await t.c.query("SELECT workflow_id, name FROM workflow WHERE workflow_id = ANY ($1)", [made]);
    expect(made.map((id) => rows.find((r) => r.workflow_id === id).name)).toEqual([
      "Payment request, step 1: check", "Payment request, step 2: approval", "Payment request, before payment", "Money for the port",
    ]);
    const { rows: events } = await t.c.query("SELECT key, name FROM event_type WHERE key LIKE 'disbursal.%' ORDER BY key");
    const named = Object.fromEntries(events.map((e) => [e.key, e.name]));
    expect(named).toMatchObject({
      "disbursal.requested": "Payment request, step 1: check", "disbursal.validated": "Payment request, step 2: approval", "disbursal.approved": "Payment request, before payment",
      "disbursal.requested.payroll": "Payment request, step 1: check (payroll)", "disbursal.validated.payroll": "Payment request, step 2: approval (payroll)",
    });
    expect(events.filter((e) => /cash request|validation:|approval:/i.test(e.name))).toEqual([]);
  }));
});
