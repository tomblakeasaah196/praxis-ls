"use strict";
/**
 * Each lender's and each borrower's own account (finance/debt/debt.accounts),
 * against a real chart of accounts. One transaction, rolled back at the end.
 */
const { nested } = require("../helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("a loan's accounts (real Postgres)", () => {
  let pool;
  let raw;
  let client;
  let accounts;

  const party = async (kind, name) => (await client.query(
    "INSERT INTO debt_party (kind, name) VALUES ($1, $2) RETURNING debt_party_id", [kind, name])).rows[0].debt_party_id;
  const open = (partyId, facility, direction = "BORROWED") => accounts.partyAccount(client, { partyId, direction, facility });
  const row = async (code) => (await client.query("SELECT * FROM chart_of_accounts WHERE code = $1", [code])).rows[0];
  const refused = async (fn) => {
    await raw.query("SAVEPOINT refusal");
    const err = await fn().then(() => null, (e) => e);
    await raw.query("ROLLBACK TO SAVEPOINT refusal");
    return err;
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    accounts = require("../../src/modules/finance/debt/debt.accounts");
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("a bank's term loans share one account under 162, its short credits another under 561", async () => {
    const bank = await party("BANK", "A bank (test)");
    const term = await open(bank, "TERM_LOAN");
    expect(term).toMatch(/^162\d{4}$/);
    expect(await open(bank, "OTHER_CREDIT")).toBe(term);
    const short = await open(bank, "SPOT_LOAN");
    expect(short).toMatch(/^561\d{4}$/);
    expect(await row(term)).toMatchObject({ parent_code: "162", class: 1, normal_balance: "C", is_postable: true, label_fr: "A bank (test)" });
    expect(await row(short)).toMatchObject({ parent_code: "561", class: 5, is_postable: true });
    // The heading adds them up from then on, and takes no entry itself.
    expect((await row("162")).is_postable).toBe(false);
  });

  test("two lenders never share one, and a company of the group has one for both ways", async () => {
    const a = await party("DIRECTOR", "A director (test)");
    const b = await party("DIRECTOR", "Another director (test)");
    const first = await open(a, "PRIVATE_LOAN");
    expect(first).toMatch(/^4621\d{4}$/);
    expect(await open(b, "PRIVATE_LOAN")).not.toBe(first);
    const group = await party("RELATED", "A group company (test)");
    const borrowed = await open(group, "PRIVATE_LOAN");
    expect(borrowed).toMatch(/^466\d{4}$/);
    expect(await open(group, "PRIVATE_LOAN", "LENT")).toBe(borrowed);
    expect(await open(await party("OTHER", "A borrower (test)"), "PRIVATE_LOAN", "LENT")).toMatch(/^271\d{4}$/);
  });

  test("the company's own settings choose the heading", async () => {
    await raw.query("SAVEPOINT settings");
    await raw.query(
      `INSERT INTO setting (section, key, value) VALUES ('finance', 'accounts', '{"loan_other": "162"}'::jsonb)
       ON CONFLICT (section, key) DO UPDATE SET value = setting.value || '{"loan_other": "162"}'::jsonb`);
    expect(await open(await party("TONTINE", "A savings group (test)"), "PRIVATE_LOAN")).toMatch(/^162\d{4}$/);
    await raw.query("ROLLBACK TO SAVEPOINT settings");
  });

  test("a heading that is missing or closed is refused, and named", async () => {
    const lessor = await party("OTHER", "A lessor (test)");
    const missing = await refused(async () => {
      await raw.query("DELETE FROM chart_of_accounts WHERE code = '173'");
      return open(lessor, "LEASE");
    });
    expect(missing).toMatchObject({ code: "ACCOUNT_MISSING", status: 422 });
    expect(missing.message).toContain("173");
    const closed = await refused(async () => {
      await raw.query("UPDATE chart_of_accounts SET is_active = false WHERE code = '173'");
      return open(lessor, "LEASE");
    });
    expect(closed.code).toBe("ACCOUNT_CLOSED");
  });

  test("the interest account must be one that takes entries", async () => {
    expect(await accounts.usableRole(client, "loan_interest")).toBe("671");
    expect(await accounts.usableRole(client, "loan_income")).toBe("771");
    expect(await refused(() => accounts.usable(client, "67"))).toMatchObject({ code: "ACCOUNT_IS_A_HEADING", status: 422 });
  });
});
