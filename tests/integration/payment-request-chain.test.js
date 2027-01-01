"use strict";

/**
 * A payment request decided by an approval chain (INV-42), on a real database:
 * its own page and the list say whose turn it is, so they answer the chain
 * there and then, and a refusal in the chain is a refusal of the request.
 * Everything happens in one transaction, rolled back.
 */

const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120000);

d("a payment request and its approval chain (real Postgres)", () => {
  const t = loanCase();
  const { isolated, chainOn, waiting, answer } = t;
  beforeAll(() => t.setUp());
  afterAll(() => t.tearDown());

  /** An office payment request, sent for approval. */
  async function sent() {
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      category: "OVH", costCenter: "OFFICE", overheadJustification: "Printer paper for the month", beneficiary: "Stationery shop",
      disbursementMethod: "CASH", lines: [{ label: "Paper", amount: 20000 }], actor: t.clerk,
    });
    await t.requests.transition(t.c, { id, to: "SUBMITTED", entityId: t.ENTITY, actor: t.clerk });
    return id;
  }
  const status = async (id) => (await t.requests.get(t.c, id)).status;

  /**
   * The connection as a request has it: no transaction open yet, so whoever
   * opens the first one is the one who can take it back. Here it is a savepoint.
   */
  const ofItsOwn = (client) => ({
    query: async (sql, params) => {
      if (sql === "SAVEPOINT praxis_tx_probe") throw Object.assign(new Error("no transaction is open"), { code: "25P01" });
      return client.query(sql, params);
    },
  });

  /** What the list and the page answer this reader. */
  function asked(what, user, { id = null } = {}) {
    const controller = require("../../src/modules/costing/cash_request/cash_request.controller");
    const db = (fn) => fn(t.c);
    return new Promise((resolve, reject) => {
      controller[what]({ user, params: { id }, query: {}, tenantDb: db, identityDb: db }, { json: ({ data }) => resolve(data) }, reject);
    });
  }
  const inList = async (id, user) => (await asked("list", user)).find((r) => r.cash_request_id === id);
  const ceo = () => ({ ...t.boss, is_ceo: true, role_ids: [] });
  const clerk = () => ({ ...t.clerk, is_ceo: false, role_ids: [] });

  test("on a chain, the list and the page name the step to answer and who may answer it", isolated(async () => {
    await chainOn("disbursal.requested");
    await chainOn("disbursal.validated");
    const id = await sent();
    const { approval_task_id: task } = await waiting(`cash_request:${id}`);
    const turn = { approval_task_id: task, decision: "approve", may_decide: true, can_override: false };
    expect((await inList(id, ceo())).approval).toMatchObject(turn);
    expect((await asked("get", ceo(), { id })).approval).toMatchObject(turn);
    // Whoever asked for the money is not offered the answer.
    expect((await inList(id, clerk())).approval).toMatchObject({ approval_task_id: task, may_decide: false });

    await answer(`cash_request:${id}`, "approve");
    expect(await status(id)).toBe("VALIDATED");
    const next = await waiting(`cash_request:${id}`);
    expect((await inList(id, ceo())).approval).toMatchObject({ approval_task_id: next.approval_task_id, may_decide: true });
    await answer(`cash_request:${id}`, "approve");
    expect(await inList(id, ceo())).toMatchObject({ status: "APPROVED" });
    expect((await inList(id, ceo())).approval).toBeNull();
  }));

  test("with no chain there is none to name: it is validated and approved on the request itself", isolated(async () => {
    const id = await sent();
    // The answer is given on the request, and the page knows it: nothing is asked of a chain.
    const onRecord = { on_record: true, may_decide: true };
    expect((await inList(id, ceo())).approval).toMatchObject(onRecord);
    expect((await asked("get", ceo(), { id })).approval).toMatchObject(onRecord);
    await t.approveRequest(id);
    expect(await status(id)).toBe("APPROVED");
  }));

  test("refused in its chain, the request is refused, with the reason, and holds nothing any more", isolated(async () => {
    await chainOn("disbursal.requested");
    const id = await sent();
    await answer(`cash_request:${id}`, "reject", "Buy it from the usual shop.");
    expect(await t.requests.get(t.c, id)).toMatchObject({ status: "REJECTED", rejection_reason: "Buy it from the usual shop.", rejected_by: t.boss.user_id });
    expect(await waiting(`cash_request:${id}`)).toBeUndefined();
  }));

  test("an approval the request refuses is not an answer: the step waits, and says why", isolated(async () => {
    const one = async (sql, params) => (await t.c.query(sql, params)).rows[0];
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ('Example Trading') RETURNING client_id");
    const { dossier_id: file } = await one("INSERT INTO dossier (ref, client_id) VALUES ('CHAIN-FILE', $1) RETURNING dossier_id", [client]);
    const { costing_id: costing } = await one("INSERT INTO costing (dossier_id, currency, exchange_rate_to_xaf, status, doc_number) VALUES ($1, 'XAF', 1, 'DRAFT', 'CHAIN-COSTING') RETURNING costing_id", [file]);
    const { costing_line_id: port } = await one("INSERT INTO costing_line (costing_id, line_no, label, qty, unit_cost, is_disbursement) VALUES ($1, 1, 'Port charges', 1, 150000, true) RETURNING costing_line_id", [costing]);
    await t.c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing]);
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      dossierId: file, costingId: costing, category: "OPS", beneficiary: "Port", disbursementMethod: "CASH",
      lines: [{ costing_line_id: port, label: "Port charges", qty: 1, unit_cost: 180000 }], actor: t.clerk,
    });
    await t.requests.transition(t.c, { id, to: "SUBMITTED", entityId: t.ENTITY, overBudgetReason: "The tariff went up", actor: t.clerk });
    await chainOn("disbursal.validated");
    await t.requests.transition(t.c, { id, to: "VALIDATED", entityId: t.ENTITY, actor: t.boss });

    const { approval_task_id: approvalTaskId } = await waiting(`cash_request:${id}`);
    const approving = require("../../src/modules/workflow/workflow.service").actApproval(ofItsOwn(t.c), { approvalTaskId, action: "approve", actor: { ...t.boss, is_ceo: true } });
    await expect(approving).rejects.toMatchObject({ code: "OVER_BUDGET" });
    expect(await status(id)).toBe("VALIDATED");
    expect(await waiting(`cash_request:${id}`)).toBeDefined();
  }));

  test("a loan's repayment refused in its chain can be asked for again", isolated(async () => {
    const loan = await t.running({ principal: 3000000, plan: "PRINCIPAL", due_on: "2026-04-30", penalty_rate: 36 });
    await chainOn("disbursal.requested");
    t.today = "2026-03-10";
    const id = loan.debt_engagement_id;
    const line = { line_id: loan.schedule[0].debt_schedule_line_id };
    const [request] = (await t.loans.ask(t.c, { id, data: line, actor: t.clerk })).requests;
    await answer(`cash_request:${request.cash_request_id}`, "reject", "Not this month.");
    const after = await t.loans.get(t.c, id);
    expect(after.schedule[0]).toMatchObject({ status: "LATE" });
    expect(after.charges.filter((c) => c.kind === "PENALTY")).toEqual([]);
    expect((await t.loans.ask(t.c, { id, data: line, actor: t.clerk })).schedule[0].status).toBe("ASKED");
  }));
});
