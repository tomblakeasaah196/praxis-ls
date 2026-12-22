"use strict";

/**
 * A tax code may name 4111 (clients) or 4011 (suppliers) although both are
 * headings from the first client or supplier on: the entry carries that party's
 * own account. Before 22/12/2026 the Tax screen called those codes broken, and
 * no VAT rate could be changed. A true heading is still refused.
 *
 * Everything runs in a rolled-back transaction. Runs only with DATABASE_URL
 * pointing at a provisioned tenant; self-skips otherwise.
 */
const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("tax codes on the client and supplier accounts", () => {
  let pool;
  let c;
  const repo = require("../../src/modules/master/tax_jurisdiction/tax_jurisdiction.repo");

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("UPDATE chart_of_accounts SET is_postable = false WHERE code IN ('4111', '4011')");
  });
  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  const heading = async () =>
    (await c.query("SELECT code FROM chart_of_accounts WHERE NOT is_postable AND code NOT IN ('4111', '4011') ORDER BY code LIMIT 1")).rows[0]?.code;

  test("both accounts are accepted, a heading is not", async () => {
    const ok = await repo.postableAccountCodes(c);
    expect(ok.has("4111")).toBe(true);
    expect(ok.has("4011")).toBe(true);
    const h = await heading();
    if (h) expect(ok.has(h)).toBe(false);
  });

  test("a code on them is not reported as broken; one on a heading or with a side empty is", async () => {
    const jur = (await c.query("SELECT jurisdiction_id FROM tax_jurisdiction LIMIT 1")).rows[0];
    const h = await heading();
    if (!jur || !h) return; // a tenant without a jurisdiction or a heading has nothing to judge
    const leaf = (await c.query("SELECT code FROM chart_of_accounts WHERE is_postable AND is_active ORDER BY code LIMIT 1")).rows[0].code;
    const add = (code, debit, credit) =>
      c.query(
        `INSERT INTO tax_code (jurisdiction_id, code, kind, rate_percent, effective_from, posts_debit_account, posts_credit_account)
         VALUES ($1, $2, 'VAT', 10, '2026-01-01', $3, $4)`,
        [jur.jurisdiction_id, code, debit, credit],
      );
    await add("ZZ_SALE", "4111", leaf);
    await add("ZZ_PURCHASE", leaf, "4011");
    await add("ZZ_HEADING", h, leaf);
    await add("ZZ_EMPTY", null, leaf);

    for (const only of [null, jur.jurisdiction_id]) {
      const found = Object.fromEntries((await repo.unmappedCodes(c, only)).map((r) => [r.code, r.reason]));
      expect(found.ZZ_SALE).toBeUndefined();
      expect(found.ZZ_PURCHASE).toBeUndefined();
      expect(found.ZZ_HEADING).toBe("NOT_POSTABLE");
      expect(found.ZZ_EMPTY).toBe("MISSING");
    }
  });
});
