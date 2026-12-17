"use strict";

/**
 * Treasury › Financing (Transact restructure §7.4) against a real ledger: the
 * four KPIs and the schedule. One transaction rolled back at the end, the
 * services' BEGIN/COMMIT as savepoints (see treasury-transfer.test.js).
 */

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

function nested(c) {
  let depth = 0;
  const query = (sql, params) => {
    const s = typeof sql === "string" ? sql.trim().toUpperCase() : "";
    if (s === "BEGIN") { depth += 1; return c.query(`SAVEPOINT nest_${depth}`); }
    if (s === "COMMIT") { const n = depth; depth -= 1; return c.query(`RELEASE SAVEPOINT nest_${n}`); }
    if (s === "ROLLBACK") { const n = depth; depth -= 1; return c.query(`ROLLBACK TO SAVEPOINT nest_${n}`); }
    return c.query(sql, params);
  };
  return new Proxy(c, {
    get(target, key) {
      if (key === "query") return query;
      const v = target[key];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

d("financing KPIs and schedule (real Postgres)", () => {
  let pool;
  let raw;
  let client;
  let debt;
  let requests;
  let journal;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const actor = {};

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    debt = require("../../src/modules/finance/debt/debt.service");
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
    await raw.query(
      `UPDATE workflow w SET is_active = false FROM event_type et
        WHERE et.event_type_id = w.event_type_id AND et.key LIKE 'disbursal.%'`,
    );
    // Start from no loans, inside this transaction only.
    await raw.query("DELETE FROM debt_engagement");
    actor.user_id = (await raw.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Financing test', 'x') RETURNING user_id",
      [`financing-${Date.now()}@example.test`],
    )).rows[0].user_id;
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("with no loans, every KPI is zero and there is no next instalment", async () => {
    const s = await debt.summary(client);
    expect(s).toMatchObject({ we_owe: 0, awaiting_approval: { count: 0, amount: 0 }, next_instalment: null, active_count: 0 });
  });

  test("we owe the principal left, the request waits for approval, the next instalment is the first unpaid", async () => {
    const start = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
    const end = new Date(Date.now() + 320 * 864e5).toISOString().slice(0, 10);
    const eng = await debt.createEngagement(client, {
      entityId, lenderKind: "BANK", lenderName: "Financing test bank", principal: 1200000,
      interestRate: 12, startedOn: start, dueOn: end, actor,
    });
    const before = await debt.summary(client);
    expect(before.we_owe).toBe(1200000);
    expect(before.next_instalment).toMatchObject({ debt_engagement_id: eng.debt_engagement_id, overdue: true });

    const cr = await requests.requestPayment(client, {
      sourceKind: "LOAN_REPAYMENT", sourceId: eng.debt_engagement_id, principalPart: 100000, interestPart: 12000, actor,
    });
    expect(cr.status).toBe("SUBMITTED");
    const waiting = await debt.summary(client);
    expect(waiting.awaiting_approval).toEqual({ count: 1, amount: 112000 });
    expect(waiting.we_owe).toBe(1200000);

    const full = await debt.get(client, eng.debt_engagement_id);
    expect(full.schedule.length).toBeGreaterThan(9);
    expect(full.schedule[0].status).toBe("OVERDUE");
    expect(full.schedule.at(-1)).toMatchObject({ due_on: end, balance_after: 0 });

    // A repayment recorded (as a disbursed request records it) moves both.
    await debt.recordRepayment(client, { id: eng.debt_engagement_id, principalPart: full.schedule[0].principal, interestPart: full.schedule[0].interest, paidOn: today, actor });
    const after = await debt.summary(client);
    expect(after.we_owe).toBe(Math.round((1200000 - full.schedule[0].principal) * 100) / 100);
    expect(after.next_instalment.due_on).toBe(full.schedule[1].due_on);
  });

  test("what is owed to us is the ledger's 27, not a stored figure", async () => {
    const before = (await debt.summary(client)).owed_to_us;
    await journal.buildAndInsert(client, {
      journalCode: "OD", entityId, entryDate: today, description: "Loan to staff (test)", sourceDocRef: "test:financing-summary",
      lines: [{ account_code: "275", debit: 50000, credit: 0 }, { account_code: "162", debit: 0, credit: 50000 }],
      validate: true, actor,
    });
    expect((await debt.summary(client)).owed_to_us).toBe(before + 50000);
  });
});
