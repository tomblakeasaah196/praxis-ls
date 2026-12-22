"use strict";
/**
 * I-06 (CEO demo, 3 Dec 2026): the yearly attendance view counted every day
 * BEFORE attendance tracking began, and non-working days, as absent.
 *
 * Three causes, each pinned here:
 *
 *   1. Nothing knew when tracking began. Analytics expected attendance on every
 *      working day since 1 January, and the nightly reconciler wrote ABSENT for
 *      every working day since the employee record existed, clock or no clock.
 *      A person's span now starts at the later of their hire date and the first
 *      punch in their entity, and ends at their termination date.
 *   2. The employee's own week (`work_schedule`, the grid the employee form
 *      edits and the contract prints) was ignored by the calendar resolver,
 *      which read only `work_days`, a column with no input anywhere. A Mon–Fri
 *      employee on a yard open six days was expected, and absent, on Saturday.
 *   3. Analytics counted every ABSENT row it was handed, including the ones the
 *      two bugs above had already written. An ABSENT row now counts only on a
 *      day that was owed; a row that still charges money keeps its money.
 */

jest.mock("../../src/modules/hr/attendance/attendance.calendar", () => {
  const actual = jest.requireActual("../../src/modules/hr/attendance/attendance.calendar");
  return { ...actual, loadContext: jest.fn() };
});

const calendar = require("../../src/modules/hr/attendance/attendance.calendar");
const { summarize } = require("../../src/modules/hr/attendance/attendance.analytics");
const { reconcileDate } = require("../../src/modules/hr/attendance/attendance.reconcile");
const service = require("../../src/modules/hr/attendance/attendance.service");

const ADA = "11111111-1111-1111-1111-111111111111";
const BOLA = "22222222-2222-2222-2222-222222222222";

/** A yard open Monday to Saturday: the shape that exposed cause 2. */
const monSat = {
  inherited: false,
  timezone: "Africa/Douala",
  days: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens_at: "07:30", closes_at: "17:00" })),
  holidays: [],
};
const ctx = () => ({
  policyStart: "08:00",
  policyGrace: 10,
  weekendDays: [0, 6],
  fallbackTimezone: "Africa/Douala",
  publicHolidays: [],
  calendarFor: () => monSat,
});

/** The grid the employee form saves: Monday to Friday, weekend off. */
const MON_FRI_WEEK = {
  days: ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"].map((day) => ({
    day, worked: !["SAT", "SUN"].includes(day), start: "08:00", end: "17:00", mode: "ON_SITE",
  })),
};

beforeEach(() => {
  calendar.loadContext.mockResolvedValue(ctx());
});

describe("the employee's own week decides their working days (cause 2)", () => {
  it("is not expected on Saturday when their week is Mon–Fri, even on a Mon–Sat yard", () => {
    const sat = calendar.forEmployee(ctx(), { entity_id: "e1", work_schedule: MON_FRI_WEEK }, "2026-11-07");
    expect(sat).toMatchObject({ isWorkingDay: false, source: "schedule" });
    const mon = calendar.forEmployee(ctx(), { entity_id: "e1", work_schedule: MON_FRI_WEEK }, "2026-11-09");
    expect(mon).toMatchObject({ isWorkingDay: true, source: "schedule" });
  });

  it("falls back to the entity calendar when no week was recorded", () => {
    const sat = calendar.forEmployee(ctx(), { entity_id: "e1", work_schedule: null }, "2026-11-07");
    expect(sat).toMatchObject({ isWorkingDay: true, source: "entity" });
  });

  it("still lets an explicit work_days override win", () => {
    const sat = calendar.forEmployee(ctx(), { entity_id: "e1", work_days: [2, 3, 4, 5, 6], work_schedule: MON_FRI_WEEK }, "2026-11-07");
    expect(sat).toMatchObject({ isWorkingDay: true, source: "employee" });
  });
});

describe("the tracked span (cause 1)", () => {
  const starts = { byEntity: new Map([["e1", "2026-11-02"]]), tenant: "2026-11-02" };

  it("starts when the entity started clocking in, not on 1 January", () => {
    const span = calendar.trackedSpan({ entity_id: "e1", hired_on: "2024-03-01" }, starts);
    expect(span).toEqual({ from: "2026-11-02", to: null });
    expect(calendar.isTracked(span, "2026-10-30")).toBe(false);
    expect(calendar.isTracked(span, "2026-11-02")).toBe(true);
  });

  it("starts at the hire date when they joined after tracking began", () => {
    const span = calendar.trackedSpan({ entity_id: "e1", hired_on: "2026-11-16" }, starts);
    expect(span.from).toBe("2026-11-16");
    expect(calendar.isTracked(span, "2026-11-13")).toBe(false);
  });

  it("ends on the termination date", () => {
    const span = calendar.trackedSpan({ entity_id: "e1", hired_on: "2024-03-01", terminated_on: "2026-11-20" }, starts);
    expect(calendar.isTracked(span, "2026-11-20")).toBe(true);
    expect(calendar.isTracked(span, "2026-11-23")).toBe(false);
  });

  it("holds no dates for an entity that has never clocked in", () => {
    const span = calendar.trackedSpan({ entity_id: "e2", hired_on: "2024-03-01" }, starts);
    expect(span).toBeNull();
    expect(calendar.isTracked(span, "2026-11-25")).toBe(false);
  });

  it("uses the tenant-wide start for somebody with no entity", () => {
    expect(calendar.trackedSpan({ entity_id: null }, starts)).toEqual({ from: "2026-11-02", to: null });
  });

  it("reads the first punch per entity, in the workplace zone", async () => {
    const seen = [];
    const client = {
      query: async (sql, params) => {
        seen.push({ sql: String(sql), params });
        return { rows: [{ entity_id: "e1", first_day: "2026-11-02" }, { entity_id: null, first_day: "2026-10-28" }] };
      },
    };
    const out = await calendar.trackingStarts(client, { timeZone: "Africa/Douala" });
    expect(out.byEntity.get("e1")).toBe("2026-11-02");
    expect(out.tenant).toBe("2026-10-28");
    expect(seen[0].params).toEqual(["Africa/Douala"]);
    expect(seen[0].sql).toMatch(/AT TIME ZONE \$1/);
  });
});

