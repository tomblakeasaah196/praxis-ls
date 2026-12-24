"use strict";
/**
 * An air request's packages, and the airports' names, against a real Postgres
 * (migration 15745; retest of 22/12/2026, rows E2E-19 and E2E-56).
 *
 * Everything is written inside a transaction that is rolled back.
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const fs = require("fs");
const path = require("path");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const MIGRATION = path.join(__dirname, "../../migrations/tenant/15745_request_package_sizes_and_airport_names.sql");

d("an air request (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const requests = require("../../src/modules/sales/quote_request/quote_request.service");
  const facts = require("../../src/modules/sales/quote_request/quote_request.facts");
  const places = require("../../src/modules/operations/geo_place_public/geo_place_public.service");
  let pool;
  let c;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));

  const file = (over = {}) =>
    requests.create(c, {
      data: { entity_id: ENTITY, intake_channel: "MANUAL", requester_name: "A. Client", requester_company: "Client Example", incoterm: "FCA", origin_location: "Shanghai", destination_location: "Douala", ...over },
    });

  test("keeps the sizes it was sent, with the count and the volume they add up to", async () => {
    const row = await file({ estimated_weight: 640, package_sizes: [{ qty: 2, length_cm: 120, width_cm: 80, height_cm: 100 }, { qty: 3, length_cm: 60, width_cm: 40, height_cm: 40.5 }] });
    expect(row.package_count).toBe(5);
    expect(Number(row.volume_cbm)).toBeCloseTo(2.2116, 4);
    expect(row.package_sizes).toHaveLength(2);
    const said = facts.values(await facts.load(c, row.quote_request_id), "en");
    expect(said.PACKAGES).toBe("5 (2 of 120 × 80 × 100 cm, 3 of 60 × 40 × 40.5 cm)");
  });

  test("a request with no packages says nothing about them", async () => {
    const row = await file();
    expect(row).toMatchObject({ package_count: null, volume_cbm: null, package_sizes: [] });
    expect(facts.facts(await facts.load(c, row.quote_request_id), "en").map((f) => f.role)).not.toContain("PACKAGES");
  });

  test("an airport is named once, in the catalogue and on the requests that picked it", async () => {
    // As 0675 left them, and as a visitor's pick was saved before 15745.
    await c.query("UPDATE geo_place SET formatted = 'DLA · Douala Airport airport, Douala' WHERE formatted LIKE 'DLA · %'");
    await c.query("UPDATE geo_place SET formatted = 'ICN · Incheon Airport airport, Seoul' WHERE formatted LIKE 'ICN · %'");
    const picked = await file({ origin_location: "ICN · Incheon Airport airport, Seoul", destination_location: "DLA · Douala Airport airport, Douala" });
    const typed = await file({ origin_location: "The airport, Douala side" });
    const touched = (await c.query("SELECT updated_at FROM quote_request WHERE quote_request_id = $1", [picked.quote_request_id])).rows[0].updated_at;

    await c.query(fs.readFileSync(MIGRATION, "utf8"));

    const read = async (id) => (await c.query("SELECT origin_location, destination_location, updated_at FROM quote_request WHERE quote_request_id = $1", [id])).rows[0];
    expect(await read(picked.quote_request_id)).toEqual({ origin_location: "Incheon Airport, Seoul (ICN)", destination_location: "Douala Airport (DLA)", updated_at: touched });
    expect(await read(typed.quote_request_id)).toMatchObject({ origin_location: "The airport, Douala side", destination_location: "Douala" });
    expect((await c.query("SELECT formatted FROM geo_place WHERE kind = 'AIRPORT' AND formatted LIKE '% airport, %'")).rows).toEqual([]);

    // What a visitor is offered, found by its code.
    const found = await places.searchCatalogue(c, "DLA", { kind: "AIRPORT" });
    expect(found.results.map((r) => r.formatted)).toContain("Douala Airport (DLA)");
  });
});
