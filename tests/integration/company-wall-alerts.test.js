"use strict";
/**
 * The company wall (ACC-09): what is WRITTEN to a person.
 *
 * A job reads as the system, so it sees both companies, and then writes to one
 * person: an alert, an email, a push. Nothing about the other side may be in
 * it. Rolled back; self-skips without DATABASE_URL.
 */
const mockQueued = [];
jest.mock("../../src/jobs/queue-producer", () => ({
  ...jest.requireActual("../../src/jobs/queue-producer"),
  enqueue: async (queue, name, data) => { mockQueued.push(data); return { id: "1" }; },
}));

const { ensureRole, world, turn } = require("./helpers/company-wall");
const viewers = require("../../src/shared/db/viewer");
const wallWords = require("../../src/shared/db/wall-words");
const notifications = require("../../src/modules/notification/notification.service");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("The company wall, in what is written to a person", () => {
  let pool;
  let su;
  let w;
  const bell = async (p) => (await su.query("SELECT title, body, title_fr, body_fr FROM live.notification WHERE user_id = $1 ORDER BY created_at", [p.user])).rows;

  /** As the app does it: the limited login, on a connection that names a reader. */
  async function as(viewer, fn) {
    await su.query("SELECT set_config('praxis.viewer', $1, false)", [viewer]);
    su[viewers.VIEWER] = viewer;
    await su.query("SET LOCAL SESSION AUTHORIZATION praxis_wall_test");
    try {
      return await fn();
    } finally {
      await su.query("RESET SESSION AUTHORIZATION");
      delete su[viewers.VIEWER];
    }
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    su = await pool.connect();
    await ensureRole(su);
    await su.query("BEGIN");
    w = await world(su, "T2");
    await turn(su, true, { inTransaction: true });
  }, 60_000);
  beforeEach(async () => { mockQueued.length = 0; await su.query("SAVEPOINT each_test"); });
  afterEach(() => su.query("ROLLBACK TO SAVEPOINT each_test"));
  afterAll(async () => {
    if (su) { await su.query("ROLLBACK"); su.release(true); }
    if (pool) await pool.end();
  });

  const about = () => `${w.sue.name} asked ${w.abe.name} (${w.sue.email})`;

  it("puts the company in place of a hidden person's name and address, each side its own", async () => {
    for (const viewer of ["system", w.sue.user]) {
      await su.query("SAVEPOINT v");
      await as(viewer, () => notifications.notifyMany(su, [w.ann.user, w.sam.user, w.ceo.user], {
        eventTypeKey: "company.wall.test", title: about(), body: `Today, ${about()}`, category: "tasks", url: "/tasks",
      }));
      expect((await bell(w.ann))[0]).toMatchObject({ title: `${w.south.name} asked ${w.abe.name} (${w.south.name})` });
      expect((await bell(w.sam))[0]).toMatchObject({ title: `${w.sue.name} asked ${w.north.name} (${w.sue.email})` });
      expect((await bell(w.ceo))[0]).toMatchObject({ title: about(), body: `Today, ${about()}` });
      await su.query("ROLLBACK TO SAVEPOINT v");
    }
  });

  // Whoever signs just before may not see the next one, who read as somebody with no right to sign (SIG-10).
  it("the next to sign is known to have the right, whoever signed before them", async () => {
    const { maySignHere } = require("../../src/modules/vault/signature_request/signature_request.repo");
    const { rows: [role] } = await su.query("INSERT INTO live.role (code, name) VALUES ('SIGNS_T2', 'Signs') RETURNING role_id");
    await su.query("INSERT INTO live.permission (role_id, module_key, can_read, can_approve) VALUES ($1, 'MOD-64', true, true), ($1, 'MOD-TEST', true, false)", [role.role_id]);
    await su.query("INSERT INTO live.user_role (user_id, role_id) VALUES ($1, $2)", [w.sam.user, role.role_id]);
    const may = (person) => as(w.ann.user, () => maySignHere(su, { userId: person.user, modules: ["MOD-TEST"] }));
    expect(await may(w.sam)).toBe(true);
    expect(await may(w.ceo)).toBe(true);
    expect(await may(w.abe)).toBe(false);
    // Their login is closed: whoever asked has to hear of it.
    await su.query("UPDATE live.app_user SET status = 'SUSPENDED' WHERE user_id = $1", [w.sam.user]);
    expect(await may(w.sam)).toBe(false);
  });

  it("says nothing at all about a record of the other side's", async () => {
    await as("system", async () => {
      await notifications.notifyMany(su, [w.ann.user, w.sam.user], { eventTypeKey: "company.wall.test", title: "A contract ends", entityRef: `employee:${w.sue.staff}`, category: "hr" });
      expect(await notifications.notify(su, { userId: w.abe.user, title: "A contract ends", entityRef: `employee:${w.sue.staff}`, category: "hr" })).toBeNull();
    });
    expect(await bell(w.ann)).toEqual([]);
    expect(await bell(w.abe)).toEqual([]);
    expect(await bell(w.sam)).toHaveLength(1);
  });

  it("holds for a row somebody writes straight into the table", async () => {
    await as("system", () => su.query(
      "INSERT INTO notification (user_id, title, body, title_fr, body_fr, entity_ref) VALUES ($1, $2, $2, $2, $2, NULL), ($1, 'x', 'x', NULL, NULL, $3)",
      [w.ann.user, `Changed by ${w.sue.name}`, `employee:${w.sam.staff}`]));
    const said = `Changed by ${w.south.name}`;
    expect(await bell(w.ann)).toEqual([{ title: said, body: said, title_fr: said, body_fr: said }]);
  });

  it("cleans words and facts however deep they sit, and leaves the rest as it was", async () => {
    await su.query("UPDATE live.app_user SET whatsapp_number = '+237600112233' WHERE user_id = $1", [w.sue.user]);
    await as("system", async () => {
      const wall = await wallWords.forReader(su, w.ann.user);
      const at = new Date(0);
      expect(await wall.words({ a: [{ who: w.sue.name.toUpperCase(), n: 3, at, none: null }], call: "+237600112233", own: w.abe.name, blank: "" }))
        .toEqual({ a: [{ who: w.south.name, n: 3, at, none: null }], call: "", own: w.abe.name, blank: "" });
    });
  });

  it("does not take part of a longer word, or a name both sides carry, for a hidden person", async () => {
    await su.query("UPDATE live.app_user SET full_name = 'Rose' WHERE user_id = $1", [w.sue.user]);
    await su.query("UPDATE live.employee SET full_name = 'Rose' WHERE employee_id = $1", [w.sue.staff]);
    await as("system", async () => {
      const wall = await wallWords.forReader(su, w.ann.user);
      expect(await wall.words("Prices rose. Roseline paid Rose.")).toBe(`Prices ${w.south.name}. Roseline paid ${w.south.name}.`);
    });
    await su.query("UPDATE live.employee SET full_name = 'Rose' WHERE employee_id = $1", [w.abe.staff]);
    await as("system", async () => {
      const wall = await wallWords.forReader(su, w.ann.user);
      expect(await wall.words("Prices rose.")).toBe("Prices rose.");
    });
  });

  it("finds who must be told on both sides, whoever set it off, and leaves that person their own eyes", async () => {
    const repo = require("../../src/modules/notification/notification.repo");
    await as(w.ann.user, async () => {
      const told = (await repo.roleCodeRecipients(su, ["HR"])).map((r) => r.user_id || r);
      expect(told).toEqual(expect.arrayContaining([w.abe.user, w.sue.user]));
      const { rows } = await su.query("SELECT user_id FROM app_user WHERE user_id = ANY($1::uuid[])", [[w.abe.user, w.sue.user]]);
      expect(rows.map((r) => r.user_id)).toEqual([w.abe.user]);
    });
  });

  it("reads what was written before the wall as this reader may have it now", async () => {
    const inbox = require("../../src/modules/notification/notification.repo");
    const ai = require("../../src/modules/ai/assistant/assistant.repo");
    const { rows: [thread] } = await su.query("INSERT INTO live.ai_conversation (user_id, title) VALUES ($1, $2) RETURNING conversation_id", [w.ann.user, `Pay of ${w.sue.name}`]);
    const id = thread.conversation_id;
    const say = (role, content, visuals = null) => su.query(
      "INSERT INTO live.ai_message (conversation_id, role, content, visuals, created_at) VALUES ($1, $2, $3, $4, clock_timestamp())", [id, role, content, visuals && JSON.stringify(visuals)]);
    await say("user", `What does ${w.sue.name} earn?`);
    await say("assistant", "Here it is.", { tables: [{ n: 1, rows: [[w.sue.name, 987654]] }] });
    await say("user", `And ${w.abe.name}?`);
    await say("assistant", `${w.abe.name} earns 123456.`);
    await su.query("ALTER TABLE live.notification DISABLE TRIGGER trg_notification_company_wall");
    await su.query("INSERT INTO live.notification (user_id, channel, title, body) VALUES ($1, 'IN_APP', 'Old one', $2)", [w.ann.user, `${w.sue.name} was here`]);
    await su.query("ALTER TABLE live.notification ENABLE TRIGGER trg_notification_company_wall");

    await as(w.ann.user, async () => {
      const said = await ai.listMessages(su, id);
      expect(said.map((m) => m.content)).toEqual([
        `What does ${w.south.name} earn?`, expect.stringContaining("named a person of another company"), `And ${w.abe.name}?`, `${w.abe.name} earns 123456.`,
      ]);
      expect(JSON.stringify([said, await ai.recentMessages(su, id), await ai.listConversations(su, w.ann.user)])).not.toMatch(new RegExp(`${w.sue.name}|987654`));
      const old = (await inbox.mine(su, w.ann.user)).find((n) => n.title === "Old one");
      expect(old.body).toBe(`${w.south.name} was here`);
    });
    await turn(su, false, { inTransaction: true });
    await as(w.ann.user, async () => {
      expect(JSON.stringify(await ai.listMessages(su, id))).toContain("987654");
      expect((await inbox.mine(su, w.ann.user)).find((n) => n.title === "Old one").body).toBe(`${w.sue.name} was here`);
    });
  });

  it("sends the email and the push with the same words as the bell", async () => {
    await as("system", () => notifications.notify(su, {
      userId: w.ann.user, title: about(), body: `Today, ${about()}`, category: "tasks", force: true,
      about: { by: w.sue.name }, ctx: { tenantMeta: { slug: "x", tenant_id: "00000000-0000-4000-8000-000000000000" }, env: "live" },
    }));
    const sent = JSON.stringify(mockQueued);
    expect(mockQueued.length).toBeGreaterThan(0);
    expect(sent).toContain(w.south.name);
    expect(sent).not.toContain(w.sue.name);
    expect(sent).not.toContain(w.sue.email);
  });
});
