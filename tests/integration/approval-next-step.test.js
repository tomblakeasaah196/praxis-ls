"use strict";

/**
 * What an answer led to, as the screen says it to whoever gave it (click tests of
 * 01/01/2027, on a real database). Somebody who decides both steps pressed
 * Approve and was shown Approve again, as if nothing had happened; and "the next
 * person decides now" was said to the very person who had to.
 *
 * A payment request is two chains, one after the other, so its first answer ends
 * a chain while the request still waits. Everything happens in one transaction,
 * rolled back.
 */

const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120000);

d("what an answer led to (real Postgres)", () => {
  const t = loanCase();
  const { isolated, chainOn, waiting } = t;
  let controller;
  let accountants;
  let checkers;

  beforeAll(async () => {
    await t.setUp();
    controller = require("../../src/modules/workflow/workflow.controller");
    const one = async (sql, params) => (await t.c.query(sql, params)).rows[0];
    const roleOf = async (name) => {
      const { role_id: id } = await one("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [name.toUpperCase().replace(/ /g, "_"), name]);
      await t.c.query("INSERT INTO permission (role_id, module_key, can_read, can_validate, can_approve) VALUES ($1, 'MOD-49', true, true, true)", [id]);
      return id;
    };
    accountants = await roleOf("Accountant of the test");
    checkers = await roleOf("Checker of the test");
  });
  afterAll(() => t.tearDown());

  const ceo = () => ({ ...t.boss, is_ceo: true, role_ids: [] });
  const checker = () => ({ ...t.boss, is_ceo: false, role_ids: [checkers] });
  /** The steps of a chain: [kind, role] each. */
  async function steps(eventKey, list) {
    await chainOn(eventKey);
    const { rows: [{ workflow_id: id }] } = await t.c.query(
      "SELECT w.workflow_id FROM workflow w JOIN event_type e USING (event_type_id) WHERE e.key = $1 AND w.is_active", [eventKey]);
    await t.c.query("DELETE FROM workflow_step WHERE workflow_id = $1", [id]);
    for (const [i, [kind, role = null]] of list.entries()) {
      await t.c.query("INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id) VALUES ($1, $2, $3, $4)", [id, (i + 1) * 10, kind, role]);
    }
  }
  async function sent() {
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      category: "OVH", costCenter: "OFFICE", overheadJustification: "Printer paper for the month", beneficiary: "Stationery shop",
      disbursementMethod: "CASH", lines: [{ label: "Paper", qty: 1, unit_cost: 20000, budget_amount: 20000 }], actor: t.clerk,
    });
    await t.requests.transition(t.c, { id, to: "SUBMITTED", entityId: t.ENTITY, actor: t.clerk });
    return `cash_request:${id}`;
  }
  /** What the screen is answered, when this person decides the step that waits. */
  async function answers(ref, action, user, note) {
    const { approval_task_id: id } = await waiting(ref);
    const db = (fn) => fn(t.c);
    return new Promise((resolve, reject) => {
      controller.actApproval({ user, params: { id }, body: { action, note }, tenantDb: db, identityDb: db }, { json: ({ data }) => resolve(data) }, reject);
    });
  }

  test("both steps of one chain are theirs: which one is done, and that the next is theirs too", isolated(async () => {
    await steps("disbursal.requested", [["VALIDATE"], ["APPROVE"]]);
    const ref = await sent();
    expect(await answers(ref, "validate", ceo())).toMatchObject({ advanced: true, entityRef: ref, step: { n: 1, of: 2, next: 2 }, next: { yours: true } });
  }));

  test("the next step is somebody else's: it is named", isolated(async () => {
    await steps("disbursal.requested", [["VALIDATE", checkers], ["APPROVE", accountants]]);
    const ref = await sent();
    expect(await answers(ref, "validate", checker())).toMatchObject({
      step: { n: 1, of: 2, next: 2 }, next: { yours: false, waits_for: "Accountant of the test" },
    });
  }));

  test("a payment request: the chain that checks it ends, and the one that approves it is theirs too", isolated(async () => {
    await steps("disbursal.requested", [["VALIDATE"]]);
    await steps("disbursal.validated", [["APPROVE"]]);
    const ref = await sent();
    const checked = await answers(ref, "validate", ceo());
    expect(checked).toMatchObject({ completed: true, approved: true, next: { yours: true } });
    expect(checked.step).toBeUndefined();
  }));

  test("and when it is not: whoever checked it reads whose turn it is", isolated(async () => {
    await steps("disbursal.requested", [["VALIDATE", checkers]]);
    await steps("disbursal.validated", [["APPROVE", accountants]]);
    const ref = await sent();
    expect(await answers(ref, "validate", checker())).toMatchObject({ completed: true, next: { yours: false, waits_for: "Accountant of the test" } });
  }));

  test("refused, nothing comes next", isolated(async () => {
    await steps("disbursal.requested", [["VALIDATE"], ["APPROVE"]]);
    const ref = await sent();
    expect(await answers(ref, "reject", ceo(), "Two quotes are missing")).toMatchObject({ completed: true, approved: false, next: null });
  }));
});
