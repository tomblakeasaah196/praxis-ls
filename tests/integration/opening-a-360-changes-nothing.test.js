"use strict";

/**
 * Opening a client or a supplier is not a change to it (owner, 30/12/2026),
 * against a REAL database.
 *
 * Their 360 works out the compliance state, and a supplier's scores, each time
 * it is opened, and wrote the answer back whether or not it had moved: every
 * record anybody had looked at carried today's date as the day it was last
 * updated. The same check runs over everybody each morning. It now writes only
 * an answer that came out different.
 *
 * A row's ctid is the version of it that is stored, so it moves with ANY write
 * and with nothing else. `updated_at` alone could not say it: now() is one
 * moment for the whole transaction this runs in, which is rolled back.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("opening a 360 (real Postgres)", () => {
  let pool;
  let c;
  const party360 = require("../../src/modules/master/party-360.service");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });

  const SIDES = {
    client: { table: "client_master", pk: "client_id", open: party360.clientDossier },
    supplier: { table: "supplier_master", pk: "supplier_id", open: party360.supplierDossier },
  };

  describe.each(Object.entries(SIDES))("%s", (kind, { table, pk, open }) => {
    let id;
    const stored = () => one(`SELECT ctid::text AS version, compliance_state FROM ${table} WHERE ${pk} = $1`, [id]);
    const opened = () => open(c, { partyId: id, canSeeFinancials: true });
    beforeEach(async () => {
      id = (await one(`INSERT INTO ${table} (name, country_code) VALUES ('Opened Party', 'CM') RETURNING ${pk} AS id`)).id;
      // The first look at a new record may find something to say about it.
      await opened();
    });

    test("writes nothing when nothing about it changed, and neither does the morning check", async () => {
      const before = await stored();
      await opened();
      await compliance.sync(c, { kind, partyId: id });
      expect(await stored()).toEqual(before);
    });

    test("still keeps an answer that came out different", async () => {
      await c.query(`UPDATE ${table} SET hard_blocked_at = now() WHERE ${pk} = $1`, [id]);
      await opened();
      expect((await stored()).compliance_state).toBe("HARD_BLOCK");
    });
  });

  test("a supplier's scores are kept when one of them moves", async () => {
    const { supplier_id: id } = await one("INSERT INTO supplier_master (name, country_code) VALUES ('Scored Supplier', 'CM') RETURNING supplier_id");
    const opened = () => party360.supplierDossier(c, { partyId: id, canSeeFinancials: true });
    const kept = () => one("SELECT ctid::text AS version, score_on_time::int AS on_time FROM supplier_master WHERE supplier_id = $1", [id]);
    await opened();
    const before = await kept();
    await c.query("INSERT INTO purchase_order (supplier_id, status) VALUES ($1, 'CLOSED'), ($1, 'CANCELLED')", [id]);
    await opened();
    const after = await kept();
    expect(after.on_time).toBe(50);
    expect(after.version).not.toBe(before.version);
  });
});
