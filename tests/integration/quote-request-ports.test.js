"use strict";

/**
 * The ports of a quote request against a real schema (tracker PRT-04, PRT-05):
 *
 *   - the port and airport fields of the service types say what they offer (15744);
 *   - a request whose port was typed has a port to confirm, in the list and in the
 *     panel, until Sales link a verified place;
 *   - "must be chosen from the list" is off until the company turns it on.
 *
 * Everything runs in one transaction that is rolled back. Runs only with
 * DATABASE_URL pointing at a provisioned tenant; self-skips otherwise.
 */
const d = process.env.DATABASE_URL ? describe : describe.skip;

d("the ports of a sea or air request", () => {
  let pool;
  let c;
  const repo = require("../../src/modules/sales/quote_request/quote_request.repo");
  const ports = require("../../src/modules/sales/quote_request/quote_request.ports");
  const settings = require("../../src/modules/sales/public_intake/website-messages.settings");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const seaport = async (unlocode) => (await one("SELECT geo_place_id FROM geo_place WHERE unlocode = $1 AND kind = 'SEAPORT' AND is_active LIMIT 1", [unlocode])).geo_place_id;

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

  test("every service type's port fields offer seaports, its airport fields airports, and stations stay open", async () => {
    const { rows } = await c.query(
      `SELECT DISTINCT st.key AS service, f.key, f.ref_kind
         FROM service_type_field f
         JOIN service_type_field_set fs ON fs.service_type_field_set_id = f.service_type_field_set_id
         JOIN service_type st ON st.service_type_id = fs.service_type_id
        WHERE f.data_type = 'GEO_PLACE'
          AND st.key IN ('SEA_FREIGHT_IMPORT', 'AIR_FREIGHT_EXPORT', 'HINTERLAND_TRANSIT', 'RAIL_TRANSPORTATION', 'PROJECT_CARGO')`,
    );
    const of = (service, key) => rows.filter((r) => r.service === service && r.key === key).map((r) => r.ref_kind);
    expect(of("SEA_FREIGHT_IMPORT", "pol")).toEqual(["SEAPORT"]);
    expect(of("SEA_FREIGHT_IMPORT", "pod")).toEqual(["SEAPORT"]);
    expect(of("HINTERLAND_TRANSIT", "entry_port")).toEqual(["SEAPORT"]);
    expect(of("HINTERLAND_TRANSIT", "final_destination")).toEqual([null]);
    expect(of("AIR_FREIGHT_EXPORT", "origin_airport")).toEqual(["AIRPORT"]);
    expect(of("RAIL_TRANSPORTATION", "pol")).toEqual([null]);
    expect(of("PROJECT_CARGO", "pol")).toEqual([null]);
  });

  test("a typed port is to confirm until Sales link a verified place", async () => {
    const st = await one("SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT'");
    const entityId =
      (await repo.defaultEntityId(c).catch(() => null)) ||
      (await one("INSERT INTO corporate_entity (code, legal_name) VALUES ('PORTTEST', 'Port Test') RETURNING entity_id")).entity_id;
    const lead = await one("INSERT INTO lead (company_name) VALUES ('Port Test') RETURNING lead_id");
    const row = await repo.insert(c, {
      entity_id: entityId,
      lead_id: lead.lead_id,
      service_type_id: st.service_type_id,
      incoterm: "CIF",
      origin_location: "Port of Nowhere",
      destination_location: "Douala",
      destination_place_id: await seaport("CMDLA"),
    });

    const before = await repo.view(c, row.quote_request_id);
    expect(before).toMatchObject({ port_kind: "SEAPORT", ports_to_confirm: ["origin"], origin_place: null });
    expect(before.destination_place).toMatchObject({ unlocode: "CMDLA", kind: "SEAPORT", country: "CM" });
    const listed = (await repo.list(c, { limit: 200 })).rows.find((r) => r.quote_request_id === row.quote_request_id);
    expect(listed.ports_to_confirm).toEqual(["origin"]);

    await repo.update(c, row.quote_request_id, await ports.endFields(c, { origin_place: { geo_place_id: await seaport("CNSHA") } }, row));
    const after = await repo.view(c, row.quote_request_id);
    expect(after.ports_to_confirm).toEqual([]);
    expect(after.origin_place.unlocode).toBe("CNSHA");
    expect(after.origin_location).toBe(after.origin_place.name);
  });

  test("a port must be chosen from the list only once the company says so", async () => {
    await c.query("DELETE FROM setting WHERE section = 'website_messages' AND key = 'quote_ports'");
    const typed = { kind: "SEAPORT", data: { origin_location: "Port of Nowhere", destination_location: "Douala" } };
    await expect(ports.assertPicked(c, typed)).resolves.toBeUndefined();
    await c.query("INSERT INTO setting (section, key, value) VALUES ('website_messages', 'quote_ports', '{\"must_pick\": true}')");
    expect((await settings.publicConfig(c)).quote_port_must_pick).toBe(true);
    await expect(ports.assertPicked(c, typed)).rejects.toMatchObject({ code: "PORT_NOT_PICKED", status: 422 });
  });
});
