"use strict";
/**
 * Clock reminders and the automatic clock-out (TIM-01, TIM-02, TIM-03).
 *
 * The decisions are pure (`decide`, `closeMoment`, `endTimeFor`), so most of
 * this needs no database. The sweep is run against a stub connection that
 * answers each query by what it reads, which is enough to pin the four things
 * that matter in production: the right people hear at the right minute in their
 * own zone, nobody who should not is told, a snooze is honoured, and an open
 * shift is closed at the last activity and not at the job's own time.
 */

const reminders = require("../../src/modules/hr/attendance/attendance.reminders");
const calendar = require("../../src/modules/hr/attendance/attendance.calendar");
const rules = require("../../src/modules/hr/attendance/attendance.rules");

const { decide, closeMoment, endTimeFor, instantOf, addDays } = reminders;

/** 08:00 in Douala (UTC+1) is 07:00Z. */
const z = (s) => new Date(s);

const base = {
  timeZone: "Africa/Douala",
  today: "2026-12-10",
  expectedToday: true,
  start: "08:00",
  end: "17:00",
  punchedToday: false,
  open: null,
  reminderIn: null,
  reminderOut: null,
};

describe("clock-in reminder (TIM-01)", () => {
  it("is due at the start time in the employee's own zone, not before", () => {
    expect(decide({ ...base, now: z("2026-12-10T06:59:00Z") }).clockIn.window).toBe(false);
    const at = decide({ ...base, now: z("2026-12-10T07:00:00Z") });
    expect(at.clockIn).toMatchObject({ window: true, pushDue: true });
  });

  it("reads the same clock time in another zone as a different moment", () => {
    // 08:00 in Nairobi (UTC+3) is 05:00Z: at that moment Douala is still at 06:00.
    const nairobi = decide({ ...base, timeZone: "Africa/Nairobi", now: z("2026-12-10T05:00:00Z") });
    expect(nairobi.clockIn.pushDue).toBe(true);
    const douala = decide({ ...base, now: z("2026-12-10T05:00:00Z") });
    expect(douala.clockIn.window).toBe(false);
  });

  it("keeps the window open after the start but pushes only as a nudge for now", () => {
    expect(decide({ ...base, now: z("2026-12-10T07:20:00Z") }).clockIn).toMatchObject({ window: true, pushDue: true });
    // Three hours late (the worker was down): the window shows, the phone stays quiet.
    expect(decide({ ...base, now: z("2026-12-10T10:00:00Z") }).clockIn).toMatchObject({ window: true, pushDue: false });
    // Already pushed today.
    expect(decide({ ...base, reminderIn: { work_date: "2026-12-10" }, now: z("2026-12-10T07:05:00Z") }).clockIn.pushDue).toBe(false);
  });

  it.each([
    ["already clocked in today", { punchedToday: true }],
    ["on approved leave, a holiday or a day off", { expectedToday: false }],
  ])("says nothing when %s", (_name, patch) => {
    const out = decide({ ...base, ...patch, now: z("2026-12-10T07:05:00Z") });
    expect(out.clockIn).toMatchObject({ window: false, pushDue: false });
  });

  it("stops asking once the working day is over", () => {
    expect(decide({ ...base, now: z("2026-12-10T16:00:00Z") }).clockIn.window).toBe(false);
  });

  it("never asks somebody with an open shift to clock in", () => {
    const open = { attendance_id: "a1", clock_in_at: z("2026-12-10T07:03:00Z"), day: "2026-12-10", start: "08:00", end: "17:00" };
    expect(decide({ ...base, open, now: z("2026-12-10T07:30:00Z") }).clockIn.window).toBe(false);
  });
});

