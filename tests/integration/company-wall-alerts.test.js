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
        eventTypeKey: "company.wall.test", title: about(), body: about(), category: "tasks", url: "/tasks",
      }));
      expect((await bell(w.ann))[0]).toMatchObject({ title: `${w.south.name} asked ${w.abe.name} (${w.south.name})` });
      expect((await bell(w.sam))[0]).toMatchObject({ title: `${w.sue.name} asked ${w.north.name} (${w.sue.email})` });
      expect((await bell(w.ceo))[0]).toMatchObject({ title: about(), body: about() });
      await su.query("ROLLBACK TO SAVEPOINT v");
    }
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

  it("sends the email and the push with the same words as the bell", async () => {
    await as("system", () => notifications.notify(su, {
      userId: w.ann.user, title: about(), body: about(), category: "tasks", force: true,
      about: { by: w.sue.name }, ctx: { tenantMeta: { slug: "x", tenant_id: "00000000-0000-4000-8000-000000000000" }, env: "live" },
    }));
    const sent = JSON.stringify(mockQueued);
    expect(mockQueued.length).toBeGreaterThan(0);
    expect(sent).toContain(w.south.name);
    expect(sent).not.toContain(w.sue.name);
    expect(sent).not.toContain(w.sue.email);
  });
});
