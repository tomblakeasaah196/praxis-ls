"use strict";

/**
 * Two people press the same step of one record at the same moment (1 January
 * 2027). The record is held while it is decided and read again, so the step is
 * taken once and the second person is told. A purchase order and a purchase
 * request have their own suite (decided-at-once), for the number they take.
 *
 * This runs on two connections and commits, against a real Postgres, and takes
 * what it made away at the end.
 *
 * Needs DATABASE_URL and TEST_ENTITY_ID; self-skips otherwise.
 */

const crypto = require("node:crypto");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const assets = require("../../src/modules/finance/asset/asset.service");
const taxes = require("../../src/modules/finance/tax_declaration/tax_declaration.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const ENTITY = process.env.TEST_ENTITY_ID;
const actor = {};
let returns = 0;

/** Each step: the record it is taken on, what it does, and what the second person is told. */
const STEPS = [
  ["an asset is disposed of", {
    table: "asset", pk: "asset_id", event: "asset.disposed", refused: "ALREADY_DISPOSED",
    make: (c) => c.query("INSERT INTO asset (label, entity_id, acquisition_cost, acquired_on, useful_life_months, method) VALUES ($1, $2, 1200000, '2026-01-01', 12, 'LINEAR') RETURNING asset_id AS id", [`Truck ${tag}`, ENTITY]),
    take: (c, id) => assets.dispose(c, { id, actor }),
  }],
  ["a tax return is filed", {
    table: "tax_declaration", pk: "tax_declaration_id", event: "tax_declaration.filed", refused: "BAD_STATE",
    make: (c) => c.query("INSERT INTO tax_declaration (entity_id, kind, period_code, status, amount_due) VALUES ($1, 'TVA', $2, 'APPROVED', 1000) RETURNING tax_declaration_id AS id", [ENTITY, `T-${tag}-${(returns += 1)}`]),
    take: (c, id) => taxes.submitDeclaration(c, { id, filedRef: `REF-${Math.random()}`, actor }),
  }],
];

d("one step, pressed by two people at once (real Postgres)", () => {
  let pool;
  let a;
  let b;
  const made = [];

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c search_path=live,public" });
    [a, b] = [await pool.connect(), await pool.connect()];
    for (const c of [a, b]) await c.query("SET search_path = live, public");
  });
  afterAll(async () => {
    if (!pool) return;
    for (const { table, pk, id } of made.reverse()) {
      await a.query("DELETE FROM approval_task WHERE entity_ref = $1", [`${table}:${id}`]);
      await a.query(`DELETE FROM ${table} WHERE ${pk} = $1`, [id]);
    }
    a.release();
    b.release();
    await pool.end();
  });

  test.each(STEPS)("%s once", async (_name, { table, pk, event, refused, make, take }) => {
    for (let round = 0; round < 5; round += 1) {
      const { id } = (await make(a)).rows[0];
      made.push({ table, pk, id });
      const results = await Promise.allSettled([a, b].map((c) => take(c, id)));
      expect(results.map((r) => (r.status === "fulfilled" ? "done" : r.reason.code || r.reason.message)).sort()).toEqual([refused, "done"].sort());
      const { rows } = await a.query("SELECT count(*)::int AS n FROM event_log WHERE entity_ref LIKE $1 AND event_type_key = $2", [`%:${id}`, event]);
      expect(rows[0].n).toBe(1);
    }
  });
});