describe("clock-out reminder and Still Working (TIM-02)", () => {
  const open = { attendance_id: "a1", clock_in_at: z("2026-12-10T07:03:00Z"), day: "2026-12-10", start: "08:00", end: "17:00" };
  // 17:00 Douala = 16:00Z.

  it("is due at the end time and not before", () => {
    expect(decide({ ...base, open, now: z("2026-12-10T15:59:00Z") }).clockOut.window).toBe(false);
    expect(decide({ ...base, open, now: z("2026-12-10T16:00:00Z") }).clockOut).toMatchObject({ window: true, pushDue: true });
  });

  it("goes quiet for the length of a snooze and comes back after it, with a push", () => {
    const row = { snoozed_until: "2026-12-10T16:30:00Z", last_sent_at: "2026-12-10T16:00:00Z" };
    expect(decide({ ...base, open, reminderOut: row, now: z("2026-12-10T16:10:00Z") }).clockOut)
      .toMatchObject({ window: false, pushDue: false });
    expect(decide({ ...base, open, reminderOut: row, now: z("2026-12-10T16:31:00Z") }).clockOut)
      .toMatchObject({ window: true, pushDue: true, resendDue: true });
    // Once the resend has gone, it does not go again every minute.
    const sent = { ...row, last_sent_at: "2026-12-10T16:31:00Z" };
    expect(decide({ ...base, open, reminderOut: sent, now: z("2026-12-10T16:40:00Z") }).clockOut)
      .toMatchObject({ window: true, pushDue: false });
  });

  it("does not remind about an end that was already over when they clocked in", () => {
    const late = { ...open, clock_in_at: z("2026-12-10T17:30:00Z") };
    const out = decide({ ...base, open: late, now: z("2026-12-10T18:00:00Z") });
    expect(out.clockOut.window).toBe(false);
    // But the two-hour clean-up still counts from the clock-in.
    expect(out.clockOut.autoCloseAt.toISOString()).toBe("2026-12-10T19:30:00.000Z");
  });

  it("ends a night shift tomorrow, not before it began", () => {
    const night = { attendance_id: "n1", clock_in_at: z("2026-12-10T21:00:00Z"), day: "2026-12-10", start: "22:00", end: "06:00" };
    const out = decide({ ...base, open: night, now: z("2026-12-11T04:30:00Z") });
    expect(out.clockOut.endAt.toISOString()).toBe("2026-12-11T05:00:00.000Z");
    expect(out.clockOut.window).toBe(false);
    expect(decide({ ...base, open: night, now: z("2026-12-11T05:00:00Z") }).clockOut.window).toBe(true);
  });
});

describe("automatic clock-out (TIM-03)", () => {
  const open = { attendance_id: "a1", clock_in_at: z("2026-12-10T07:03:00Z"), day: "2026-12-10", start: "08:00", end: "17:00" };

  it("is due two hours after the end time (19:00 for a 17:00 finish)", () => {
    expect(decide({ ...base, open, now: z("2026-12-10T17:59:00Z") }).clockOut.autoCloseDue).toBe(false);
    const out = decide({ ...base, open, now: z("2026-12-10T18:00:00Z") });
    expect(out.clockOut.autoCloseDue).toBe(true);
    expect(out.clockOut.autoCloseAt.toISOString()).toBe("2026-12-10T18:00:00.000Z");
  });

  it("waits while somebody has said Still Working, and for half an hour after asking again (TIM-10)", () => {
    const row = { snoozed_until: "2026-12-10T19:00:00Z", last_sent_at: "2026-12-10T17:00:00Z" };
    const at = (t) => decide({ ...base, open, reminderOut: row, now: z(t) }).clockOut;
    expect(at("2026-12-10T18:30:00Z").autoCloseDue).toBe(false);
    // The hour is up: they are asked again, not closed in the same minute.
    expect(at("2026-12-10T19:01:00Z")).toMatchObject({ resendDue: true, autoCloseDue: false });
    expect(at("2026-12-10T19:29:00Z").autoCloseDue).toBe(false);
    expect(at("2026-12-10T19:30:00Z").autoCloseDue).toBe(true);
  });

  it("gives a shift a manager reopened two hours from then, not from an end that has passed (TIM-05)", () => {
    const again = { ...open, reopened_at: "2026-12-10T18:20:00Z" };
    expect(decide({ ...base, open: again, now: z("2026-12-10T18:21:00Z") }).clockOut.autoCloseDue).toBe(false);
    expect(decide({ ...base, open: again, now: z("2026-12-10T20:20:00Z") }).clockOut.autoCloseDue).toBe(true);
  });

  describe("the moment it closes at", () => {
    const clockInAt = z("2026-12-10T07:03:00Z");
    const endAt = z("2026-12-10T16:00:00Z");
    it("is the last activity when that is after the end of the day, never the job's own time", () => {
      const at = closeMoment({ clockInAt, lastActivity: z("2026-12-10T16:40:00Z"), endAt, now: z("2026-12-10T18:02:00Z") });
      expect(at.toISOString()).toBe("2026-12-10T16:40:00.000Z");
    });
    it("is never before the end of the day because they worked away from Praxis (TIM-11)", () => {
      const at = closeMoment({ clockInAt, lastActivity: z("2026-12-10T07:10:00Z"), endAt, now: z("2026-12-10T18:02:00Z") });
      expect(at.toISOString()).toBe("2026-12-10T16:00:00.000Z");
    });
    it("is the end time when nothing was seen after the clock-in", () => {
      const at = closeMoment({ clockInAt, lastActivity: z("2026-12-10T06:00:00Z"), endAt, now: z("2026-12-10T18:02:00Z") });
      expect(at.toISOString()).toBe("2026-12-10T16:00:00.000Z");
    });
    it("is never after now and never before the clock-in", () => {
      expect(closeMoment({ clockInAt, lastActivity: z("2026-12-10T23:00:00Z"), endAt, now: z("2026-12-10T18:02:00Z") }).toISOString())
        .toBe("2026-12-10T18:02:00.000Z");
      expect(closeMoment({ clockInAt, lastActivity: null, endAt: null, now: z("2026-12-10T18:02:00Z") }).toISOString())
        .toBe("2026-12-10T07:03:00.000Z");
    });
  });
});

