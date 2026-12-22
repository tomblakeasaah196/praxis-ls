"use strict";
/**
 * The start HR records under an employee's Working Hours is the start
 * Attendance uses (owner, 4 Dec 2026, and Q17 of the Configure review).
 *
 * Until 22 Dec 2026 the week decided whether a day was worked and when it
 * ended, but the start still came from the company's opening hour. Somebody
 * recorded 09:00 to 18:00 in a company opening at 07:30 was reminded at 07:30
 * and read Late from 07:30 plus the grace.
 *
 * One company here opens at 07:30, Monday to Saturday. The grace is 10 minutes.
 */

const calendar = require("../../src/modules/hr/attendance/attendance.calendar");
const shift = require("../../src/modules/hr/attendance/attendance.shift");
const reminders = require("../../src/modules/hr/attendance/attendance.reminders");
const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");
const weekly = require("../../src/modules/hr/attendance/attendance.weekly");
const service = require("../../src/modules/hr/attendance/attendance.service");
const repo = require("../../src/modules/hr/attendance/attendance.repo");

const THU = "2026-12-10";
const SAT = "2026-12-12";

const company = {
  inherited: false,
  timezone: "Africa/Douala",
  days: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens_at: "07:30:00", closes_at: "17:00:00" })),
  holidays: [],
};
const ctx = () => ({
  policyStart: "08:00", policyGrace: 10, weekendDays: [0, 6], fallbackTimezone: "Africa/Douala",
  publicHolidays: [], calendarFor: () => company,
});
/** Monday to Friday on these hours. The grid holds hours for Saturday too: they are nobody's. */
const week = (start, end) => ({
  days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day) => ({
    day, worked: !["SAT", "SUN"].includes(day), start, end, mode: "ON_SITE",
  })),
});
const person = (patch = {}) => ({
  employee_id: "e1", entity_id: "c1", full_name: "Ada Mbarga", base_salary: 220000, work_schedule: null, work_days: null,
  expected_start_time: null, expected_end_time: null, grace_minutes: null, hired_on: "2020-01-01",
  terminated_on: null, reports_to: null, user_ids: ["u1"], ...patch,
});
/** A wall-clock time in Douala (UTC+1). */
const at = (iso) => new Date(`${iso}:00+01:00`);
const startOf = (emp, day = THU) => calendar.forEmployee(ctx(), person(emp), day).expectedStart;

describe("when an employee's day starts", () => {
  it("is their own start, later or earlier than the company's opening", () => {
    expect(startOf({ work_schedule: week("09:00", "18:00") })).toBe("09:00");
    expect(startOf({ work_schedule: week("06:00", "14:00") })).toBe("06:00");
  });

  it("is each weekday's own start, not one for the week", () => {
    const mixed = week("09:00", "18:00");
    mixed.days[4].start = "08:15";
    expect(startOf({ work_schedule: mixed }, THU)).toBe("09:00");
    expect(startOf({ work_schedule: mixed }, "2026-12-11")).toBe("08:15");
  });

  it("is the company's opening when HR recorded no week", () => {
    expect(startOf({ work_schedule: null })).toBe("07:30");
  });

  it("is not taken from a day the week does not work", () => {
    const sat = calendar.forEmployee(ctx(), person({ work_schedule: week("09:00", "18:00") }), SAT);
    expect(sat).toMatchObject({ isWorkingDay: false, expectedStart: "07:30", source: "schedule" });
  });

  it("gives way to an override on the record, and to a set of days that replaces the week", () => {
    expect(startOf({ work_schedule: week("09:00", "18:00"), expected_start_time: "10:00" })).toBe("10:00");
    expect(startOf({ work_schedule: week("09:00", "18:00"), work_days: [1, 2, 3, 4, 5] })).toBe("07:30");
  });
});

describe("the shift that start belongs to", () => {
  const night = person({ work_schedule: week("22:00", "06:00") });

  it("runs a night worker's week through midnight", () => {
    // It used to start at 07:30 and, 22 hours being no shift, end at 16:30.
    expect(shift.shiftOn(ctx(), night, THU)).toMatchObject({ start: "22:00", end: "06:00", night: true, owed: true });
    expect(shift.shiftDayOf(ctx(), night, at("2026-12-11T00:10"))).toBe(THU);
    expect(shift.shiftDayOf(ctx(), night, at("2026-12-11T21:50"))).toBe("2026-12-11");
  });

  it("keeps a long day HR entered, and still doubts one that ends before it starts", () => {
    expect(shift.shiftOn(ctx(), person({ work_schedule: week("06:00", "21:00") }), THU)).toMatchObject({ start: "06:00", end: "21:00", night: false });
    // 08:00 to 05:00 is 17:00 typed wrong, not a 21-hour shift.
    expect(shift.shiftOn(ctx(), person({ work_schedule: week("08:00", "05:00") }), THU)).toMatchObject({ start: "08:00", end: "17:00", night: false });
  });
});

/* ── Every reader gives the same answer ──────────────────────────────────── */

