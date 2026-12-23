"use strict";
/**
 * "N minutes before", from the moment it is written to the phone that rings,
 * against a real Postgres.
 *
 * On 22/12/2026 not one relative reminder had ever rung on LIVE: the writers
 * left `remind_at` empty and the sweep reads nothing else. Every unit test was
 * green, because each half was right about its own half. So this suite writes
 * with the real service, then runs the real sweep at a chosen moment, and
 * asserts on who is told.
 *
 * Everything is inside one transaction that is rolled back. Skipped unless
 * DATABASE_URL points at a migrated tenant schema.
 */
const { randomUUID } = require("crypto");

const d = process.env.DATABASE_URL ? describe : describe.skip;

const service = require("../../src/modules/dashboard/workspace/tasks.service");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");
const linked = require("../../src/modules/dashboard/workspace/linked-events");
const { timezoneOf } = require("../../src/modules/dashboard/workspace/workspace.time");
const { zonedParts } = require("../../src/modules/dashboard/workspace/recurrence");
const { sweep } = require("../../src/jobs/handlers/workspace-reminder");

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** On the minute, `ms` from now. */
const ahead = (ms) => new Date(Math.floor((Date.now() + ms) / MINUTE) * MINUTE);
const before = (at, minutes) => new Date(new Date(at).getTime() - minutes * MINUTE);

