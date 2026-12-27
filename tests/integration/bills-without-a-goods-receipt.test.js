"use strict";

/**
 * "Invoice without goods receipt" warns only about a supplier's bill on a
 * purchase order (owner, 25/12/2026): a bill with no order, such as rent or a
 * carrier's fee, waits for no goods. A warning raised before the rule closes by
 * itself at the next run.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema), like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const RULE = "procurement.unmatched";
const d = process.env.DATABASE_URL ? describe : describe.skip;

d("a supplier's bill and its goods receipt (real Postgres)", () => {
  const flags = require("../../src/modules/vault/compliance_flag/compliance_flag.service");
  let pool;
  let raw;
  let c;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `supplier_invoice:${id}`;
  const order = async () => (await one("INSERT INTO purchase_order (status) VALUES ('APPROVED_LOCKED') RETURNING po_id")).po_id;
  const receipt = (po, matched) => c.query("INSERT INTO goods_received_note (po_id, three_way_matched) VALUES ($1, $2)", [po, matched]);
  const bill = async (po, status = "POSTED_LOCKED") =>
    (await one("INSERT INTO supplier_invoice (po_id, status) VALUES ($1, $2) RETURNING supplier_invoice_id", [po, status])).supplier_invoice_id;
  const warned = async (id) =>
    Number((await one("SELECT count(*) AS n FROM compliance_flag WHERE rule_key = $1 AND entity_ref = $2 AND resolved_at IS NULL", [RULE, ref(id)])).n);
  const check = () => flags.run(c, { rules: [RULE] });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("a bill with no order raises nothing", async () => {
    const id = await bill(null);
    await check();
    expect(await warned(id)).toBe(0);
  });

  test("a warning raised before for a bill with no order closes at the next run", async () => {
    const id = await bill(null);
    await c.query("INSERT INTO compliance_flag (rule_key, entity_ref, severity, message) VALUES ($1, $2, 'WARN', 'Posted supplier invoice without a matched GRN')", [RULE, ref(id)]);
    expect(await warned(id)).toBe(1);
    await check();
    expect(await warned(id)).toBe(0);
  });

  test("a bill on an order whose goods are not received, or not matched, is warned about", async () => {
    const nothing = await bill(await order());
    const po = await order();
    await receipt(po, false);
    const unmatched = await bill(po);
    await check();
    expect(await warned(nothing)).toBe(1);
    expect(await warned(unmatched)).toBe(1);
  });

  test("the warning goes once the goods are received and matched", async () => {
    const po = await order();
    const id = await bill(po);
    await check();
    expect(await warned(id)).toBe(1);
    await receipt(po, true);
    await check();
    expect(await warned(id)).toBe(0);
  });

  test("a bill not posted yet is not warned about", async () => {
    const id = await bill(await order(), "DRAFT");
    await check();
    expect(await warned(id)).toBe(0);
  });
});
