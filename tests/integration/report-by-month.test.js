"use strict";

/**
 * A month of the books, chosen for a report, is the month its figures cover
 * (real Postgres).
 *
 * The trial balance and the income statement keep the entries of the period
 * they are given. The cash flow and the spend read by dates alone: a chosen
 * month was passed over, and every day in the books came back under its name. A
 * group read by the parent's month found none of the other companies' entries,
 * because each company has months of its own.
 *
 * Everything happens in months nobody uses, inside one transaction that is
 * rolled back. Runs only with DATABASE_URL (search_path = the tenant schema) and
 * TEST_ENTITY_ID, as CI's `migrations` job sets them.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a report asked for by month (real Postgres)", () => {
  const PARENT = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-6);
  let pool;
  let raw;
  let c;
  let sister;
  let january; // the parent's
  let february;
  let reports;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const month = async (entityId, code, from, to) => (await one(
    "INSERT INTO accounting_period (entity_id, code, starts_on, ends_on) VALUES ($1, $2, $3, $4) RETURNING period_id", [entityId, code, from, to],
  )).period_id;
  const run = async (reportKey, params) => (await reports.run(c, { reportKey, params })).data;

  beforeAll(async () => {
    const { Pool } = require("pg");
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    reports = require("../../src/modules/vault/report/report.service");
    const { postWithin } = require("../../src/modules/finance/journal_entry/journal_entry.service");

    sister = (await one(
      "INSERT INTO corporate_entity (code, legal_name, doc_prefix, parent_entity_id, consolidates) VALUES ($1, $2, $3, $4, true) RETURNING entity_id",
      [`MO${tag}`, `Month ${tag}`, `M${tag.slice(-4)}`, PARENT],
    )).entity_id;
    january = await month(PARENT, "2044-01", "2044-01-01", "2044-01-31");
    february = await month(PARENT, "2044-02", "2044-02-01", "2044-02-29");
    await month(sister, "2044-01", "2044-01-01", "2044-01-31");

    const post = (entityId, entryDate, debit, credit, amount) => postWithin(c, {
      entityId, entryDate, journalCode: "OD", description: `Month ${tag}`, sourceDocRef: `month:${tag}`, actor: { user_id: null },
      lines: [{ account_code: debit, debit: amount, credit: 0 }, { account_code: credit, debit: 0, credit: amount }],
    });
    await post(PARENT, "2044-01-10", "5211", "162", 1000000); // a loan received
    await post(PARENT, "2044-02-05", "6221", "5211", 200000); // rent paid
    await post(sister, "2044-01-20", "5211", "162", 100000);
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the cash flow of January is January's, and February opens where it closed", async () => {
    const first = await run("cash_flow", { entityId: PARENT, periodId: january });
    expect(first).toMatchObject({ inflows: 1000000, outflows: 0, financing: 1000000, operating: 0, net_change: 1000000 });
    const byDates = await run("cash_flow", { entityId: PARENT, from: "2044-01-01", to: "2044-01-31" });
    expect({ ...first, period: null }).toEqual({ ...byDates, period: null });

    const second = await run("cash_flow", { entityId: PARENT, periodId: february });
    expect(second).toMatchObject({ opening_cash: first.closing_cash, inflows: 0, outflows: 200000, operating: -200000, outflow_lines: { operating: 200000 } });
  });

  test("a month is one company's, and only the days asked for within it", async () => {
    expect(await run("cash_flow", { periodId: january })).toMatchObject({ inflows: 1000000 }); // the sister's 100,000 stay out
    expect(await run("cash_flow", { periodId: january, from: "2044-01-11" })).toMatchObject({ inflows: 0 });
    expect(await run("cash_flow", { periodId: january, to: "2044-12-31" })).toMatchObject({ inflows: 1000000, outflows: 0 });
    await expect(run("cash_flow", { periodId: "00000000-0000-4000-8000-000000000000" })).rejects.toMatchObject({ code: "NO_PERIOD", status: 404 });
  });

  test("a group's month holds every company's entries, not the parent's alone", async () => {
    const { rows, members } = await run("consolidated_trial_balance", { entityId: PARENT, periodId: january });
    expect(members).toContain(sister);
    expect(rows.find((r) => r.account_code === "5211")).toMatchObject({ debit: 1100000, credit: 0 });
  });

  test("the spend of a month counts its last day, and the company's own orders only", async () => {
    const order = (entityId, at, total) => c.query(
      "INSERT INTO purchase_order (entity_id, status, currency, total_ttc, created_at) VALUES ($1, 'APPROVED_LOCKED', 'XAF', $3, $2)",
      [entityId, at, total],
    );
    await order(PARENT, "2044-01-31T15:00:00Z", 40000);
    await order(PARENT, "2044-02-01T09:00:00Z", 7000);
    await order(sister, "2044-01-15T09:00:00Z", 900);
    expect((await run("procurement_spend", { periodId: january })).purchase_orders).toEqual({ count: 1, total_ttc: 40000 });
  });
});
