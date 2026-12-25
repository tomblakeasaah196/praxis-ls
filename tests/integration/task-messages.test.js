"use strict";
/**
 * LED-09 against a real Postgres: a task given to somebody tells them at once
 * in a direct message from whoever gave it, and everything that happens to it
 * after reaches the right person once.
 *
 * What only a database can prove: the telling is written WITH the task and goes
 * when it commits (or not at all), a second message for the same thing is never
 * written, the card is live, and the overdue sweep tells a doer one time per
 * due date.
 *
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const uid = () => crypto.randomUUID();
const tag = () => crypto.randomBytes(3).toString("hex");

d("task messages (real Postgres)", () => {
  let pool;
  let c;
  const BOSS = uid();
  const ALICE = uid();
  const BRUNO = uid();
  const CEO1 = uid();
  const CEO2 = uid();
  const run = tag();
  let previous;

  const tasks = () => require("../../src/modules/dashboard/workspace/tasks.service");
  const notices = () => require("../../src/modules/dashboard/workspace/task-notice.service");
  const settings = () => require("../../src/modules/dashboard/workspace/task-settings.service");
  const comms = () => require("../../src/modules/smartcomm/smartcomm.service");
  const ctx = (user_id) => ({ user: { user_id }, request_id: null, audience: "mine" });

  /** What one person's direct messages with another say, oldest first. */
  async function chat(from, to) {
    const { rows } = await c.query(
      `SELECT m.message_id, m.body, m.auto, m.group_id, a.task_id, a.attachment_kind
         FROM comms_message m JOIN comms_group g ON g.group_id = m.group_id AND g.kind = 'DIRECT'
         LEFT JOIN comms_attachment a ON a.message_id = m.message_id
        WHERE m.sender_user_id = $1
          AND EXISTS (SELECT 1 FROM comms_member x WHERE x.group_id = g.group_id AND x.user_id = $2)
        ORDER BY m.created_at`, [from, to]);
    return rows;
  }
  const about = async (from, to, taskId) => (await chat(from, to)).filter((m) => m.task_id === taskId);
  const bells = async (to, taskId) => (await c.query(
    "SELECT title, body, title_fr, body_fr, event_type_key, link_url AS url FROM notification WHERE user_id = $1 AND entity_ref = $2 ORDER BY created_at",
    [to, `task:${taskId}`])).rows;
  const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString();

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    for (const [id, name] of [[BOSS, "Marie Boss"], [ALICE, "Alice Doer"], [BRUNO, "Bruno Next"], [CEO1, "First Chief"], [CEO2, "Second Chief"]]) {
      await c.query("INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1,$2,$3,'not-a-hash','ACTIVE')", [id, `${id}@task.test`, name]);
    }
    // Alice reads French, Bruno English. The first chief used Praxis before it followed the company's language (15765).
    for (const [id, key, lang] of [[ALICE, "code", "fr"], [BRUNO, "code", "en"], [BOSS, "code", "en"], [CEO1, "before", "en"]]) {
      await c.query("INSERT INTO user_preference (user_id, section, key, value) VALUES ($1,'language',$2,$3::jsonb)", [id, key, JSON.stringify(lang)]);
    }
    const { rows } = await c.query("SELECT value FROM setting WHERE section = 'workspace' AND key = 'auto_tasks'");
    previous = rows[0] ? rows[0].value : null;
  });

  afterAll(async () => {
    if (!pool) return;
    if (previous) await c.query("UPDATE setting SET value = $1::jsonb WHERE section = 'workspace' AND key = 'auto_tasks'", [JSON.stringify(previous)]);
    else await c.query("DELETE FROM setting WHERE section = 'workspace' AND key = 'auto_tasks'");
    c.release();
    await pool.end();
  });

  it("tells the person it is given to, at once, from whoever gave it, with the task under it", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Call the carrier ${run}`, assigned_to: ALICE, due_at: "2027-01-15T17:00:00Z", priority: "HIGH" });
    const [m, ...more] = await about(BOSS, ALICE, t.task_id);
    expect(more).toEqual([]);
    expect(m.body).toBe("Bonjour Alice, merci de vous occuper de cette tâche.");
    expect(m).toMatchObject({ attachment_kind: "TASK", auto: { kind: "ASSIGNED" } });
    const rung = await bells(ALICE, t.task_id);
    expect(rung).toHaveLength(1);
    expect(rung[0]).toMatchObject({ event_type_key: "task.assigned", title: "Marie Boss gave you a task", title_fr: "Marie Boss vous a confié une tâche", url: `/workspace/tasks?task=${t.task_id}` });
    expect(rung[0].body_fr).toMatch(/Échéance 15\/01\/2027 à \d\d:\d\d/);
    // The sweep has nothing left to send, however often it runs.
    await notices().flush(c);
    expect(await about(BOSS, ALICE, t.task_id)).toHaveLength(1);
  });

  it("speaks the company's language to somebody who never picked one, and English to whoever had Praxis in English before", async () => {
    const { organisationLanguage } = require("../../src/shared/notifications/mail/language");
    const said = {
      fr: "Bonjour Second, merci de vous occuper de cette tâche.",
      en: "Hello Second, please take care of this task. Thank you.",
    }[await organisationLanguage(c)];
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Weigh the crates ${run}`, assigned_to: CEO2 });
    expect((await about(BOSS, CEO2, t.task_id))[0].body).toBe(said);
    // The bell holds both languages, whoever reads it: the screen and the phone pick.
    expect((await bells(CEO2, t.task_id))[0]).toMatchObject({ title: "Marie Boss gave you a task", title_fr: "Marie Boss vous a confié une tâche" });

    const kept = await tasks().createTask(c, ctx(BOSS), { title: `Count the crates ${run}`, assigned_to: CEO1 });
    expect((await about(BOSS, CEO1, kept.task_id))[0].body).toBe("Hello First, please take care of this task. Thank you.");
    expect((await bells(CEO1, kept.task_id))[0].title).toBe("Marie Boss gave you a task");
  });

  it("says nothing to somebody who gave it to themself, or when it was not saved", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Mine ${run}`, assigned_to: BOSS });
    expect(await bells(BOSS, t.task_id)).toEqual([]);
    const { atomically } = require("../../src/shared/db/tx");
    const before = (await chat(BOSS, ALICE)).length;
    await expect(atomically(c, async () => {
      await tasks().createTask(c, ctx(BOSS), { title: `Undone ${run}`, assigned_to: ALICE });
      throw new Error("the rest failed");
    })).rejects.toThrow("the rest failed");
    expect(await chat(BOSS, ALICE)).toHaveLength(before);
  });

  it("the card under the message is live, and nobody reads what they may not open", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Send the papers ${run}`, assigned_to: ALICE });
    const [m] = await about(BOSS, ALICE, t.task_id);
    const card = async (reader, taskReach = {}) => {
      const page = await comms().thread(c, { groupId: m.group_id, actor: { user_id: reader }, taskReach });
      return page.messages.find((x) => x.message_id === m.message_id).attachments[0].task_card;
    };
    expect(await card(ALICE)).toMatchObject({ title: `Send the papers ${run}`, status: "TO_DO", due_at: null, assignee_name: "Alice Doer" });
    await tasks().updateTask(c, ctx(BOSS), t.task_id, { priority: "URGENT", due_at: inDays(3) });
    expect(await card(ALICE)).toMatchObject({ priority: "URGENT" });
    await tasks().updateTask(c, ctx(BOSS), t.task_id, { assigned_to: BRUNO });
    // Alice no longer has it: she reads what it was called, and nothing else.
    const hers = await card(ALICE);
    expect(hers).toMatchObject({ redacted: true });
    expect(JSON.stringify(hers)).not.toMatch(/Bruno|URGENT/);
    // Unless her reach in My Workspace covers everyone's.
    expect(await card(ALICE, { permission_scope: "all" })).toMatchObject({ redacted: false, assignee_name: "Bruno Next" });
  });

  it("a new date or priority, and a new owner, are each told once to the right person", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Book the truck ${run}`, assigned_to: ALICE, due_at: "2027-01-10T08:00:00Z" });
    await tasks().updateTask(c, ctx(BOSS), t.task_id, { due_at: "2027-01-20T08:00:00Z", priority: "HIGH" });
    // Its doer changing it is their own business, and so is a new title.
    await tasks().updateTask(c, ctx(ALICE), t.task_id, { priority: "LOW" });
    await tasks().updateTask(c, ctx(BOSS), t.task_id, { title: `Book the lorry ${run}` });
    const said = (await about(BOSS, ALICE, t.task_id)).map((m) => m.body);
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch(/^Bonjour Alice, l'échéance de cette tâche est maintenant le 20\/01\/2027 à \d\d:\d\d et sa priorité est Haute\. Merci\.$/);

    await tasks().updateTask(c, ctx(BOSS), t.task_id, { assigned_to: BRUNO });
    expect((await about(BOSS, ALICE, t.task_id)).at(-1).body).toBe("Bonjour Alice, Bruno Next s'occupe maintenant de cette tâche. Vous n'avez plus rien à faire dessus. Merci.");
    expect((await about(BOSS, BRUNO, t.task_id)).map((m) => m.body)).toEqual(["Hello Bruno, please take care of this task. Thank you."]);
    expect((await bells(ALICE, t.task_id)).at(-1)).toMatchObject({ event_type_key: "task.moved", url: "/workspace/tasks" });
  });

  it("when it is done, whoever gave it hears so from the person who did it, with their note", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Answer the client ${run}`, assigned_to: BRUNO });
    const after = await tasks().changeStatus(c, ctx(BRUNO), t.task_id, "DONE", "mine", { note: "Called at 10:40. They accept." });
    expect(after.notes.map((n) => n.body)).toEqual(["Called at 10:40. They accept."]);
    expect((await about(BRUNO, BOSS, t.task_id)).map((m) => m.body)).toEqual(["Hello Marie, this task is done.\nCalled at 10:40. They accept."]);
    // One bell, not the follower's as well.
    expect((await bells(BOSS, t.task_id)).map((b) => b.title)).toEqual(["Bruno Next finished a task"]);
  });

  it("past its date, its doer is told one time, by whoever gave it", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Late one ${run}`, assigned_to: BRUNO, due_at: inDays(1) });
    const now = new Date(Date.now() + 2 * 864e5);
    await notices().sweepOverdue(c, { now, limit: 500 });
    await notices().sweepOverdue(c, { now, limit: 500 });
    const said = (await about(BOSS, BRUNO, t.task_id)).map((m) => m.auto.kind);
    expect(said).toEqual(["ASSIGNED", "OVERDUE"]);
  });

  it("a step Praxis gives out comes from everyone Task Settings names, and rings once", async () => {
    await settings().save(c, { data: { senders: [CEO1, CEO2] }, actor: { user_id: BOSS } });
    expect((await settings().read(c)).senders.map((s) => s.name)).toEqual(["First Chief", "Second Chief"]);
    const step = require("../../src/modules/sales/lead/lead.next-step");
    const { rows: [lead] } = await c.query(
      "INSERT INTO lead (company_name, owner_user_id, public_ref) VALUES ($1, $2, $3) RETURNING lead_id", [`Prospect ${run}`, BRUNO, `T-${run}`]);
    const { atomically } = require("../../src/shared/db/tx");
    const task = await atomically(c, () => step.create(c, { leadId: lead.lead_id, action: "Answer website request", dueAt: inDays(1), assignedTo: BRUNO }));
    expect(await about(CEO1, BRUNO, task.task_id)).toHaveLength(1);
    expect(await about(CEO2, BRUNO, task.task_id)).toHaveLength(1);
    expect((await bells(BRUNO, task.task_id)).map((b) => b.title)).toEqual(["First Chief gave you a task"]);
  });

  it("somebody who can no longer sign in cannot be chosen, and is skipped when they already were", async () => {
    await settings().save(c, { data: { senders: [CEO1, CEO2] }, actor: { user_id: BOSS } });
    await c.query("UPDATE app_user SET status = 'SUSPENDED' WHERE user_id = $1", [CEO1]);
    expect(await settings().senders(c)).toEqual([CEO2]);
    await expect(settings().save(c, { data: { senders: [CEO1] }, actor: { user_id: BOSS } })).rejects.toMatchObject({ code: "SENDER_NOT_ACTIVE" });
  });

  it("a message a person edits becomes theirs, in their own words", async () => {
    const t = await tasks().createTask(c, ctx(BOSS), { title: `Edit me ${run}`, assigned_to: BRUNO });
    const [m] = await about(BOSS, BRUNO, t.task_id);
    await comms().editMessage(c, { messageId: m.message_id, body: "Bruno, this one first please.", actor: { user_id: BOSS } });
    const [after] = await about(BOSS, BRUNO, t.task_id);
    expect(after).toMatchObject({ body: "Bruno, this one first please.", auto: null });
  });
});