describe("the last activity of somebody with two sign-ins (TIM-38)", () => {
  it("is the later time, not the later word", () => {
    const tue = new Date("2026-12-08T16:00:00Z"); // "Tue ..." sorts after "Thu ..."
    const thu = new Date("2026-12-10T16:20:00Z");
    expect(reminders.latest([tue, null, thu, undefined])).toEqual(thu);
    expect(reminders.latest([null])).toBeNull();
  });
});

describe("the employee's own times", () => {
  it("takes their end time from the record, then the weekly schedule, then the calendar, then 17:00", () => {
    expect(endTimeFor({ emp: { expected_end_time: "16:30" }, isoDate: "2026-12-10" })).toBe("16:30");
    const schedule = { days: [{ day: "THU", worked: true, start: "07:00", end: "15:00", mode: "ON_SITE" }] };
    expect(endTimeFor({ emp: { work_schedule: schedule }, isoDate: "2026-12-10" })).toBe("15:00");
    expect(endTimeFor({ emp: {}, isoDate: "2026-12-10", calendarDay: { closes_at: "18:00:00" } })).toBe("18:00");
    expect(endTimeFor({ emp: {}, isoDate: "2026-12-10" })).toBe("17:00");
  });

  it("does date arithmetic on calendar dates, with no zone drift", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(instantOf("2026-12-10", "08:00", "Africa/Douala").toISOString()).toBe("2026-12-10T07:00:00.000Z");
  });
});

/* ── the sweep, against a stub connection ───────────────────────────────── */

const NOW = z("2026-12-10T07:00:30Z");

function stubClient({ roster, punches = [], leave = [], suspended = [], rows = [], activity = [] }) {
  const log = { reminders: [...rows] };
  return {
    log,
    query: jest.fn(async (sql, params = []) => {
      const q = String(sql);
      if (/^\s*(SAVEPOINT|RELEASE|ROLLBACK)/.test(q)) return { rows: [] };
      if (/FROM employee e\s+JOIN app_user u/.test(q)) return { rows: roster };
      if (/FROM attendance_log\s+WHERE employee_id = ANY/.test(q)) return { rows: punches };
      if (/FROM leave_request/.test(q)) return { rows: leave.filter((l) => l.starts_on <= params[0] && l.ends_on >= params[0]) };
      if (/FROM hr_sanction/.test(q)) return { rows: suspended.map((employee_id) => ({ employee_id })) };
      if (/SELECT \* FROM attendance_reminder/.test(q)) return { rows: log.reminders };
      if (/FROM app_user u\s+WHERE u.user_id = ANY/.test(q)) return { rows: activity };
      if (/DO UPDATE SET snoozed_until/.test(q)) {
        log.snoozed = { employee_id: params[0], work_date: params[1], attendance_id: params[2], snoozed_until: params[3] };
        return { rows: [log.snoozed] };
      }
      if (/INSERT INTO attendance_reminder/.test(q)) {
        const key = `${params[0]}|${/'CLOCK_IN'/.test(q) ? "CLOCK_IN" : "CLOCK_OUT"}|${params[1]}`;
        if (log.reminders.some((r) => r._key === key)) return { rows: [] };
        log.reminders.push({ _key: key });
        return { rows: [{ attendance_reminder_id: key }] };
      }
      if (/UPDATE attendance_log SET clock_out_at/.test(q)) {
        const p = punches.find((x) => x.attendance_id === params[0] && !x.clock_out_at);
        if (!p) return { rows: [] };
        p.clock_out_at = params[1];
        p.auto_closed_at = new Date().toISOString();
        return { rows: [{ ...p }] };
      }
      return { rows: [] };
    }),
  };
}

