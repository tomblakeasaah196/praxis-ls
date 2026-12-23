"use strict";
/**
 * One clock (owner's decision, 15 Dec 2026): attendance is the same in Live and
 * Test, Test is read-only, and the screens show a day in progress as it is.
 *
 * The defect these pin: the clock wrote LIVE while every attendance screen read
 * the header's environment, so in Test the top bar showed a shift running while
 * Today said "No clock-ins", Not In Yet listed the person clocked in, and
 * History and the Map were empty.
 */
const { oneClock, isClockWrite } = require("../../src/modules/hr/attendance/attendance.env");
const service = require("../../src/modules/hr/attendance/attendance.service");
const { summarize, runningHours } = require("../../src/modules/hr/attendance/attendance.analytics");

function fakeReq({ env = "sandbox", method = "GET", path = "/" } = {}) {
  const calls = [];
  return {
    env,
    method,
    path,
    calls,
    tenantDb: () => {
      throw new Error("the header's environment must not be used");
    },
    tenantDbIn: (want, fn) => {
      calls.push(want);
      return fn("client");
    },
  };
}

function run(req) {
  let passed;
  oneClock(req, {}, (err) => {
    passed = err || null;
  });
  return passed;
}

describe("oneClock: every attendance route reads LIVE", () => {
  it("pins req.tenantDb to LIVE in Test", () => {
    const req = fakeReq({ env: "sandbox", method: "GET", path: "/" });
    expect(run(req)).toBeNull();
    expect(req.tenantDb((c) => c)).toBe("client");
    expect(req.calls).toEqual(["live"]);
  });

  it("pins it in Live as well", () => {
    const req = fakeReq({ env: "live", method: "POST", path: "/reconcile" });
    expect(run(req)).toBeNull();
    req.tenantDb(() => null);
    expect(req.calls).toEqual(["live"]);
  });
});

describe("oneClock: Test is read-only for attendance", () => {
  it.each([
    ["POST", "/reconcile"],
    ["PUT", "/charges"],
    ["POST", "/3f1c9a52-0000-4000-8000-000000000001/reopen"],
    ["POST", "/3f1c9a52-0000-4000-8000-000000000001/review"],
    ["POST", "/days/abc/justify"],
    ["POST", "/days/abc/correct"],
    ["POST", "/work-sites"],
    ["PATCH", "/work-sites/abc"],
    ["PATCH", "/devices/abc"],
    ["POST", "/weekly-summaries"],
    ["DELETE", "/abc"],
  ])("refuses %s %s in Test with ATTENDANCE_LIVE_ONLY", (method, path) => {
    const err = run(fakeReq({ env: "sandbox", method, path }));
    expect(err).toBeTruthy();
    expect(err.code).toBe("ATTENDANCE_LIVE_ONLY");
    expect(err.statusCode || err.status).toBe(409);
  });

  it.each([
    ["POST", "/clock-in"],
    ["POST", "/clock-out"],
    ["POST", "/fix"],
    ["POST", "/undo-clock-out"],
    ["POST", "/reminder/snooze"],
    ["PATCH", "/devices/abc/name"],
  ])("lets the person's own clock write in Test: %s %s", (method, path) => {
    expect(run(fakeReq({ env: "sandbox", method, path }))).toBeNull();
  });

  it("lets every read through in Test", () => {
    for (const path of ["/", "/absence", "/days", "/analytics", "/map", "/export", "/days/mine"]) {
      expect(run(fakeReq({ env: "sandbox", method: "GET", path }))).toBeNull();
    }
  });

  it("does not mistake a manager route for the clock", () => {
    expect(isClockWrite("/devices/abc")).toBe(false);
    expect(isClockWrite("/abc/clock-out")).toBe(false);
    expect(isClockWrite("/clock-in")).toBe(true);
  });
});