d("a minutes-before reminder rings (real Postgres)", () => {
  let client;
  let me;
  let ctx;

  beforeAll(async () => {
    const { Client } = require("pg");
    client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query("BEGIN");
    me = randomUUID();
    await client.query(
      "INSERT INTO app_user (user_id, email, full_name, password_hash) VALUES ($1, $2, 'Reminder Probe', 'x')",
      [me, `reminder-probe-${me}@example.test`],
    );
    ctx = { user: { user_id: me }, permission_scope: "all", scope_ids: null, audience: "mine" };
  });

  afterAll(async () => {
    if (!client) return;
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  });

  /** What the sweep would send about this record if it ran at `now`. */
  async function rungAt(now, ref) {
    const sent = [];
    await client.query("SAVEPOINT sweep");
    await sweep(client, { notify: async (_c, n) => sent.push(n), timeZone: "UTC", now, limit: 10000 });
    await client.query("ROLLBACK TO SAVEPOINT sweep");
    return sent.filter((n) => n.entityRef === ref);
  }
  const remindAts = async (type, id) => {
    const { rows } = await client.query(
      `SELECT scope, remind_at FROM workspace_reminder
        WHERE owner_type = $1 AND owner_id = $2 AND is_deleted = false ORDER BY ordinal, scope`,
      [type, id],
    );
    return rows;
  };
  const task = (over = {}) => service.createTask(client, ctx, {
    title: "Chase the document", priority: "NORMAL", due_at: ahead(2 * DAY).toISOString(), reminders: [{ reminder_minutes: 60 }], ...over,
  });
  const event = (over = {}) => service.createEvent(client, ctx, {
    title: "Weekly review", event_type: "meeting", start_at: ahead(2 * DAY).toISOString(), end_at: ahead(2 * DAY + HOUR).toISOString(),
    reminders: [{ reminder_minutes: 15 }], ...over,
  });

  it("a one-off task rings its hour before, once, and not a minute sooner", async () => {
    const t = await task();
    const ring = before(t.due_at, 60);
    expect(new Date(t.remind_at)).toEqual(ring);
    expect(await rungAt(before(ring, 1), `task:${t.task_id}`)).toHaveLength(0);
    const sent = await rungAt(ring, `task:${t.task_id}`);
    expect(sent.map((n) => n.userId)).toEqual([me]);
  });

  it("a one-off event rings its fifteen minutes before", async () => {
    const e = await event();
    const ring = before(e.start_at, 15);
    expect(await rungAt(before(ring, 1), `calendar_event:${e.calendar_event_id}`)).toHaveLength(0);
    expect(await rungAt(ring, `calendar_event:${e.calendar_event_id}`)).toHaveLength(1);
  });

  it("moving the record moves the ring, and one that already rang rings again", async () => {
    const t = await task();
    await client.query("UPDATE workspace_reminder SET reminder_sent_at = now() WHERE owner_id = $1", [t.task_id]);
    const due = ahead(5 * DAY);
    const moved = await service.updateTask(client, ctx, t.task_id, { due_at: due.toISOString() });
    expect(moved.reminders).toMatchObject([{ reminder_minutes: 60, reminder_sent_at: null }]);
    expect(await rungAt(before(t.due_at, 60), `task:${t.task_id}`)).toHaveLength(0);
    expect(await rungAt(before(due, 60), `task:${t.task_id}`)).toHaveLength(1);

    const e = await event();
    const start = ahead(6 * DAY);
    await service.updateEvent(client, ctx, e.calendar_event_id, { start_at: start.toISOString(), end_at: new Date(start.getTime() + HOUR).toISOString() });
    expect(await rungAt(before(e.start_at, 15), `calendar_event:${e.calendar_event_id}`)).toHaveLength(0);
    expect(await rungAt(before(start, 15), `calendar_event:${e.calendar_event_id}`)).toHaveLength(1);
  });

  it("a resolved blockage moves the due date, and the reminder with it", async () => {
    const t = await task();
    const { rows } = await client.query(
      "INSERT INTO task_blockage (task_id, note, raised_by, raised_at) VALUES ($1, 'Waiting', $2, now() - interval '3 hours') RETURNING task_blockage_id",
      [t.task_id, me],
    );
    await service.resolveBlockage(client, ctx, t.task_id, rows[0].task_blockage_id, {});
    const after = await service.getTask(client, ctx, t.task_id, "mine");
    expect(new Date(after.due_at) - new Date(t.due_at)).toBeGreaterThanOrEqual(3 * HOUR - 1000);
    expect(new Date(after.reminders[0].remind_at)).toEqual(before(after.due_at, 60));
  });

  it("never rings for a task done or cancelled, nor for anything deleted", async () => {
    for (const status of ["DONE", "CANCELLED"]) {
      const t = await task();
      await service.changeStatus(client, ctx, t.task_id, status, "mine");
      expect(await rungAt(before(t.due_at, 60), `task:${t.task_id}`)).toHaveLength(0);
    }
    const gone = await task();
    await service.deleteTask(client, ctx, gone.task_id);
    expect(await rungAt(before(gone.due_at, 60), `task:${gone.task_id}`)).toHaveLength(0);
    const e = await event();
    await service.deleteEvent(client, ctx, e.calendar_event_id);
    expect(await rungAt(before(e.start_at, 15), `calendar_event:${e.calendar_event_id}`)).toHaveLength(0);
  });

  it("a task reopened in time rings, and one reopened too late does not", async () => {
    const stamp = async (id) => (await client.query("SELECT reminder_sent_at FROM workspace_reminder WHERE owner_id = $1 AND is_deleted = false", [id])).rows[0].reminder_sent_at;
    for (const status of ["DONE", "CANCELLED"]) {
      const t = await task();
      const ref = `task:${t.task_id}`;
      await service.changeStatus(client, ctx, t.task_id, status, "mine");
      const reopened = await service.changeStatus(client, ctx, t.task_id, "TO_DO", "mine");
      expect(reopened.reminder_sent_at).toBeNull();
      expect(await rungAt(before(t.due_at, 61), ref)).toHaveLength(0);
      expect(await rungAt(before(t.due_at, 60), ref)).toHaveLength(1);

      // The hour before has gone, whether it rang or the task was closed by then.
      const late = await task({ reminders: [{ reminder_minutes: 60 }, { remind_at: ahead(HOUR).toISOString() }] });
      await service.changeStatus(client, ctx, late.task_id, status, "mine");
      await client.query("UPDATE task SET due_at = now() + interval '30 minutes' WHERE task_id = $1", [late.task_id]);
      await client.query("UPDATE workspace_reminder SET remind_at = now() - interval '30 minutes' WHERE owner_id = $1", [late.task_id]);
      const rang = await stamp(late.task_id);
      expect(rang).not.toBeNull();
      await service.updateTask(client, ctx, late.task_id, { status: "IN_PROGRESS" }); // the form's way in
      expect(await stamp(late.task_id)).toEqual(rang);
      expect(await rungAt(ahead(HOUR), `task:${late.task_id}`)).toHaveLength(0);
    }
  });

  it("one whose moment has gone stays silent, and is armed when the record moves on", async () => {
    const soon = ahead(30 * MINUTE);
    const t = await task({ due_at: soon.toISOString() });
    expect(t.reminders).toMatchObject([{ reminder_minutes: 60, remind_at: null, reminder_sent_at: null }]);
    expect(await rungAt(soon, `task:${t.task_id}`)).toHaveLength(0);
    const due = ahead(3 * DAY);
    await service.updateTask(client, ctx, t.task_id, { due_at: due.toISOString() });
    expect(await rungAt(before(due, 60), `task:${t.task_id}`)).toHaveLength(1);
  });

  it("an all-day event rings at 08:00 on the company's clock, and a date with no time counts back from 17:00", async () => {
    const zone = await timezoneOf(client);
    const day = ahead(4 * DAY).toISOString().slice(0, 10);
    const e = await event({ start_at: day, end_at: day, all_day: true, reminders: [{ reminder_minutes: 0 }] });
    expect(zonedParts(e.reminders[0].remind_at, zone)).toMatchObject({ day: Number(day.slice(8)), hour: 8, minute: 0 });
    // Unticking All Day moves it back to the event's own start.
    const timed = await service.updateEvent(client, ctx, e.calendar_event_id, { all_day: false });
    expect(new Date(timed.reminders[0].remind_at)).toEqual(new Date(e.start_at));

    const t = await task({ due_at: day });
    expect(zonedParts(t.reminders[0].remind_at, zone)).toMatchObject({ day: Number(day.slice(8)), hour: 16, minute: 0 });
  });

  it("every occurrence of a series rings once, and the template never does", async () => {
    let e = await event({ recurrence_rule: "FREQ=DAILY", reminders: [{ reminder_minutes: 1440, scope: "series" }] });
    // One line in the dialog, as it was chosen.
    expect(e.reminders).toMatchObject([{ ordinal: 1, reminder_minutes: 1440, scope: "series" }]);
    for (let n = 1; n <= 3; n += 1) {
      const own = await remindAts("calendar_event", e.calendar_event_id);
      expect(own).toEqual([
        { scope: "series", remind_at: null },
        { scope: "this", remind_at: before(e.start_at, 1440) },
      ]);
      expect(await rungAt(before(e.start_at, 1440), `calendar_event:${e.calendar_event_id}`)).toHaveLength(1);
      if (n === 3) break;
      // The next one appears when this one starts, which is a day before it.
      await service.spawnDue(client, { now: new Date(new Date(e.start_at).getTime() + 1000), limit: 10000 });
      const { rows } = await client.query(
        "SELECT calendar_event_id FROM calendar_event WHERE recurrence_series_id = $1 ORDER BY start_at DESC LIMIT 1",
        [e.recurrence_series_id],
      );
      expect(rows[0].calendar_event_id).not.toBe(e.calendar_event_id);
      e = await service.getEvent(client, ctx, rows[0].calendar_event_id);
    }
  });

  it("saving the dialog back unchanged does not multiply an every-occurrence reminder", async () => {
    const t = await task({ recurrence_rule: "FREQ=WEEKLY", reminders: [{ reminder_minutes: 60, scope: "series" }, { reminder_minutes: 15 }] });
    const again = await service.updateTask(client, ctx, t.task_id, {
      reminders: t.reminders.map((r) => ({ reminder_minutes: r.reminder_minutes, scope: r.scope })),
    });
    expect(again.reminders.map((r) => [r.ordinal, r.reminder_minutes, r.scope])).toEqual([[1, 60, "series"], [2, 15, "this"]]);
    expect(await remindAts("task", t.task_id)).toHaveLength(3);
  });

  it("an interview or a training rings an hour before, follows a move, and is silent once cancelled", async () => {
    const start = ahead(2 * DAY);
    const id = await linked.create(client, { key: "probe", title: "Interview", type: "interview", startAt: start, endAt: new Date(start.getTime() + HOUR), actorId: me });
    const ref = `calendar_event:${id}`;
    expect(await rungAt(before(start, 60), ref)).toHaveLength(1);
    const next = ahead(4 * DAY);
    await linked.change(client, id, { start_at: next.toISOString(), end_at: new Date(next.getTime() + HOUR).toISOString() });
    expect(await rungAt(before(start, 60), ref)).toHaveLength(0);
    expect(await rungAt(before(next, 60), ref)).toHaveLength(1);
    await linked.cancel(client, id);
    expect(await rungAt(before(next, 60), ref)).toHaveLength(0);
    await linked.restore(client, id);
    expect(await rungAt(before(next, 60), ref)).toHaveLength(1);
  });

  it("an interview booked before 15720 holds an instant: it moves too, and is put away if that has passed", async () => {
    const e = await event({ reminders: [{ remind_at: before(ahead(2 * DAY), 60).toISOString() }] });
    const id = e.calendar_event_id;
    const next = new Date(new Date(e.start_at).getTime() + DAY);
    await linked.change(client, id, { start_at: next.toISOString(), end_at: new Date(next.getTime() + HOUR).toISOString() });
    expect(await rungAt(before(next, 60), `calendar_event:${id}`)).toHaveLength(1);
    const soon = ahead(30 * MINUTE);
    await linked.change(client, id, { start_at: soon.toISOString(), end_at: new Date(soon.getTime() + HOUR).toISOString() });
    expect(await rungAt(soon, `calendar_event:${id}`)).toHaveLength(0);
  });

  it("the row the sweep reads carries the ring time, whichever writer made it", async () => {
    const start = ahead(2 * DAY);
    const row = await repo.insertEvent(client, { title: "Client visit", start_at: start, end_at: start, created_by: me });
    await service.writeReminders(client, {
      ownerType: "calendar_event", ownerId: row.calendar_event_id, input: { reminders: [{ reminder_minutes: 30 }] },
      anchor: row.start_at, timeZone: "UTC", actor: { user_id: me },
    });
    expect(await remindAts("calendar_event", row.calendar_event_id)).toEqual([{ scope: "this", remind_at: before(start, 30) }]);
  });
});
