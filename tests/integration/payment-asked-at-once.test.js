"use strict";

/**
 * Two people press Request Payment on the same record in the same second
 * (INV-59), against a REAL Postgres: the money is asked for once.
 *
 * Each request read what was already asked before the other had written its own,
 * so both asked for all of it. Two connections are needed to show it, and what
 * they share must be saved. The other suites run on the same database meanwhile:
 * each test takes back what it saved, and its requests carry numbers of their
 * own, so no other suite waits for a number or finds its own taken.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema) and
 * TEST_ENTITY_ID, as CI's `migrations` job sets them; skipped otherwise.
 */

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a payment asked for by two people at once (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const TOTAL = 1192500;
  const actor = { user_id: null };

  let pool;
  let requests;
  let supplier;
  let numbered = 0;
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0];

  /** An approved order of 1,192,500. */
  const ordered = async () => (await one(
    `INSERT INTO purchase_order (supplier_id, supplier_name, entity_id, currency, status, doc_number, total_ht, total_vat, total_ttc)
     VALUES ($1, $2, $3, 'XAF', 'APPROVED_LOCKED', $4, 1000000, 192500, $5) RETURNING po_id`,
    [supplier, `At Once ${tag}`, ENTITY, `PO-ONCE-${tag}-${(numbered += 1)}`, TOTAL],
  )).po_id;
  /** Its bill for all of it, owed. */
  const billed = async (poId) => (await one(
    `INSERT INTO supplier_invoice (supplier_id, po_id, entity_id, currency, status, amount_ht, vat_total, amount_ttc, invoice_date)
     VALUES ($1, $2, $3, 'XAF', 'POSTED_LOCKED', 1000000, 192500, $4, '2043-05-10') RETURNING supplier_invoice_id`,
    [supplier, poId, ENTITY, TOTAL],
  )).supplier_invoice_id;

  /** One person's click, on a connection of their own. */
  async function ask(sourceKind, sourceId) {
    const client = await pool.connect();
    try {
      return await requests.requestPayment(client, { sourceKind, sourceId, actor });
    } finally {
      client.release();
    }
  }
  const askedFor = async (ids) => Number((await one(
    "SELECT COALESCE(SUM(amount), 0) AS n FROM cash_request WHERE source_id = ANY($1) AND status <> 'REJECTED'", [ids])).n);

  /** The requests with what they left on others' lists (their lines go with them), then what they were for. */
  async function takeBack(ids) {
    const { rows } = await pool.query("SELECT 'cash_request:' || cash_request_id AS ref FROM cash_request WHERE source_id = ANY($1)", [ids]);
    for (const table of ["approval_task", "document_vault"]) await pool.query(`DELETE FROM ${table} WHERE entity_ref = ANY($1)`, [rows.map((r) => r.ref)]);
    await pool.query("DELETE FROM cash_request WHERE source_id = ANY($1)", [ids]);
    await pool.query("DELETE FROM supplier_invoice WHERE supplier_invoice_id = ANY($1)", [ids]);
    await pool.query("DELETE FROM purchase_order WHERE po_id = ANY($1)", [ids]);
  }

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    jest.spyOn(require("../../src/services/documents/numbering.service"), "allocate").mockImplementation(async () => {
      numbered += 1;
      return { number: `ONCE-${tag}-${numbered}`, seq: numbered, year: 2043 };
    });
    supplier = (await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`, [`At Once ${tag}`, ENTITY])).supplier_id;
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (!pool) return;
    await pool.query("DELETE FROM supplier_master WHERE supplier_id = $1", [supplier]);
    await pool.end();
  });

  /** One of them asks for all of it, and the others are told so. */
  async function askedOnce(clicks, ids) {
    try {
      const out = await Promise.allSettled(clicks.map(([kind, id]) => ask(kind, id)));
      expect(await askedFor(ids)).toBe(TOTAL);
      expect(out.filter((o) => o.status === "fulfilled")).toHaveLength(1);
      for (const { reason } of out.filter((o) => o.status === "rejected")) expect(reason).toMatchObject({ status: 409 });
    } finally {
      await takeBack(ids);
    }
  }

  test("two clicks on one order ask for it once, and the second is told it is asked for", async () => {
    const po = await ordered();
    await askedOnce([["PURCHASE_ORDER", po], ["PURCHASE_ORDER", po]], [po]);
  }, 30000);

  test("nor do an order and its bill ask for the same money, each from its own page", async () => {
    const po = await ordered();
    const bill = await billed(po);
    await askedOnce([["SUPPLIER_INVOICE", bill], ["SUPPLIER_INVOICE", bill], ["PURCHASE_ORDER", po]], [po, bill]);
  }, 30000);
});
