"use strict";

/**
 * Treasury › Financing (Transact restructure §7.4, BIL-11) against a real
 * ledger: its figures and the repayment table. One transaction rolled back at the end, the
 * services' BEGIN/COMMIT as savepoints (see treasury-transfer.test.js).
 */

const bankLoan = require("./helpers/bank-loan");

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
  let bank;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const actor = {};
  // Whoever asks for the money does not approve it (D4).
  const boss = {};

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    debt = require("../../src/modules/finance/debt/debt.service");
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
    await raw.query(
      `UPDATE workflow w SET is_active = false FROM event_type et
        WHERE et.event_type_id = w.event_type_id AND et.key LIKE 'disbursal.%'`,
    );
    const { treasury_category_id: categoryId } = (await raw.query("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'")).rows[0];
    bank = await require("../../src/modules/master/treasury_account/treasury_account.service").create(client, {
      entityId, categoryId, actor, label: "Financing test bank", currency: "XAF", opening_balance: 0,
    });
    // Start from no loans, inside this transaction only.
    await raw.query("DELETE FROM debt_engagement");
    for (const [person, name] of [[actor, "financing"], [boss, "financing-boss"]]) {
      person.user_id = (await raw.query(
        "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Financing test', 'x') RETURNING user_id",
        [`${name}-${Date.now()}@example.test`],
      )).rows[0].user_id;
    }
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("with no loans, every KPI is zero and there is no next payment", async () => {
    expect(await debt.summary(client)).toMatchObject({
      we_owe: 0, owed_to_us: 0, guaranteed: 0, awaiting_approval: { count: 0, amount: 0 }, next_payment: null, next_receipt: null, active_count: 0, lent_count: 0, unconverted: [],
    });
  });

  test("we owe the principal left, the request waits for approval, the next payment is the first unpaid", async () => {
    const start = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
    const end = new Date(Date.now() + 320 * 864e5).toISOString().slice(0, 10);
    await raw.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, date_trunc('month', $3::date)::date, (date_trunc('month', $3::date) + interval '1 month - 1 day')::date, 'OPEN') ON CONFLICT DO NOTHING", [entityId, start.slice(0, 7), start]);
    const eng = await bankLoan(client, { entityId, into: bank, principal: 1200000, interest_rate: 12, on: start, due_on: end });
    const before = await debt.summary(client);
    expect(before).toMatchObject({ we_owe: 1200000, active_count: 1 });
    expect(before.next_payment).toMatchObject({ debt_engagement_id: eng.debt_engagement_id, late: true });

    const cr = await requests.requestPayment(client, {
      sourceKind: "LOAN_REPAYMENT", sourceId: eng.debt_engagement_id, principalPart: 100000, interestPart: 12000, actor,
    });
    expect(cr.status).toBe("SUBMITTED");
    const waiting = await debt.summary(client);
    expect(waiting.awaiting_approval).toEqual({ count: 1, amount: 112000 });
    expect(waiting.we_owe).toBe(1200000);

    const full = await debt.get(client, eng.debt_engagement_id);
    expect(full.schedule.length).toBeGreaterThan(9);
    expect(full.schedule[0].status).toBe("LATE");
    expect(full.schedule.at(-1).due_on).toBe(end);
    expect(full.schedule.reduce((a, l) => a + l.principal, 0)).toBe(1200000);

    // That request refused, the first payment is asked for and paid: it moves both.
    await requests.transition(client, { id: cr.cash_request_id, to: "REJECTED", reason: "Asked again below", actor });
    const { requests: [asked] } = await debt.ask(client, { id: eng.debt_engagement_id, data: { line_id: full.schedule[0].debt_schedule_line_id }, actor });
    await requests.transition(client, { id: asked.cash_request_id, to: "VALIDATED", actor: boss });
    await requests.transition(client, { id: asked.cash_request_id, to: "APPROVED", actor: boss });
    await requests.disburse(client, { id: asked.cash_request_id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    const after = await debt.summary(client);
    expect(after.we_owe).toBe(Math.round((1200000 - full.schedule[0].principal) * 100) / 100);
    expect(after.next_payment.due_on).toBe(full.schedule[1].due_on);
  });

  test("what is owed to us is the loans we granted: a deposit paid is not one of them", async () => {
    const before = (await debt.summary(client)).owed_to_us;
    await journal.buildAndInsert(client, {
      journalCode: "OD", entityId, entryDate: today, description: "Deposit on the office (test)", sourceDocRef: "test:financing-summary",
      lines: [{ account_code: "275", debit: 50000, credit: 0 }, { account_code: "4621", debit: 0, credit: 50000 }],
      validate: true, actor,
    });
    expect((await debt.summary(client)).owed_to_us).toBe(before);
    await raw.query(
      "INSERT INTO debt_engagement (entity_id, direction, facility, lender_kind, lender_name, principal, currency, status, started_on) VALUES ($1, 'LENT', 'PRIVATE_LOAN', 'OTHER', 'Example Borrower', 50000, 'XAF', 'ACTIVE', $2)",
      [entityId, today],
    );
    expect(await debt.summary(client)).toMatchObject({ owed_to_us: before + 50000, lent_count: 1 });
  });
});
