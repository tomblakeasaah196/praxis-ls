"use strict";

/**
 * 15753 — TEST uses LIVE's service types (OPS-01), against a real Postgres.
 *
 * An operations file asked for different fields in TEST and in LIVE, because a
 * wiped TEST was rebuilt from the first draft of every form. TEST now takes the
 * whole service type from LIVE as it changes: these are the promises that makes,
 * and all of them are database facts (deferred triggers, unique indexes, two
 * schemas), so a fake client cannot say anything about them.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 * LIVE is changed through the product's own services, as the screens do.
 */

const crypto = require("crypto");
const { Pool } = require("pg");

const fields = require("../../src/modules/operations/service_type_field/service_type_field.service");
const milestones = require("../../src/modules/operations/milestone/milestone.service");
const services = require("../../src/modules/operations/service_type/service_type.service");
const { stageDays } = require("../../src/modules/operations/milestone/milestone.rules");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const KEY = `OPS01_${tag}`;
let pool;
let live;
let sandbox;

const q = (sql, params) => pool.query(sql, params);
const one = async (sql, params) => (await q(sql, params)).rows[0];
const outOfStep = async () => (await q("SELECT item, difference FROM live.service_types_out_of_step()")).rows;

/** The TEST service, form and fields that answer to one LIVE service. */
const testService = (key = KEY) => one("SELECT * FROM sandbox.service_type WHERE key = $1", [key]);
const testFields = async (key = KEY) =>
  (await q(
    `SELECT f.key, f.label_en, f.is_required, s.version, s.is_active
       FROM sandbox.service_type_field f JOIN sandbox.service_type_field_set s USING (service_type_field_set_id)
       JOIN sandbox.service_type t USING (service_type_id)
      WHERE t.key = $1 ORDER BY s.version, f.group_seq, f.seq, f.key`,
    [key],
  )).rows;

const stage = (code, extra = {}) => ({ code, label_fr: code, label_en: code, weight: 10, ...extra });

