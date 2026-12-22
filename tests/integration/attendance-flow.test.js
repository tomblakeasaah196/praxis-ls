"use strict";

/**
 * Attendance from the clock to the settled day, against a real schema (Empower
 * QA, 22 Dec 2026).
 *
 * What only a database can prove: reopening one person's shift touches nobody
 * else's day, a shift the system closed can be put right, a held clock-in counts
 * the moment it is approved, and the questions Praxis asks reach the person and
 * go away when the day turns out to be nothing to explain.
 *
 * Today is Tuesday 22 December 2026, 10:00 in Douala, unless a test says
 * otherwise. Everything runs in one transaction that is rolled back; self-skips
 * without DATABASE_URL, like this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const TODAY = "2026-12-22";
const YESTERDAY = "2026-12-21";
const week = JSON.stringify({
  days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day, i) => ({
    day, worked: i < 5, start: i < 5 ? "08:00" : null, end: i < 5 ? "17:00" : null,
  })),
});

d("Attendance, end to end", () => {
  let pool;
  let c;
  const attendance = require("../../src/modules/hr/attendance/attendance.service");
  const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");
  const reminders = require("../../src/modules/hr/attendance/attendance.reminders");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  let hr;
  let ada;
  let bola;
  let rule;

  const at = (iso) => jest.setSystemTime(new Date(iso));

  async function person(name, over = {}) {
    const e = await one(
      `INSERT INTO employee (full_name, hired_on, work_schedule, base_salary, status, is_active, expected_start_time, expected_end_time, created_at)
       VALUES ($1, $2, $3, 220000, 'ACTIVE', true, $4, $5, '2026-01-02') RETURNING employee_id`,
      [name, over.hired_on || "2020-01-01", over.work_schedule || week, over.start || "08:00", over.end || "17:00"],
    );
    const u = await one(
      `INSERT INTO app_user (email, full_name, password_hash, status, employee_id)
       VALUES ($1, $2, 'x', 'ACTIVE', $3) RETURNING user_id`,
      [`${name.toLowerCase().replace(/\s+/g, ".")}@attendance-flow.test`, name, e.employee_id],
    );
    return { employee_id: e.employee_id, user_id: u.user_id };
  }
  const punch = (who, inAt, outAt = null, extra = {}) => one(
    `INSERT INTO attendance_log (employee_id, clock_in_at, clock_out_at, auto_closed_at) VALUES ($1,$2,$3,$4) RETURNING *`,
    [who.employee_id, inAt, outAt, extra.auto_closed_at || null],
  );
  const day = (who, date) => one(
    "SELECT *, work_date::text AS day FROM attendance_day WHERE employee_id = $1 AND work_date = $2", [who.employee_id, date],
  );
  const queries = async (who) => (await c.query(
    "SELECT * FROM hr_query WHERE employee_id = $1 ORDER BY created_at", [who.employee_id],
  )).rows;
  const code = (p) => p.then(() => null, (e) => e.code);

  beforeAll(async () => {
    jest.useFakeTimers({
      now: new Date(`${TODAY}T09:00:00Z`),
      doNotFake: ["nextTick", "setImmediate", "clearImmediate", "setTimeout", "clearTimeout", "setInterval", "clearInterval", "queueMicrotask", "performance", "hrtime"],
    });
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    await c.query("SET LOCAL search_path = live, public");
    // Whoever the seed holds is not part of this story.
    await c.query("UPDATE employee SET is_active = false");
    hr = await person("Hana Hr");
    ada = await person("Ada Clock");
    bola = await person("Bola Clock");
    // The clock has been in use since January.
    await punch(hr, "2026-01-05T07:00:00Z", "2026-01-05T16:00:00Z");
    await c.query("UPDATE hr_rule SET is_active = false");
    rule = await one(
      `INSERT INTO hr_rule (code, name, kind, effect, tiers, auto_query, query_severity, query_due_days, is_active)
       VALUES ('FLOW_LATE', 'Lateness', 'LATENESS', 'DEDUCT_PCT_DAY', '[{"after_minutes":30,"deduction_pct":50}]', true, 'WARNING', 2, true)
       RETURNING *`,
    );
    await attendance.setCharges(c, { enabled: true, actor: hr });
  });
  beforeEach(() => at(`${TODAY}T09:00:00Z`));
  afterAll(async () => {
    jest.useRealTimers();
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("reopening one person's shift marks nobody else Absent, and the next check does not close it again", async () => {
    const row = await punch(ada, `${TODAY}T07:00:00Z`, `${TODAY}T08:30:00Z`);
    // What the old behaviour had already done to a colleague on the way in.
    await c.query("INSERT INTO attendance_day (employee_id, work_date, status) VALUES ($1, $2, 'ABSENT')", [bola.employee_id, TODAY]);

    expect(await code(attendance.reopen(c, { id: row.attendance_id, actor: ada }))).toBe("SELF_APPROVAL");
    const open = await attendance.reopen(c, { id: row.attendance_id, actor: hr });
    expect(open.clock_out_at).toBeNull();
    expect(await day(ada, TODAY)).toMatchObject({ status: "PRESENT", last_clock_out_at: null });
    expect(await day(hr, TODAY)).toBeUndefined();
    // Settling today for everybody is not something any caller can do.
    await reconcile.reconcileDate(c, { date: TODAY });
    expect(await day(bola, TODAY)).toBeUndefined();

    // 19:30: her day ended at 17:00 and nobody closed the shift, so Praxis does,
    // at the end of her day.
    at(`${TODAY}T18:30:00Z`);
    await reminders.sweep(c, { push: async () => 0 });
    const closed = await attendance.get(c, row.attendance_id);
    expect(closed.clock_out_at.toISOString()).toBe(`${TODAY}T16:00:00.000Z`);
    // HR sets it running again: she really is still there. The next minute's
    // check leaves it alone.
    await attendance.reopen(c, { id: row.attendance_id, actor: hr });
    at(`${TODAY}T18:31:00Z`);
    await reminders.sweep(c, { push: async () => 0 });
    expect((await attendance.get(c, row.attendance_id)).clock_out_at).toBeNull();
  });

  test("a wrong automatic clock-out of an earlier day takes the right time, and the day follows", async () => {
    const row = await punch(bola, `${YESTERDAY}T07:00:00Z`, `${YESTERDAY}T07:10:00Z`, { auto_closed_at: `${YESTERDAY}T18:00:00Z` });
    await reconcile.reconcileDate(c, { date: YESTERDAY, employeeIds: [bola.employee_id] });
    expect(await code(attendance.reopen(c, { id: row.attendance_id, actor: hr }))).toBe("CLOCK_OUT_TIME_NEEDED");
    const put = await attendance.reopen(c, { id: row.attendance_id, clock_out_at: `${YESTERDAY}T17:05:00+01:00`, actor: hr });
    expect(put.auto_closed_at).toBeNull();
    expect((await day(bola, YESTERDAY)).last_clock_out_at.toISOString()).toBe(`${YESTERDAY}T16:05:00.000Z`);
  });

  test("late at the clock: asked and told at once; the question goes when the morning turns out to be leave", async () => {
    const eva = await person("Eva Late");
    at(`${TODAY}T08:45:00Z`); // 09:45 against an 08:00 start
    await attendance.clockIn(c, { actor: eva });
    const [asked] = await queries(eva);
    expect(asked).toMatchObject({ source: "CLOCK_IN", status: "OPEN", minutes_late: 105, hr_rule_id: rule.hr_rule_id });
    const bell = await one("SELECT title, body FROM notification WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1", [eva.user_id]);
    expect(bell.title).toBe("You have a query to answer");

    const type = await one("SELECT leave_type_id FROM leave_type WHERE code = 'ANNUAL'");
    await c.query(
      `INSERT INTO leave_request (employee_id, leave_type_id, kind, starts_on, ends_on, half_day_start, days, status)
       VALUES ($1, $2, 'leave', $3, $3, true, 0.5, 'APPROVED')`,
      [eva.employee_id, type.leave_type_id, TODAY],
    );
    await reconcile.reconcileDate(c, { date: TODAY, employeeIds: [eva.employee_id] });
    expect(await day(eva, TODAY)).toMatchObject({ status: "ON_LEAVE", hr_rule_id: null });
    expect((await queries(eva))[0]).toMatchObject({
      status: "CLOSED", close_note: "Closed by Praxis: 22/12/2026 is recorded as On Leave, so there is nothing left to explain.",
    });
  });

  test("nobody on approved leave is asked why they came in late", async () => {
    const femi = await person("Femi Leave");
    const type = await one("SELECT leave_type_id FROM leave_type WHERE code = 'ANNUAL'");
    await c.query(
      "INSERT INTO leave_request (employee_id, leave_type_id, kind, starts_on, ends_on, days, status) VALUES ($1, $2, 'leave', $3, $3, 1, 'APPROVED')",
      [femi.employee_id, type.leave_type_id, TODAY],
    );
    at(`${TODAY}T10:00:00Z`);
    await attendance.clockIn(c, { actor: femi });
    expect(await queries(femi)).toEqual([]);
  });

  test("a blocked phone is held whatever the device rule, counts once approved, and can be let back in", async () => {
    const gus = await person("Gus Phone");
    const device = { fingerprint: "gus-phone-0001", label: "Gus phone" };
    at(`${TODAY}T07:00:00Z`);
    const reg = await attendance.registerDevice(c, { device, actor: gus });
    await attendance.setDeviceStatus(c, { id: reg.hr_device_id, patch: { status: "REVOKED" }, actor: hr });
    const row = await attendance.clockIn(c, { device, actor: gus });
    expect(row).toMatchObject({ review_status: "PENDING", review_reasons: ["device"], device_trusted: false });
    expect(await day(gus, TODAY)).toBeUndefined();

    expect(await code(attendance.reviewPunch(c, { id: row.attendance_id, decision: "APPROVED", actor: gus }))).toBe("SELF_APPROVAL");
    await attendance.reviewPunch(c, { id: row.attendance_id, decision: "APPROVED", actor: hr });
    // In the person's day at once, not after tonight's run (TIM-34).
    expect(await day(gus, TODAY)).toMatchObject({ status: "PRESENT" });

    const back = await attendance.setDeviceStatus(c, { id: reg.hr_device_id, patch: { status: "TRUSTED" }, actor: hr });
    expect(back.status).toBe("TRUSTED");
  });

  test("a night worker who arrives after midnight is late for the evening before, and can clock in that night", async () => {
    const nia = await person("Nia Night", { start: "22:00", end: "06:00" });
    at(`${YESTERDAY}T23:10:00Z`); // 00:10 on the 22nd
    const row = await attendance.clockIn(c, { actor: nia });
    expect(await day(nia, YESTERDAY)).toMatchObject({ status: "LATE", minutes_late: 130 });
    expect(await day(nia, TODAY)).toBeUndefined();
    at(`${TODAY}T05:00:00Z`);
    await attendance.clockOut(c, { actor: nia });
    at(`${TODAY}T20:55:00Z`); // 21:55 that night
    const next = await attendance.clockIn(c, { actor: nia });
    expect(next.attendance_id).not.toBe(row.attendance_id);
    expect(await day(nia, TODAY)).toMatchObject({ status: "PRESENT" });
  });

  test("the nightly run says who was away, suspended or absent, and the catch-up finds the person it missed", async () => {
    const kai = await person("Kai Mission");
    const lea = await person("Lea Suspended");
    const max = await person("Max Absent");
    const noa = await person("Noa Later", { hired_on: "2027-01-04" });
    // Suspended on the employee page, not in Discipline, and back at work today.
    const ida = await person("Ida Reactivated");
    await c.query("INSERT INTO employee_suspension (employee_id, starts_on, ends_on) VALUES ($1, '2026-12-14', $2)", [ida.employee_id, YESTERDAY]);
    await c.query("INSERT INTO leave_request (employee_id, kind, starts_on, ends_on, days, status) VALUES ($1, 'mission', $2, $2, 1, 'APPROVED')", [kai.employee_id, YESTERDAY]);
    await c.query(
      "INSERT INTO hr_sanction (employee_id, type, reason, effective_date, end_date, status) VALUES ($1, 'SUSPENSION', 'Test', '2026-12-18', '2026-12-23', 'ACTIVE')",
      [lea.employee_id],
    );
    // Everybody already settled but Max: the date has rows, he has none.
    await reconcile.reconcileDate(c, { date: YESTERDAY, employeeIds: [kai.employee_id, lea.employee_id, noa.employee_id] });
    expect(await day(kai, YESTERDAY)).toMatchObject({ status: "ON_MISSION" });
    expect(await day(lea, YESTERDAY)).toMatchObject({ status: "SUSPENDED" });
    expect(await day(noa, YESTERDAY)).toBeUndefined();

    const missing = await reconcile.missingDays(c, { timeZone: "Africa/Douala", days: 1 });
    const forYesterday = missing.find((m) => m.day === YESTERDAY);
    expect(forYesterday.employee_ids).toContain(max.employee_id);
    expect(forYesterday.employee_ids).not.toContain(kai.employee_id);
    expect(forYesterday.employee_ids).not.toContain(noa.employee_id);
    await reconcile.reconcileDate(c, { date: YESTERDAY, employeeIds: forYesterday.employee_ids });
    expect(await day(max, YESTERDAY)).toMatchObject({ status: "ABSENT" });
    expect(await day(ida, YESTERDAY)).toMatchObject({ status: "SUSPENDED" });

    const notIn = await attendance.absence(c, { date: TODAY });
    const names = notIn.absent.map((r) => r.full_name);
    expect(names).toContain("Max Absent");
    expect(names).not.toContain("Lea Suspended");
    expect(names).not.toContain("Noa Later");
  });
});
