"use strict";

/**
 * 15764: somebody is in charge of a file, and late work is told to people.
 * Against a real Postgres.
 *
 * The owner, on 24/12/2026: a milestone could go past its day, or a file past the
 * date its client was promised, and the only sign was a colour on a screen. Who
 * hears now depends on seven tables (the file, its milestones, its moved dates,
 * the company's policy, its people, their roles and their rights), so it is
 * checked on a real file.
 *
 * The scan looks at every file of the company, and the other suites' files are
 * theirs: each scan here runs in a transaction that is rolled back.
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
const late = require("../../src/modules/operations/milestone/milestone.late");
const notifications = require("../../src/modules/notification/notification.service");
const { putSetting } = require("../../src/shared/config/settings");
const { valuesFor } = require("../../src/modules/dashboard/kpi_catalog");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();
const entity = process.env.TEST_ENTITY_ID;

let pool;
let c;
let told;
const one = async (sql, params) => (await c.query(sql, params)).rows[0];

d("late milestones are told, and a file has somebody in charge (15764)", () => {
  const person = {};
  let serviceId;

  const openFile = (n, data = {}) => files.create(c, {
    data: { entity_id: entity, service_type_id: serviceId, title: `Late ${tag} ${n}`, ...data }, actor: person.ops,
  });
  /** What the twice-daily scan leaves on a milestone once its day has passed. */
  const makeLate = (dossierId, code, health = "DELAYED") => c.query(
    `UPDATE milestone_instance SET health = $3, planned_due = CURRENT_DATE - 2, forecast_due = CURRENT_DATE + 5
      WHERE dossier_id = $1 AND code = $2`, [dossierId, code, health],
  );
  /** Name → what they were told, whoever else the company's roles reach. */
  const heard = async () => {
    told.mockClear();
    const out = await late.tell(c);
    const names = Object.fromEntries(Object.entries(person).map(([who, p]) => [p.user_id, who]));
    return { ...out, by: Object.fromEntries(told.mock.calls.map(([, n]) => [names[n.userId] || n.userId, n])) };
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    for (const who of ["ops", "sales", "agent", "boss", "gone"]) {
      person[who] = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', $3) RETURNING user_id, email, full_name AS display_name",
        [`${who}.${tag}@example.test`, `${who} ${tag}`, who === "gone" ? "SUSPENDED" : "ACTIVE"],
      );
      // Sales reads French, everybody else English.
      await c.query("INSERT INTO user_preference (user_id, section, key, value) VALUES ($1,'language','code',$2::jsonb)", [person[who].user_id, JSON.stringify(who === "sales" ? "fr" : "en")]);
    }
    // The company's own role beside the ones every company starts with.
    await c.query("INSERT INTO role (code, name) VALUES ($1, 'Transit Agent')", [`AGENT_${tag}`]);
    for (const [who, code] of [["ops", "OPERATIONS"], ["gone", "OPERATIONS"], ["sales", "SALES"], ["agent", `AGENT_${tag}`], ["boss", "CEO"]]) {
      await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = $2", [person[who].user_id, code]);
    }
    serviceId = (await one(
      "INSERT INTO service_type (key, name_fr, name_en, captures_containers) VALUES ($1, 'Essai', 'Trial', false) RETURNING service_type_id", [`LATE_${tag}`],
    )).service_type_id;
    const step = (code, label_fr, label_en, extra = {}) => ({ code, label_fr, label_en, weight: 30, ...extra });
    await milestones.publishTemplate(c, {
      serviceTypeId: serviceId,
      stages: [
        step("ARRIVED", "Navire arrivé", "Vessel Arrived"),
        step("CLEARED", "Dédouané", "Cleared", { weight: 40 }),
        step("DELIVERED", "Livré", "Delivered", { is_target_lock: true }),
      ],
    });
    told = jest.spyOn(notifications, "notify").mockResolvedValue({ sent: true });
  });

  /** From here to the end of the test nothing is kept, and only its own files have news. */
  const scanOnly = async (roles = ["OPERATIONS", "SALES"]) => {
    await c.query("BEGIN");
    await c.query("UPDATE milestone_instance SET health = 'OK', told_health = NULL WHERE health IN ('DELAYED', 'BREACH_FORECAST')");
    await c.query("UPDATE milestone_rebaseline_log SET told_at = now() WHERE told_at IS NULL");
    await putSetting(c, { section: "operations", key: "milestone_policy", value: { alsoTell: roles } });
  };
  afterEach(() => c.query("ROLLBACK"));

  afterAll(async () => {
    if (!pool) return;
    const people = Object.values(person).map((p) => p.user_id);
    await c.query("DELETE FROM dossier WHERE title LIKE $1", [`Late ${tag}%`]);
    await c.query("DELETE FROM user_role WHERE user_id = ANY($1::uuid[])", [people]);
    await c.query("DELETE FROM role WHERE code = ANY($1)", [[`AGENT_${tag}`, `ONLY_${tag}`]]);
    await c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = ANY($1::uuid[])", [people]);
    await c.query("UPDATE service_type SET is_active = false WHERE service_type_id = $1", [serviceId]);
    c.release();
    await pool.end();
  });

  test("the roles a company can tick are its own, with the people who would hear", async () => {
    await c.query("INSERT INTO role (code, name, personal_user_id) VALUES ($1, 'Just for one', $2)", [`ONLY_${tag}`, person.ops.user_id]);
    const before = await one("SELECT count(*)::int AS n FROM user_role ur JOIN role r USING (role_id) JOIN app_user u USING (user_id) WHERE r.code = 'OPERATIONS' AND u.status = 'ACTIVE'");
    const roles = await milestones.alertRoles(c);
    expect(roles.find((r) => r.code === `AGENT_${tag}`)).toMatchObject({ name: "Transit Agent", people: 1 });
    // A suspended person hears nothing, so they are not counted.
    expect(roles.find((r) => r.code === "OPERATIONS").people).toBe(before.n);
    expect(roles.some((r) => r.code === `ONLY_${tag}`)).toBe(false);
  });

  test("a file keeps who is in charge, hands it over, and is found by them", async () => {
    const file = await openFile("charge", { owner_ops_id: person.ops.user_id });
    const mine = async (who) => (await files.list(c, { in_charge: person[who].user_id })).some((r) => r.dossier_id === file.dossier_id);
    expect(await mine("ops")).toBe(true);
    await files.update(c, { id: file.dossier_id, patch: { owner_ops_id: person.boss.user_id }, actor: person.ops });
    expect(await mine("ops")).toBe(false);
    expect(await mine("boss")).toBe(true);
    await expect(files.update(c, { id: file.dossier_id, patch: { owner_ops_id: person.gone.user_id }, actor: person.ops })).rejects.toThrow();
  });

  test("the person in charge and the ticked roles hear once of a late milestone; the CEO does not", async () => {
    const file = await openFile("late", { owner_ops_id: person.agent.user_id });
    await scanOnly();
    await makeLate(file.dossier_id, "ARRIVED");

    const first = await heard();
    expect(first.news).toBe(1);
    expect(first.by.agent).toMatchObject({ category: "files", title: `Vessel Arrived is late on file ${file.ref}` });
    expect(first.by.sales).toMatchObject({ title: `Jalon en retard\u00a0: Navire arrivé, dossier ${file.ref}`, about: { variant: "watching", holder: person.agent.display_name } });
    expect(first.by.ops).toBeTruthy();
    expect(first.by.boss).toBeUndefined();
    expect(first.by.gone).toBeUndefined();

    expect(await heard()).toMatchObject({ news: 0, told: 0, by: {} });
    // On time again, then late again one day: it is news again.
    await makeLate(file.dossier_id, "ARRIVED", "OK");
    expect((await heard()).news).toBe(0);
    await makeLate(file.dossier_id, "ARRIVED");
    expect((await heard()).by.agent).toBeTruthy();
  });

  test("a promise that breaks reaches the CEO too, as one thing", async () => {
    const file = await openFile("promise", { owner_ops_id: person.ops.user_id });
    await scanOnly();
    await makeLate(file.dossier_id, "ARRIVED", "BREACH_FORECAST");
    await makeLate(file.dossier_id, "DELIVERED", "BREACH_FORECAST");
    const { news, by } = await heard();
    expect(news).toBe(1);
    expect(by.boss).toMatchObject({ priority: "HIGH", title: `File ${file.ref} will miss the promised date` });
    expect(by.ops.title).toBe(by.boss.title);
  });

  test("another company's roles: only the ones it ticked", async () => {
    const file = await openFile("own roles");
    await scanOnly([`AGENT_${tag}`]);
    await makeLate(file.dossier_id, "ARRIVED");
    const { by } = await heard();
    expect(by.agent).toBeTruthy();
    expect(by.sales).toBeUndefined();
    expect(by.ops).toBeUndefined();
  });

  // Every file on time read "1200%" on the home page: the count was never divided.
  test("On-time Delivery is a share of the files measured", async () => {
    const [kept, missed] = [await openFile("on time"), await openFile("not on time")];
    await scanOnly();
    await c.query("UPDATE dossier SET ata = NULL WHERE ata IS NOT NULL");
    const dates = (id, ata) => c.query("UPDATE dossier SET eta = '2026-12-20', ata = $2 WHERE dossier_id = $1", [id, ata]);
    await dates(kept.dossier_id, "2026-12-20");
    expect((await valuesFor(c, ["sla_on_time"])).sla_on_time).toEqual({ value: 100, denominator: 1 });
    await dates(missed.dossier_id, "2026-12-23");
    expect((await valuesFor(c, ["sla_on_time"])).sla_on_time).toEqual({ value: 50, denominator: 2 });
  });

  test("nobody in charge and nobody ticked: whoever may change files hears it", async () => {
    const file = await openFile("nobody");
    await scanOnly([]);
    await makeLate(file.dossier_id, "ARRIVED");
    const { by } = await heard();
    expect(by.ops).toBeTruthy();
  });
});
