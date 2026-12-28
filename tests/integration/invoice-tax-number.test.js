"use strict";

/**
 * An invoice for a client with no tax number (E2E-84), against a REAL database:
 * the answer says so and the invoice goes through (owner, 24/12/2026). A client
 * who pays tax in another country is not asked for one.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const { settled } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("an invoice for a client with no tax number (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const NAME = `Example Trading ${tag}`;
  const DAY = "2027-01-15";

  let pool;
  let raw;
  let c;
  let invoices;
  let clients;
  let service; // one of our services
  let boss;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  /** A draft invoice of one line, for a client whose record says this. */
  async function draftFor(fields = {}) {
    const row = { name: NAME, legal_name: NAME, country_code: "CM", ...fields };
    const keys = Object.keys(row);
    const { client_id: clientId } = await one(
      `INSERT INTO client_master (${keys.join(", ")}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING client_id`,
      Object.values(row),
    );
    const { dossier_id: dossierId } = await one(
      "INSERT INTO dossier (ref, client_id, entity_id) VALUES ($1, $2, $3) RETURNING dossier_id",
      [`TAX-${tag}-${Math.random()}`.slice(0, 24), clientId, ENTITY],
    );
    await settled(c, dossierId);
    const draft = await invoices.createDraft(c, {
      entityId: ENTITY, clientId, dossierId, lines: [{ dictionary_item_id: service, label: "File Opening", qty: 1, unit_price: 100000 }], actor: boss,
    });
    return { clientId, id: draft.invoice_id };
  }
  const said = async (id) => (await invoices.previewTotals(c, { invoiceId: id, entryDate: DAY })).tax_number_missing;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("SET search_path = live, public");
    await raw.query("BEGIN");
    c = nested(raw);
    invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    clients = require("../../src/modules/master/client_master/client_master.service");
    boss = await one(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Example Boss', 'x') RETURNING user_id, full_name",
      [`tax-${tag}@example.test`],
    );
    service = (await one(
      `SELECT di.dictionary_item_id FROM dictionary_item di JOIN posting_rule pr USING (dictionary_item_id)
        WHERE pr.applies_context = 'sale' AND di.direction = 'REVENUE' AND di.is_active AND di.is_billable ORDER BY di.code LIMIT 1`,
    )).dictionary_item_id;
  });
  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the preview says it, by the client's legal name; the invoice is submitted all the same, and the answer says it again", async () => {
    const { clientId, id } = await draftFor();
    const missing = { client_id: clientId, client: NAME, country: "CM", declared_none: false, waiting: false };
    expect(await said(id)).toEqual(missing);
    const sent = await invoices.submit(c, { invoiceId: id, entryDate: DAY, actor: boss });
    expect(sent.invoice.status).not.toBe("DRAFT");
    expect(sent.tax_number_missing).toEqual(missing);
  });

  test("a client with a number, or who pays tax abroad, is not asked; one recorded as having none is said so", async () => {
    expect(await said((await draftFor({ niu: "M012345678901X" })).id)).toBeNull();
    expect(await said((await draftFor({ country_code: "FR" })).id)).toBeNull();
    // Here by its address, abroad by its tax.
    expect(await said((await draftFor({ tax_residency_country: "FR" })).id)).toBeNull();
    // No country on record: taken as ours, like the rest of the record.
    expect(await said((await draftFor({ country_code: null })).id)).toMatchObject({ country: "CM" });
    expect(await said((await draftFor({ no_niu: true })).id)).toMatchObject({ declared_none: true });
    // Blanks are not a number.
    expect(await said((await draftFor({ niu: "  " })).id)).toMatchObject({ declared_none: false });
  });

  test("a number typed on the client counts at once in TEST; in LIVE it is said to be waiting until it is approved", async () => {
    const typed = { registrations: [{ kind: "NIU", number: "M012345678901X", country_code: "CM" }] };
    const test = await draftFor();
    await clients.update(c, { id: test.clientId, patch: typed, actor: boss, env: "sandbox" });
    expect(await said(test.id)).toBeNull();

    const live = await draftFor();
    const saved = await clients.update(c, { id: live.clientId, patch: typed, actor: boss, env: "live" });
    expect(saved.pending_changes).toHaveLength(1);
    expect(await said(live.id)).toMatchObject({ waiting: true });
  });
});
