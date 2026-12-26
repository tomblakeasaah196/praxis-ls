"use strict";

/**
 * 15920: a stage taken off one file, and put back. Against a real Postgres.
 *
 * The row leaves milestone_instance whole and comes back under the same id, and
 * four tables point at it. Whether everything it had returns with it depends on
 * columns and foreign keys a list in memory does not have.
 *
 * And 15921: which of a stage's two notes the client's portal answers with.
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
const portal = require("../../src/modules/portal/portal.service");

const tag = crypto.randomBytes(3).toString("hex").toUpperCase();

d("one file's own stages (15920)", () => {
  let pool;
  let c;
  let actor;
  let file;
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const chain = () => milestones.chain(c, file.dossier_id);
  const byCode = async (code) => (await chain()).find((s) => s.code === code);
  const total = async () => (await chain()).reduce((sum, s) => sum + s.weight, 0);

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    actor = await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id, email, full_name AS display_name",
      [`stages.${tag}@example.test`, `Stages ${tag}`],
    );
    const service = await one(
      "INSERT INTO service_type (key, name_fr, name_en, captures_containers) VALUES ($1, 'Essai', 'Trial', false) RETURNING service_type_id", [`STAGES_${tag}`],
    );
    const step = (code, weight, extra = {}) => ({ code, label_fr: `${code} fr`, label_en: `${code} en`, weight, ...extra });
    await milestones.publishTemplate(c, {
      serviceTypeId: service.service_type_id,
      stages: [step("ARRIVED", 30), step("INSPECTED", 20), step("CLEARED", 20), step("DELIVERED", 30, { is_target_lock: true })],
    });
    file = await files.create(c, {
      data: { entity_id: process.env.TEST_ENTITY_ID, service_type_id: service.service_type_id, title: `Stages ${tag}` }, actor,
    });
  });

  afterAll(async () => {
    if (!pool) return;
    if (c) {
      await c.query("DELETE FROM dossier WHERE title = $1", [`Stages ${tag}`]);
      await c.query("DELETE FROM client_master WHERE name = $1", [`Stages client ${tag}`]);
      await c.query("UPDATE service_type SET is_active = false WHERE key = $1", [`STAGES_${tag}`]);
      await c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE email = $1", [`stages.${tag}@example.test`]);
      c.release();
    }
    await pool.end();
  });

  test("comes back whole, with the task, the leg, the question and the record of its dates", async () => {
    const stage = await byCode("INSPECTED");
    const id = stage.milestone_instance_id;
    const task = await one("INSERT INTO task (title, created_by, assigned_to, dossier_id, milestone_instance_id) VALUES ('Book it', $1, $1, $2, $3) RETURNING task_id", [actor.user_id, file.dossier_id, id]);
    await c.query("INSERT INTO task_milestone (task_id, milestone_instance_id) VALUES ($1, $2)", [task.task_id, id]);
    const ticket = await one("INSERT INTO q_ticket (dossier_id, milestone_instance_id, subject) VALUES ($1, $2, 'When?') RETURNING q_ticket_id", [file.dossier_id, id]);
    const log = await one("INSERT INTO milestone_rebaseline_log (dossier_id, milestone_instance_id, trigger_event) VALUES ($1, $2, 'SCAN') RETURNING milestone_rebaseline_log_id", [file.dossier_id, id]);
    const pointing = async () => [
      (await one("SELECT count(*)::int AS n FROM task_milestone WHERE task_id = $1 AND milestone_instance_id = $2", [task.task_id, id])).n,
      (await one("SELECT milestone_instance_id AS m FROM q_ticket WHERE q_ticket_id = $1", [ticket.q_ticket_id])).m,
      (await one("SELECT milestone_instance_id AS m FROM milestone_rebaseline_log WHERE milestone_rebaseline_log_id = $1", [log.milestone_rebaseline_log_id])).m,
    ];

    await milestones.takeStageOff(c, { instanceId: id, reason: "Not asked for", actor });
    expect((await chain()).map((s) => s.code)).toEqual(["ARRIVED", "CLEARED", "DELIVERED"]);
    expect(await total()).toBe(100);
    expect(await pointing()).toEqual([0, null, null]);
    expect(await milestones.takenOff(c, file.dossier_id)).toEqual([
      expect.objectContaining({ code: "INSPECTED", label_fr: "INSPECTED fr", label_en: "INSPECTED en", reason: "Not asked for", taken_off_by_name: actor.display_name }),
    ]);

    await milestones.putStageBack(c, { instanceId: id, actor });
    const back = await byCode("INSPECTED");
    // Its dates are worked out again with everybody's; all the rest is as it was.
    const replanned = Object.fromEntries(["health", "planned_due", "forecast_due", "due_date", "last_rebaselined_at"].map((k) => [k, back[k]]));
    expect(back).toEqual({ ...stage, ...replanned });
    expect(Number(back.weight)).toBe(20);
    expect((await chain()).map((s) => s.code)).toEqual(["ARRIVED", "INSPECTED", "CLEARED", "DELIVERED"]);
    expect(await total()).toBe(100);
    expect(await pointing()).toEqual([1, id, id]);
    expect(await milestones.takenOff(c, file.dossier_id)).toEqual([]);
  });

  test("moves and changes one stage of the file, and not the service's", async () => {
    const [arrived, cleared] = [await byCode("ARRIVED"), await byCode("CLEARED")];
    await milestones.moveStage(c, { instanceId: cleared.milestone_instance_id, afterId: arrived.milestone_instance_id, actor });
    await milestones.editStage(c, { instanceId: cleared.milestone_instance_id, changes: { label: "Dédouané", weight: 40 }, actor });
    expect((await chain()).map((s) => s.code)).toEqual(["ARRIVED", "CLEARED", "INSPECTED", "DELIVERED"]);
    expect(await byCode("CLEARED")).toMatchObject({ label_fr: "Dédouané", weight: 40 });
    expect(await total()).toBe(100);
    const published = await one("SELECT label_fr, weight FROM milestone_template_stage s JOIN milestone_template t USING (milestone_template_id) JOIN service_type st USING (service_type_id) WHERE st.key = $1 AND s.code = 'CLEARED'", [`STAGES_${tag}`]);
    expect(published).toEqual({ label_fr: "CLEARED fr", weight: 20 });
  });

  test("a note reaches the client's portal only while it is shown to them", async () => {
    const { client_id: clientId } = await one("INSERT INTO client_master (name) VALUES ($1) RETURNING client_id", [`Stages client ${tag}`]);
    await c.query("UPDATE dossier SET client_id = $2 WHERE dossier_id = $1", [file.dossier_id, clientId]);
    const stage = await byCode("CLEARED");
    expect(stage.status).not.toBe("DONE");
    const note = "Terminal closed until Monday.\nWe go back on Tuesday.";
    const save = (showToClient) => milestones.saveNote(c, { instanceId: stage.milestone_instance_id, note, showToClient, actor });
    const seen = async () => (await portal.clientChain(c, { clientId, dossierId: file.dossier_id })).milestones.find((s) => s.code === "CLEARED");
    await save(true);
    expect(await seen()).toMatchObject({ progress_note: note });
    await save(false);
    expect(await seen()).toMatchObject({ progress_note: null });
    expect(JSON.stringify(await seen())).not.toMatch(/Terminal closed|team_note/);
    expect((await byCode("CLEARED")).team_note).toBe(note);
  });

  test("a file given another service forgets the stages taken off it", async () => {
    await milestones.takeStageOff(c, { instanceId: (await byCode("INSPECTED")).milestone_instance_id, reason: "Not asked for", actor });
    await milestones.dropUnstartedChain(c, { dossierId: file.dossier_id });
    expect(await milestones.takenOff(c, file.dossier_id)).toEqual([]);
  });
});
