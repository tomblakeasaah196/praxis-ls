"use strict";

const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const { ringAt } = require("../../src/modules/dashboard/workspace/reminder-time");

const tenantSql = (file) => fs.readFileSync(path.join(__dirname, "../../migrations/tenant", file), "utf8");
const migration = tenantSql("13890_workspace_reminder_many.sql");
const ringTimes = tenantSql("15720_reminder_ring_times.sql");
const seriesScan = tenantSql("15721_series_scan_leaves_the_past.sql");
/** The way back a migration documents, as statements. */
const downOf = (sql) => sql.slice(sql.indexOf("-- DOWN")).split("\n").slice(1)
  .map((l) => l.replace(/^--\s?/, "")).filter((l) => !/^=+$/.test(l.trim())).join("\n");
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;

// Run the real migration in a disposable schema, never against tenant tables.
describeDb("13890 legacy reminder backfill (Postgres)", () => {
  let client;

  beforeAll(async () => {
    const { Client } = require("pg");
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
  });

  afterAll(async () => {
    if (client) await client.end();
  });

  test("normalizes legacy pairs without dropping armed reminders", async () => {
    await client.query("BEGIN");
    try {
      const schema = `reminder_test_${randomUUID().replace(/-/g, "")}`;
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path = ${schema}, public`);
      await client.query(`
        CREATE TABLE task (
          task_id uuid PRIMARY KEY,
          reminder_minutes integer, remind_at timestamptz,
          reminder_sent_at timestamptz, is_deleted boolean DEFAULT false,
          created_by uuid, created_at timestamptz DEFAULT now(),
          updated_at timestamptz DEFAULT now()
        );
        CREATE TABLE calendar_event (LIKE task INCLUDING ALL);
        ALTER TABLE calendar_event RENAME COLUMN task_id TO calendar_event_id;
        CREATE TABLE event_type (
          key text PRIMARY KEY, module_key text, name text,
          is_security_critical boolean, is_approvable boolean
        );
      `);
      const instant = "2026-09-18T15:00:00.000Z";
      const fixtures = [
        { minutes: 30, at: instant, scope: "series" }, // legacy resolved pair
        { minutes: 0, at: instant, scope: "series" }, // zero is relative too
        { minutes: 60, at: null, scope: "series" },
        { minutes: null, at: instant, scope: "this" },
        { minutes: 15, at: instant, scope: "series", deleted: true },
        { minutes: 30, at: instant, sent: instant, skip: true },
        { minutes: null, at: null, skip: true },
      ];
      const expected = [];
      for (const [table, idColumn] of [
        ["task", "task_id"],
        ["calendar_event", "calendar_event_id"],
      ]) {
        for (const fixture of fixtures) {
          const id = randomUUID();
          await client.query(
            `INSERT INTO ${table}
              (${idColumn}, reminder_minutes, remind_at, reminder_sent_at, is_deleted)
             VALUES ($1, $2, $3, $4, $5)`,
            [id, fixture.minutes, fixture.at, fixture.sent || null, !!fixture.deleted],
          );
          if (!fixture.skip) {
            expected.push({
              owner_type: table, owner_id: id,
              reminder_minutes: fixture.minutes,
              remind_at: fixture.minutes === null ? new Date(instant) : null,
              reminder_sent_at: null, ordinal: 1, scope: fixture.scope,
              email: false, is_deleted: !!fixture.deleted,
            });
          }
        }
      }

      await client.query(migration);
      const { rows } = await client.query(`
        SELECT owner_type, owner_id, reminder_minutes, remind_at,
               reminder_sent_at, ordinal, scope, email, is_deleted
        FROM workspace_reminder
      `);
      expect(rows).toHaveLength(expected.length);
      expect(rows).toEqual(expect.arrayContaining(expected));
    } finally {
      await client.query("ROLLBACK");
    }
  });
});

/**
 * 15720 gives a ring time to the relative reminders saved without one. The rule
 * that matters most is the one nobody would notice in a review: only a moment
 * still ahead. An old one armed here would ring the minute the deploy ends, on
 * every phone in the company at once.
 */
describeDb("15720 ring times for reminders already saved (Postgres)", () => {
  let client;
  const MINUTE = 60000;
  const DAY = 1440 * MINUTE;
  const inDays = (n) => new Date(Math.floor(Date.now() / MINUTE) * MINUTE + n * DAY);

  beforeAll(async () => {
    const { Client } = require("pg");
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
  });
  beforeEach(async () => {
    await client.query("BEGIN");
    const schema = `ring_test_${randomUUID().replace(/-/g, "")}`;
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET LOCAL search_path = ${schema}, public`);
    await client.query(`
      CREATE TABLE setting (section text, key text, value jsonb);
      CREATE TABLE task (
        task_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), status text DEFAULT 'TO_DO', due_at timestamptz,
        reminder_minutes integer, remind_at timestamptz, reminder_sent_at timestamptz,
        is_deleted boolean DEFAULT false, created_by uuid,
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE calendar_event (
        calendar_event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), start_at timestamptz, all_day boolean DEFAULT false,
        reminder_minutes integer, remind_at timestamptz, reminder_sent_at timestamptz,
        is_deleted boolean DEFAULT false, created_by uuid,
        created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
      );
      CREATE TABLE event_type (
        key text PRIMARY KEY, module_key text, name text, is_security_critical boolean, is_approvable boolean
      );
    `);
    await client.query(migration);
  });
  afterEach(async () => { await client.query("ROLLBACK"); });
  afterAll(async () => { if (client) await client.end(); });

  /** One record with one reminder, as the code before 15720 left it. */
  async function saved(type, owner, reminder = {}) {
    const table = type === "task" ? "task" : "calendar_event";
    const cols = Object.keys(owner);
    const { rows } = await client.query(
      `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING ${table}_id AS id`,
      Object.values(owner),
    );
    const r = { minutes: 60, at: null, sent: null, scope: "this", deleted: false, ...reminder };
    await client.query(
      `INSERT INTO workspace_reminder (owner_type, owner_id, reminder_minutes, remind_at, reminder_sent_at, ordinal, scope, is_deleted)
       VALUES ($1, $2, $3, $4, $5, 1, $6, $7)`,
      [type, rows[0].id, r.minutes, r.at, r.sent, r.scope, r.deleted],
    );
    return rows[0].id;
  }
  const rowsOf = async (id) => (await client.query(
    "SELECT scope, reminder_minutes, remind_at, reminder_sent_at FROM workspace_reminder WHERE owner_id = $1 ORDER BY scope", [id],
  )).rows;
  const armedAt = async (id) => (await rowsOf(id)).filter((r) => r.scope === "this").map((r) => r.remind_at);

  test("arms what is still to come, and nothing else", async () => {
    const at = inDays(3);
    const hourBefore = [new Date(at.getTime() - 60 * MINUTE)];
    const task = await saved("task", { due_at: at });
    const event = await saved("calendar_event", { start_at: at });
    const silent = [
      await saved("task", { due_at: inDays(-30) }),
      await saved("calendar_event", { start_at: inDays(-1) }),
      // The meeting is still ahead, its reminder's moment is not.
      await saved("calendar_event", { start_at: inDays(3) }, { minutes: 10080 }),
      await saved("task", { due_at: null }),
      await saved("task", { due_at: at, status: "DONE" }),
      await saved("task", { due_at: at, status: "CANCELLED" }),
      await saved("task", { due_at: at, is_deleted: true }),
      await saved("calendar_event", { start_at: at, is_deleted: true }),
      await saved("task", { due_at: at }, { sent: inDays(-1) }),
      await saved("task", { due_at: at }, { deleted: true }),
    ];
    const chosen = await saved("task", { due_at: at }, { minutes: null, at: inDays(1) });

    await client.query(ringTimes);

    expect(await armedAt(task)).toEqual(hourBefore);
    expect(await armedAt(event)).toEqual(hourBefore);
    for (const id of silent) expect(await armedAt(id)).toEqual([null]);
    expect(await armedAt(chosen)).toEqual([inDays(1)]);
    // The rule in one line: nothing this file wrote is due yet.
    const { rows } = await client.query(
      "SELECT count(*)::int AS n FROM workspace_reminder WHERE remind_at <= now() AND reminder_sent_at IS NULL AND is_deleted = false",
    );
    expect(rows[0].n).toBe(0);
    // And the task panel shows it.
    const copy = await client.query("SELECT remind_at FROM task WHERE task_id = $1", [task]);
    expect(copy.rows[0].remind_at).toEqual(hourBefore[0]);
  });

  test("an all-day event counts back from 08:00, as the code does, on the company's clock", async () => {
    await client.query(`INSERT INTO setting VALUES ('hr', 'timezone', '"America/New_York"')`);
    const at = new Date(inDays(5).toISOString().replace(/T.*/, "T05:00:00.000Z"));
    const id = await saved("calendar_event", { start_at: at, all_day: true }, { minutes: 15 });
    await client.query(ringTimes);
    const expected = ringAt({ at, allDay: true, minutes: 15, timeZone: "America/New_York" });
    expect((await armedAt(id)).map((d) => d.toISOString())).toEqual([expected]);
  });

  test("a series template is never armed; its occurrence gets a row that is", async () => {
    const at = inDays(3);
    const coming = await saved("calendar_event", { start_at: at }, { scope: "series" });
    const gone = await saved("calendar_event", { start_at: inDays(-3) }, { scope: "series" });
    await client.query(ringTimes);
    expect(await rowsOf(coming)).toMatchObject([
      { scope: "series", remind_at: null },
      { scope: "this", reminder_minutes: 60, remind_at: new Date(at.getTime() - 60 * MINUTE) },
    ]);
    expect(await rowsOf(gone)).toMatchObject([{ scope: "series", remind_at: null }, { scope: "this", remind_at: null }]);
  });

  test("running it again changes nothing, and catches a row saved without a time since", async () => {
    const at = inDays(3);
    const first = await saved("task", { due_at: at }, { scope: "series" });
    await client.query(ringTimes);
    const once = await rowsOf(first);
    const late = await saved("task", { due_at: at });
    await client.query(ringTimes);
    expect(await rowsOf(first)).toEqual(once);
    expect(await armedAt(late)).toEqual([new Date(at.getTime() - 60 * MINUTE)]);
  });

  test("the way back leaves the table as 13890 made it", async () => {
    const at = inDays(3);
    const one = await saved("task", { due_at: at });
    const series = await saved("task", { due_at: at }, { scope: "series" });
    await client.query(ringTimes);
    await client.query(downOf(ringTimes));
    expect(await armedAt(one)).toEqual([null]);
    const { rows } = await client.query("SELECT scope, remind_at FROM workspace_reminder WHERE owner_id = $1 AND is_deleted = false", [series]);
    expect(rows).toEqual([{ scope: "series", remind_at: null }]);
    await expect(client.query(
      "INSERT INTO workspace_reminder (owner_type, owner_id, reminder_minutes, remind_at, ordinal) VALUES ('task', gen_random_uuid(), 60, now(), 1)",
    )).rejects.toMatchObject({ code: "23514" });
  });
});

