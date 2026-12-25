"use strict";

/**
 * A note reaches somebody (owner, 25/12/2026): on a task, a lead, a meeting, a
 * training, a candidate and a client's query, against a real Postgres.
 *
 * The owner added a note to a task and to a lead and asked who heard of it. The
 * answer was nobody. What they chose instead is held here, record by record:
 *
 *   - the people on the record hear, and whoever wrote on it before; the writer never
 *   - an @ names somebody who can open the record, and brings them onto a task
 *   - the bell and the phone for everybody, an email only for whoever is named
 *   - nobody hears the words of a note on a record they could not open
 *
 * Who is told depends on people, roles, grants and each record's own tables, so
 * only a database can say it. Everything runs in one transaction, rolled back.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise, like every suite in this directory.
 */

// sanitize-html's parser is an ES module jest cannot load (candidate-workspace.test.js
// proves the real one in a child process). Here only the words matter.
jest.mock("sanitize-html", () => (html, opts) => (opts && Array.isArray(opts.allowedTags) && !opts.allowedTags.length ? String(html).replace(/<[^>]*>/g, "") : String(html)));

const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;
const tag = crypto.randomBytes(3).toString("hex");

d("who hears of a note (real Postgres)", () => {
  let pool;
  let c;
  let mails;
  const P = {};
  const WHO = ["Writer", "Owner", "Doer", "Earlier", "Tagged", "Seller", "Outsider", "Gone", "Boss"];
  const name = (who) => `${who} ${tag}`;
  const actor = (who) => ({ user_id: P[who], display_name: name(who), email: `${who}.${tag}@note.test`, is_ceo: false });
  const ctx = (who) => ({ user: actor(who), request_id: null, audience: "mine" });
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  /** Everything told about one record since `clear`, by name: `{ Owner: "added" }`, and who was emailed. */
  const heard = async (ref) => {
    const { rows } = await c.query("SELECT user_id, event_type_key, category, title, title_fr, body, body_fr, link_url FROM notification WHERE entity_ref = $1 ORDER BY created_at", [ref]);
    const names = Object.fromEntries(Object.entries(P).map(([k, v]) => [v, k]));
    const mine = rows.filter((r) => names[r.user_id] && /^(record_note|q_ticket)\./.test(r.event_type_key));
    return {
      rows: mine,
      by: Object.fromEntries(mine.map((r) => [names[r.user_id], r.event_type_key])),
      of: (who) => mine.filter((r) => r.user_id === P[who]),
      emailed: mails.mock.calls.map(([, m]) => WHO.find((w) => String(m.to) === `${w.toLowerCase()}.${tag}@note.test`)).filter(Boolean).sort(),
    };
  };
  const clear = async (ref) => { mails.mockClear(); await c.query("DELETE FROM notification WHERE entity_ref = $1", [ref]); };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    await c.query("BEGIN");
    mails = jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ sent: true });
    await c.query("UPDATE app_user SET status = 'SUSPENDED'");
    for (const who of WHO) {
      P[who] = (await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', $3) RETURNING user_id",
        [`${who.toLowerCase()}.${tag}@note.test`, name(who), who === "Gone" ? "SUSPENDED" : "ACTIVE"],
      )).user_id;
    }
    const role = (await one("INSERT INTO role (code, name) VALUES ($1, 'Everything') RETURNING role_id", [`NOTES_${tag.toUpperCase()}`])).role_id;
    for (const m of ["MOD-00A", "MOD-11", "MOD-18", "MOD-20", "MOD-21", "MOD-29", "MOD-31"]) {
      await c.query("INSERT INTO permission (role_id, module_key, can_read, can_update) VALUES ($1, $2, true, true)", [role, m]);
    }
    for (const who of WHO.filter((w) => !["Seller", "Outsider", "Boss"].includes(w))) await c.query("INSERT INTO user_role (user_id, role_id) VALUES ($1, $2)", [P[who], role]);
    await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'", [P.Boss]);
    // As a company starts: Sales have their leads and meetings, and no operations files.
    await c.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'SALES'", [P.Seller]);
  });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
    jest.restoreAllMocks();
  });

  describe("a task", () => {
    const tasks = require("../../src/modules/dashboard/workspace/tasks.service");
    let task;
    let ref;
    beforeAll(async () => {
      task = await tasks.createTask(c, ctx("Owner"), { title: `Check the profit margins ${tag}`, assigned_to: P.Doer });
      ref = `task:${task.task_id}`;
      await clear(ref);
    });

    it("tells whoever gave it when the doer writes, by the bell and not by email", async () => {
      await tasks.addNote(c, ctx("Doer"), task.task_id, { body: "Nearly done." });
      const h = await heard(ref);
      expect(h.by).toEqual({ Owner: "record_note.added" });
      expect(h.emailed).toEqual([]);
      expect(h.of("Owner")[0]).toMatchObject({
        title: `${name("Doer")} added a note: Check the profit margins ${tag}`,
        title_fr: `${name("Doer")} a ajouté une note\u00a0: Check the profit margins ${tag}`,
        body: "Nearly done.", body_fr: "Nearly done.", category: "notes", link_url: `/workspace/tasks?task=${task.task_id}`,
      });
    });

    it("puts a colleague named with an @ on the task, emails them, and lets them open and answer it", async () => {
      await expect(tasks.getTask(c, ctx("Tagged"), task.task_id, "mine")).rejects.toMatchObject({ code: "NOT_FOUND" });
      await clear(ref);
      await tasks.addNote(c, ctx("Doer"), task.task_id, { body: `@${name("Tagged")} can you confirm the rate?` });
      const h = await heard(ref);
      expect(h.by).toEqual({ Owner: "record_note.added", Tagged: "record_note.mentioned" });
      expect(h.emailed).toEqual(["Tagged"]);
      expect(h.of("Tagged")).toHaveLength(1);
      expect(h.of("Tagged")[0].category).toBe("mentions");
      const opened = await tasks.getTask(c, ctx("Tagged"), task.task_id, "mine");
      expect(opened.watchers.map((w) => w.user_id)).toEqual([P.Tagged]);

      await clear(ref);
      await tasks.addNote(c, ctx("Tagged"), task.task_id, { body: "Confirmed." }, "mine");
      expect((await heard(ref)).by).toEqual({ Doer: "record_note.added", Owner: "record_note.added" });
    });

    it("names nobody who could not open it, and nobody who has left", async () => {
      await clear(ref);
      await tasks.addNote(c, ctx("Doer"), task.task_id, { body: `@${name("Outsider")} @${name("Gone")} hello` });
      expect((await heard(ref)).by).toEqual({ Owner: "record_note.added", Tagged: "record_note.added" });
      expect((await tasks.getTask(c, ctx("Doer"), task.task_id, "mine")).watchers.map((w) => w.user_id)).toEqual([P.Tagged]);
    });

    it("keeps a personal task to its creator, whoever its notes name", async () => {
      const mine = await tasks.createTask(c, ctx("Owner"), { title: `Mine ${tag}`, is_personal: true });
      await tasks.addNote(c, ctx("Owner"), mine.task_id, { body: `ask @${name("Tagged")}` });
      expect((await heard(`task:${mine.task_id}`)).by).toEqual({});
      await expect(tasks.getTask(c, ctx("Tagged"), mine.task_id, "mine")).rejects.toMatchObject({ code: "NOT_FOUND" });
    });

    it("tells a colleague named in the note that finishes it once, as named", async () => {
      await clear(ref);
      await tasks.changeStatus(c, ctx("Doer"), task.task_id, "DONE", "mine", { note: `All sent, @${name("Tagged")}.` });
      const { rows } = await c.query("SELECT event_type_key FROM notification WHERE entity_ref = $1 AND user_id = $2", [ref, P.Tagged]);
      expect(rows.map((r) => r.event_type_key)).toEqual(["record_note.mentioned"]);
      expect((await heard(ref)).by).toEqual({ Tagged: "record_note.mentioned" });
    });

    it("does not tell somebody who turned Notes off", async () => {
      await clear(ref);
      await c.query("INSERT INTO notification_preference (user_id, channel, category, enabled) VALUES ($1, 'IN_APP', 'notes', false)", [P.Owner]);
      await tasks.addNote(c, ctx("Doer"), task.task_id, { body: "One more thing." });
      expect((await heard(ref)).by).toEqual({ Tagged: "record_note.added" });
      await c.query("DELETE FROM notification_preference WHERE user_id = $1", [P.Owner]);
    });
  });

  describe("a lead and its meetings", () => {
    const leads = require("../../src/modules/sales/lead/lead.service");
    const meetings = require("../../src/modules/sales/meeting/meeting.service");
    let lead;
    let ref;
    beforeAll(async () => {
      lead = await one("INSERT INTO lead (company_name, contact_name, owner_user_id, status) VALUES ($1, 'Ama', $2, 'OPEN') RETURNING *", [`Acme ${tag}`, P.Owner]);
      const step = await one("INSERT INTO task (title, created_by, assigned_to, entity_type, entity_id) VALUES ('Call back', $1, $2, 'lead', $3) RETURNING task_id", [P.Owner, P.Doer, lead.lead_id]);
      await c.query("UPDATE lead SET next_step_task_id = $2 WHERE lead_id = $1", [lead.lead_id, step.task_id]);
      await c.query("INSERT INTO lead_activity (lead_id, kind, body, author_user_id) VALUES ($1, 'NOTE', 'before', $2)", [lead.lead_id, P.Earlier]);
      ref = `lead:${lead.lead_id}`;
    });

    it("tells its owner, whoever has the next step and whoever wrote before, and emails the one it names", async () => {
      await clear(ref);
      await leads.logActivity(c, { id: lead.lead_id, data: { kind: "NOTE", body: `They want a new price. @${name("Tagged")} please look.` }, actor: actor("Writer") });
      const h = await heard(ref);
      expect(h.by).toEqual({ Owner: "record_note.added", Doer: "record_note.added", Earlier: "record_note.added", Tagged: "record_note.mentioned" });
      expect(h.emailed).toEqual(["Tagged"]);
      expect(h.of("Owner")[0]).toMatchObject({ title: `${name("Writer")} added a note: Acme ${tag}`, link_url: `/sales/leads/${lead.lead_id}` });
    });

    it.each([["EMAIL", "logged an email", "a noté un e-mail"], ["CALL", "logged a call", "a noté un appel"], ["WHATSAPP", "logged a WhatsApp message", "a noté un message WhatsApp"], ["VISIT", "logged a visit", "a noté une visite"]])(
      "says what was logged: %s", async (kind, en, fr) => {
        await clear(ref);
        await leads.logActivity(c, { id: lead.lead_id, data: { kind, body: "Sent the offer" }, actor: actor("Doer") });
        const [row] = (await heard(ref)).of("Owner");
        expect(row).toMatchObject({ title: `${name("Doer")} ${en}: Acme ${tag}`, title_fr: `${name("Doer")} ${fr}\u00a0: Acme ${tag}`, body: "Sent the offer" });
      });

    it("does not tell whoever gave a step twice when it is done", async () => {
      await clear(ref);
      await leads.completeNextStep(c, {
        id: lead.lead_id, actor: actor("Doer"),
        data: { activity: { kind: "CALL", body: "They said yes" }, next_step: { action: "Send the contract", due_at: new Date(Date.now() + 864e5).toISOString(), assigned_to: P.Doer } },
      });
      const h = await heard(ref);
      expect(h.by).toEqual({ Earlier: "record_note.added", Writer: "record_note.added" });
    });

    it("tells a meeting's organiser and the colleagues invited, and opens it over the company", async () => {
      const m = await meetings.create(c, {
        data: { subject: `First visit ${tag}`, lead_id: lead.lead_id, scheduled_at: new Date(Date.now() + 864e5).toISOString(), organiser_id: P.Owner, attendee_user_ids: [P.Doer] },
        actor: actor("Owner"),
      });
      const mref = `meeting:${m.meeting_id}`;
      await clear(mref);
      await meetings.addNote(c, { meetingId: m.meeting_id, body: "They ship monthly.", isMinutes: true, actor: actor("Writer") });
      const h = await heard(mref);
      expect(h.by).toEqual({ Owner: "record_note.added", Doer: "record_note.added" });
      expect(h.of("Doer")[0]).toMatchObject({ title: `${name("Writer")} added the minutes: First visit ${tag}`, link_url: `/sales/leads/${lead.lead_id}?meeting=${m.meeting_id}` });
      expect((await meetings.get(c, m.meeting_id)).notes[0].author_name).toBe(name("Writer"));
    });
  });

  it("a training: whoever is booked and can open it, never the others", async () => {
    const training = require("../../src/modules/hr/training/training.service");
    const t = await one("INSERT INTO training (title) VALUES ($1) RETURNING training_id", [`Forklift ${tag}`]);
    for (const who of ["Doer", "Outsider"]) {
      const e = await one("INSERT INTO employee (full_name) VALUES ($1) RETURNING employee_id", [name(who)]);
      await c.query("UPDATE app_user SET employee_id = $2 WHERE user_id = $1", [P[who], e.employee_id]);
      await c.query("INSERT INTO training_attendance (training_id, employee_id) VALUES ($1, $2)", [t.training_id, e.employee_id]);
    }
    const ref = `training:${t.training_id}`;
    await training.addNote(c, { trainingId: t.training_id, body: `Bring your badge. @${name("Boss")}`, actor: actor("Writer") });
    const h = await heard(ref);
    expect(h.by).toEqual({ Doer: "record_note.added", Boss: "record_note.mentioned" });
    expect(h.of("Doer")[0].link_url).toBe(`/hr/training/sessions/${t.training_id}`);
  });

  describe("a candidate", () => {
    const candidates = require("../../src/modules/hr/candidate/candidate.service");
    let id;
    let ref;
    beforeAll(async () => {
      const v = await one("INSERT INTO vacancy (title) VALUES ($1) RETURNING vacancy_id", [`Clerk ${tag}`]);
      id = (await one("INSERT INTO job_applicant (vacancy_id, full_name) VALUES ($1, $2) RETURNING applicant_id", [v.vacancy_id, `Marie Ngono ${tag}`])).applicant_id;
      ref = `applicant:${id}`;
    });

    it("tells everybody with recruitment access, and emails whoever is named", async () => {
      await clear(ref);
      await candidates.addNote(c, { id, bodyHtml: "<p>Strong on customs</p>", mentions: [{ user_id: P.Tagged, full_name: name("Tagged"), has_access: true }], actor: actor("Writer") });
      const h = await heard(ref);
      expect(h.by).toEqual({ Owner: "record_note.added", Doer: "record_note.added", Earlier: "record_note.added", Boss: "record_note.added", Tagged: "record_note.mentioned" });
      expect(h.emailed).toEqual(["Tagged"]);
      expect(h.of("Tagged")[0]).toMatchObject({ title: `${name("Writer")} mentioned you in a note: Marie Ngono ${tag}`, link_url: `/hr/candidates/${id}` });
    });

    it("tells somebody let in by an @, that day and for as long as they can open it", async () => {
      await clear(ref);
      await candidates.addNote(c, { id, bodyHtml: "<p>Your view?</p>", mentions: [{ user_id: P.Outsider, full_name: name("Outsider"), has_access: false }], actor: actor("Writer") });
      expect((await heard(ref)).by.Outsider).toBe("record_note.mentioned");
      await clear(ref);
      await candidates.addNote(c, { id, bodyHtml: "<p>Thanks all</p>", actor: actor("Writer") });
      expect((await heard(ref)).by.Outsider).toBe("record_note.added");
      await c.query("UPDATE candidate_view_grant SET granted_at = now() - interval '20 days', expires_at = now() - interval '1 day' WHERE applicant_id = $1", [id]);
      await clear(ref);
      await candidates.addNote(c, { id, bodyHtml: "<p>Later</p>", actor: actor("Writer") });
      expect((await heard(ref)).by.Outsider).toBeUndefined();
    });

    it("says that there is a verdict, never what it is, and not again when nothing changed", async () => {
      const i = await one(
        "INSERT INTO candidate_interview (applicant_id, title, starts_at, ends_at, panel_user_ids) VALUES ($1, 'First interview', now(), now() + interval '1 hour', $2) RETURNING candidate_interview_id",
        [id, [P.Doer, P.Owner]],
      );
      const save = (input) => candidates.saveFeedback(c, { id, interviewId: i.candidate_interview_id, input, actor: actor("Doer") });
      await clear(ref);
      await save({ verdict: "NO_HIRE", rating: 2, remarks_html: "<p>Too junior</p>" });
      const h = await heard(ref);
      expect(Object.keys(h.by).sort()).toEqual(["Boss", "Earlier", "Owner", "Tagged", "Writer"]);
      expect(h.of("Owner")[0]).toMatchObject({ title: `${name("Doer")} gave their interview feedback: Marie Ngono ${tag}` });
      expect(JSON.stringify(h.rows)).not.toMatch(/No hire|NO_HIRE|junior/i);
      await clear(ref);
      await save({ verdict: "NO_HIRE", rating: 3, remarks_html: "<p>Too junior</p>" });
      expect((await heard(ref)).by).toEqual({});
      await save({ verdict: "HIRE", rating: 4, remarks_html: "<p>Too junior</p>" });
      expect((await heard(ref)).by.Owner).toBe("record_note.added");
    });
  });

  describe("a client's query", () => {
    const queries = require("../../src/modules/operations/q_ticket/q_ticket.service");
    const file = async (inCharge) => {
      const e = await one("INSERT INTO corporate_entity (code, legal_name, country_code) VALUES ($1, 'CI Notes', 'CM') ON CONFLICT (code) DO UPDATE SET legal_name = 'CI Notes' RETURNING entity_id", [`N${tag}`.toUpperCase()]);
      const cl = await one("INSERT INTO client_master (name, relationship_manager_user_id) VALUES ($1, $2) RETURNING client_id", [`Baobab ${tag}`, P.Seller]);
      const f = await one("INSERT INTO dossier (ref, entity_id, client_id, owner_ops_id) VALUES ($1, $2, $3, $4) RETURNING dossier_id", [`F-${tag}-${inCharge || "none"}`, e.entity_id, cl.client_id, inCharge ? P[inCharge] : null]);
      return { dossierId: f.dossier_id, clientId: cl.client_id };
    };

    it("tells the person in charge of the file what the client asked, and what colleagues answer", async () => {
      const f = await file("Doer");
      const t = await queries.raise(c, { ...f, subject: "Where is my container?", body: "It should be here.", raisedBy: "ama@baobab.test" });
      const ref = `q_ticket:${t.q_ticket_id}`;
      const asked = await heard(ref);
      expect(asked.by).toEqual({ Doer: "q_ticket.raised" });
      // A client wrote: their switch in Preferences, whose email is on.
      expect(asked.emailed).toEqual(["Doer"]);
      expect(asked.of("Doer")[0]).toMatchObject({ category: "clients", title: `Baobab ${tag} has a question: Where is my container?`, body: "It should be here.", link_url: `/operations/files/${f.dossierId}?tab=queries` });

      await clear(ref);
      await queries.reply(c, { ticketId: t.q_ticket_id, body: `Internal: @${name("Tagged")} call the port`, internal: true, actor: actor("Writer") });
      const noted = await heard(ref);
      expect(noted.by).toEqual({ Doer: "record_note.added", Tagged: "record_note.mentioned" });
      expect(noted.emailed).toEqual(["Tagged"]);

      await clear(ref);
      await queries.reply(c, { ticketId: t.q_ticket_id, body: `It lands on Friday. @${name("Tagged")}`, actor: actor("Doer") });
      const answered = await heard(ref);
      expect(answered.by).toEqual({ Writer: "record_note.added" });
      expect(answered.of("Writer")[0].title).toBe(`${name("Doer")} answered a client's query: Where is my container?`);

      await clear(ref);
      await queries.reply(c, { ticketId: t.q_ticket_id, body: "Thank you", fromClient: true, clientId: f.clientId });
      expect((await heard(ref)).by).toEqual({ Doer: "q_ticket.replied", Writer: "q_ticket.replied" });
    });

    it("goes to the client's own people when nobody is in charge of the file, without a link for whoever cannot open it", async () => {
      mails.mockClear();
      const t = await queries.raise(c, { ...(await file(null)), subject: "Any news?", body: "It is late." });
      const h = await heard(`q_ticket:${t.q_ticket_id}`);
      expect(h.by).toEqual({ Boss: "q_ticket.raised" });
      expect(h.emailed).toEqual(["Boss", "Seller"]);
      // The bell hides an alert that leads to a screen its reader has no right to
      // (notification.access.js): the seller's leads nowhere, and is shown.
      const seller = await one("SELECT title, body, entity_ref, link_url FROM notification WHERE user_id = $1 AND event_type_key = 'q_ticket.raised'", [P.Seller]);
      expect(seller).toEqual({ title: `Baobab ${tag} has a question: Any news?`, body: "It is late.", entity_ref: null, link_url: null });
    });

    it("offers for a note only whoever can open the file too", async () => {
      const { readersOf, NOTE_MODULES } = require("../../src/shared/people/readers");
      const who = async (on) => (await readersOf(c, NOTE_MODULES[on])).map((r) => r.name);
      expect(await who("q_ticket")).not.toContain(name("Seller"));
      expect(await who("lead")).toEqual(expect.arrayContaining([name("Seller"), name("Boss"), name("Owner")]));
      expect(await who("lead")).not.toContain(name("Outsider"));
      expect(await who("lead")).not.toContain(name("Gone"));
    });
  });
});
