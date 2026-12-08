"use strict";
/**
 * A road-only Hinterland Transit file can be opened (live QA 08/12/2026).
 *
 * An excavator trucked from Cameroon to Mongoumba (CAR) through Garoua-Boulaï
 * could not be opened as a Hinterland Transit file: the wizard demanded a
 * shipping line at step 1 and a port of loading and a port of entry at step 2.
 * The owner's decision: on Hinterland Transit the sea leg is optional; every
 * other service type keeps its carrier.
 */
const fs = require("fs");
const path = require("path");

jest.mock("../../src/modules/operations/shipment_details/shipment_details.repo", () => ({
  activeFieldSet: jest.fn(async () => ({ service_type_field_set_id: "fs1", version: 1, name: "v1" })),
  fieldsOf: jest.fn(async () => []),
}));

const service = require("../../src/modules/operations/shipment_details/shipment_details.service");

const clientWith = (row) => ({ query: jest.fn(async () => ({ rows: row ? [row] : [] })) });

const ROOT = path.join(__dirname, "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("Hinterland Transit's sea leg is optional", () => {
  it("the creation form says whether the carrier is needed to open a file", async () => {
    const off = await service.formFor(clientWith({ captures_containers: true, carrier_required_at_create: false }), "st-h");
    expect(off.carrier_required).toBe(false);
    const on = await service.formFor(clientWith({ captures_containers: true, carrier_required_at_create: true }), "st-s");
    expect(on.carrier_required).toBe(true);
    // A database that has not run 15060 yet reads as required: the agreed rule holds.
    const before = await service.formFor(clientWith({ captures_containers: true }), "st-x");
    expect(before.carrier_required).toBe(true);
  });

  it("15060 turns the rule off for Hinterland Transit only, and relaxes its two ports", () => {
    const dir = path.join(ROOT, "migrations/tenant");
    const file = fs.readdirSync(dir).find((f) => /_hinterland_sea_leg_optional\.sql$/.test(f));
    expect(file).toBeTruthy();
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const body = sql.slice(0, sql.indexOf("-- DOWN"));
    expect(body).toMatch(/carrier_required_at_create boolean NOT NULL DEFAULT true/);
    expect(body).toMatch(/SET carrier_required_at_create = false\s+WHERE key = 'HINTERLAND_TRANSIT'/);
    expect(body).toMatch(/st\.key = 'HINTERLAND_TRANSIT'[\s\S]*f\.key IN \('pol', 'entry_port'\)/);
    // It only relaxes: nothing in it makes a field required.
    expect(body).not.toMatch(/is_required = true/);
  });

  it("a workspace provisioned later gets the same form from seed 9092", () => {
    const seed = read("migrations/seeds/9092_seed_service_type_fields.sql");
    const row = (key) => seed.match(new RegExp(`\\('HINTERLAND','TRANSPORT',\\d+,'${key}',[^\\n]*`))[0];
    expect(row("pol")).toMatch(/'GEO_PLACE',false,/);
    expect(row("entry_port")).toMatch(/'GEO_PLACE',false,/);
    expect(seed).toMatch(/UPDATE service_type SET carrier_required_at_create = false WHERE key = 'HINTERLAND_TRANSIT'/);
    // The sea form keeps its port of loading as it was.
    expect(seed).toMatch(/\('SEA','TRANSPORT',\d+,'pol',[^\n]*'GEO_PLACE',true,/);
  });

  it("15080 makes the final destination a place, so its last leg can be drawn", () => {
    const dir = path.join(ROOT, "migrations/tenant");
    const file = fs.readdirSync(dir).find((f) => /_hinterland_destination_place\.sql$/.test(f));
    expect(file).toBeTruthy();
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const body = sql.slice(0, sql.indexOf("-- DOWN"));
    expect(body).toMatch(/SET data_type = 'GEO_PLACE'[\s\S]*st\.key = 'HINTERLAND_TRANSIT'[\s\S]*f\.key = 'final_destination'/);
    // Provisioning runs migrations BEFORE seeds, so the seed must say it too.
    const seed = read("migrations/seeds/9092_seed_service_type_fields.sql");
    expect(seed).toMatch(/\('HINTERLAND','ROAD',\d+,'final_destination',[^\n]*'GEO_PLACE',true,'DESTINATION','place_delivery'/);
  });

  it("the help on this form has no dash left in either language", () => {
    const seed = read("migrations/seeds/9092_seed_service_type_fields.sql");
    const helps = [...seed.matchAll(/help_(?:en|fr) = '((?:[^']|'')*)'/g)].map((m) => m[1]);
    expect(helps.length).toBeGreaterThan(3);
    for (const h of helps) expect(h).not.toMatch(/—/);
  });
});
