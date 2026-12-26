"use strict";

/**
 * 15922: who is reminded of an empty container, and on which mornings. Against a
 * real Postgres: the question is one query over the stage, the file and its boxes,
 * and a list in memory cannot say whether it finds the right ones.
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
const repo = require("../../src/modules/operations/milestone/milestone.repo");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const plus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

d("the empty containers due back (15922)", () => {
  let pool;
  let c;
  let file;
  let stage;
  const today = "2027-03-10";
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const due = async (on = today, before = [2, 1, 0]) => (await repo.returnsDue(c, { today: on, before })).filter((r) => r.dossier_id === file.dossier_id);

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    const service = await one(
      "INSERT INTO service_type (key, name_fr, name_en, captures_containers) VALUES ($1, 'Essai', 'Trial', true) RETURNING service_type_id", [`EMPTY_${tag}`],
    );
    const step = (code, weight, extra = {}) => ({ code, label_fr: code, label_en: code, weight, ...extra });
    await milestones.saveStages(c, {
      serviceTypeId: service.service_type_id,
      stages: [step("TERMINAL_EXIT", 40), step("DELIVERED", 40, { is_target_lock: true }), step("EMPTY_CONTAINER_RETURN", 20)],
    });
    file = await files.create(c, {
      data: { entity_id: process.env.TEST_ENTITY_ID, service_type_id: service.service_type_id, title: `Empty ${tag}` }, actor: {},
    });
    stage = (await milestones.chain(c, file.dossier_id)).find((s) => s.code === "EMPTY_CONTAINER_RETURN");
  });

  afterAll(async () => {
    if (!pool) return;
    if (c) {
      await c.query("DELETE FROM dossier WHERE title = $1", [`Empty ${tag}`]);
      await c.query("UPDATE service_type SET is_active = false WHERE key = $1", [`EMPTY_${tag}`]);
      c.release();
    }
    await pool.end();
  });

  test("nobody is reminded while no days were typed", async () => {
    expect(await due(today, Array.from({ length: 400 }, (_, i) => i - 200))).toEqual([]);
  });

  test("2 days before the last free day, the day before and the day itself, once each", async () => {
    // Left on 2 March with 10 days: the 12th is the last one that is free.
    await milestones.saveFreeDays(c, { instanceId: stage.milestone_instance_id, days: 10, leftOn: "2027-03-02", actor: {} });
    expect(await due()).toEqual([expect.objectContaining({ milestone_instance_id: stage.milestone_instance_id, last_day: "2027-03-12" })]);
    await repo.markReminded(c, { stages: [stage.milestone_instance_id], today });
    expect(await due()).toEqual([]);
    expect(await due(plus(today, 1))).toHaveLength(1);
    expect(await due(plus(today, 2))).toHaveLength(1);
    expect(await due(plus(today, 3))).toEqual([]);
    expect(await due(plus(today, -1))).toEqual([]);
  });

  test("not once every container is back, nor when the file is closed", async () => {
    const type = await one("SELECT ref_id FROM dictionary_ref LIMIT 1");
    const line = await one("INSERT INTO dossier_container_line (dossier_id, container_type_ref_id, qty) VALUES ($1, $2, 2) RETURNING dossier_container_line_id", [file.dossier_id, type.ref_id]);
    const box = (no) => one(
      "INSERT INTO dossier_container_unit (dossier_container_line_id, dossier_id, container_no, out_of_port_on) VALUES ($1, $2, $3, '2027-03-02') RETURNING dossier_container_unit_id",
      [line.dossier_container_line_id, file.dossier_id, no],
    );
    const [first, second] = [await box("AAAU0000001"), await box("AAAU0000002")];
    const back = (b) => c.query("UPDATE dossier_container_unit SET returned_on = '2027-03-09' WHERE dossier_container_unit_id = $1", [b.dossier_container_unit_id]);
    const tomorrow = plus(today, 1);
    await back(first);
    expect(await due(tomorrow)).toHaveLength(1);
    await back(second);
    expect(await due(tomorrow)).toEqual([]);

    await c.query("UPDATE dossier_container_unit SET returned_on = NULL WHERE dossier_id = $1", [file.dossier_id]);
    expect(await due(tomorrow)).toHaveLength(1);
    await c.query("UPDATE dossier SET status = 'CANCELLED' WHERE dossier_id = $1", [file.dossier_id]);
    expect(await due(tomorrow)).toEqual([]);
    await c.query("UPDATE dossier SET status = 'OPEN' WHERE dossier_id = $1", [file.dossier_id]);
  });

  test("the days are the file's own, beside what its form keeps, and taking them away is not a zero", async () => {
    const kept = async () => (await one("SELECT details_json AS d FROM dossier WHERE dossier_id = $1", [file.dossier_id])).d;
    await c.query("UPDATE dossier SET details_json = details_json || '{\"free_time_port_days\": 11}' WHERE dossier_id = $1", [file.dossier_id]);
    await milestones.saveFreeDays(c, { instanceId: stage.milestone_instance_id, days: 0, actor: {} });
    expect(await kept()).toMatchObject({ free_time_port_days: 11, free_time_empty_days: 0 });
    expect((await repo.returnFacts(c, file.dossier_id)).free_days).toBe(0);
    await milestones.saveFreeDays(c, { instanceId: stage.milestone_instance_id, days: null, actor: {} });
    expect(await kept()).not.toHaveProperty("free_time_empty_days");
    // Something a form saved that is not a number of days counts for nothing.
    await c.query("UPDATE dossier SET details_json = details_json || '{\"free_time_empty_days\": \"ten\"}' WHERE dossier_id = $1", [file.dossier_id]);
    expect((await repo.returnFacts(c, file.dossier_id)).free_days).toBeNull();
    expect(await due("2027-03-12")).toEqual([]);
  });

  test("the file's containers say when it left the port, when nobody typed it", async () => {
    await milestones.saveFreeDays(c, { instanceId: stage.milestone_instance_id, days: 7, leftOn: null, actor: {} });
    expect(await repo.returnFacts(c, file.dossier_id)).toMatchObject({ left_on: "2027-03-02" });
    expect((await due("2027-03-08"))[0]).toMatchObject({ last_day: "2027-03-09" });
  });
});
