"use strict";
/**
 * Migration 15683: the HR role may approve in People and HR, and a right the
 * company set itself is left alone (HIR-09, owner decision of 22 Dec 2026).
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant, in one
 * transaction that is rolled back.
 */
const fs = require("fs");
const path = require("path");

const d = process.env.DATABASE_URL ? describe : describe.skip;
const file = (...p) => fs.readFileSync(path.join(__dirname, "../../migrations", ...p), "utf8");

d("the HR role's rights", () => {
  let pool;
  let c;
  let roleId;
  const migration = file("tenant", "15683_hr_role_full_rights.sql");
  const seed = file("seeds", "9099998_seed_hr_full_rights.sql");
  const approves = async () => {
    const { rows } = await c.query(
      "SELECT module_key FROM permission WHERE role_id = $1 AND can_approve ORDER BY module_key", [roleId],
    );
    return rows.map((r) => r.module_key);
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (!c) return;
    c.release();
    await pool.end();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    await c.query("SET LOCAL search_path = live, public");
    roleId = (await c.query("SELECT role_id FROM role WHERE code = 'HR'")).rows[0].role_id;
    await c.query("DELETE FROM permission WHERE role_id = $1", [roleId]);
    // As 9020 and 9022 ship them, plus a module that is not HR's.
    await c.query(
      `INSERT INTO permission (role_id, module_key, can_create, can_read, can_update, can_delete, can_approve)
       SELECT $1, k, true, true, true, true, false FROM unnest(ARRAY['MOD-02','MOD-11','MOD-13','MOD-16','MOD-17','MOD-71','MOD-63']) k`, [roleId],
    );
  });
  afterEach(async () => { await c.query("ROLLBACK"); });

  test.each([["the migration", () => migration], ["the seed for new companies", () => seed]])("%s adds approve, once, in People and HR only", async (_name, sql) => {
    await c.query(sql());
    expect(await approves()).toEqual(["MOD-02", "MOD-11", "MOD-13", "MOD-16", "MOD-17", "MOD-71"]);
    await c.query(sql());
    expect(await approves()).toHaveLength(6);
  });

  test("a row the company changed is not touched, however it changed it", async () => {
    // Narrowed on the Roles screen: it no longer reads as shipped.
    await c.query("UPDATE permission SET can_delete = false WHERE role_id = $1 AND module_key = 'MOD-11'", [roleId]);
    // Set to exactly this, on the row and through the family switch.
    const { rows: [r] } = await c.query("SELECT permission_id FROM permission WHERE role_id = $1 AND module_key = 'MOD-13'", [roleId]);
    const write = (ref, after) => c.query(
      "INSERT INTO immutable_ledger (action, module_key, entity_ref, after_json) VALUES ('permission.changed', 'MOD-04', $1, $2::jsonb)", [ref, JSON.stringify(after)],
    );
    await write(`permission:${r.permission_id}`, { can_approve: false });
    await write(`role:${roleId}`, { level: "edit", modules: ["MOD-17", "MOD-18"] });
    await c.query(migration);
    expect(await approves()).toEqual(["MOD-02", "MOD-16", "MOD-71"]);
  });
});
