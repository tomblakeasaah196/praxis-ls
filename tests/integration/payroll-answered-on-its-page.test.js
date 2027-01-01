"use strict";

/**
 * A submitted payroll says whose answer it waits for, and whether whoever reads
 * it may give it (APP-50), against a REAL Postgres.
 *
 * With no approval chain the Approvals list only opens the run, because its own
 * route decides it. The run said no more than "something waits", so its page hid
 * Approve and Reject and sent the reader back to the list: nobody could answer.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a payroll is answered on its own page (real Postgres)", () => {
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let raw;
  let c;
  let payroll;
  let controller;
  let clerk;
  let boss;
  let company;
  let month = 0;
  const { chainOn, waiting, answer } = approvalChain(() => c, () => boss);

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `payroll_run:${id}`;
  const ceo = () => ({ ...boss, is_ceo: true, role_ids: [] });
  const reader = () => ({ ...clerk, is_ceo: false, role_ids: [] });

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }
  /** What the page answers this reader. */
  function page(id, user) {
    const db = (fn) => fn(c);
    return new Promise((resolve, reject) => {
      controller.get({ user, params: { id }, query: {}, tenantDb: db, identityDb: db }, { json: ({ data }) => resolve(data) }, reject);
    });
  }
  /** A computed month of a company with no staff: nobody's pay can have changed since. */
  async function computed() {
    month += 1;
    return (await one(
      "INSERT INTO payroll_run (entity_id, period_code, status) VALUES ($1, $2, 'COMPUTED') RETURNING payroll_run_id",
      [company, `2044-0${month}`],
    )).payroll_run_id;
  }
  /** The approver, with a role that holds this one right on payroll. */
  async function holding(right) {
    const { role_id: role } = await one("INSERT INTO role (code, name) VALUES ($1, $2) RETURNING role_id", [`PAY_${right}_${tag}`, `Payroll ${right} ${tag}`]);
    await c.query(`INSERT INTO permission (role_id, module_key, ${right}) VALUES ($1, 'MOD-17', true)`, [role]);
    return { ...boss, is_ceo: false, role_ids: [role] };
  }
  const move = (id, status, actor = clerk) => payroll.setStatus(c, { id, status, actor });

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    payroll = require("../../src/modules/hr/payroll/payroll.service");
    controller = require("../../src/modules/hr/payroll/payroll.controller");
    await raw.query("UPDATE workflow SET is_active = false");
    const person = async (who) => one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
      [`${who}.${tag}@example.test`, `${who} ${tag}`],
    );
    company = (await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('ZZP', 'Payroll Page Test', 'CM') RETURNING entity_id")).entity_id;
    clerk = await person("clerk");
    boss = await person("approver");
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("with no chain it says the run is decided on the page itself, and there it is", () => isolated(async () => {
    const id = await computed();
    expect((await page(id, ceo())).approval).toBeNull();
    await move(id, "SUBMITTED");
    // The Approvals list cannot answer it.
    await raw.query("SAVEPOINT list");
    await expect(answer(ref(id), "approve")).rejects.toMatchObject({ code: "DECIDE_ON_RECORD" });
    await raw.query("ROLLBACK TO SAVEPOINT list");
    expect((await page(id, ceo())).approval).toMatchObject({ on_record: true, may_decide: true });
    // Somebody whose role approves payroll, and somebody whose role only reads it.
    expect((await page(id, await holding("can_approve"))).approval).toMatchObject({ may_decide: true, can_override: false });
    expect((await page(id, await holding("can_read"))).approval).toMatchObject({ may_decide: false });
    await move(id, "APPROVED", boss);
    expect(await page(id, ceo())).toMatchObject({ status: "APPROVED", approval: null });
  }));

  test("with no chain, whoever submitted it still does not approve it; the CEO may, and it is written down", () => isolated(async () => {
    const id = await computed();
    await move(id, "SUBMITTED");
    await raw.query("SAVEPOINT own");
    await expect(move(id, "APPROVED", { ...clerk, is_ceo: false })).rejects.toMatchObject({ code: "SELF_APPROVAL", status: 403 });
    await raw.query("ROLLBACK TO SAVEPOINT own");
    expect((await page(id, reader())).approval).toMatchObject({ on_record: true, may_decide: false });

    const own = await computed();
    await move(own, "SUBMITTED", ceo());
    expect((await page(own, ceo())).approval).toMatchObject({ may_decide: true, can_override: true });
    await move(own, "APPROVED", ceo());
    const { n } = await one("SELECT count(*)::int AS n FROM immutable_ledger WHERE entity_ref = $1 AND action = 'approval.ceo_override'", [ref(own)]);
    expect(n).toBe(1);
  }));

  test("on a chain it names the step that waits, and who may answer it there", () => isolated(async () => {
    await chainOn("payroll.submitted");
    const id = await computed();
    await move(id, "SUBMITTED");
    const { approval_task_id: task } = await waiting(ref(id));
    expect((await page(id, ceo())).approval).toMatchObject({ approval_task_id: task, decision: "approve", on_record: false, may_decide: true });
    // Whoever submitted it reads whose turn it is, and has no answer to give.
    expect((await page(id, reader())).approval).toMatchObject({ approval_task_id: task, may_decide: false });
    await answer(ref(id), "approve");
    expect(await page(id, ceo())).toMatchObject({ status: "APPROVED", approval: null });
  }));

  test("sent back by its approver, it says why and waits for nobody", () => isolated(async () => {
    await chainOn("payroll.submitted");
    const id = await computed();
    await move(id, "SUBMITTED");
    await answer(ref(id), "reject", "The bonus of March is missing");
    expect(await page(id, ceo())).toMatchObject({ status: "COMPUTED", approval: null, last_rejection: { note: "The bonus of March is missing" } });
  }));
});
