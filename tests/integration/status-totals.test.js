"use strict";

/**
 * The totals above a list that filter it when they are pressed, on a real
 * database (owner, 31/12/2026: search, clickable totals, newest first, page by
 * page, on every list).
 *
 *   - pressing one keeps only its records, and leaves the others countable;
 *   - what is typed in the search narrows the totals with the list;
 *   - what a total says is what its list then holds.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise. Everything happens in one transaction that is rolled back.
 */

const d = process.env.DATABASE_URL ? describe : describe.skip;
const at = (p) => require(`../../src/modules/${p}`);
const MARK = "ZZTOTALS";

/** seed: the statements; by: the filter its page sends; totals: what the seed makes under the mark. */
const LISTS = {
  "contracts, by the term an engagement stands at today": {
    seed: async (c) => {
      const { rows: [who] } = await c.query(`INSERT INTO employee (full_name) VALUES ('${MARK} Person') RETURNING employee_id`);
      const add = (kind, status, on) => c.query(
        "INSERT INTO hr_contract (employee_id, kind, status, effective_on) VALUES ($1, $2, $3, $4)", [who.employee_id, kind, status, on]);
      // One engagement renewed: signed until today, its renewal still a draft.
      await add("EMPLOYMENT", "SIGNED", "2025-01-01");
      await add("EMPLOYMENT", "DRAFT", "2027-01-01");
      await add("INTERNSHIP", "ENDED", "2024-01-01");
    },
    page: (c, q) => at("hr/hr_contract/hr_contract.service").listPage(c, q),
    by: "status",
    // The renewed engagement is ONE row and it is a draft; both its terms come with it.
    totals: { all: 2, draft: 1, issued: 0, signed: 0, ended: 1 },
    held: { DRAFT: 1, ENDED: 1, SIGNED: 0 },
  },
  "training sessions": {
    seed: (c) => c.query(
      `INSERT INTO training (title, status, starts_at) VALUES
         ('${MARK} one', 'SCHEDULED', now() + interval '2 days'), ('${MARK} two', 'SCHEDULED', now() + interval '3 days'),
         ('${MARK} three', 'DONE', now() - interval '3 days')`),
    page: async (c, q) => {
      const rows = await at("hr/training/training.service").list(c, q);
      return { rows, total: rows._total, figures: rows._figures };
    },
    by: "status",
    totals: { all: 3, scheduled: 2, live: 0, done: 1, cancelled: 0 },
    held: { SCHEDULED: 2, DONE: 1, LIVE: 0 },
  },
  "articles of the website, by where each stands": {
    seed: (c) => c.query(
      `INSERT INTO insight_article (title_en, slug_en, is_published, published_at) VALUES
         ('${MARK} live', 'zz-totals-1', true, now() - interval '1 day'),
         ('${MARK} ahead', 'zz-totals-2', true, now() + interval '30 days'),
         ('${MARK} draft', 'zz-totals-3', false, NULL), ('${MARK} dated draft', 'zz-totals-4', false, now() - interval '1 day')`),
    page: (c, q) => at("content/insight/insight.service").listPage(c, q),
    by: "state",
    totals: { all: 4, published: 1, scheduled: 1, draft: 2 },
    held: { PUBLISHED: 1, SCHEDULED: 1, DRAFT: 2 },
  },
};

d("the totals above a list (real Postgres)", () => {
  let pool;
  let c;
  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SELECT set_config('praxis.viewer', 'system', true)");
  }, 60000);
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("SAVEPOINT one_list"));
  afterEach(() => c.query("ROLLBACK TO SAVEPOINT one_list"));

  test.each(Object.entries(LISTS))("%s", async (_name, { seed, page, by, totals, held }) => {
    await seed(c);
    const read = (q) => page(c, { q: MARK, limit: "50", offset: "0", ...q });
    const whole = await read({});
    expect(whole.figures).toEqual(totals);
    expect(whole.total).toBe(totals.all);
    for (const [status, n] of Object.entries(held)) {
      const kept = await read({ [by]: status });
      expect([status, kept.total]).toEqual([status, n]);
      // The others can still be pressed.
      expect(kept.figures).toEqual(totals);
    }
    expect((await read({ q: "nothing says this" })).figures.all).toBe(0);
  });
});
