"use strict";

/**
 * Who asked for a request that two chains decide one after the other, against a
 * REAL Postgres.
 *
 * A cash request is validated, then approved. The approver of the first leg
 * opens the second, and did not ask for the money: named as the one who did,
 * they would get the requester's messages and be refused the second leg. It has
 * to hold when the request was sent back and submitted again, by a colleague
 * this time: then the colleague is the one who asks.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema), as CI's `migrations` job sets
 * it; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("the next leg of a cash request (real Postgres)", () => {
  const tag = `${Date.now()}`.slice(-7);
  let pool;
  let raw;
  let c;
  let requests;
  let clerk;
  let colleague;
  let boss;

  const { chainOn, waiting, answer } = approvalChain(() => c, () => boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const draft = async () => (await requests.createDraft(c, {
    category: "OVH", costCenter: "OFFICE", overheadJustification: "Printer paper for the month",
    beneficiary: "Stationery shop", disbursementMethod: "CASH", lines: [{ label: "Paper", amount: 20000 }], actor: clerk,
  })).cash_request_id;
  /** Who was told of the last decision on it. */
  const told = async (ref, event) => (await c.query(
    "SELECT DISTINCT user_id FROM notification WHERE entity_ref = $1 AND event_type_key = $2", [ref, event],
  )).rows.map((r) => r.user_id).sort();

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    await raw.query("UPDATE workflow SET is_active = false");
    const person = async (who) => one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
      [`${who}.${tag}@example.test`, `${who} ${tag}`],
    );
    clerk = await person("clerk");
    colleague = await person("colleague");
    boss = await person("approver");
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("is asked for by whoever submitted it this time, never by the approver who opened it", () => isolated(async () => {
    await chainOn("disbursal.requested");
    await chainOn("disbursal.validated");
    const id = await draft();
    const ref = `cash_request:${id}`;
    const move = (to, actor) => requests.transition(c, { id, to, actor });
    const status = async () => (await requests.get(c, id)).status;
    const askedBy = async () => (await waiting(ref)).requested_by;
    /** One transaction has one clock, so what is done so far moves an hour back. */
    const anHourLater = () => c.query(
      "UPDATE approval_task SET created_at = created_at - interval '1 hour', acted_at = acted_at - interval '1 hour' WHERE entity_ref = $1", [ref],
    );

    await move("SUBMITTED", clerk);
    expect(await askedBy()).toBe(clerk.user_id);
    await answer(ref, "approve");
    expect(await status()).toBe("VALIDATED");
    expect(await askedBy()).toBe(clerk.user_id);
    await anHourLater();

    // Refused on the second leg, reopened, and submitted again by a colleague.
    await answer(ref, "reject", "Buy it from the usual shop.");
    expect(await told(ref, "approval.rejected")).toEqual([clerk.user_id]);
    // Refused in its chain, the request is refused: nobody has to say it twice (INV-42).
    expect(await status()).toBe("REJECTED");
    await move("DRAFT", clerk);
    await anHourLater();
    await move("SUBMITTED", colleague);
    expect(await askedBy()).toBe(colleague.user_id);
    await answer(ref, "approve");
    await anHourLater();

    // The second leg again: the approver of the first may answer it.
    expect(await status()).toBe("VALIDATED");
    expect(await askedBy()).toBe(colleague.user_id);
    await answer(ref, "approve");
    expect(await status()).toBe("APPROVED");
    // Both who asked hear it: the clerk whose request it is, and the colleague who sent it this time.
    expect(await told(ref, "approval.approved")).toEqual([clerk.user_id, colleague.user_id].sort());
  }));

  test("with no chain of its own it is still asked for by whoever submitted it", () => isolated(async () => {
    await chainOn("disbursal.requested");
    const id = await draft();
    const ref = `cash_request:${id}`;
    await requests.transition(c, { id, to: "SUBMITTED", actor: clerk });
    await answer(ref, "approve");
    expect(await waiting(ref)).toMatchObject({ workflow_id: null, requested_by: clerk.user_id });
  }));
});
