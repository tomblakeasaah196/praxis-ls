"use strict";

/**
 * A client of the portal says which office should answer, and Sales can move the
 * request, against a REAL Postgres (owner decision, 27/12/2026).
 *
 *   - two companies in Europe and one in the CEMAC region are two offices, and
 *     the group's parent answers for its region;
 *   - the request keeps what the client said (16030) and goes under that company;
 *   - Sales moves it until something is priced, and its reference never changes;
 *   - the costing then takes the company it was moved to.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema); skipped otherwise, like every
 * suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const d = process.env.DATABASE_URL ? describe : describe.skip;

d("which office answers a portal request (real Postgres)", () => {
  const tag = `${Date.now()}`.slice(-7);
  const user = { email: `buyer-${tag}@example.test`, full_name: "A Buyer" };
  const asked = { service_category: "Moving a workshop", origin_location: "Antwerp", destination_location: "Douala" };

  let pool;
  let raw;
  let c;
  let clientId;
  const company = {};
  const form = require("../../src/modules/portal/portal_quote_form.service");
  const requests = require("../../src/modules/sales/quote_request/quote_request.service");

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const open = async (code, country, parent = false) => {
    company[code] = (await one(
      // Each its own document prefix, as the app insists: it leads every reference.
      "INSERT INTO corporate_entity (code, doc_prefix, legal_name, country_code, is_group_parent, created_at) VALUES ($1::text, $1::text, $2, $3, $4, now() + ($5 || ' seconds')::interval) RETURNING entity_id",
      [`${code}${tag}`, `Company ${code}`, country, parent, Object.keys(company).length],
    )).entity_id;
  };
  const send = async (more = {}) => {
    const sent = await form.send(c, { clientId, data: { ...asked, ...more }, user, language: "en" });
    return requests.get(c, sent.quote_request_id);
  };

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    // Only the companies below, whatever other suites left behind.
    await c.query("UPDATE corporate_entity SET is_active = false WHERE is_active");
    await open("EUOLD", "FR");
    await open("CEMAC", "CM");
    clientId = (await one("INSERT INTO client_master (name, country_code) VALUES ($1, 'CM') RETURNING client_id", [`Client of both ${tag}`])).client_id;
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("a region chosen is the company of that region, and the request says so", async () => {
    expect((await form.form(c, { clientId, user })).offices.map((o) => o.region)).toEqual(["CEMAC", "EUROPE"]);
    for (const [region, code] of [["EUROPE", "EUOLD"], ["CEMAC", "CEMAC"]]) {
      expect(await send({ office_region: region })).toMatchObject({
        office_choice: region, entity_id: company[code], entity_name: `Company ${code}`, several_companies: true, company_held_by: null, client_id: clientId,
      });
    }
    await expect(send({ office_region: "ASIA" })).rejects.toMatchObject({ code: "OFFICE_NOT_OFFERED" });
  });

  test("the group's parent answers for its region, before an older company of it", async () => {
    await open("EUTOP", "DE", true);
    expect(await send({ office_region: "EUROPE" })).toMatchObject({ entity_id: company.EUTOP });
  });

  test("Sales moves one left to the team, until it is priced; its reference stays", async () => {
    const request = await send();
    expect(request).toMatchObject({ office_choice: "TEAM", entity_id: company.EUTOP });
    const id = request.quote_request_id;
    const move = (entityId, more = {}) => requests.update(c, { id, patch: { entity_id: entityId, ...more }, actor: {} });

    await move(company.CEMAC, { office_choice: "EUROPE" });
    expect(await requests.get(c, id)).toMatchObject({
      entity_id: company.CEMAC, entity_name: "Company CEMAC", public_ref: request.public_ref, office_choice: "TEAM",
    });
    const trail = await one(
      "SELECT before_json->>'entity_id' AS was, after_json->>'entity_id' AS now FROM immutable_ledger WHERE entity_ref = $1 AND action = 'quote_request.updated' ORDER BY created_at DESC, ledger_id DESC LIMIT 1",
      [`quote_request:${id}`],
    );
    expect(trail).toEqual({ was: company.EUTOP, now: company.CEMAC });

    await c.query("UPDATE corporate_entity SET is_active = false WHERE entity_id = $1", [company.EUOLD]);
    await expect(move(company.EUOLD)).rejects.toMatchObject({ code: "ENTITY_NOT_ACTIVE" });

    // The costing is numbered, and later quoted, under the company it was moved to.
    await c.query("INSERT INTO costing (quote_request_id, status) VALUES ($1, 'DRAFT')", [id]);
    expect((await require("../../src/modules/costing/costing/costing.repo").requestForCosting(c, id)).entity_id).toBe(company.CEMAC);
    expect((await requests.get(c, id)).company_held_by).toBe("COSTING");
    await expect(move(company.EUTOP)).rejects.toMatchObject({ code: "COMPANY_SETTLED" });
    // The rest of the request is still theirs to edit.
    expect(await move(company.CEMAC, { title: "A workshop" })).toMatchObject({ title: "A workshop", entity_id: company.CEMAC });

    const quoted = (await send()).quote_request_id;
    await c.query("INSERT INTO quotation (quote_request_id, client_id, entity_id, status) VALUES ($1, $2, $3, 'DRAFT')", [quoted, clientId, company.EUTOP]);
    expect((await requests.get(c, quoted)).company_held_by).toBe("QUOTATION");
  });

  test("with one region left there is no question, and nothing is said of one", async () => {
    await c.query("UPDATE corporate_entity SET is_active = false WHERE entity_id = $1", [company.EUTOP]);
    expect((await form.form(c, { clientId, user })).offices).toEqual([]);
    expect(await send()).toMatchObject({ office_choice: null, entity_id: company.CEMAC, several_companies: false });
  });
});