/** Answers the reads of the reminder, the log and the nightly run. */
function db({ emp, punches = [] }) {
  const days = [];
  return {
    days,
    query: async (sql, params = []) => {
      const q = String(sql);
      if (/first_day/.test(q)) return { rows: [{ entity_id: "c1", first_day: "2026-01-05" }] };
      if (/FROM employee(\s+e)?\s/.test(q)) return { rows: [emp] };
      if (/FROM attendance_log/.test(q)) return { rows: punches };
      if (/INSERT INTO attendance_day/.test(q)) {
        const row = { attendance_day_id: "d1", employee_id: params[0], work_date: params[1], status: params[2], expected_start_time: params[3], minutes_late: params[7], deduction_amount: 0 };
        days.push(row);
        return { rows: [row] };
      }
      return { rows: [] };
    },
  };
}

describe("the reminder, the log and the nightly run", () => {
  beforeEach(() => {
    jest.spyOn(calendar, "loadContext").mockResolvedValue(ctx());
  });
  afterEach(() => jest.restoreAllMocks());

  /** What each reader says about one person clocking in at one moment. */
  async function readers(emp, day, clockIn) {
    const punch = { attendance_id: "a1", employee_id: "e1", clock_in_at: at(clockIn).toISOString(), clock_out_at: null };
    jest.spyOn(repo, "listPage").mockResolvedValue({ total: 1, rows: [punch] });
    jest.spyOn(repo, "schedulesFor").mockResolvedValue([emp]);
    const [log] = await service.list(db({ emp }), { date: day });
    const nightly = db({ emp, punches: [punch] });
    await reconcile.reconcileDate(nightly, { date: day });
    // The reminder is asked with nobody clocked in, two minutes after the start.
    const due = shift.shiftOn(ctx(), emp, day).start;
    const window = await reminders.reminderFor(db({ emp }), "e1", { now: at(`${day}T${due.slice(0, 3)}${String(Number(due.slice(3)) + 2).padStart(2, "0")}`) });
    return { log, day: nightly.days[0], window };
  }

  it.each([
    ["later than the company", week("09:00", "18:00"), "09:00", `${THU}T09:05`, 0],
    ["later than the company, and late", week("09:00", "18:00"), "09:00", `${THU}T09:25`, 25],
    ["earlier than the company", week("06:00", "14:00"), "06:00", `${THU}T07:20`, 80],
    ["at night", week("22:00", "06:00"), "22:00", "2026-12-11T00:10", 130],
    ["not recorded, so the company's", null, "07:30", `${THU}T07:58`, 28],
  ])("agree for somebody whose start is %s", async (_name, schedule, start, clockIn, minutes) => {
    const { log, day, window } = await readers(person({ work_schedule: schedule }), THU, clockIn);
    expect(window).toMatchObject({ kind: "CLOCK_IN", due_at: at(`${THU}T${start}`).toISOString() });
    expect(log).toMatchObject({ expected_start: start, minutes_late: minutes, is_late: minutes > 0, work_date: THU });
    expect(day).toMatchObject({ work_date: THU, expected_start_time: start, minutes_late: minutes, status: minutes > 0 ? "LATE" : "PRESENT" });
  });

  it("stay quiet at the company's opening when the person starts later", async () => {
    const emp = person({ work_schedule: week("09:00", "18:00") });
    expect(await reminders.reminderFor(db({ emp }), "e1", { now: at(`${THU}T07:31`) })).toBeNull();
    expect(await reminders.reminderFor(db({ emp }), "e1", { now: at(`${THU}T09:01`) })).toMatchObject({ kind: "CLOCK_IN" });
  });

  it("ask nobody, and call nobody late, on a day their week does not work", async () => {
    const emp = person({ work_schedule: week("09:00", "18:00") });
    expect(await reminders.reminderFor(db({ emp }), "e1", { now: at(`${SAT}T09:30`) })).toBeNull();
    jest.spyOn(repo, "listPage").mockResolvedValue({ total: 1, rows: [{ attendance_id: "a1", employee_id: "e1", clock_in_at: at(`${SAT}T11:00`).toISOString() }] });
    jest.spyOn(repo, "schedulesFor").mockResolvedValue([emp]);
    const [log] = await service.list(db({ emp }), { date: SAT });
    expect(log).toMatchObject({ is_late: false, minutes_late: 0 });
  });
});

describe("the weekly query", () => {
  it("quotes the start each day was settled against, or the person's own", () => {
    const emp = person({ work_schedule: week("09:00", "18:00") });
    const row = (work_date, due) => ({ ...emp, work_date, due, minutes_late: 30, justified: false });
    const [ada] = weekly.groupForWeek(
      // The first day was settled before this change, and past days are not run again.
      [row("2026-12-08", "07:30:00"), row("2026-12-09", "09:00:00"), row(THU, null)],
      (r) => calendar.forEmployee(ctx(), r, r.work_date),
    );
    expect(ada.lateDays.map((d) => d.due)).toEqual(["07:30", "09:00", "09:00"]);
  });
});
