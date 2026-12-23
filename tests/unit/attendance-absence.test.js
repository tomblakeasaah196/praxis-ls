"use strict";
/**
 * "Not In Yet" names the people the day expects, and nobody else (TIM-22).
 *
 * It used to be every active employee without a clock-in: the whole company on
 * a Saturday or a public holiday, a part-timer on a day off, somebody starting
 * next month and somebody suspended.
 */

const calendar = require("../../src/modules/hr/attendance/attendance.calendar");
const service = require("../../src/modules/hr/attendance/attendance.service");

const TUE = "2026-12-22";
const SAT = "2026-12-19";

const person = (id, patch = {}) => ({
  employee_id: id, full_name: `Person ${id}`, department: "Ops", entity_id: "e1", work_schedule: null, work_days: null,
  expected_start_time: null, expected_end_time: null, grace_minutes: null, hired_on: "2024-01-01", terminated_on: null, ...patch,
});

function clientFor({ roster, punches = [], leaves = [], suspended = [] }) {
  const sqls = [];
  return {
    sqls,
    query: async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, " ");
      sqls.push(s);
      if (/FROM setting/.test(s)) return { rows: [{ value: "Africa/Douala" }] };
      if (/first_day/.test(s)) return { rows: [{ entity_id: "e1", first_day: "2026-01-05" }] };
      if (/FROM employee WHERE is_active/.test(s)) return { rows: roster };
      if (/FROM attendance_log/.test(s)) return { rows: punches };
      if (/FROM leave_request/.test(s)) return { rows: leaves };
      if (/FROM hr_sanction/.test(s)) return { rows: suspended.map((employee_id) => ({ employee_id })) };
      if (/FROM attendance_day/.test(s)) return { rows: [] };
      throw new Error("unhandled: " + s.slice(0, 120) + JSON.stringify(params));
    },
  };
}

beforeEach(() => {
  jest.spyOn(calendar, "loadContext").mockResolvedValue({
    policyStart: "08:00", policyGrace: 10, weekendDays: [0, 6], fallbackTimezone: "Africa/Douala",
    publicHolidays: [{ holiday_on: "2026-12-25", is_recurring: true }], calendarFor: () => null,
  });
});
afterEach(() => jest.restoreAllMocks());

const names = (out) => out.absent.map((r) => r.employee_id);
const at = new Date("2026-12-22T09:00:00Z");

describe("Not In Yet", () => {
  it("lists who the day expects and leaves out whoever is in", async () => {
    const c = clientFor({ roster: [person("a"), person("b")], punches: [{ employee_id: "a", clock_in_at: "2026-12-22T07:02:00Z" }] });
    const out = await service.absence(c, { date: TUE, now: at });
    expect(out).toMatchObject({ reconciled: false, count: 1, expected: 2 });
    expect(names(out)).toEqual(["b"]);
  });

  it("lists nobody on a Saturday or a public holiday", async () => {
    const sat = await service.absence(clientFor({ roster: [person("a")] }), { date: SAT, now: new Date("2026-12-19T09:00:00Z") });
    expect(sat).toMatchObject({ count: 0, expected: 0 });
    const xmas = await service.absence(clientFor({ roster: [person("a")] }), { date: "2026-12-25", now: new Date("2026-12-25T09:00:00Z") });
    expect(xmas).toMatchObject({ count: 0, expected: 0 });
  });

  it("leaves out a part-timer's day off, somebody not started yet, a leaver, and whoever is away or suspended", async () => {
    const c = clientFor({
      roster: [
        person("parttime", { work_days: [1, 3] }), person("future", { hired_on: "2027-01-04" }), person("left", { terminated_on: "2026-12-18" }),
        person("leave"), person("mission"), person("suspended"), person("here"),
      ],
      leaves: [{ employee_id: "leave", kind: "leave" }, { employee_id: "mission", kind: "mission" }],
      suspended: ["suspended"],
    });
    expect(names(await service.absence(c, { date: TUE, now: at }))).toEqual(["here"]);
  });

  it("files a night worker who arrived after midnight under the evening they were due", async () => {
    const night = person("night", { expected_start_time: "22:00", expected_end_time: "06:00" });
    const punches = [{ employee_id: "night", clock_in_at: "2026-12-22T23:10:00Z" }]; // 00:10 on the 23rd
    const out = await service.absence(clientFor({ roster: [night], punches }), { date: TUE, now: new Date("2026-12-22T23:30:00Z") });
    expect(out.date).toBe(TUE);
    expect(names(out)).toEqual([]);
  });

  it("never reads a clock-in's date in UTC", async () => {
    const c = clientFor({ roster: [person("a")] });
    await service.absence(c, { date: TUE, now: at });
    expect(c.sqls.some((s) => /clock_in_at::date/.test(s))).toBe(false);
  });
});
