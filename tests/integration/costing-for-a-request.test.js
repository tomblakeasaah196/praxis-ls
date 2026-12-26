"use strict";

/**
 * A costing priced for a client's request, before any operations file exists,
 * against a REAL Postgres (owner's costing session, 26/12/2026).
 *
 *   - the weight counts in the unit it was typed in: 18 tonnes was suggested as
 *     18 kg of freight, a thousand times too little;
 *   - each value of Sales' form says which fact of the request it stands for,
 *     so the sheet writes the route once;
 *   - Approved Total holds what an approver agreed to, and nothing else.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a costing for a request (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);

  let pool;
  let raw;
  let c;
  let lead;
  let sea;
  let person;
  let made = 0;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const request = async (serviceId, more = {}) => (await one(
    `INSERT INTO quote_request (lead_id, service_type_id, title, stage, public_ref, origin_location, destination_location, estimated_weight, file_details)
     VALUES ($1, $2, 'Two pallets', 'NEW', $3, 'Ningbo', 'Douala', $4, $5) RETURNING quote_request_id`,
    [lead, serviceId, `SQ-FR-${tag}-${(made += 1)}`, more.kg ?? null, JSON.stringify(more.form || {})],
  )).quote_request_id;

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    lead = (await one("INSERT INTO lead (company_name, entity_id) VALUES ($1, $2) RETURNING lead_id", [`Prospect ${tag}`, ENTITY])).lead_id;
    sea = (await one("SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT'")).service_type_id;
    person = (await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Test Pricer', 'x') RETURNING user_id", [`pricer-${tag}@example.test`])).user_id;
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("counts the weight in the unit Sales chose, and the client's own in kilograms", async () => {
    const { service_type_id: service } = await one(
      "INSERT INTO service_type (key, name_en, name_fr) VALUES ($1, 'Haulage', 'Transport routier') RETURNING service_type_id", [`WEIGHT_${tag}`],
    );
    const { dictionary_item_id: item } = await one(
      `UPDATE dictionary_item SET unit_of_measure = 'KG'
        WHERE dictionary_item_id = (SELECT dictionary_item_id FROM dictionary_item WHERE is_active AND NOT varies_by_equipment ORDER BY code LIMIT 1)
        RETURNING dictionary_item_id`,
    );
    await c.query("INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier) VALUES ($1, $2, 'BASIC')", [service, item]);
    const { build } = require("../../src/modules/costing/costing/costing.suggest");
    const facts = require("../../src/modules/sales/quote_request/quote_request.facts");
    const read = async (id) => [
      (await build(c, { quoteRequestId: id, tier: "BASIC" })).bands.flatMap((band) => band.lines).map((l) => l.qty),
      facts.values(await facts.load(c, id), "en").WEIGHT.replace(/\u00a0/g, " "),
    ];
    expect(await read(await request(service, { kg: 900, form: { gross_weight: "18", weight_unit: "TON" } }))).toEqual([[18000], "18 t"]);
    // A unit left beside an empty weight says nothing of the client's own, which is in kg.
    expect(await read(await request(service, { kg: 18000, form: { weight_unit: "TON" } }))).toEqual([[18000], "18,000 kg"]);
  });

  test("names the fact each value of the form stands for", async () => {
    const id = await request(sea, { kg: 900, form: { pol: "Shanghai", gross_weight: "18", weight_unit: "TON", bl_number: "MEDU1" } });
    const { costing_request_id: ask } = await one(
      "INSERT INTO costing_request (quote_request_id, lead_id, status, due_at) VALUES ($1, $2, 'OPEN', now()) RETURNING costing_request_id", [id, lead],
    );
    const { file } = await require("../../src/modules/costing/costing_request/costing_request.service").detail(c, ask, { lang: "en" });
    expect(Object.fromEntries(file.facts.map((f) => [f.key, [f.fact, f.value]]))).toEqual({
      bl_number: [null, "MEDU1"], pol: ["origin", "Shanghai"], gross_weight: ["weight", expect.stringMatching(/^18 /)],
    });
    expect(file.covers.sort()).toEqual(["origin", "weight"]);
  });

  test("says who sent the price to Sales, and when", async () => {
    const id = await request(sea);
    const { costing_id: costing } = await one("INSERT INTO costing (quote_request_id, status, currency) VALUES ($1, 'APPROVED_LOCKED', 'XAF') RETURNING costing_id", [id]);
    await c.query(
      "INSERT INTO costing_request (quote_request_id, lead_id, status, due_at, costing_id, priced_at, priced_by) VALUES ($1, $2, 'PRICED', now(), $3, now(), $4)",
      [id, lead, costing, person],
    );
    const { costing_request: ask } = await require("../../src/modules/costing/costing/costing.service").get(c, costing);
    expect(ask).toMatchObject({ status: "PRICED", priced_by_name: "Test Pricer", priced_at: expect.any(Date) });
  });

  test("Approved Total adds the approved costings only", async () => {
    for (const [status, total] of [["DRAFT", 1], ["SUBMITTED_FOR_APPROVAL", 20], ["REJECTED", 300], ["APPROVED_LOCKED", 4000], ["UNLOCK_REQUESTED", 50000]]) {
      await c.query(
        `INSERT INTO costing (quote_request_id, doc_number, status, currency, total_ttc, total_ttc_xaf, unlock_requested_by, unlock_requested_at)
         VALUES ($1, $2, $3, 'XAF', $4, $4, $5, $6)`,
        [await request(sea), `CST-${tag}-${status}`, status, total, ...(status === "UNLOCK_REQUESTED" ? [person, new Date()] : [null, null])],
      );
    }
    const kpis = await require("../../src/modules/costing/costing/costing.service").kpis(c, { q: `CST-${tag}` });
    expect(kpis).toMatchObject({ total: 5, approved: 1, unlock_requested: 1, total_ttc_xaf: 54321, approved_ttc_xaf: 54000 });
  });
});