describe("analytics counts an absence only on a day that was owed (cause 3)", () => {
  // Mon 2 Nov – Sat 7 Nov 2026, Mon–Fri owed.
  const monFri = (_id, iso) => {
    const d = new Date(`${iso}T00:00:00Z`).getUTCDay();
    return { isWorkingDay: d >= 1 && d <= 5, isHoliday: false };
  };

  it("ignores ABSENT on a day off, but keeps a deduction still charged on it", () => {
    const out = summarize({
      from: "2026-11-02",
      to: "2026-11-07",
      employees: [{ employee_id: ADA, full_name: "Ada" }],
      expectedFor: monFri,
      days: [
        { employee_id: ADA, work_date: "2026-11-02", status: "ABSENT", deduction_amount: "0" },
        { employee_id: ADA, work_date: "2026-11-07", status: "ABSENT", deduction_amount: "5000", justified: false },
      ],
    });
    expect(out.kpis.absent_days).toBe(1);
    expect(out.kpis.expected_days).toBe(5);
    expect(out.kpis.deduction_total).toBe(5000);
    // The Saturday cell is a day off, not a red square.
    expect(out.heatmap.find((c) => c.date === "2026-11-07").absent).toBe(0);
  });
});

/* ── The year view, end to end through the service ─────────────────────── */

/**
 * A fake tenant: entity e1 started clocking in on Monday 2 November 2026. Ada
 * has been employed since 2024; Bola was hired on Monday 16 November. Both
 * work Mon–Fri on a yard open six days. The nightly run left ABSENT rows on
 * every day of the year, Saturdays included.
 */
function yearClient({ days }) {
  const roster = [
    { employee_id: ADA, full_name: "Ada Mbarga", department: "Operations", entity_id: "e1", work_schedule: MON_FRI_WEEK, hired_on: "2024-03-01", terminated_on: null },
    { employee_id: BOLA, full_name: "Bola Njie", department: "Operations", entity_id: "e1", work_schedule: MON_FRI_WEEK, hired_on: "2026-11-16", terminated_on: null },
  ];
  return {
    query: async (sql, params = []) => {
      const s = String(sql).replace(/\s+/g, " ");
      if (/FROM setting/.test(s)) return { rows: params[1] === "timezone" ? [{ value: "Africa/Douala" }] : [] };
      if (/first_day/.test(s)) return { rows: [{ entity_id: "e1", first_day: "2026-11-02" }] };
      if (/FROM employee e/.test(s)) return { rows: roster };
      if (/FROM attendance_day d/.test(s)) return { rows: days.filter((d) => d.work_date >= params[0] && d.work_date <= params[1]) };
      if (/FROM attendance_log al/.test(s)) return { rows: [] };
      throw new Error("unhandled sql in year fixture: " + s.slice(0, 160));
    },
  };
}

/** Every date from `from` to `to`, as the nightly run wrote them before the fix. */
function absentEveryDay(employeeId, from, to) {
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
    out.push({ employee_id: employeeId, work_date: new Date(t).toISOString().slice(0, 10), status: "ABSENT", deduction_amount: "0.00", justified: false });
  }
  return out;
}

