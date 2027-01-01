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
const notes = require("../../src/modules/operations/delivery_note/delivery_note.repo");
const deliveries = require("../../src/modules/operations/delivery_note/delivery_note.service");
const documents = require("../../src/services/documents/document.service");
const warnings = require("../../src/modules/commercial/extra_charge_simulation/extra_charge_simulation.warnings");
const notifications = require("../../src/modules/notification/notification.service");
const { nested } = require("./helpers/nested-transaction");
const companyDay = require("./helpers/company-day");

const entity = process.env.TEST_ENTITY_ID;
const { day } = companyDay;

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
  beforeEach(async () => {
    await companyDay.read(c);
    await c.query("SAVEPOINT each");
  });
  afterEach(async () => {
    jest.useRealTimers();
    await c.query("ROLLBACK TO SAVEPOINT each");
  });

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
    // PIL publishes nothing either (15874).
    expect(await service.estimate(c, ask({ rate_provider_id: lineId("pil") }))).toMatchObject({ line: { own: false, is_estimate: true }, total: own.total });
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

  it("waits for the day new rates start, and shows them meanwhile", async () => {
    const msc = lineId("msc");
    const borrowed = (await service.rates(c)).lines.find((l) => l.rate_provider_id === msc);
    const body = JSON.parse(JSON.stringify(borrowed.body));
    for (const sizes of Object.values(body.prices)) for (const p of Object.values(sizes)) { p.first = 1000; p.then = 2000; p.empty = 500; }
    const after = await service.saveLineRates(c, { rate_provider_id: msc, country: "CM", body, effective_from: day(30) });
    expect(after.lines.find((l) => l.rate_provider_id === msc)).toMatchObject({ status: "ESTIMATE", own: false, next: { effective_from: day(30) } });

    const today = await service.estimate(c, ask({ rate_provider_id: msc }));
    expect(today.line.own).toBe(false);
    expect(today.estimate).toContain("LINE_RATES");
    const then = await service.estimate(c, ask({ rate_provider_id: msc, arrived_on: day(31), leave_on: day(60) }));
    expect(then.line.own).toBe(true);
  });

  it.each(["12:00", "23:30"])("uses new rates from the first hour of their day, for a ship that is already here (%s UTC)", async (utc) => {
    companyDay.clockAt(utc);
    await companyDay.read(c);
    const msc = lineId("msc");
    const { body } = (await service.rates(c)).lines.find((l) => l.rate_provider_id === msc);
    await service.saveLineRates(c, { rate_provider_id: msc, country: "CM", body, effective_from: day(1) });
    expect((await service.estimate(c, ask({ rate_provider_id: msc }))).line.own).toBe(false);
    await service.saveLineRates(c, { rate_provider_id: msc, country: "CM", body, effective_from: day(0) });
    expect((await service.estimate(c, ask({ rate_provider_id: msc }))).line.own).toBe(true);
  });

  it("turns a line's own currency into the port's", async () => {
    const msc = lineId("msc");
    const { body } = (await service.rates(c)).lines.find((l) => l.rate_provider_id === msc);
    const euros = JSON.parse(JSON.stringify(body));
    euros.currency = "EUR";
    for (const sizes of Object.values(euros.prices)) for (const p of Object.values(sizes)) { p.first = 20; p.then = 20; p.empty = 10; }
    await service.saveLineRates(c, { rate_provider_id: msc, country: "CM", body: euros, effective_from: day(-90) });
    const r = await service.estimate(c, ask({ rate_provider_id: msc }));
    const demurrage = r.charges.find((x) => x.code === "DEMURRAGE");
    expect(r.currency).toBe("XAF");
    // One euro is 655.957 francs, by treaty.
    expect(Math.abs(demurrage.amount - demurrage.days * 20 * 655.957)).toBeLessThan(2);
    expect(demurrage.amount).toBeGreaterThan(100000);
  });

  it("does not write over a simulation of the calculation before", async () => {
    const { extra_charge_simulation_id: id } = await one(
      "INSERT INTO extra_charge_simulation (shipping_line, containers, computed_charges, total_ht, total_amount, currency) VALUES ('Old', '[]', '{\"rows\": []}', 450000, 450000, 'XAF') RETURNING extra_charge_simulation_id", []);
    expect(await service.get(c, id)).toMatchObject({ asked: null, result: null, shipping_line: "Old" });
    await expect(service.update(c, id, ask())).rejects.toMatchObject({ code: "OLD_SIMULATION" });
  });

  it("answers a saved simulation asked again in its own row", async () => {
    const saved = await service.create(c, ask());
    const edited = await service.update(c, saved.extra_charge_simulation_id, ask({ leave_on: day(5) }));
    expect(edited.extra_charge_simulation_id).toBe(saved.extra_charge_simulation_id);
    expect(edited.result.total).toBeGreaterThan(saved.result.total);
    const same = (await service.list(c, {})).filter((r) => r.extra_charge_simulation_id === saved.extra_charge_simulation_id);
    expect(same).toHaveLength(1);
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

    it("counts no container rather than leave one out", async () => {
      const id = await openFile({ ata: null, eta: null });
      await addBoxes(id, 3, [{ no: "MSKU1234565", discharged: day(-28) }]);
      expect(await service.estimateFile(c, id)).toMatchObject({ missing: ["ARRIVAL_DATE"], result: null });
    });

    it("takes an empty that came back as out of the port, and says it is not sure of the day", async () => {
      const id = await openFile();
      await addBoxes(id, 1, [{ no: "MSKU1234565", discharged: day(-30), back: day(-21) }]);
      const { result } = await service.estimateFile(c, id);
      expect(result.boxes_in_port).toBe(0);
      expect(result.estimate).toContain("EXIT_DATE");
      expect(result.per_day).toBe(0);
      expect(result.total).toBe(0);
    });

    it("takes the day typed on the empty container's stage for all, until one container says its own", async () => {
      const id = await openFile();
      await addBoxes(id, 3, [{ no: "MSKU1234565", discharged: day(-30) }]);
      const typed = async (leftOn) => {
        await c.query("DELETE FROM milestone_instance WHERE dossier_id = $1", [id]);
        await c.query("INSERT INTO milestone_instance (dossier_id, stage_seq, code, label, free_from) VALUES ($1, 1, 'EMPTY_CONTAINER_RETURN', 'Empty back', $2)", [id, leftOn]);
        return (await service.estimateFile(c, id)).result;
      };
      const left = await typed(day(-22));
      expect(left.boxes_in_port).toBe(0);
      expect(left.estimate).toContain("STAGE_EXIT_DATE");
      // A day still to come, or before the ship, says nothing about where they are.
      for (const wrong of [day(3), day(-40)]) {
        const still = await typed(wrong);
        expect(still.boxes_in_port).toBe(3);
        expect(still.estimate).not.toContain("STAGE_EXIT_DATE");
      }
      await typed(day(-22));
      await c.query("UPDATE dossier_container_unit SET out_of_port_on = $2 WHERE dossier_id = $1", [id, day(-20)]);
      const own = (await service.estimateFile(c, id)).result;
      expect(own.boxes_in_port).toBe(2);
      expect(own.estimate).not.toContain("STAGE_EXIT_DATE");
    });

    it("leaves a day still to come out of what is due today", async () => {
      const id = await openFile();
      await addBoxes(id, 1, [{ no: "MSKU1234565", discharged: day(-30), out: day(15) }]);
      const { result } = await service.estimateFile(c, id);
      expect(result.boxes_in_port).toBe(1);
      expect(result.total).toBeGreaterThan(result.today.total);
      expect(result.today.per_day).toBeGreaterThan(0);
    });

    it("is for sea imports, and gives no rate card away", async () => {
      const id = await openFile();
      await addBoxes(id, 1);
      expect((await service.estimateFile(c, id)).result).not.toHaveProperty("rates_used");
      const { service_type_id: exported } = await one("SELECT service_type_id FROM service_type WHERE key = 'SEA_FREIGHT_EXPORT'", []);
      await c.query("UPDATE dossier SET service_type_id = $2 WHERE dossier_id = $1", [id, exported]);
      await expect(service.estimateFile(c, id)).rejects.toMatchObject({ code: "NOT_A_SEA_IMPORT" });
    });

    it("lists no port of a country there are no rates for", async () => {
      const { geo_place_id: abroad } = await one("SELECT geo_place_id FROM geo_place WHERE kind = 'SEAPORT' AND country NOT IN ('CM') LIMIT 1", []);
      const id = await openFile({ pod_place_id: abroad });
      await addBoxes(id, 1);
      const r = await service.rates(c);
      expect(r.ports.map((p) => p.port_place_id)).not.toContain(abroad);
      expect(new Set(r.lines.map((l) => l.country))).toEqual(new Set(["CM"]));
    });

    it("hands the simulator what the file knows", async () => {
      const id = await openFile();
      await addBoxes(id, 2);
      expect((await service.estimateFile(c, id)).file).toMatchObject({
        rate_provider_id: lineId("maersk"), port_place_id: portId("douala"), port_country: "CM", arrived_on: day(-30),
        free_port_days: null, free_empty_days: null,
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

    describe("what is kept on it (15871)", () => {
      const saved = (id) => one("SELECT zone_code, leave_on, return_days FROM dossier_extra_charge WHERE dossier_id = $1", [id]);

      it("keeps the day, the destination, the empty and the Free Time, and counts with them", async () => {
        const id = await openFile();
        await addBoxes(id, 1);
        const before = await service.estimateFile(c, id);
        expect(before).toMatchObject({ editable: true, gate_out_passed: false, plan: { zone: null, leave_on: null, return_days: null, discount_percent: null, free_port_days: null, free_empty_days: null } });

        const after = await service.saveOnFile(c, id, { zone: "TD", leave_on: day(6), return_days: 40, discount_percent: 12.5, free_port_days: 30, free_empty_days: 3 });
        expect(after.plan).toEqual({ zone: "TD", leave_on: day(6), return_days: 40, discount_percent: 12.5, free_port_days: 30, free_empty_days: 3 });
        expect(after.result).toMatchObject({ zone: "TD", leave_on: day(6), free_time: { agreed_port: 30, agreed_empty: 3 } });
        expect(after.result.estimate).not.toContain("DESTINATION");
        expect(after.result.charges.find((x) => x.code === "DETENTION").days).toBe(37);
        // The Free Time is the file's own field, read by its form and its milestones.
        const { details_json: details } = await one("SELECT details_json FROM dossier WHERE dossier_id = $1", [id]);
        expect(details).toMatchObject({ free_time_port_days: 30, free_time_empty_days: 3 });
      });

      it("changes only what is sent, and null goes back to the line's own", async () => {
        const id = await openFile();
        await addBoxes(id, 1);
        await service.saveOnFile(c, id, { leave_on: day(6), return_days: 4, free_port_days: 21 });
        const r = await service.saveOnFile(c, id, { free_port_days: null, leave_on: day(9) });
        expect(r.plan).toEqual({ zone: null, leave_on: day(9), return_days: 4, discount_percent: null, free_port_days: null, free_empty_days: null });
        const { details_json: details } = await one("SELECT details_json FROM dossier WHERE dossier_id = $1", [id]);
        expect(details).not.toHaveProperty("free_time_port_days");
      });

      it("tries a value without keeping it", async () => {
        const id = await openFile();
        await addBoxes(id, 1);
        await service.saveOnFile(c, id, { leave_on: day(6), free_port_days: 60 });
        const tried = await service.estimateFile(c, id, { free_port_days: null, leave_on: day(12) });
        expect(tried.plan).toMatchObject({ leave_on: day(6), free_port_days: 60 });
        expect(tried.result.leave_on).toBe(day(12));
        expect(tried.result.free_time.agreed_port).toBeNull();
        expect(await saved(id)).toMatchObject({ leave_on: day(6) });
      });

      it("counts to today once the estimated gate-out has gone by, and says so", async () => {
        const id = await openFile();
        await addBoxes(id, 1);
        await c.query("INSERT INTO dossier_extra_charge (dossier_id, leave_on) VALUES ($1, $2)", [id, day(-3)]);
        const r = await service.estimateFile(c, id);
        expect(r.gate_out_passed).toBe(true);
        expect(r.result.total).toBe(r.result.today.total);
      });

      it("refuses a file that is closed, and a destination that is not in the list", async () => {
        const id = await openFile();
        await addBoxes(id, 1);
        await expect(service.saveOnFile(c, id, { zone: "MOON" })).rejects.toMatchObject({ code: "UNKNOWN_DESTINATION" });
        const closed = await openFile({ status: "COMPLETED" });
        await expect(service.saveOnFile(c, closed, { leave_on: day(3) })).rejects.toMatchObject({ code: "LOCKED" });
        expect((await service.estimateFile(c, closed)).editable).toBe(false);
      });
    });

    describe("the morning warnings (15873)", () => {
      let sent;
      const person = {};
      beforeEach(async () => {
        sent = jest.spyOn(notifications, "notify").mockResolvedValue({});
        for (const [who, role] of [["ops", "OPERATIONS"], ["boss", "CEO"]]) {
          person[who] = (await one(
            "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}.${crypto.randomUUID()}@example.test`, who])).user_id;
          await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = $2", [person[who], role]);
        }
      });
      afterEach(() => sent.mockRestore());

      /** Move the ship's arrival so that the free time ends on that day. */
      const freeUntil = async (id, target) => {
        const { free_until: now } = (await service.estimateFile(c, id)).result;
        await c.query("UPDATE dossier SET ata = ata + ($2::date - $3::date) WHERE dossier_id = $1", [id, target, now]);
        expect((await service.estimateFile(c, id)).result.free_until).toBe(target);
      };
      /** One morning: what each of our people was told of this file. The tenant's own files are theirs. */
      const morning = async (ref) => {
        sent.mockClear();
        await warnings.tell(c);
        const names = Object.fromEntries(Object.entries(person).map(([who, id]) => [id, who]));
        const about = sent.mock.calls.map(([, n]) => n).filter((n) => names[n.userId] && JSON.stringify(n).includes(ref));
        return Object.fromEntries(about.map((n) => [names[n.userId], n]));
      };
      const told = (id) => one("SELECT told_step FROM dossier_extra_charge WHERE dossier_id = $1", [id]);

      it("tells the person in charge three days before, everybody on the first day that costs, and each once", async () => {
        const id = await openFile({ owner_ops_id: person.ops });
        const { ref } = await one("SELECT ref FROM dossier WHERE dossier_id = $1", [id]);
        await addBoxes(id, 2);

        await freeUntil(id, day(5));
        expect(await morning(ref)).toEqual({});
        expect(await told(id)).toBeUndefined();

        await freeUntil(id, day(2));
        const before = await morning(ref);
        expect(Object.keys(before)).toEqual(["ops"]);
        expect(before.ops).toMatchObject({ eventTypeKey: "extra_charges.free_time_ending", entityRef: "dossier:" + id });
        // The price it announces is what the first day after the free time adds.
        const nextDay = async (on) => (await service.estimateFile(c, id, { leave_on: on })).result.total;
        expect(before.ops.about.amount).toBe((await nextDay(day(3))) - (await nextDay(day(2))));
        expect(await told(id)).toEqual({ told_step: "SOON" });
        expect(await morning(ref)).toEqual({});

        await freeUntil(id, day(-1));
        const after = await morning(ref);
        expect(Object.keys(after).sort()).toEqual(["boss", "ops"]);
        expect(after.boss).toMatchObject({ eventTypeKey: "extra_charges.started" });
        expect(after.boss.about.amount).toBeGreaterThan(0);
        expect(await told(id)).toEqual({ told_step: "PAID" });
        expect(await morning(ref)).toEqual({});
      });

      it("forgets once the containers are out, and leaves what somebody saved on the file alone", async () => {
        const id = await openFile({ owner_ops_id: person.ops });
        const { ref } = await one("SELECT ref FROM dossier WHERE dossier_id = $1", [id]);
        await addBoxes(id, 1, [{ no: "MSKU1234565", discharged: day(-30) }]);
        await service.saveOnFile(c, id, { leave_on: day(6), return_days: 4 });
        expect(Object.keys(await morning(ref)).sort()).toEqual(["boss", "ops"]);
        await c.query("UPDATE dossier_container_unit SET out_of_port_on = $2 WHERE dossier_id = $1", [id, day(0)]);
        expect(await morning(ref)).toEqual({});
        expect(await told(id)).toEqual({ told_step: null });
        expect((await service.estimateFile(c, id)).plan).toMatchObject({ leave_on: day(6), return_days: 4 });
      });

      it("on the first morning, puts every file already late in one message, and one that fails stops nobody", async () => {
        const { geo_place_id: abroad } = await one("SELECT geo_place_id FROM geo_place WHERE kind = 'SEAPORT' AND country NOT IN ('CM') LIMIT 1", []);
        const late = [];
        for (let i = 0; i < 4; i += 1) {
          const id = await openFile({ owner_ops_id: person.ops, ref: "XC-LATE-" + i + "-" + crypto.randomUUID() });
          await addBoxes(id, 1);
          late.push(id);
        }
        // A port with no rates at all is refused, and a query fails on the next one.
        // Both refs come first, so whatever they break would reach the four others.
        const noRates = await openFile({ owner_ops_id: person.ops, pod_place_id: abroad, ref: "XC-A-" + crypto.randomUUID() });
        const broken = await openFile({ owner_ops_id: person.ops, ref: "XC-B-" + crypto.randomUUID() });
        for (const id of [noRates, broken]) await addBoxes(id, 1);
        await expect(service.estimateFile(c, noRates)).rejects.toMatchObject({ code: "NO_LINE_RATES" });
        const estimateFile = service.estimateFile;
        const priced = jest.spyOn(service, "estimateFile").mockImplementation((client, id, ...rest) =>
          (id === broken ? client.query("SELECT 1/0") : estimateFile(client, id, ...rest)));

        const out = await warnings.tell(c);
        expect(out.failed).toBeGreaterThanOrEqual(2);
        for (const who of ["ops", "boss"]) {
          const mine = sent.mock.calls.map(([, n]) => n).filter((n) => n.userId === person[who]);
          expect(mine).toHaveLength(1);
          expect(mine[0]).toMatchObject({ eventTypeKey: "extra_charges.started" });
          for (let i = 0; i < 4; i += 1) expect(JSON.stringify(mine[0].about.items)).toContain("XC-LATE-" + i);
        }
        for (const id of late) expect(await told(id)).toEqual({ told_step: "PAID" });
        // Those that failed are not marked: they are looked at again tomorrow.
        expect([await told(noRates), await told(broken)]).toEqual([undefined, undefined]);

        sent.mockClear();
        await warnings.tell(c);
        expect(sent.mock.calls.filter(([, n]) => Object.values(person).includes(n.userId))).toEqual([]);
        priced.mockRestore();
      });

      it("says nothing of a file that is closed", async () => {
        const id = await openFile({ owner_ops_id: person.ops, status: "COMPLETED" });
        const { ref } = await one("SELECT ref FROM dossier WHERE dossier_id = $1", [id]);
        await addBoxes(id, 1);
        expect(await morning(ref)).toEqual({});
      });
    });

    describe("a delivery note", () => {
      const note = async (dossierId, containers) => {
        const n = await one(
          "INSERT INTO delivery_note (entity_id, dossier_id, status) VALUES ($1, $2, 'ISSUED') RETURNING delivery_note_id", [entity, dossierId]);
        for (const x of containers) await notes.insertContainer(c, { delivery_note_id: n.delivery_note_id, qty: 1, ...x });
        return n.delivery_note_id;
      };
      const unit = (no) => one("SELECT dossier_container_unit_id AS id, dossier_container_line_id AS line, out_of_port_on FROM dossier_container_unit WHERE container_no = $1 ORDER BY created_at DESC LIMIT 1", [no]);

      it("gives its containers the day they left, and never touches a day somebody wrote", async () => {
        const id = await openFile();
        await addBoxes(id, 3, [
          { no: "MSKU1234565", discharged: day(-28) },
          { no: "MSKU7654321", discharged: day(-28), out: day(-20) },
          { no: "MSKU1111110", discharged: day(-1) },
        ]);
        const [a, b, late] = [await unit("MSKU1234565"), await unit("MSKU7654321"), await unit("MSKU1111110")];
        const n = await note(id, [a, b, late].map((u) => ({ dossier_container_unit_id: u.id })));
        // The third was unloaded after that day, so it cannot have left on it.
        expect(await notes.leftPort(c, { noteId: n, on: day(-5) })).toBe(1);
        expect((await unit("MSKU1234565")).out_of_port_on).toBe(day(-5));
        expect((await unit("MSKU7654321")).out_of_port_on).toBe(day(-20));
        expect((await unit("MSKU1111110")).out_of_port_on).toBeNull();
        expect((await service.estimateFile(c, id)).result.boxes_in_port).toBe(1);

        await c.query("UPDATE delivery_note SET status = 'CANCELLED' WHERE delivery_note_id = $1", [n]);
        expect(await notes.backInPort(c, n)).toBe(1);
        expect((await unit("MSKU1234565")).out_of_port_on).toBeNull();
        expect((await unit("MSKU7654321")).out_of_port_on).toBe(day(-20));
      });

      // At 23:30 UTC the company is already on the next day, and so is its note.
      it.each(["12:00", "23:30"])("does it when it is issued, on its own date or today, and undoes it when it is cancelled (%s UTC)", async (utc) => {
        companyDay.clockAt(utc);
        await companyDay.read(c);
        // The PDF has suites of its own.
        const pdf = jest.spyOn(documents, "capture").mockResolvedValue(null);
        const tx = nested(c); // issuing opens its own transaction
        const id = await openFile();
        await addBoxes(id, 3, ["MSKU1234565", "MSKU7654321", "MSKU1111110"].map((no) => ({ no, discharged: day(-28) })));
        const issued = async (no, deliveryDate) => {
          const { delivery_note_id: n } = await deliveries.create(tx, {
            dossierId: id, consignee: "A Client", address: "Rue 1", cityZone: "Bastos", deliveryDate,
            containers: [{ dossier_container_unit_id: (await unit(no)).id, qty: 1 }],
          });
          await c.query("UPDATE delivery_note SET approval_state = 'APPROVED' WHERE delivery_note_id = $1", [n]);
          await deliveries.issue(tx, { id: n });
          return n;
        };
        const first = await issued("MSKU1234565", day(-4));
        await issued("MSKU7654321", day(6)); // planned for later: it leaves today
        expect((await unit("MSKU1234565")).out_of_port_on).toBe(day(-4));
        expect((await unit("MSKU7654321")).out_of_port_on).toBe(day(0));
        expect((await unit("MSKU1111110")).out_of_port_on).toBeNull();
        // Twenty containers, four notes, four dates: each box is counted to its own day.
        const { result } = await service.estimateFile(c, id);
        expect(result.boxes_in_port).toBe(1);

        await deliveries.cancel(tx, { id: first, reason: "The truck did not come" });
        expect((await unit("MSKU1234565")).out_of_port_on).toBeNull();
        expect((await service.estimateFile(c, id)).result.boxes_in_port).toBe(2);
        pdf.mockRestore();
      });

      it("takes nothing back that was corrected since, or that another note still carries", async () => {
        const id = await openFile();
        await addBoxes(id, 2, [{ no: "MSKU1234565", discharged: day(-28) }, { no: "MSKU7654321", discharged: day(-28) }]);
        const [a, b] = [await unit("MSKU1234565"), await unit("MSKU7654321")];
        const n = await note(id, [{ dossier_container_unit_id: a.id }, { dossier_container_unit_id: b.id }]);
        await notes.leftPort(c, { noteId: n, on: day(-5) });
        await c.query("UPDATE dossier_container_unit SET out_of_port_on = $2 WHERE dossier_container_unit_id = $1", [a.id, day(-6)]);
        await note(id, [{ dossier_container_unit_id: b.id }]);
        expect(await notes.backInPort(c, n)).toBe(0);
        expect((await unit("MSKU1234565")).out_of_port_on).toBe(day(-6));
        expect((await unit("MSKU7654321")).out_of_port_on).toBe(day(-5));
      });

      it("counts out the containers that have no number yet", async () => {
        const id = await openFile();
        await addBoxes(id, 5);
        const { id: ofLine } = await one("SELECT dossier_container_line_id AS id FROM dossier_container_line WHERE dossier_id = $1", [id]);
        const n = await note(id, [{ dossier_container_line_id: ofLine, qty: 2 }]);
        expect(await notes.leftPort(c, { noteId: n, on: day(-10) })).toBe(2);
        const { result } = await service.estimateFile(c, id);
        expect(result).toMatchObject({ box_count: 5, boxes_in_port: 3 });
        expect(result.boxes.map((b) => [b.qty, b.left_on])).toEqual([[2, day(-10)], [3, null]]);
        await c.query("UPDATE delivery_note SET status = 'CANCELLED' WHERE delivery_note_id = $1", [n]);
        expect((await service.estimateFile(c, id)).result.boxes_in_port).toBe(5);
      });
    });

    it("says whether no destination was given, or one it does not recognise", async () => {
      const id = await openFile();
      await addBoxes(id, 1);
      const why = async (place) => {
        await c.query("UPDATE dossier SET place_delivery = $2 WHERE dossier_id = $1", [id, place]);
        return (await service.estimateFile(c, id)).result.estimate;
      };
      const nothing = await why(null);
      expect(nothing).toContain("NO_DESTINATION");
      expect(nothing).not.toContain("DESTINATION");
      const unknown = await why("Warehouse 12");
      expect(unknown).toContain("DESTINATION");
      expect(unknown).not.toContain("NO_DESTINATION");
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
