"use strict";

/**
 * The charges a sea import's costing starts with, against a real Postgres
 * (COST-6): what the seeds left ticked, and that a company's retired or renamed
 * charge is left alone. In a transaction that is rolled back; runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI's `migrations` job sets them.
 */

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a sea import's core charges (real Postgres)", () => {
  let pool;
  let c;
  const many = async (sql, params = []) => (await c.query(sql, params)).rows;
  const ticked = async (service) =>
    (await many(
      `SELECT DISTINCT split_part(di.label_en, ' (', 1) AS name
         FROM service_type_dictionary_item sti
         JOIN dictionary_item di USING (dictionary_item_id) JOIN service_type st USING (service_type_id)
        WHERE st.key = $1 AND sti.tier = 'BASIC' AND di.is_active`,
      [service],
    )).map((r) => r.name);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));

  test.each(["SEA_FREIGHT_IMPORT", "END_TO_END_SEA_FREIGHT"])("%s ticks the owner's eleven charges", async (service) => {
    const names = await ticked(service);
    expect(names).toEqual(expect.arrayContaining([
      "File Opening", "Cargo Pick-Up", "Origin Charges", "Ocean Freight", "Port Charges", "Terminal Handling Charges",
      "Customs Inspection", "Customs Duties & Taxes", "Customs Clearance", "Inland Freight",
    ]));
    expect(names.some((n) => /^Staff Transport/.test(n))).toBe(true);
    expect(names).not.toContain("Documentation Fee");
  });

  test("a second run writes nothing, and a retired charge stays out", async () => {
    expect(await many("SELECT * FROM sea_import_core_charges()")).toEqual([]);
    await c.query("UPDATE dictionary_item SET is_active = false WHERE label_en ILIKE 'Customs Inspection%'");
    await c.query("UPDATE service_type_dictionary_item SET tier = 'ADVANCED'");
    const done = await many("SELECT * FROM sea_import_core_charges()");
    expect(done.some((r) => /^Origin Charges/.test(r.item_label))).toBe(true);
    expect(done.some((r) => /^Customs Inspection/.test(r.item_label))).toBe(false);
  });
});