/**
 * 15721 changes what the spawn scan reads. It runs here in a schema with no
 * reminder table at all: a file that touched a reminder could not even finish.
 */
describeDb("15721 the past leaves the series scan (Postgres)", () => {
  let client;
  beforeAll(async () => {
    const { Client } = require("pg");
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
  });
  afterAll(async () => { if (client) await client.end(); });

  test("new indexes for old, a series id for a repeat without one, twice over and back", async () => {
    await client.query("BEGIN");
    try {
      const schema = `series_test_${randomUUID().replace(/-/g, "")}`;
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path = ${schema}, public`);
      await client.query(`
        CREATE TABLE task (task_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text, due_at timestamptz,
          recurrence_rule text, recurrence_series_id uuid, recurrence_cursor_at timestamptz, is_deleted boolean DEFAULT false);
        CREATE TABLE calendar_event (calendar_event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(), title text, start_at timestamptz,
          recurrence_rule text, recurrence_series_id uuid, recurrence_cursor_at timestamptz, is_deleted boolean DEFAULT false);
        ${downOf(seriesScan)}
      `);
      const indexes = async () => (await client.query("SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname NOT LIKE '%pkey' ORDER BY 1", [schema])).rows.map((r) => r.indexname);
      const old = await indexes();
      expect(old).toEqual(["idx_calendar_event_recurrence_due", "idx_task_recurrence_due"]);
      const series = randomUUID();
      for (const table of ["task", "calendar_event"]) {
        await client.query(
          `INSERT INTO ${table} (title, recurrence_rule, recurrence_series_id) VALUES ('edited', 'FREQ=DAILY', NULL), ('created', 'FREQ=DAILY', $1), ('once', NULL, NULL)`,
          [series],
        );
      }
      for (let run = 1; run <= 2; run += 1) {
        await client.query(seriesScan);
        expect(await indexes()).toEqual(["idx_calendar_event_series_to_spawn", "idx_task_series_to_spawn"]);
        for (const table of ["task", "calendar_event"]) {
          const { rows } = await client.query(`SELECT title, recurrence_series_id AS series, ${table}_id AS id FROM ${table} ORDER BY title`);
          expect(rows.map((r) => [r.title, r.series])).toEqual([["created", series], ["edited", rows[1].id], ["once", null]]);
        }
      }
      await client.query(downOf(seriesScan));
      expect(await indexes()).toEqual(old);
    } finally {
      await client.query("ROLLBACK");
    }
  });
});