describe("absence: today is never settled", () => {
  function client({ dayRows = true } = {}) {
    const sqls = [];
    return {
      sqls,
      query: async (sql) => {
        const s = String(sql);
        sqls.push(s);
        if (/FROM setting/.test(s)) return { rows: [{ value: "Africa/Douala" }] };
        if (/FROM attendance_day d/.test(s)) return { rows: [] };
        if (/FROM attendance_day WHERE work_date/.test(s)) return { rows: dayRows ? [{ "?column?": 1 }] : [] };
        if (/FROM employee WHERE is_active/.test(s)) {
          return { rows: [{ employee_id: "e1", full_name: "Not Yet In", department: "Ops", entity_id: null, hired_on: "2025-01-01" }] };
        }
        if (/first_day/.test(s)) return { rows: [{ entity_id: null, first_day: "2026-11-02" }] };
        if (/public_holiday|working_calendar|corporate_entity/.test(s)) return { rows: [] };
        if (/FROM attendance_log|FROM leave_request|FROM hr_sanction/.test(s)) return { rows: [] };
        throw new Error("unhandled: " + s.slice(0, 80));
      },
    };
  }

  it("lists who is not in yet on today, even after a clock-in wrote today's first day row", async () => {
    const c = client({ dayRows: true });
    const out = await service.absence(c, { date: "2026-12-15", now: new Date("2026-12-15T09:00:00Z") });
    expect(out.reconciled).toBe(false);
    expect(out.absent.map((r) => r.full_name)).toEqual(["Not Yet In"]);
    // It never asked whether a day row exists: today is provisional regardless.
    expect(c.sqls.some((s) => /FROM attendance_day WHERE work_date/.test(s))).toBe(false);
  });

  it("defaults to the workplace's today, not the UTC date", async () => {
    // 23:30 UTC on the 14th is 00:30 on the 15th in Douala (UTC+1).
    const out = await service.absence(client(), { now: new Date("2026-12-14T23:30:00Z") });
    expect(out.date).toBe("2026-12-15");
    expect(out.reconciled).toBe(false);
  });

  it("reads a past day with rows as settled", async () => {
    const out = await service.absence(client({ dayRows: true }), {
      date: "2026-12-14",
      now: new Date("2026-12-15T09:00:00Z"),
    });
    expect(out.reconciled).toBe(true);
  });
});

describe("analytics: a running shift counts up to now", () => {
  const ADA = "00000000-0000-4000-8000-00000000000a";
  const roster = [{ employee_id: ADA, full_name: "Ada", department: "Ops" }];
  const now = new Date("2026-12-15T11:00:00Z");

  it("counts an open day row's hours up to now", () => {
    const out = summarize({
      from: "2026-12-15",
      to: "2026-12-15",
      employees: roster,
      now,
      days: [{ employee_id: ADA, work_date: "2026-12-15", status: "PRESENT", first_clock_in_at: "2026-12-15T08:00:00Z", last_clock_out_at: null }],
    });
    expect(out.kpis.hours_worked).toBe(3);
    expect(out.heatmap[0].hours_worked).toBe(3);
  });

  it("counts an open punch with no day row up to now", () => {
    const out = summarize({
      from: "2026-12-15",
      to: "2026-12-15",
      employees: roster,
      now,
      punches: [{ employee_id: ADA, work_date: "2026-12-15", clock_in_at: "2026-12-15T09:30:00Z", clock_out_at: null }],
    });
    expect(out.kpis.hours_worked).toBe(1.5);
  });

  it("counts nothing for a forgotten clock-out older than a shift", () => {
    expect(runningHours("2026-12-10T08:00:00Z", now)).toBe(0);
  });

  it("counts nothing when no `now` is given, as before", () => {
    expect(runningHours("2026-12-15T08:00:00Z", null)).toBe(0);
  });
});

describe("analytics: expected days stop at today", () => {
  const A = "00000000-0000-4000-8000-0000000000a1";
  const B = "00000000-0000-4000-8000-0000000000b2";
  const roster = [
    { employee_id: A, full_name: "In Today", department: "Ops" },
    { employee_id: B, full_name: "Not In Yet", department: "Ops" },
  ];
  const everyDay = () => ({ isWorkingDay: true, isHoliday: false });

  it("owes today only for people already in, and nothing after today", () => {
    const out = summarize({
      from: "2026-12-14",
      to: "2026-12-16",
      employees: roster,
      expectedFor: everyDay,
      today: "2026-12-15",
      days: [
        { employee_id: A, work_date: "2026-12-14", status: "PRESENT" },
        { employee_id: B, work_date: "2026-12-14", status: "ABSENT" },
        { employee_id: A, work_date: "2026-12-15", status: "PRESENT", first_clock_in_at: "2026-12-15T07:00:00Z" },
      ],
    });
    // Monday for both (2) + today for A only (1). Wednesday is owed by nobody.
    expect(out.kpis.expected_days).toBe(3);
    expect(out.kpis.attended_days).toBe(2);
    expect(out.kpis.absent_days).toBe(1);
    expect(out.kpis.attendance_pct).toBe(66.7);
  });

  it("counts every working date when no `today` is given, as before", () => {
    const out = summarize({ from: "2026-12-14", to: "2026-12-16", employees: roster, expectedFor: everyDay });
    expect(out.kpis.expected_days).toBe(6);
  });
});
