"use strict";

/**
 * MST-09: which files the statistics find. Against a real Postgres: a file late and
 * not delivered yet has no stage done, and must still be found.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

const crypto = require("crypto");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const files = require("../../src/modules/operations/operations_file/operations_file.service");
const milestones = require("../../src/modules/operations/milestone/milestone.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();

d("promised against delivered (MST-09)", () => {
  let pool;
  let c;
  let service;
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const open = async (name) => (await files.create(c, {
    data: { entity_id: process.env.TEST_ENTITY_ID, service_type_id: service.service_type_id, title: `Results ${tag} ${name}` }, actor: {},
  })).dossier_id;
  const promise = (id, days) => c.query("UPDATE dossier SET promised_delivery_date = CURRENT_DATE + $2::int WHERE dossier_id = $1", [id, days]);
  const deliver = (id, daysAgo) => c.query(
    "UPDATE milestone_instance SET status = 'DONE', completed_at = now() - make_interval(days => $2::int) WHERE dossier_id = $1 AND code = 'DELIVERED'", [id, daysAgo],
  );
  const mine = async (q) => {
    const out = await milestones.results(c, q);
    return { ...out, services: out.services.filter((s) => s.service_type_id === service.service_type_id) };
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    service = await one("INSERT INTO service_type (key, name_fr, name_en, captures_containers) VALUES ($1, 'Essai', 'Trial', false) RETURNING service_type_id", [`RESULTS_${tag}`]);
    await milestones.saveStages(c, {
      serviceTypeId: service.service_type_id,
      stages: [{ code: "ARRIVED", label_fr: "Arrivé", label_en: "Arrived", weight: 40 }, { code: "DELIVERED", label_fr: "Livré", label_en: "Delivered", weight: 60, is_target_lock: true }],
    });
  });

  afterAll(async () => {
    if (!pool) return;
    if (c) {
      await c.query("DELETE FROM dossier WHERE title LIKE $1", [`Results ${tag}%`]);
      await c.query("UPDATE service_type SET is_active = false WHERE key = $1", [`RESULTS_${tag}`]);
      c.release();
    }
    await pool.end();
  });

  test("finds the late file nobody delivered, the kept promise and its first date, and leaves out the rest", async () => {
    const [waiting, kept, later, dropped] = [await open("waiting"), await open("kept"), await open("later"), await open("dropped")];
    await promise(waiting, -4);
    await promise(later, 9);
    await promise(kept, 0);
    await deliver(kept, 1);
    await c.query(
      "INSERT INTO milestone_commitment_change (dossier_id, old_date, new_date, reason) VALUES ($1, CURRENT_DATE - 6, CURRENT_DATE, 'Port closed')", [kept],
    );
    await promise(dropped, -4);
    await c.query("UPDATE dossier SET status = 'CANCELLED' WHERE dossier_id = $1", [dropped]);

    const out = await mine({});
    const line = (id) => out.files.find((f) => f.dossier_id === id);
    expect(line(waiting)).toMatchObject({ delivered_on: null, service_en: "Trial" });
    expect(line(waiting).days_late).toBeGreaterThanOrEqual(3);
    expect(line(kept).days_late).toBeLessThanOrEqual(0);
    expect(Date.parse(line(kept).promised_on) - Date.parse(line(kept).first_promised_on)).toBe(6 * 86400000);
    expect(line(later)).toBeUndefined();
    expect(line(dropped)).toBeUndefined();
    expect(out.services[0].stages).toEqual([expect.objectContaining({ code: "DELIVERED", files: 1 })]);
  });

  test("keeps to the period: an old delivery leaves it, an overdue file does not", async () => {
    const from = new Date().toISOString().slice(0, 10);
    const names = (await mine({ from })).files.map((f) => f.service_en);
    expect(names).toContain("Trial");
    expect((await mine({ from })).files.filter((f) => f.service_en === "Trial" && f.delivered_on)).toEqual([]);
    expect((await mine({ from: "not a day" })).files.length).toBeGreaterThanOrEqual(2);
  });
});