const person = (patch = {}) => ({
  employee_id: "e1", entity_id: null, full_name: "Test Person", work_schedule: null, work_days: null,
  expected_start_time: null, expected_end_time: null, grace_minutes: null, hired_on: "2020-01-01",
  terminated_on: null, reports_to: null, user_ids: ["u1"], ...patch,
});

const ctx = (patch = {}) => ({
  policyStart: "08:00", policyGrace: 10, weekendDays: [0, 6], fallbackTimezone: "Africa/Douala",
  publicHolidays: [], calendarFor: () => null, ...patch,
});

describe("the sweep", () => {
  beforeEach(() => {
    jest.spyOn(calendar, "loadContext").mockResolvedValue(ctx());
  });
  afterEach(() => jest.restoreAllMocks());

  it("pushes the clock-in reminder once, to the person's logins, with a tap that opens the clock", async () => {
    const push = jest.fn(async () => 2);
    const client = stubClient({ roster: [person()] });
    const first = await reminders.sweep(client, { now: NOW, push });
    expect(first.clock_in).toBe(1);
    expect(push).toHaveBeenCalledWith(client, ["u1"], expect.objectContaining({ url: "/?clock=in", data: expect.objectContaining({ kind: "clock_in" }) }));
    // The same minute again, from a second worker: the claimed row keeps it quiet.
    const second = await reminders.sweep(client, { now: NOW, push });
    expect(second.clock_in).toBe(0);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("is silent for somebody on leave, on a holiday, on a day off or already clocked in", async () => {
    const push = jest.fn(async () => 1);
    // On approved leave.
    await reminders.sweep(stubClient({ roster: [person()], leave: [{ employee_id: "e1", starts_on: "2026-12-09", ends_on: "2026-12-12" }] }), { now: NOW, push });
    // On a mission: working, but not here.
    await reminders.sweep(stubClient({ roster: [person()], leave: [{ employee_id: "e1", kind: "mission", starts_on: "2026-12-10", ends_on: "2026-12-10" }] }), { now: NOW, push });
    // Suspended (TIM-16): told not to come.
    await reminders.sweep(stubClient({ roster: [person()], suspended: ["e1"] }), { now: NOW, push });
    // Already clocked in today.
    await reminders.sweep(stubClient({ roster: [person()], punches: [{ attendance_id: "a1", employee_id: "e1", clock_in_at: "2026-12-10T06:50:00Z", clock_out_at: "2026-12-10T06:55:00Z" }] }), { now: NOW, push });
    // A Saturday: 12 Dec 2026.
    await reminders.sweep(stubClient({ roster: [person()] }), { now: z("2026-12-12T07:00:30Z"), push });
    // A public holiday.
    calendar.loadContext.mockResolvedValue(ctx({ publicHolidays: [{ holiday_on: "2026-12-10", is_recurring: false }] }));
    await reminders.sweep(stubClient({ roster: [person()] }), { now: NOW, push });
    expect(push).not.toHaveBeenCalled();
  });

  it("uses each person's own start time, and 08:00 when none is set", async () => {
    const push = jest.fn(async () => 1);
    const client = stubClient({ roster: [person({ employee_id: "late", user_ids: ["u9"], expected_start_time: "09:30" }), person()] });
    await reminders.sweep(client, { now: NOW, push });
    expect(push.mock.calls.map((c) => c[1][0])).toEqual(["u1"]);
    push.mockClear();
    await reminders.sweep(client, { now: z("2026-12-10T08:30:10Z"), push });
    expect(push.mock.calls.map((c) => c[1][0])).toEqual(["u9"]);
  });

  it("closes an open shift at the last activity two hours after the end, and tags it", async () => {
    const push = jest.fn(async () => 1);
    const punches = [{ attendance_id: "a1", employee_id: "e1", clock_in_at: "2026-12-10T07:03:00Z", clock_out_at: null }];
    const client = stubClient({
      roster: [person()], punches,
      activity: [{ user_id: "u1", last_seen_at: "2026-12-10T16:41:00Z" }],
    });
    // 19:00 Douala is 18:00Z.
    const out = await reminders.sweep(client, { now: z("2026-12-10T18:00:20Z"), push });
    expect(out.auto_closed).toBe(1);
    expect(new Date(punches[0].clock_out_at).toISOString()).toBe("2026-12-10T16:41:00.000Z");
    expect(punches[0].auto_closed_at).toBeTruthy();
  });

  it("closes at the end of the day somebody who never touched Praxis again", async () => {
    const punches = [{ attendance_id: "a1", employee_id: "e1", clock_in_at: "2026-12-10T07:03:00Z", clock_out_at: null }];
    const client = stubClient({ roster: [person()], punches, activity: [{ user_id: "u1", last_seen_at: "2026-12-10T07:04:00Z" }] });
    await reminders.sweep(client, { now: z("2026-12-10T18:00:20Z"), push: jest.fn() });
    expect(new Date(punches[0].clock_out_at).toISOString()).toBe("2026-12-10T16:00:00.000Z");
  });

  it("does not close a shift whose owner clocked out in the same second", async () => {
    const punches = [{ attendance_id: "a1", employee_id: "e1", clock_in_at: "2026-12-10T07:03:00Z", clock_out_at: "2026-12-10T17:59:59Z" }];
    const client = stubClient({ roster: [person()], punches });
    const out = await reminders.sweep(client, { now: z("2026-12-10T18:00:20Z"), push: jest.fn() });
    expect(out.auto_closed).toBe(0);
  });

  it("lets the next morning's clock-in through once the shift is closed", () => {
    // The block was an OPEN row. Once it has a clock-out the open lookup is
    // empty, and the one-shift-a-day rule only looks at the same local date.
    const closed = "2026-12-10T16:41:00Z";
    const nextClockIn = "2026-12-11T07:00:00Z";
    expect(rules.localDate(z(closed), "Africa/Douala")).not.toBe(rules.localDate(z(nextClockIn), "Africa/Douala"));
  });
});

describe("Still Working", () => {
  beforeEach(() => {
    jest.spyOn(calendar, "loadContext").mockResolvedValue(ctx());
  });
  afterEach(() => jest.restoreAllMocks());

  const open = [{ attendance_id: "a1", employee_id: "e1", clock_in_at: "2026-12-10T07:03:00Z", clock_out_at: null }];

  it("sets the snooze to thirty minutes or an hour from now, on the open shift", async () => {
    const now = z("2026-12-10T16:05:00Z");
    const half = stubClient({ roster: [person()], punches: open });
    await reminders.snooze(half, { employeeId: "e1", minutes: 30, now });
    expect(half.log.snoozed).toMatchObject({ attendance_id: "a1", work_date: "2026-12-10", snoozed_until: "2026-12-10T16:35:00.000Z" });
    const hour = stubClient({ roster: [person()], punches: open });
    await reminders.snooze(hour, { employeeId: "e1", minutes: 60, now });
    expect(hour.log.snoozed.snoozed_until).toBe("2026-12-10T17:05:00.000Z");
  });

  it("does nothing for somebody who is not clocked in", async () => {
    const client = stubClient({ roster: [person()], punches: [] });
    expect(await reminders.snooze(client, { employeeId: "e1", minutes: 30, now: z("2026-12-10T16:05:00Z") })).toBeNull();
    expect(client.log.snoozed).toBeUndefined();
  });

  it("answers the window for the app from the same decision as the push", async () => {
    const dueOut = stubClient({ roster: [person()], punches: open });
    expect(await reminders.reminderFor(dueOut, "e1", { now: z("2026-12-10T16:01:00Z") }))
      .toMatchObject({ kind: "CLOCK_OUT", snooze_minutes: [30, 60] });
    const dueIn = stubClient({ roster: [person()] });
    expect(await reminders.reminderFor(dueIn, "e1", { now: z("2026-12-10T07:30:00Z") }))
      .toMatchObject({ kind: "CLOCK_IN", snooze_minutes: [] });
    // The workplace's zone travels with it, so the window prints the start on the workplace's clock.
    const zoned = await reminders.reminderFor(stubClient({ roster: [person()] }), "e1", { now: z("2026-12-10T07:30:00Z") });
    expect(typeof zoned.timezone).toBe("string");
    expect(zoned.timezone.length).toBeGreaterThan(0);
    const quiet = stubClient({ roster: [person()] });
    expect(await reminders.reminderFor(quiet, "e1", { now: z("2026-12-10T05:00:00Z") })).toBeNull();
  });

  it("refuses any length that is not on offer", async () => {
    const service = require("../../src/modules/hr/attendance/attendance.service");
    const repo = require("../../src/modules/hr/attendance/attendance.repo");
    jest.spyOn(repo, "employeeIdForUser").mockResolvedValue("e1");
    await expect(service.snoozeReminder({}, { minutes: 45, actor: { user_id: "u1" } })).rejects.toMatchObject({ code: "INVALID_SNOOZE", status: 422 });
  });
});
