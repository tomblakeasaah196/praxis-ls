"use strict";

/**
 * Every list, asked for every order its page offers, on a REAL database
 * (owner, 30/12/2026).
 *
 * The orders are SQL written by hand, one line in each list: a column renamed,
 * an alias missing from one of two joined tables, a date that is not in the
 * SELECT of a DISTINCT, and the page answers an error the day somebody sorts
 * it. Nothing else runs them. For each list of tests/helpers/register-lists.js:
 *
 *   - every name it takes reads, the first way and the other, a page at a time;
 *   - each row says the day a person last changed it, and that day sorts it;
 *   - a name it does not know is refused.
 *
 * That the right RECORD comes first is register-pages.test.js, on 60 of each.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. It writes nothing.
 */

const LISTS = require("../helpers/register-lists");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("every list, in every order (real Postgres)", () => {
  let pool;
  let c;
  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    // Nobody's side of the books: every row is read.
    await c.query("SELECT set_config('praxis.viewer', 'system', true)");
  }, 60000);
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });
  // One that fails must not fail the rest.
  beforeEach(() => c.query("SAVEPOINT one_list"));
  afterEach(() => c.query("ROLLBACK TO SAVEPOINT one_list"));

  describe.each(Object.entries(LISTS))("%s", (_path, { list, sorts }) => {
    const rows = async (q) => {
      const out = await list(c, { limit: 50, offset: 0, ...q });
      return Array.isArray(out) ? out : out.rows;
    };

    test.each([undefined, ...["changed_at", ...sorts].flatMap((name) => [name, `-${name}`])])("reads by %s", async (sort) => {
      const page = await rows({ sort });
      for (const row of page) expect(row).toHaveProperty("changed_at");
      await rows({ sort, offset: 50 });
    });

    test("the last changed first, or last", async () => {
      const days = async (sort) => (await rows({ sort })).map((r) => (r.changed_at ? new Date(r.changed_at).getTime() : null));
      // A record that keeps no day comes after those that do, either way.
      const known = (list_) => list_.filter((t) => t !== null);
      for (const [sort, way] of [["-changed_at", -1], ["changed_at", 1]]) {
        // eslint-disable-next-line no-await-in-loop
        const read = await days(sort);
        expect(read).toEqual([...known(read).sort((a, b) => way * (a - b)), ...read.filter((t) => t === null)]);
      }
    });

    test("refuses an order it does not know", async () => {
      await expect(rows({ sort: "nonsense" })).rejects.toMatchObject({ code: "INVALID_SORT", status: 422 });
    });
  });
});