describe("the year view (service.analytics)", () => {
  it("counts only tracked working days, from the later of hire date and tracking start", async () => {
    const days = [
      ...absentEveryDay(ADA, "2026-01-01", "2026-11-27"),
      ...absentEveryDay(BOLA, "2026-11-01", "2026-11-27"),
    ];
    const out = await service.analytics(yearClient({ days }), { from: "2026-01-01", to: "2026-11-27" });

    // Ada: Mon 2 Nov – Fri 27 Nov is 4 weeks of Mon–Fri = 20 owed days.
    // Bola: Mon 16 Nov – Fri 27 Nov = 10 owed days. Saturdays never count.
    const ada = out.byEmployee.find((e) => e.employee_id === ADA);
    const bola = out.byEmployee.find((e) => e.employee_id === BOLA);
    expect(ada.expected_days).toBe(20);
    expect(ada.absent_days).toBe(20);
    expect(bola.expected_days).toBe(10);
    expect(bola.absent_days).toBe(10);
    expect(out.kpis.expected_days).toBe(30);
    expect(out.kpis.absent_days).toBe(30);

    // The rows from before tracking, and the Saturday ones, carried nothing and
    // are gone from the day table rather than reading "Absent" under the KPIs.
    expect(out.days.every((d) => d.work_date >= "2026-11-02")).toBe(true);
    expect(out.days.some((d) => new Date(`${d.work_date}T00:00:00Z`).getUTCDay() === 6)).toBe(false);
    expect(out.days.filter((d) => d.employee_id === BOLA).every((d) => d.work_date >= "2026-11-16")).toBe(true);

    // The heatmap agrees: nothing expected, and nothing red, before 2 November.
    const before = out.heatmap.filter((c) => c.date < "2026-11-02");
    expect(before.every((c) => c.expected === 0 && c.absent === 0)).toBe(true);
  });

  it("keeps an old row that still charges money, so the table shows what payroll takes", async () => {
    const days = [{ employee_id: ADA, work_date: "2026-06-03", status: "ABSENT", deduction_amount: "22000.00", justified: false }];
    const out = await service.analytics(yearClient({ days }), { from: "2026-01-01", to: "2026-11-27" });
    expect(out.days).toHaveLength(1);
    expect(out.kpis.deduction_total).toBe(22000);
    // ...but it is not an absence: nothing was owed that day.
    expect(out.kpis.absent_days).toBe(0);
  });
});

/* ── The nightly run stops writing them ────────────────────────────────── */

function reconcileClient({ roster, firstDay = "2026-11-02" }) {
  const inserts = [];
  return {
    inserts,
    query: async (sql, params = []) => {
      const s = String(sql);
      if (/FROM setting/.test(s)) return { rows: [{ value: "Africa/Douala" }] };
      if (/FROM hr_rule/.test(s)) return { rows: [] };
      if (/FROM employee WHERE is_active/.test(s)) return { rows: roster };
      if (/first_day/.test(s)) return { rows: firstDay ? [{ entity_id: "e1", first_day: firstDay }] : [] };
      if (/FROM attendance_log/.test(s)) return { rows: [] };
      if (/FROM leave_request/.test(s)) return { rows: [] };
      if (/FROM hr_sanction/.test(s)) return { rows: [] };
      if (/UPDATE hr_query/.test(s)) return { rows: [] };
      // HR corrections for the date (14960): none in these fixtures.
      if (/corrected_status IS NOT NULL/.test(s)) return { rows: [] };
      if (/FROM app_user/.test(s)) return { rows: [] };
      if (/INSERT INTO attendance_day/.test(s)) {
        const row = { employee_id: params[0], work_date: params[1], status: params[2], deduction_amount: params[10], justified: false };
        inserts.push(row);
        return { rows: [row] };
      }
      if (/INSERT INTO immutable_ledger/.test(s)) return { rows: [] };
      throw new Error("unhandled sql in reconcile fixture: " + s.replace(/\s+/g, " ").slice(0, 160));
    },
  };
}

const person = (over = {}) => ({
  employee_id: ADA, full_name: "Ada", base_salary: 660000, expected_start_time: null,
  grace_minutes: null, work_days: null, work_schedule: null, hired_on: "2024-03-01",
  terminated_on: null, entity_id: "e1", ...over,
});

describe("reconcileDate (the nightly run)", () => {
  it("writes nothing for a day before the entity started clocking in", async () => {
    const c = reconcileClient({ roster: [person()] });
    const out = await reconcileDate(c, { date: "2026-10-28" });
    expect(c.inserts).toHaveLength(0);
    expect(out).toMatchObject({ written: 0, untracked: 1 });
  });

  it("writes nothing for somebody not hired yet", async () => {
    const c = reconcileClient({ roster: [person({ hired_on: "2026-12-07" })] });
    await reconcileDate(c, { date: "2026-11-25" });
    expect(c.inserts).toHaveLength(0);
  });

  it("writes nothing anywhere while nobody in the entity has ever clocked in", async () => {
    const c = reconcileClient({ roster: [person()], firstDay: null });
    await reconcileDate(c, { date: "2026-11-25" });
    expect(c.inserts).toHaveLength(0);
  });

  it("marks a Saturday off a Mon–Fri week as WEEKEND, not ABSENT", async () => {
    const c = reconcileClient({ roster: [person({ work_schedule: MON_FRI_WEEK })] });
    await reconcileDate(c, { date: "2026-11-07" });
    expect(c.inserts[0].status).toBe("WEEKEND");
  });

  it("still marks a tracked working day with no punch ABSENT", async () => {
    const c = reconcileClient({ roster: [person({ work_schedule: MON_FRI_WEEK })] });
    await reconcileDate(c, { date: "2026-11-25" });
    expect(c.inserts[0].status).toBe("ABSENT");
  });
});
