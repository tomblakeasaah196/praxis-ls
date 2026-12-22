"use strict";
/**
 * What the every-minute scan reads, and what it must never read again, against
 * a real Postgres.
 *
 * The scan takes the 200 oldest rows. Until 15721 every past occurrence of every
 * repeat matched it for good, so a company with a few daily repeats would have
 * reached the day when nothing new was created and no reminder of it rang. The
 * unit tests could not see it: a scripted client returns whatever it is told.
 *
 * Everything is inside one transaction that is rolled back. Skipped unless
 * DATABASE_URL points at a migrated tenant schema.
 */
const { randomUUID } = require("crypto");

const d = process.env.DATABASE_URL ? describe : describe.skip;

const service = require("../../src/modules/dashboard/workspace/tasks.service");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const { sweep } = require("../../src/jobs/handlers/workspace-reminder");

const MINUTE = 60000;
const DAY = 1440 * MINUTE;
const LIMIT = 200;
const STALE = 250;

d("the every-minute scan holds only what is due (real Postgres)", () => {
  let client;
  let me;
  let ctx;
  /** On the minute, so a stored instant compares equal. */
  const now = new Date(Math.floor(Date.now() / MINUTE) * MINUTE);
  const at = (days, minutes = 0) => new Date(now.getTime() + days * DAY + minutes * MINUTE);

  beforeAll(async () => {
    const { Client } = require("pg");
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
    me = randomUUID();
    await client.query(
      "INSERT INTO app_user (user_id, email, full_name, password_hash) VALUES ($1, $2, 'Series Probe', 'x')",
      [me, `series-probe-${me}@example.test`],
    );
    ctx = { user: { user_id: me }, permission_scope: "all", scope_ids: null, audience: "mine" };
  });
  afterEach(async () => { await client.query("ROLLBACK"); });
  afterAll(async () => { if (client) await client.end(); });

  const TABLES = [["task", "task_id", "due_at"], ["calendar_event", "calendar_event_id", "start_at"]];
  const create = (table, when, over = {}) => (table === "task"
    ? service.createTask(client, ctx, { title: "Daily count", priority: "NORMAL", due_at: when.toISOString(), ...over })
    : service.createEvent(client, ctx, {
      title: "Daily stand-up", event_type: "meeting", start_at: when.toISOString(), end_at: new Date(when.getTime() + 30 * MINUTE).toISOString(), ...over,
    }));
  const edit = (table, id, patch) => (table === "task" ? service.updateTask(client, ctx, id, patch) : service.updateEvent(client, ctx, id, patch));
  const move = (table, id, when) => edit(table, id, table === "task"
    ? { due_at: when.toISOString() }
    : { start_at: when.toISOString(), end_at: new Date(when.getTime() + 30 * MINUTE).toISOString() });
  /** The dates of everything I have on this table, one entry per row. */
  const dates = async ([table, , when]) => (await client.query(
    `SELECT ${when} AS at FROM ${table} WHERE created_by = $1 ORDER BY 1`, [me],
  )).rows.map((r) => r.at);
  const newest = async ([table, id, when]) => (await client.query(
    `SELECT ${id} AS id, recurrence_rule FROM ${table} WHERE created_by = $1 ORDER BY ${when} DESC LIMIT 1`, [me],
  )).rows[0];
  /** Three ticks, as three minutes would. */
  const ticks = async (when) => { for (let i = 0; i < 3; i += 1) await service.spawnDue(client, { now: new Date(when.getTime() + i * MINUTE), limit: LIMIT }); };

  describe.each(TABLES)("%s", (...shape) => {
    const [table, id, when] = shape;

    it(`${STALE} past occurrences cannot hold back one that is due`, async () => {
      const series = randomUUID();
      const end = table === "task" ? "" : ", end_at";
      await client.query(
        `INSERT INTO ${table} (title, created_by, ${when}${end}, recurrence_rule, recurrence_series_id, recurrence_cursor_at)
         SELECT 'Old', $1, s.at${end && ", s.at"}, 'FREQ=DAILY', $2, s.at + interval '1 day'
           FROM (SELECT $3::timestamptz - make_interval(days => n) AS at FROM generate_series(2, ${STALE + 1}) n) s`,
        [me, series, now],
      );
      const due = await create(table, at(0, -1), { recurrence_rule: "FREQ=DAILY" });
      await service.spawnDue(client, { now, limit: LIMIT });
      const { rows } = await client.query(`SELECT ${when} AS at FROM ${table} WHERE recurrence_series_id = $1 ORDER BY 1`, [due[id]]);
      expect(rows.map((r) => r.at)).toEqual([at(0, -1), at(1, -1)]);
    });

    it("a row creates one occurrence and is never read again", async () => {
      const first = await create(table, at(1), { recurrence_rule: "FREQ=DAILY" });
      for (let day = 1; day <= 4; day += 1) await ticks(at(day, 1));
      expect(await dates(shape)).toEqual([at(1), at(2), at(3), at(4), at(5)]);
      const scan = table === "task" ? repo.listSpawnDueTasks : repo.listSpawnDueEvents;
      const mine = (await scan(client, at(5, 1).toISOString(), 10000)).filter((r) => r.recurrence_series_id === first[id]);
      expect(mine).toHaveLength(1);
      expect(mine[0][when]).toEqual(at(5));
    });

    it("a repeat added to a saved record makes one a day, not one a minute", async () => {
      const one = await create(table, at(1));
      const repeating = await edit(table, one[id], { recurrence_rule: "FREQ=DAILY" });
      expect(repeating.recurrence_series_id).toBe(one[id]);
      for (let day = 1; day <= 2; day += 1) await ticks(at(day, 1));
      expect(await dates(shape)).toEqual([at(1), at(2), at(3)]);
    });

    it("moving the next occurrence does not bring it back on its old day", async () => {
      await create(table, at(1), { recurrence_rule: "FREQ=WEEKLY" });
      await ticks(at(1, 1));
      const next = await newest(shape);
      await move(table, next.id, at(10));
      await ticks(at(8, 1));
      expect(await dates(shape)).toEqual([at(1), at(10)]);
    });

    it("changing the repeat for the whole series from an older one keeps one line, and stopping it stops it", async () => {
      const first = await create(table, at(1), { recurrence_rule: "FREQ=DAILY" });
      await ticks(at(1, 1));
      if (table === "task") await service.changeStatus(client, ctx, (await newest(shape)).id, "DONE", "mine"); // finished early
      await edit(table, first[id], { recurrence_rule: "FREQ=DAILY;INTERVAL=3", series: "series" });
      expect((await newest(shape)).recurrence_rule).toBe("FREQ=DAILY;INTERVAL=3");
      await ticks(at(2, 1));
      expect(await dates(shape)).toEqual([at(1), at(2), at(5)]);

      if (table === "task") await service.changeStatus(client, ctx, (await newest(shape)).id, "DONE", "mine");
      await edit(table, first[id], { recurrence_rule: null, series: "series" });
      await ticks(at(5, 1));
      expect(await dates(shape)).toEqual([at(1), at(2), at(5)]);
    });

    it("a repeat that was stopped can be started again", async () => {
      const one = await create(table, at(1), { recurrence_rule: "FREQ=DAILY" });
      await ticks(at(1, 1));
      await edit(table, one[id], { recurrence_rule: null, series: "series" });
      await ticks(at(2, 1));
      expect(await dates(shape)).toEqual([at(1), at(2)]);
      await move(table, one[id], at(6));
      await edit(table, one[id], { recurrence_rule: "FREQ=DAILY" });
      await ticks(at(6, 1));
      expect(await dates(shape)).toEqual([at(2), at(6), at(7)]);
    });
  });

  it(`${STALE} reminders of closed records leave the sweep at its first run, and the due one rings`, async () => {
    const many = `generate_series(1, ${STALE / 5})`;
    const kinds = [
      ["task", `INSERT INTO task (title, created_by, due_at, is_deleted) SELECT 'Old', $1, $2, true FROM ${many} RETURNING task_id AS id`],
      ["task", `INSERT INTO task (title, created_by, due_at, status) SELECT 'Old', $1, $2, 'DONE' FROM ${many} RETURNING task_id AS id`],
      ["task", `INSERT INTO task (title, created_by, due_at, status) SELECT 'Old', $1, $2, 'CANCELLED' FROM ${many} RETURNING task_id AS id`],
      ["calendar_event", `INSERT INTO calendar_event (title, created_by, start_at, end_at, is_deleted) SELECT 'Old', $1, $2, $2, true FROM ${many} RETURNING calendar_event_id AS id`],
      ["task", `SELECT gen_random_uuid() AS id, $1::uuid, $2::timestamptz FROM ${many}`], // the record is gone altogether
    ];
    for (const [type, sql] of kinds) {
      const { rows } = await client.query(sql, [me, at(-3)]);
      await client.query(
        `INSERT INTO workspace_reminder (owner_type, owner_id, reminder_minutes, remind_at, ordinal, scope, created_by)
         SELECT $1, id, 60, $2, 1, 'this', $3 FROM unnest($4::uuid[]) id`,
        [type, at(-3, -60), me, rows.map((r) => r.id)],
      );
    }
    const due = await create("task", at(0, 30));
    const later = await create("task", at(2), { reminders: [{ reminder_minutes: 60 }] });
    await repo.softDeleteTask(client, later.task_id);
    await client.query(
      "INSERT INTO workspace_reminder (owner_type, owner_id, reminder_minutes, remind_at, ordinal, scope, created_by) VALUES ('task', $1, 60, $2, 1, 'this', $3)",
      [due.task_id, at(0, -1), me],
    );
    const waiting = async () => (await client.query(
      "SELECT count(*)::int AS n FROM workspace_reminder WHERE created_by = $1 AND is_deleted = false AND reminder_sent_at IS NULL AND remind_at <= $2", [me, now],
    )).rows[0].n;
    expect(await waiting()).toBe(STALE + 1);

    const sent = [];
    await sweep(client, { notify: async (_c, n) => sent.push(n), timeZone: "UTC", now, limit: LIMIT });
    expect(sent.filter((n) => n.userId === me).map((n) => n.entityRef)).toEqual([`task:${due.task_id}`]);
    expect(await waiting()).toBe(0);
    // Only what was due is put away: one still ahead would ring if its record came back.
    const { rows } = await client.query("SELECT reminder_sent_at FROM workspace_reminder WHERE owner_id = $1", [later.task_id]);
    expect(rows).toEqual([{ reminder_sent_at: null }]);
  });
});
