"use strict";

/**
 * Extra charges on a sea import (15870), against a real Postgres.
 *
 * The counting is checked in tests/unit/extra-charge-cards.test.js. What only a
 * database can say is checked here: which card a line, a port and a day are priced
 * from, what a file already knows about its containers, and that a rate changed
 * today leaves yesterday's simulation as it was.
 *
 * Everything runs in one transaction that is rolled back.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const { Pool } = require("pg");
require("../../src/shared/db/pg-date-types");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const service = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.service");

const entity = process.env.TEST_ENTITY_ID;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

let pool;
let c;
const one = async (sql, params) => (await c.query(sql, params)).rows[0];

d("extra charges on a sea import (15870)", () => {
  const line = {};
  const port = {};
  const box = {};
  let serviceId;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    c = await pool.connect();
    await c.query("BEGIN");
    for (const r of (await c.query("SELECT rate_provider_id, name FROM rate_provider WHERE kind = 'SHIPPING_LINE'")).rows) line[r.name] = r.rate_provider_id;
    for (const r of (await c.query(
      "SELECT gp.geo_place_id, gp.name FROM extra_charge_tariff t JOIN geo_place gp ON gp.geo_place_id = t.port_place_id")).rows) port[r.name] = r.geo_place_id;
    for (const r of (await c.query("SELECT ref_id, code FROM dictionary_ref WHERE kind = 'CONTAINER_TYPE'")).rows) box[r.code] = r.ref_id;
    serviceId = (await one("SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_IMPORT'")).service_type_id;
  });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("SAVEPOINT each"));
  afterEach(() => c.query("ROLLBACK TO SAVEPOINT each"));

  const lineId = (part) => line[Object.keys(line).find((n) => n.toLowerCase().includes(part))];
  const portId = (part) => port[Object.keys(port).find((n) => n.toLowerCase().includes(part))];
  const type = (size, family) => Object.keys(box).find((k) => k.includes(size) && (!family || k.includes(family)));
  const ask = (over = {}) => ({
    rate_provider_id: lineId("maersk"), port_place_id: portId("douala"), zone: "CITY", arrived_on: day(-30),
    containers: [{ container_type_ref_id: box[type("40")], qty: 1 }], leave_on: day(0), ...over,
  });

  it("prices a line with its own card, and borrows the country's when it has none", async () => {
    const own = await service.estimate(c, ask());
    expect(own.line).toMatchObject({ own: true, is_estimate: false });
    expect(own.estimate).not.toContain("LINE_RATES");
    expect(own.total).toBeGreaterThan(0);

    const borrowed = await service.estimate(c, ask({ rate_provider_id: lineId("msc") }));
    expect(borrowed.line).toMatchObject({ own: false, is_estimate: true });
    expect(borrowed.estimate).toContain("LINE_RATES");
    expect(borrowed.total).toBe(own.total);
    // Only what the line bills is in doubt.
    const flagged = borrowed.charges.filter((x) => x.is_estimate).map((x) => x.code);
    expect(flagged).toContain("DEMURRAGE");
    expect(flagged).not.toContain("STORAGE");
  });

  it("keeps the flag on a port whose own figures nobody confirmed, and drops it once they are saved", async () => {
    const before = await service.rates(c);
    const kribi = before.ports.find((p) => p.port_place_id === portId("kribi"));
    expect(kribi).toMatchObject({ status: "ESTIMATE", own: true });

    const after = await service.savePortRates(c, { port_place_id: portId("kribi"), body: kribi.body, effective_from: day(-400) });
    expect(after.ports.find((p) => p.port_place_id === portId("kribi"))).toMatchObject({ status: "OWN" });
  });

  it("gives a line its own rates from the day they start, and leaves a saved simulation alone", async () => {
    const saved = await service.create(c, ask({ rate_provider_id: lineId("msc") }));
    const row = (await service.rates(c)).lines.find((l) => l.rate_provider_id === lineId("msc"));
    expect(row).toMatchObject({ status: "ESTIMATE", own: false });
    expect(row.borrowed_from.toLowerCase()).toContain("maersk");

    const body = JSON.parse(JSON.stringify(row.body));
    for (const sizes of Object.values(body.prices)) for (const p of Object.values(sizes)) { p.first = 1000; p.then = 2000; p.empty = 500; }
    await service.saveLineRates(c, { rate_provider_id: lineId("msc"), country: "CM", body, effective_from: day(-10) });

    const now = await service.estimate(c, ask({ rate_provider_id: lineId("msc"), arrived_on: day(-5), leave_on: day(20) }));
    const demurrage = now.charges.find((x) => x.code === "DEMURRAGE");
    expect(now.estimate).not.toContain("LINE_RATES");
    expect(demurrage.amount % 1000).toBe(0);

    const again = await service.get(c, saved.extra_charge_simulation_id);
    expect(again.result.total).toBe(saved.result.total);
    expect(again.asked.port_place_id).toBe(portId("douala"));
    expect(Number(again.total_ht)).toBe(saved.result.total);
  });

  it("answers a saved simulation asked again in its own row", async () => {
    const saved = await service.create(c, ask());
    const edited = await service.update(c, saved.extra_charge_simulation_id, ask({ leave_on: day(5) }));
    expect(edited.extra_charge_simulation_id).toBe(saved.extra_charge_simulation_id);
    expect(edited.result.total).toBeGreaterThan(saved.result.total);
    expect(await service.list(c, {})).toHaveLength(1);
  });

  describe("on an operations file", () => {
    const openFile = async (over = {}) => {
      const set = {
        entity_id: entity, service_type_id: serviceId, ref: "XC-" + crypto.randomUUID(), title: "Extra charges", status: "OPEN",
        rate_provider_id: lineId("maersk"), pod_place_id: portId("douala"), place_delivery: null, ata: day(-30), ...over,
      };
      const keys = Object.keys(set);
      const f = await one(
        `INSERT INTO dossier (${keys.join(", ")}) VALUES (${keys.map((_, i) => "$" + (i + 1)).join(", ")}) RETURNING dossier_id`,
        Object.values(set));
      return f.dossier_id;
    };
    const addBoxes = async (dossierId, qty, units = []) => {
      const l = await one(
        "INSERT INTO dossier_container_line (dossier_id, container_type_ref_id, qty, seq) VALUES ($1, $2, $3, 1) RETURNING dossier_container_line_id",
        [dossierId, box[type("40")], qty]);
      for (const u of units) {
        await c.query(
          "INSERT INTO dossier_container_unit (dossier_id, dossier_container_line_id, container_no, discharged_on, out_of_port_on, returned_on) VALUES ($1, $2, $3, $4, $5, $6)",
          [dossierId, l.dossier_container_line_id, u.no, u.discharged || null, u.out || null, u.back || null]);
      }
    };

    it("says what is missing instead of failing", async () => {
      const id = await openFile({ pod_place_id: null, ata: null });
      expect(await service.estimateFile(c, id)).toMatchObject({ missing: ["CONTAINERS", "PORT"], result: null });
      await addBoxes(id, 2);
      expect((await service.estimateFile(c, id)).missing).toEqual(["PORT", "ARRIVAL_DATE"]);
    });

    it("hands the simulator what the file knows", async () => {
      const id = await openFile();
      await addBoxes(id, 2);
      expect((await service.estimateFile(c, id)).file).toMatchObject({
        rate_provider_id: lineId("maersk"), port_place_id: portId("douala"), arrived_on: day(-30),
        containers: [{ container_type_ref_id: box[type("40")], qty: 2 }],
      });
    });

    it("counts each box with its own dates and the rest together", async () => {
      const id = await openFile();
      await addBoxes(id, 4, [
        { no: "MSKU1234565", discharged: day(-28), out: day(-20) },
        { no: "MSKU7654321", discharged: day(-28) },
      ]);
      const { result } = await service.estimateFile(c, id);
      expect(result.box_count).toBe(4);
      expect(result.boxes_in_port).toBe(3);
      // Two of the four have no unloading date of their own: the ship's is used.
      expect(result.estimate).toContain("ARRIVAL_DATE");
      const later = (await service.estimateFile(c, id, { leave_on: day(10) })).result;
      expect(later.today.total).toBe(result.today.total);
      expect(later.total).toBeGreaterThan(result.total);
    });

    it("reads the destination and the Free Time agreed", async () => {
      const id = await openFile();
      await addBoxes(id, 1, [{ no: "MSKU1234565", discharged: day(-30) }]);
      const normal = (await service.estimateFile(c, id)).result;
      await c.query("UPDATE dossier SET details_json = COALESCE(details_json, '{}'::jsonb) || $2::jsonb WHERE dossier_id = $1",
        [id, JSON.stringify({ [service.FREE_TIME_FIELDS.port]: 21 })]);
      const agreed = (await service.estimateFile(c, id)).result;
      expect(agreed.free_time.agreed_port).toBe(21);
      const demurrage = (r) => r.charges.find((x) => x.code === "DEMURRAGE").amount;
      expect(demurrage(agreed)).toBeLessThan(demurrage(normal));

      await c.query("UPDATE dossier SET place_delivery = 'N''Djamena' WHERE dossier_id = $1", [id]);
      const chad = (await service.estimateFile(c, id)).result;
      expect(chad.zone).not.toBe(normal.zone);
      expect(chad.estimate).not.toContain("DESTINATION");
    });
  });
});
