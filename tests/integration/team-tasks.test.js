"use strict";
/**
 * LED-09 part 2 against a real Postgres: the tasks Praxis gives a team.
 *
 * What only a database can prove: a website request is one task asked of
 * everybody who may work on leads and never told to them twice; two people
 * pressing Take It at once is one owner; answering the company in any way closes
 * the task with a note and puts a follow-up on the desk of whoever did it; an
 * email already sent is found and closes it too; a task nobody took is said
 * again once; and the four other automatic tasks open and close with their work.
 *
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const uid = () => crypto.randomUUID();
const tag = () => crypto.randomBytes(3).toString("hex");

d("team tasks (real Postgres)", () => {
  let pool;
  let c;
  const ENTITY = process.env.TEST_ENTITY_ID;
  const ALICE = uid();
  const BRUNO = uid();
  const CHIEF = uid();
  const OUTSIDER = uid();
  const TEAM = uid();
  let kept;
  let firstEvent = 0;

  const tasks = () => require("../../src/modules/dashboard/workspace/tasks.service");
  const team = () => require("../../src/modules/dashboard/workspace/team-task.service");
  const notices = () => require("../../src/modules/dashboard/workspace/task-notice.service");
  const settings = () => require("../../src/modules/dashboard/workspace/task-settings.service");
  const leads = () => require("../../src/modules/sales/lead/lead.service");
  const quotes = () => require("../../src/modules/sales/quote_request/quote_request.service");
  const enquiries = () => require("../../src/modules/sales/inbound_intake/inbound_intake.service");
  const portal = () => require("../../src/modules/portal/portal_client.service");
  const cards = () => require("../../src/modules/dashboard/workspace/task-card");
  const answers = () => require("../../src/modules/sales/lead/lead.answers");
  const ctx = (user_id) => ({ user: { user_id }, request_id: null, audience: "mine" });
  const only = async (sql, params) => (await c.query(sql, params)).rows;

  /** A request from the website, by a company nobody knows, and the task it gave. */
  async function arrives({ company = `Company ${tag()}`, email = `${tag()}@prospect.test`, phone = `+2376${crypto.randomInt(1e7, 1e8)}`, ...rest } = {}) {
    const request = await quotes().create(c, {
      data: {
        entity_id: ENTITY, intake_channel: "WEBSITE", requester_company: company, requester_name: "Paul Client",
        requester_email: email, requester_phone: phone, origin_location: "Shanghai", destination_location: "Douala",
        additional_notes: "Two pallets, please call in the morning.", ...rest,
      },
      actor: {},
    });
    const [task] = await tasksOf(request.lead_id);
    return { request, task, company, email, phone, leadId: request.lead_id };
  }
  const tasksOf = (leadId, kind = "LEAD_NEW") =>
    only("SELECT * FROM task WHERE entity_type = 'lead' AND entity_id = $1 AND auto_kind = $2 ORDER BY created_at DESC", [leadId, kind]);
  const lead = async (id) => (await only("SELECT * FROM lead WHERE lead_id = $1", [id]))[0];
  const notesOf = (taskId) => only("SELECT body, auto, created_by FROM task_note WHERE task_id = $1 ORDER BY created_at", [taskId]);
  const offeredTo = async (taskId) => (await only("SELECT user_id FROM task_offer WHERE task_id = $1", [taskId])).map((r) => r.user_id);
  const bells = (to, ref) => only("SELECT title, body, event_type_key FROM notification WHERE user_id = $1 AND entity_ref = $2", [to, ref]);
  const messages = (to, taskId) => only(
    `SELECT m.body, m.sender_user_id FROM comms_message m JOIN comms_attachment a ON a.message_id = m.message_id
       JOIN comms_member x ON x.group_id = m.group_id AND x.user_id = $1
      WHERE a.task_id = $2 AND m.sender_user_id <> $1 ORDER BY m.created_at`, [to, taskId]);
  const nextStep = async (leadId) => {
    const row = await lead(leadId);
    return row.next_step_task_id ? (await only("SELECT * FROM task WHERE task_id = $1", [row.next_step_task_id]))[0] : null;
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 4 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    firstEvent = (await c.query("SELECT COALESCE(max(event_id), 0) AS n FROM event_log")).rows[0].n;
    for (const [id, name] of [[ALICE, "Alice Doer"], [BRUNO, "Bruno Next"], [CHIEF, "First Chief"], [OUTSIDER, "Olga Outside"]]) {
      await c.query("INSERT INTO app_user (user_id, email, full_name, password_hash, status) VALUES ($1,$2,$3,'not-a-hash','ACTIVE')", [id, `${id}@team.test`, name]);
    }
    await c.query("INSERT INTO role (role_id, code, name) VALUES ($1, $2, 'Team Tasks')", [TEAM, `TEAM_${tag()}`]);
    for (const [key, cols] of [["MOD-20", "can_read, can_update"], ["MOD-25", "can_read, can_update"], ["MOD-29", "can_read, can_update"], ["MOD-52", "can_read, can_create"], ["MOD-00A", "can_read, can_update"]]) {
      await c.query(`INSERT INTO permission (role_id, module_key, ${cols}) VALUES ($1, $2, true, true)`, [TEAM, key]);
    }
    for (const u of [ALICE, BRUNO]) await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [u, TEAM]);
    await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'", [CHIEF]);
    for (const [id, lang] of [[ALICE, "fr"], [BRUNO, "en"]]) {
      await c.query("INSERT INTO user_preference (user_id, section, key, value) VALUES ($1,'language','code',$2::jsonb)", [id, JSON.stringify(lang)]);
    }
    const [row] = await only("SELECT value FROM setting WHERE section = 'workspace' AND key = 'auto_tasks'");
    kept = row ? row.value : null;
    // The rest of the database's people are not this test's: it names its own.
    const named = { on: true, receivers: "PEOPLE", user_ids: [ALICE, BRUNO], priority: "HIGH" };
    await settings().save(c, {
      data: { senders: [CHIEF], kinds: { LEAD_NEW: named, ENQUIRY: named, PAYMENT_PROOF: named, CLIENT_DOCUMENT: named, QUOTATION_ACCEPTED: named } },
      actor: { user_id: CHIEF },
    });
  });

  afterAll(async () => {
    if (!pool) return;
    if (kept) await c.query("UPDATE setting SET value = $1::jsonb WHERE section = 'workspace' AND key = 'auto_tasks'", [JSON.stringify(kept)]);
    else await c.query("DELETE FROM setting WHERE section = 'workspace' AND key = 'auto_tasks'");
    // The events of these tasks are left handled: the next suite to drain the outbox takes 200 at a time.
    await c.query(
      `INSERT INTO event_dispatch (event_id, status) SELECT event_id, 'DONE' FROM event_log WHERE event_id > $1 ON CONFLICT DO NOTHING`,
      [firstEvent],
    );
    // Nobody here may go on being told of what the other suites do.
    await c.query("DELETE FROM user_role WHERE user_id = ANY($1::uuid[])", [[ALICE, BRUNO, CHIEF]]);
    c.release();
    await pool.end();
  });

  it("a website request is one task, asked of the whole team at once, from the head of the company", async () => {
    const { task, request, company, phone, leadId } = await arrives();
    expect(task).toMatchObject({ title: `Answer the website request from ${company}`, priority: "HIGH", status: "TO_DO", assigned_to: null });
    expect(task.description).toContain(`Contact: Paul Client\nPhone: ${phone}`);
    expect(task.description).toMatch(/Shanghai/);
    expect(task.description).toMatch(/In their words: Two pallets/);
    expect((await offeredTo(task.task_id)).sort()).toEqual([ALICE, BRUNO].sort());
    // Nobody owns the company yet, and its next step is this task.
    expect(await lead(leadId)).toMatchObject({ owner_user_id: null, next_step_task_id: task.task_id });
    const hours = (new Date(task.due_at) - Date.now()) / 36e5;
    expect(hours).toBeGreaterThan(0);

    const [his, ...more] = await messages(BRUNO, task.task_id);
    expect(more).toEqual([]);
    expect(his.sender_user_id).toBe(CHIEF);
    expect(his.body).toMatch(/^Hello Bruno, /);
    expect((await messages(ALICE, task.task_id))[0].body).toMatch(/^Bonjour Alice, /);
    // One bell each: the task's, never the request's as well.
    for (const u of [ALICE, BRUNO]) {
      expect((await bells(u, `task:${task.task_id}`)).map((n) => n.event_type_key)).toEqual(["task.offered"]);
      expect(await bells(u, `quote_request:${request.quote_request_id}`)).toEqual([]);
    }
  });

  it("belongs to the first who takes it, with the lead; the other is told who has it", async () => {
    const { task, leadId } = await arrives();
    const card = async (reader) => (await cards().cardsFor(c, [{ task_id: task.task_id, label: "x" }], { user_id: reader })).get(task.task_id);
    expect(await card(BRUNO)).toMatchObject({ can_take: true, asked: 2, assignee_id: null, facts: { contact: "Paul Client", route: expect.stringMatching(/Shanghai/) } });
    expect(await card(OUTSIDER)).toMatchObject({ redacted: true });

    // Both at once, on two connections.
    const other = await pool.connect();
    await other.query("SET search_path = live, public");
    const [a, b] = await Promise.allSettled([team().take(c, ctx(ALICE), task.task_id), team().take(other, ctx(BRUNO), task.task_id)]);
    other.release();
    const won = a.status === "fulfilled" ? ALICE : BRUNO;
    const lost = a.status === "fulfilled" ? b : a;
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    expect(lost.reason).toMatchObject({ code: "TASK_TAKEN", status: 409 });
    expect(lost.reason.message).toMatch(won === ALICE ? /Alice Doer/ : /Bruno Next/);
    expect(await lead(leadId)).toMatchObject({ owner_user_id: won });
    const [req] = await only("SELECT owner_user_id FROM quote_request WHERE lead_id = $1", [leadId]);
    expect(req.owner_user_id).toBe(won);
    // The one who was slower still reads who has it, and can no longer take it.
    const slower = won === ALICE ? BRUNO : ALICE;
    expect(await card(slower)).toMatchObject({ can_take: false, assignee_id: won, redacted: false });
    // Pressing twice is one taking.
    expect((await team().take(c, ctx(won), task.task_id)).assigned_to).toBe(won);
  });

  it("a company somebody already looks after goes to them alone", async () => {
    const { task, leadId, email, company } = await arrives();
    await team().take(c, ctx(BRUNO), task.task_id);
    const { task: second, leadId: same } = await arrives({ company, email });
    expect(same).toBe(leadId);
    expect(second.task_id).not.toBe(task.task_id);
    expect(second.assigned_to).toBe(BRUNO);
    expect(await messages(ALICE, second.task_id)).toEqual([]);
    expect((await bells(BRUNO, `task:${second.task_id}`)).map((n) => n.event_type_key)).toEqual(["task.assigned"]);
  });

  it("one person to ask has it at once, and the company with it", async () => {
    const all = (await settings().read(c)).kinds.LEAD_NEW;
    const named = (user_ids) => settings().save(c, { data: { senders: [CHIEF], kinds: { LEAD_NEW: { on: true, receivers: "PEOPLE", user_ids, priority: "URGENT" } } }, actor: { user_id: CHIEF } });
    await named([BRUNO]);
    const { task, leadId } = await arrives();
    expect(task).toMatchObject({ assigned_to: BRUNO, priority: "URGENT" });
    expect(await lead(leadId)).toMatchObject({ owner_user_id: BRUNO });
    await settings().save(c, { data: { senders: [CHIEF], kinds: { LEAD_NEW: { on: true, receivers: all.receivers, user_ids: [ALICE, BRUNO], priority: all.priority } } }, actor: { user_id: CHIEF } });
  });

  it("a call logged on the lead closes it with a note, and puts a follow-up two working days later", async () => {
    const { task, leadId, company } = await arrives();
    await leads().logActivity(c, { id: leadId, data: { kind: "NOTE", body: "Looks serious" }, actor: { user_id: ALICE } });
    expect((await tasksOf(leadId))[0].status).toBe("TO_DO");
    await leads().logActivity(c, { id: leadId, data: { kind: "CALL", body: "Spoke to Paul" }, actor: { user_id: ALICE } });
    const [closed] = await tasksOf(leadId);
    expect(closed).toMatchObject({ task_id: task.task_id, status: "DONE", assigned_to: ALICE });
    const [note] = await notesOf(task.task_id);
    expect(note.body).toMatch(/^Answered by phone by Alice Doer on \d\d\/\d\d\/\d{4} at \d\d:\d\d\.?$/);
    expect(await lead(leadId)).toMatchObject({ owner_user_id: ALICE });
    const step = await nextStep(leadId);
    expect(step).toMatchObject({ title: `Follow up after answering ${company}`, assigned_to: ALICE, status: "TO_DO", auto_kind: "LEAD_STEP" });
    expect((new Date(step.due_at) - Date.now()) / 864e5).toBeGreaterThan(1);
    // Nobody in whose name it was given is messaged about it, and it is not said twice.
    expect(await bells(CHIEF, `task:${task.task_id}`)).toEqual([]);
  });

  it("an email sent from a mailbox after the request closes it, saying when it was sent; one sent before does not", async () => {
    const { task, leadId, email, company } = await arrives();
    const [box] = await only(
      "INSERT INTO email_connection (email_address, provider, kind, owner_user_id, status) VALUES ($1, 'imap_smtp', 'PERSONAL', $2, 'CONNECTED') RETURNING email_connection_id",
      [`bruno-${tag()}@company.test`, BRUNO]);
    const [thread] = await only("INSERT INTO email_thread (email_connection_id, thread_key, subject) VALUES ($1, $2, 'Your request') RETURNING email_thread_id", [box.email_connection_id, `team-${tag()}`]);
    const write = (at, point = null) => c.query(
      `INSERT INTO email_message (email_connection_id, email_thread_id, direction, folder, from_address, from_name, to_address, subject, received_at, origin_send_point)
       VALUES ($1, $2, 'OUT', 'SENT', 'bruno@company.test', 'Bruno Next', $3::text[]::citext[], 'Your request', $4, $5)`,
      [box.email_connection_id, thread.email_thread_id, [email.toUpperCase()], at, point]);
    const open = async () => (await tasksOf(leadId))[0].status;
    await write(new Date(new Date(task.created_at) - 36e5).toISOString());
    // What the app sends by itself is nobody's answer.
    await write(new Date().toISOString(), "site.enquiry.ack");
    await answers().sweepMail(c);
    expect(await open()).toBe("TO_DO");
    const sent = new Date(Date.now() + 1000);
    await write(sent.toISOString());
    await answers().sweepMail(c);
    expect(await open()).toBe("DONE");
    const [note] = await notesOf(task.task_id);
    expect(note.body).toMatch(/^Answered by email by Bruno Next on /);
    expect(await nextStep(leadId)).toMatchObject({ title: `Follow up after answering ${company}`, assigned_to: BRUNO });
  });

  it("a quotation, a costing, a meeting or a lost request each settle it", async () => {
    const meetings = require("../../src/modules/sales/meeting/meeting.service");
    const met = await arrives();
    const when = new Date(Date.now() + 10 * 864e5).toISOString();
    await meetings.create(c, { data: { subject: "First meeting", quote_request_id: met.request.quote_request_id, scheduled_at: when }, actor: { user_id: ALICE } });
    expect((await tasksOf(met.leadId))[0]).toMatchObject({ status: "DONE", assigned_to: ALICE });
    expect((await notesOf(met.task.task_id))[0].body).toMatch(/^Meeting booked by Alice Doer/);
    // The follow-up waits for the meeting.
    expect(new Date((await nextStep(met.leadId)).due_at) > new Date(when)).toBe(true);

    const quoted = await arrives();
    await quotes().moveStage(c, { id: quoted.request.quote_request_id, stage: "QUOTED", actor: { user_id: BRUNO } });
    expect((await notesOf(quoted.task.task_id))[0].body).toMatch(/^Quotation sent by Bruno Next/);
    expect((await nextStep(quoted.leadId)).title).toBe(`Follow up the quotation for ${quoted.request.public_ref}`);

    const lost = await arrives();
    await quotes().markLost(c, { id: lost.request.quote_request_id, reasonCode: "OTHER", reason: "Not for us", actor: { user_id: BRUNO } });
    expect((await tasksOf(lost.leadId))[0].status).toBe("CANCELLED");
  });

  it("marked done from My Workspace it still gets its follow-up, and becomes whoever did it's", async () => {
    const { task, leadId, company } = await arrives();
    await tasks().changeStatus(c, ctx(BRUNO), task.task_id, "DONE", "mine", { note: "Called them back" });
    expect((await tasksOf(leadId))[0]).toMatchObject({ status: "DONE", assigned_to: BRUNO });
    expect(await lead(leadId)).toMatchObject({ owner_user_id: BRUNO });
    expect(await nextStep(leadId)).toMatchObject({ title: `Follow up after answering ${company}`, assigned_to: BRUNO });
  });

  it("a step a colleague types does not stand in for the answer that is still owed", async () => {
    const { task, leadId } = await arrives();
    const out = await leads().setNextStep(c, { id: leadId, step: { action: "Prepare the rates", due_at: "2027-02-01" }, actor: { user_id: ALICE } });
    expect(out.next_step.action).toBe("Prepare the rates");
    expect((await tasksOf(leadId))[0]).toMatchObject({ task_id: task.task_id, status: "TO_DO", title: task.title });
  });

  it("nobody took it in time: the team is told once more, and the head of the company that the lead waits", async () => {
    const { task, company } = await arrives();
    await c.query("UPDATE task SET due_at = now() - interval '1 minute' WHERE task_id = $1", [task.task_id]);
    await team().sweepWaiting(c);
    await notices().flush(c);
    await team().sweepWaiting(c);
    await notices().flush(c);
    expect(await messages(ALICE, task.task_id)).toHaveLength(2);
    expect(await messages(BRUNO, task.task_id)).toHaveLength(2);
    const rung = await bells(CHIEF, `task:${task.task_id}`);
    expect(rung.map((n) => n.event_type_key)).toEqual(["task.waiting"]);
    expect(`${rung[0].title} ${rung[0].body}`).toContain(company);
  });

  it("a message from the website: asked, then closed by the reply, the lead made from it, or its closing", async () => {
    const send = async () => {
      const row = await enquiries().submitEnquiry(c, { data: { source: "WEBSITE", name: "Nadia Visitor", email: `${tag()}@visitor.test`, subject: "Opening hours", message: "Are you open on Saturday?" } });
      const [task] = await only("SELECT * FROM task WHERE entity_type = 'contact_enquiry' AND entity_id = $1", [row.contact_enquiry_id]);
      return { id: row.contact_enquiry_id, task };
    };
    const first = await send();
    expect(first.task).toMatchObject({ title: "Answer the message from Nadia Visitor", auto_kind: "ENQUIRY", assigned_to: null, priority: "HIGH" });
    expect((await bells(BRUNO, `contact_enquiry:${first.id}`))).toEqual([]);
    await enquiries().triageEnquiry(c, { id: first.id, toLead: true, actor: { user_id: ALICE } });
    expect((await notesOf(first.task.task_id))[0].body).toMatch(/^Turned into a lead by Alice Doer/);
    const second = await send();
    await enquiries().transition(c, { id: second.id, to: "READ", actor: { user_id: ALICE } });
    await enquiries().transition(c, { id: second.id, to: "CLOSED", actor: { user_id: ALICE } });
    expect((await only("SELECT status FROM task WHERE task_id = $1", [second.task.task_id]))[0].status).toBe("DONE");
    // One a colleague writes down here gives nobody a task.
    const typed = await enquiries().submitEnquiry(c, { data: { source: "PHONE", name: "By Hand", message: "Called" }, actor: { user_id: ALICE } });
    expect(await only("SELECT 1 FROM task WHERE entity_id = $1", [typed.contact_enquiry_id])).toEqual([]);
  });

  it("a client's payment and document: asked, and closed by the review", async () => {
    const [client] = await only("INSERT INTO client_master (name, email) VALUES ($1, $2) RETURNING client_id, name", [`Client ${tag()}`, `${tag()}@client.test`]);
    const by = { email: "paul@client.test", name: "Paul Client" };
    const file = { buffer: Buffer.from("%PDF-1.4\n%team tasks\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"), mimetype: "application/pdf", originalname: "receipt.pdf" };
    const taskOn = async (type, id) => (await only("SELECT * FROM task WHERE entity_type = $1 AND entity_id = $2", [type, id]))[0];

    const proof = await portal().submitProof(c, { clientId: client.client_id, ...by, amount: 1250000, currency: "XAF", method: "BANK", provider: "Afriland", paidOn: "2026-12-01", reference: "TRF-1", file, slug: "test" });
    const pay = await taskOn("payment_proof", proof.payment_proof_id);
    expect(pay).toMatchObject({ title: `Confirm the payment from ${client.name}`, auto_kind: "PAYMENT_PROOF" });
    expect(pay.description).toMatch(/Amount: 1,250,000 XAF\nPaid on: 01\/12\/2026\nHow: Bank transfer, Afriland/);
    expect((await tasks().getTask(c, ctx(BRUNO), pay.task_id)).link_url).toBe(`/master/clients?focus=${client.client_id}&tab=Portal`);
    await portal().rejectProof(c, { proofId: proof.payment_proof_id, note: "Not on the statement", actor: { user_id: BRUNO } });
    expect(await taskOn("payment_proof", proof.payment_proof_id)).toMatchObject({ status: "DONE", assigned_to: BRUNO });
    expect((await notesOf(pay.task_id))[0].body).toMatch(/^Payment not found/);

    const shared = await portal().shareDocument(c, { clientId: client.client_id, ...by, note: "Our new certificate", file, slug: "test" });
    const id = shared.client_request_id || shared.id;
    const doc = await taskOn("client_request", id);
    expect(doc).toMatchObject({ title: `Check the document from ${client.name}`, auto_kind: "CLIENT_DOCUMENT" });
    await portal().reviewRequest(c, { requestId: id, decision: "REJECT", note: "It is out of date", actor: { user_id: ALICE } });
    expect((await notesOf(doc.task_id))[0].body).toMatch(/^Document sent back to the client by Alice Doer/);
  });

  it("a kind that is switched off gives no task, and people are asked by permission unless they are named", async () => {
    const service = settings();
    const before = await service.read(c);
    expect(before.kinds.ENQUIRY.people.map((p) => p.user_id).sort()).toEqual([ALICE, BRUNO].sort());
    await service.save(c, { data: { senders: [CHIEF], kinds: { ENQUIRY: { on: false, receivers: "PEOPLE", user_ids: [ALICE], priority: "LOW" } } }, actor: { user_id: CHIEF } });
    const row = await enquiries().submitEnquiry(c, { data: { source: "WEBSITE", name: "Quiet One", email: "q@visitor.test", message: "Hello" } });
    expect(await only("SELECT 1 FROM task WHERE entity_id = $1", [row.contact_enquiry_id])).toEqual([]);
    // The others were not touched by a save that did not name them.
    expect((await service.read(c)).kinds.LEAD_NEW).toMatchObject({ on: true, receivers: "PEOPLE", priority: "HIGH" });
    const byPermission = await team().receiversOf(c, "LEAD_NEW", { receivers: "TEAM", user_ids: [] });
    expect(byPermission).toEqual(expect.arrayContaining([ALICE, BRUNO]));
    expect(byPermission).not.toContain(CHIEF);
    expect(byPermission).not.toContain(OUTSIDER);
  });

  it("15790: the steps already open become tasks of this kind, naming the company, and nobody is told", async () => {
    const [l] = await only("INSERT INTO lead (company_name, email, status, owner_user_id) VALUES ('Old Waiting SARL', $1, 'OPEN', $2) RETURNING lead_id", [`${tag()}@old.test`, CHIEF]);
    const [t] = await only(
      "INSERT INTO task (title, status, priority, assigned_to, created_by, due_at, entity_type, entity_id) VALUES ('Answer website request', 'TO_DO', 'NORMAL', $1, $1, now() - interval '5 days', 'lead', $2) RETURNING task_id",
      [CHIEF, l.lead_id]);
    const sql = fs.readFileSync(path.join(__dirname, "..", "..", "migrations", "tenant", "15790_team_tasks.sql"), "utf8").split("\n-- DOWN")[0];
    await c.query(sql);
    await c.query(sql);
    const [after] = await only("SELECT * FROM task WHERE task_id = $1", [t.task_id]);
    expect(after).toMatchObject({ auto_kind: "LEAD_NEW", title: "Answer the website request from Old Waiting SARL", assigned_to: CHIEF });
    expect(after.team_reminded_at).not.toBeNull();
    await team().sweepWaiting(c);
    expect(await bells(CHIEF, `task:${t.task_id}`)).toEqual([]);
  });
});