d("TEST uses LIVE's service types (15753)", () => {
  let serviceId;

  beforeAll(async () => {
    // As the API connects in LIVE: the tables' own triggers call helpers by bare name.
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, options: "-c search_path=live,public" });
    live = await pool.connect();
    await live.query("SET search_path = live, public");
    sandbox = await pool.connect();
    await sandbox.query("SET search_path = sandbox, public");
  });

  afterAll(async () => {
    if (!pool) return;
    if (live) live.release();
    if (sandbox) sandbox.release();
    for (const schema of ["live", "sandbox"]) {
      await q(`DELETE FROM ${schema}.dossier WHERE ref LIKE $1`, [`%${tag}%`]);
      await q(`DELETE FROM ${schema}.milestone_template WHERE service_type_id IN (SELECT service_type_id FROM ${schema}.service_type WHERE key LIKE $1)`, [`%${tag}%`]);
      await q(`DELETE FROM ${schema}.service_type WHERE key LIKE $1`, [`%${tag}%`]);
    }
    await pool.end();
  });

  test("they are in step on a workspace just built", async () => {
    expect(await outOfStep()).toEqual([]);
    const { n } = await one("SELECT count(*)::int AS n FROM sandbox.service_type_field");
    expect(n).toBeGreaterThan(200);
  });

  test("a service added on LIVE appears in TEST by itself, and is not the same row", async () => {
    const st = await one(
      `INSERT INTO live.service_type (key, name_fr, name_en, captures_containers, ops_reference_code)
       VALUES ($1, 'Essai', 'Trial', true, NULL) RETURNING service_type_id`,
      [KEY],
    );
    serviceId = st.service_type_id;
    const copy = await testService();
    expect(copy).toMatchObject({ name_fr: "Essai", name_en: "Trial", captures_containers: true, is_active: true });
    expect(copy.service_type_id).not.toBe(serviceId);
  });

  test("a form built and published on LIVE is TEST's form, version by version", async () => {
    const v1 = await fields.createVersion(live, { serviceTypeId: serviceId, name: "First" });
    const set1 = v1.service_type_field_set_id;
    await fields.addField(live, { serviceTypeId: serviceId, fieldSetId: set1, data: { key: "consignee", label_fr: "Destinataire", label_en: "Consignee", data_type: "TEXT", group_code: "CARGO", is_required: true } });
    await fields.addField(live, { serviceTypeId: serviceId, fieldSetId: set1, data: { key: "seal_no", label_fr: "Plomb", label_en: "Seal", data_type: "TEXT", group_code: "CARGO" } });
    await fields.publish(live, { serviceTypeId: serviceId, fieldSetId: set1 });
    expect(await testFields()).toEqual([
      expect.objectContaining({ key: "consignee", is_required: true, version: 1, is_active: true }),
      expect.objectContaining({ key: "seal_no", is_required: false, version: 1, is_active: true }),
    ]);

    const v2 = await fields.createVersion(live, { serviceTypeId: serviceId });
    const seal = (await live.query("SELECT service_type_field_id FROM service_type_field WHERE service_type_field_set_id = $1 AND key = 'seal_no'", [v2.service_type_field_set_id])).rows[0];
    await fields.updateField(live, { serviceTypeId: serviceId, fieldSetId: v2.service_type_field_set_id, fieldId: seal.service_type_field_id, patch: { label_en: "Seal Number", is_required: true } });
    await fields.publish(live, { serviceTypeId: serviceId, fieldSetId: v2.service_type_field_set_id });

    const got = await testFields();
    expect(got.filter((f) => f.is_active).map((f) => [f.version, f.key, f.label_en, f.is_required])).toEqual([
      [2, "consignee", "Consignee", true], [2, "seal_no", "Seal Number", true],
    ]);
    // The first version keeps its own words: files opened under it still read them.
    expect(got.find((f) => f.version === 1 && f.key === "seal_no").label_en).toBe("Seal");
    expect(await outOfStep()).toEqual([]);
  });

  test("a milestone chain, and a clearance mark that moves from one stage to another", async () => {
    await milestones.publishTemplate(live, { serviceTypeId: serviceId, stages: [stage("OPEN", { is_clearance_start: true }), stage("CLEAR", { is_clearance_end: true }), stage("CLOSE")] });
    const stages = async () => (await q(
      `SELECT g.code, g.label_en, g.is_clearance_start AS starts, g.is_clearance_end AS ends FROM sandbox.milestone_template_stage g
         JOIN sandbox.milestone_template m USING (milestone_template_id) JOIN sandbox.service_type s USING (service_type_id)
        WHERE s.key = $1 AND m.is_active ORDER BY g.stage_seq`, [KEY])).rows;
    expect(await stages()).toEqual([
      { code: "OPEN", label_en: "OPEN", starts: true, ends: false },
      { code: "CLEAR", label_en: "CLEAR", starts: false, ends: true },
      { code: "CLOSE", label_en: "CLOSE", starts: false, ends: false },
    ]);

    // One start per chain is a unique index: the old one must go before the new.
    await q(
      `UPDATE live.milestone_template_stage g SET is_clearance_start = false FROM live.milestone_template m
        WHERE m.milestone_template_id = g.milestone_template_id AND m.service_type_id = $1 AND g.code = 'OPEN'`, [serviceId]);
    await q(
      `UPDATE live.milestone_template_stage g SET is_clearance_start = true FROM live.milestone_template m
        WHERE m.milestone_template_id = g.milestone_template_id AND m.service_type_id = $1 AND g.code = 'CLEAR'`, [serviceId]);
    expect((await stages()).filter((s) => s.starts).map((s) => s.code)).toEqual(["CLEAR"]);

    await milestones.saveAssumptions(live, { serviceTypeId: serviceId, assumptions: [{ code: "FREE_TIME", text_fr: "Franchise", text_en: "Free time" }] });
    await milestones.publishTemplate(live, { serviceTypeId: serviceId, stages: [stage("OPEN"), stage("HAUL"), stage("CLOSE")] });
    expect((await stages()).map((s) => s.code)).toEqual(["OPEN", "HAUL", "CLOSE"]);
    expect(await outOfStep()).toEqual([]);
  });

  test("the usual duration, with the day of each stage, in every version of its chain", async () => {
    const chains = async (schema) => (await q(
      `SELECT m.version, array_agg(g.default_offset_days ORDER BY g.stage_seq) AS days FROM ${schema}.milestone_template_stage g
         JOIN ${schema}.milestone_template m USING (milestone_template_id) JOIN ${schema}.service_type s USING (service_type_id)
        WHERE s.key = $1 GROUP BY 1 ORDER BY 1`, [KEY])).rows.map((r) => r.days);
    const save = (patch) => services.update(live, { id: serviceId, patch, actor: {} });
    await milestones.publishTemplate(live, { serviceTypeId: serviceId, stages: [stage("OPEN", { weight: 20 }), stage("HAUL", { weight: 50 }), stage("CLOSE", { weight: 30 })] });

    await save({ default_duration_days: 10, duration_basis: "WORKING_DAYS" });
    expect((await chains("live")).at(-1)).toEqual([2, 7, 10]);
    await save({ default_duration_days: 20 });
    expect((await chains("live")).at(-1)).toEqual([4, 14, 20]);
    expect(await chains("sandbox")).toEqual(await chains("live"));
    expect(await testService()).toMatchObject({ default_duration_days: 20, duration_basis: "WORKING_DAYS" });
    // A new name is not a new duration.
    await q("UPDATE live.milestone_template_stage SET default_offset_days = 9 WHERE code = 'OPEN' AND milestone_template_id IN (SELECT milestone_template_id FROM live.milestone_template WHERE service_type_id = $1)", [serviceId]);
    await save({ name_en: "Trial" });
    expect((await chains("live")).at(-1)).toEqual([9, 14, 20]);
    expect(await outOfStep()).toEqual([]);
  });

  /**
   * The seed (9091), the correction (15763) and a publish each write these days in
   * their own words, and the chain is what somebody reads before opening a file. So
   * every chain here is held to the one rule its files are planned with.
   */
  test("every chain shows the days its files get, the shipped ones included", async () => {
    const { rows } = await q(
      `SELECT s.key, m.version, s.default_duration_days AS count, s.duration_basis AS basis,
              json_agg(json_build_object('chain_segment', g.chain_segment, 'weight', g.weight, 'default_offset_days', g.default_offset_days) ORDER BY g.stage_seq) AS stages
         FROM live.milestone_template_stage g JOIN live.milestone_template m USING (milestone_template_id) JOIN live.service_type s USING (service_type_id)
        WHERE s.is_system AND s.default_duration_days > 0 GROUP BY 1, 2, 3, 4 ORDER BY 1, 2`);
    expect(rows.length).toBeGreaterThanOrEqual(15);
    const shown = rows.map((r) => ({ key: r.key, version: r.version, days: r.stages.map((g) => g.default_offset_days) }));
    const files = rows.map((r) => ({ key: r.key, version: r.version, days: stageDays(r.stages, r.stages, r) }));
    expect(shown).toEqual(files);
  });

  test("a change rolled back on LIVE never reaches TEST", async () => {
    await live.query("BEGIN");
    await live.query("UPDATE service_type SET name_en = 'Never' WHERE service_type_id = $1", [serviceId]);
    await live.query("ROLLBACK");
    expect((await testService()).name_en).toBe("Trial");
  });

  test("the product refuses to change one in TEST, and leaves nothing behind", async () => {
    const { service_type_id: id } = await testService();
    await expect(fields.createVersion(sandbox, { serviceTypeId: id })).rejects.toMatchObject({ code: "SERVICE_TYPES_LIVE_ONLY" });
    await expect(milestones.publishTemplate(sandbox, { serviceTypeId: id, stages: [stage("A"), stage("B"), stage("C")] }))
      .rejects.toMatchObject({ code: "SERVICE_TYPES_LIVE_ONLY" });
    expect(await outOfStep()).toEqual([]);
  });

  test("TEST changed by hand is put back by the next change on LIVE, and LIVE never hears of it", async () => {
    await sandbox.query("UPDATE service_type SET name_en = 'Only in TEST', captures_containers = false WHERE key = $1", [KEY]);
    await sandbox.query("UPDATE service_type_field SET is_required = false WHERE key = 'consignee'");
    await sandbox.query("INSERT INTO service_type (key, name_fr) VALUES ($1, 'Fait en TEST')", [`ONLYTEST_${tag}`]);
    expect((await one("SELECT name_en FROM live.service_type WHERE key = $1", [KEY])).name_en).toBe("Trial");
    expect(await one("SELECT 1 FROM live.service_type WHERE key = $1", [`ONLYTEST_${tag}`])).toBeUndefined();

    // What the check says about it, in words somebody can act on.
    const drift = await outOfStep();
    expect(drift).toEqual(expect.arrayContaining([
      { item: `service ${KEY}`, difference: expect.stringContaining('name_en: "Trial" on LIVE, "Only in TEST" on TEST') },
      { item: `field ${KEY} v2 consignee`, difference: "is_required: true on LIVE, false on TEST" },
      { item: `service ONLYTEST_${tag}`, difference: "only on TEST" },
    ]));

    await q("UPDATE live.service_type SET name_en = 'Trial 2' WHERE service_type_id = $1", [serviceId]);
    expect(await testService()).toMatchObject({ name_en: "Trial 2", captures_containers: true });
    // The service TEST made for itself is archived, not deleted: a TEST file may use it.
    expect(await testService(`ONLYTEST_${tag}`)).toMatchObject({ is_active: false });
    expect(await outOfStep()).toEqual([]);
  });

  test("a TEST file keeps the form version it was opened under, even one LIVE never had", async () => {
    const copy = await testService();
    const { service_type_field_set_id: own } = (await sandbox.query(
      "INSERT INTO service_type_field_set (service_type_id, version, is_active, name) VALUES ($1, 9, false, 'TEST only') RETURNING service_type_field_set_id", [copy.service_type_id])).rows[0];
    const spare = (await sandbox.query(
      "INSERT INTO service_type_field_set (service_type_id, version, is_active, name) VALUES ($1, 8, false, 'TEST only, unused') RETURNING service_type_field_set_id", [copy.service_type_id])).rows[0].service_type_field_set_id;
    // One company for every run, left in place: a company brings its own books.
    const { entity_id: entity } = (await sandbox.query(
      `INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ('OPS01', 'Follows Live', 'CM')
       ON CONFLICT (code) DO UPDATE SET legal_name = EXCLUDED.legal_name RETURNING entity_id`)).rows[0];
    await sandbox.query(
      "INSERT INTO dossier (ref, entity_id, service_type_id, service_type_field_set_id, status) VALUES ($1, $2, $3, $4, 'OPEN')", [`T-${tag}`, entity, copy.service_type_id, own]);

    await q("UPDATE live.service_type SET name_en = 'Trial 3' WHERE service_type_id = $1", [serviceId]);
    expect(await one("SELECT is_active FROM sandbox.service_type_field_set WHERE service_type_field_set_id = $1", [own])).toEqual({ is_active: false });
    expect(await one("SELECT 1 FROM sandbox.service_type_field_set WHERE service_type_field_set_id = $1", [spare])).toBeUndefined();
    expect((await one("SELECT service_type_field_set_id FROM sandbox.dossier WHERE ref = $1", [`T-${tag}`])).service_type_field_set_id).toBe(own);
    // Kept on purpose, so it is not reported as drift.
    expect(await outOfStep()).toEqual([]);
  });

  test("reference letters: TEST gives up the ones LIVE uses elsewhere, and keeps the ones LIVE has not given yet", async () => {
    await sandbox.query("UPDATE service_type SET ops_reference_code = 'Z7' WHERE key = $1", [KEY]);
    expect(await outOfStep()).toEqual([]);
    await q("UPDATE live.service_type SET name_en = 'Trial 4' WHERE service_type_id = $1", [serviceId]);
    expect((await testService()).ops_reference_code).toBe("Z7");

    const other = await one(
      "INSERT INTO live.service_type (key, name_fr, ops_reference_code) VALUES ($1, 'Autre', 'Z7') RETURNING service_type_id", [`OTHER_${tag}`]);
    expect((await testService(`OTHER_${tag}`)).ops_reference_code).toBe("Z7");
    expect((await testService()).ops_reference_code).toBeNull();
    await q("DELETE FROM live.service_type WHERE service_type_id = $1", [other.service_type_id]);
    expect(await testService(`OTHER_${tag}`)).toMatchObject({ is_active: false });
  });

  test("a problem in TEST never fails a change on LIVE, and the next copy repairs it", async () => {
    await q("ALTER TABLE sandbox.service_type ADD CONSTRAINT ops01_refuse CHECK (name_en IS DISTINCT FROM 'Refused in TEST')");
    try {
      await q("UPDATE live.service_type SET name_en = 'Refused in TEST' WHERE service_type_id = $1", [serviceId]);
      expect((await one("SELECT name_en FROM live.service_type WHERE service_type_id = $1", [serviceId])).name_en).toBe("Refused in TEST");
      expect((await testService()).name_en).toBe("Trial 4");
      expect((await outOfStep()).map((r) => r.item)).toEqual([`service ${KEY}`]);
    } finally {
      await q("ALTER TABLE sandbox.service_type DROP CONSTRAINT ops01_refuse");
    }
    const { n } = await one("SELECT live.copy_live_service_types() AS n");
    expect(n).toBe(1);
    expect(await outOfStep()).toEqual([]);
    // In step already: it writes nothing at all.
    expect((await one("SELECT live.copy_live_service_types() AS n")).n).toBe(0);
  });
});
