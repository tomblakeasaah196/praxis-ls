"use strict";

/**
 * SIG-24: the language somebody is asked to sign in, read from a real tenant.
 *
 * A company set up in French, a client nobody had chosen a language for: the
 * transit order and the delivery note went out in French. The columns are read
 * here for real, because a statement Postgres refuses would be a mocked green.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise.
 */

const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("the language a client is asked to sign in (SIG-24)", () => {
  let pool;
  let c;
  let languageFor;
  let orderId;
  let contactId;
  const clientId = crypto.randomUUID();
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const asked = (docType, party, id = orderId) => languageFor(c, { docType, entityRef: `${docType.toLowerCase()}:${id}`, party });
  const contact = () => ({ source_ref: `client_contact:${contactId}` });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    c = await pool.connect();
    await c.query("SET search_path TO live, public");
    ({ languageFor } = require("../../src/modules/vault/signature_request/signature_request.language"));
    await c.query("BEGIN");
    const { entity_id: entity } = await one("INSERT INTO corporate_entity (code, legal_name, country_code, default_language) VALUES ($1, 'French Company', 'CM', 'fr') RETURNING entity_id", [`L${Date.now() % 1e6}`]);
    await c.query("INSERT INTO client_master (client_id, name, entity_id) VALUES ($1, 'Client Example', $2)", [clientId, entity]);
    ({ contact_id: contactId } = await one("INSERT INTO client_contact (client_id, name, email) VALUES ($1, 'Peter Example', 'peter@example.test') RETURNING contact_id", [clientId]));
    const { dossier_id: dossier } = await one("INSERT INTO dossier (entity_id, client_id, ref) VALUES ($1, $2, $3) RETURNING dossier_id", [entity, clientId, `F-${crypto.randomUUID()}`]);
    ({ transit_order_id: orderId } = await one("INSERT INTO transit_order (entity_id, dossier_id) VALUES ($1, $2) RETURNING transit_order_id", [entity, dossier]));
  });

  afterAll(async () => {
    await c.query("ROLLBACK").catch(() => {});
    c.release();
    await pool.end();
  });

  test("nobody chose: English, though the company itself is in French", async () => {
    expect(await asked("TRANSIT_ORDER", contact())).toBe("en");
    expect(await asked("TRANSIT_ORDER", null)).toBe("en");
  });

  test("the client's language, then the contact's own, then what the company allows", async () => {
    await c.query("UPDATE client_master SET preferred_language = 'fr' WHERE client_id = $1", [clientId]);
    expect(await asked("TRANSIT_ORDER", contact())).toBe("fr");
    expect(await asked("TRANSIT_ORDER", { source_ref: `client_master:${clientId}` })).toBe("fr");
    await c.query("UPDATE client_contact SET language = 'en' WHERE contact_id = $1", [contactId]);
    expect(await asked("TRANSIT_ORDER", contact())).toBe("en");
    await c.query("INSERT INTO paper_language (family, languages) VALUES ('BUSINESS', '{fr}') ON CONFLICT (family) DO UPDATE SET languages = '{fr}'");
    expect(await asked("TRANSIT_ORDER", contact())).toBe("fr");
  });

  test("a supplier asked to sign: their contact's language, then the supplier's", async () => {
    const { supplier_id: supplier } = await one("INSERT INTO supplier_master (name, preferred_language) VALUES ('Supplier Example', 'fr') RETURNING supplier_id");
    const { contact_id: theirs } = await one("INSERT INTO supplier_contact (supplier_id, name, email, language) VALUES ($1, 'Sam Example', 'sam@example.test', 'en') RETURNING contact_id", [supplier]);
    await c.query("DELETE FROM paper_language");
    expect(await asked("PURCHASE_ORDER", { source_ref: `supplier_master:${supplier}` }, crypto.randomUUID())).toBe("fr");
    expect(await asked("PURCHASE_ORDER", { source_ref: `supplier_contact:${theirs}` }, crypto.randomUUID())).toBe("en");
  });

  test("every kind of paper is answered, one nobody can find in English", async () => {
    await c.query("DELETE FROM paper_language");
    const { COUNTERPARTY_SQL } = require("../../src/modules/vault/signature_request/signature_request.candidates");
    const { familyOf } = require("../../src/services/documents/templates/families");
    for (const docType of COUNTERPARTY_SQL.keys()) {
      const language = await asked(docType, null, crypto.randomUUID());
      if (familyOf(docType) !== "OFFICIAL") expect([docType, language]).toEqual([docType, "en"]);
    }
  });
});
