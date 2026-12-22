"use strict";
/**
 * reconcileDate against a fake client — the PR1 proof that a Mon–Sat entity
 * does not write WEEKEND on Saturday, that leave still wins, and that
 * yesterday's punch does not hide today's.
 */

jest.mock("../../src/modules/hr/attendance/attendance.calendar", () => {
  const actual = jest.requireActual("../../src/modules/hr/attendance/attendance.calendar");
  return {
    ...actual,
    loadContext: jest.fn(),
  };
});

const calendar = require("../../src/modules/hr/attendance/attendance.calendar");
const { reconcileDate, rerunDate, setJustified, correctDay, assertNotOwnDay, forReader } = require("../../src/modules/hr/attendance/attendance.reconcile");

const SAT = "2026-08-01";
const EMP = "11111111-1111-1111-1111-111111111111";
const monSat = {
  inherited: false,
  timezone: "Africa/Douala",
  days: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens_at: "07:30", closes_at: "17:00" })),
  holidays: [],
};

function ctx() {
  return {
    policyStart: "08:00",
    policyGrace: 10,
    weekendDays: [0, 6],
    fallbackTimezone: "Africa/Douala",
    publicHolidays: [],
    calendarFor: () => monSat,
  };
}

function clientFor({ punches = [], leaves = [], suspended = [], roster = [{
  employee_id: EMP, full_name: "Ada", base_salary: 660000,
  expected_start_time: null, grace_minutes: null, work_days: null, entity_id: "e1",
}] } = {}) {
  const inserts = [];
  const closed = [];
  const dropped = [];
  return {
    inserts, closed, dropped,
    query: async (sql, params = []) => {
      const s = String(sql);
      if (/FROM setting/.test(s)) return { rows: [{ value: "Africa/Douala" }] };
      if (/FROM hr_rule/.test(s)) return { rows: [] };
      if (/FROM employee WHERE is_active/.test(s)) return { rows: roster };
      // When entity e1 started clocking in (I-06): long before these dates.
      if (/first_day/.test(s)) return { rows: [{ entity_id: "e1", first_day: "2026-01-05" }] };
      if (/FROM attendance_log/.test(s)) return { rows: punches };
      if (/FROM leave_request/.test(s)) return { rows: leaves };
      if (/FROM hr_sanction/.test(s)) return { rows: suspended.map((employee_id) => ({ employee_id })) };
      if (/UPDATE hr_query/.test(s)) { closed.push(params); return { rows: [] }; }
      if (/DELETE FROM attendance_day/.test(s)) { dropped.push(params); return { rows: [] }; }
      // HR corrections for the date (14960): none in these fixtures.
      if (/corrected_status IS NOT NULL/.test(s)) return { rows: [] };
      if (/FROM app_user/.test(s)) return { rows: [] };
      if (/INSERT INTO attendance_day/.test(s)) {
        const row = {
          attendance_day_id: "day-1",
          employee_id: params[0],
          work_date: params[1],
          status: params[2],
          expected_start_time: params[3],
          grace_minutes: params[4],
          first_clock_in_at: params[5],
          last_clock_out_at: params[6],
          minutes_late: params[7],
          daily_rate: params[8],
          deduction_pct: params[9],
          deduction_amount: params[10],
          justified: false,
          hr_query_id: null,
          hr_rule_id: params[11],
          leave_request_id: params[12],
          attendance_id: params[13],
        };
        inserts.push(row);
        return { rows: [row] };
      }
      if (/INSERT INTO immutable_ledger/.test(s)) return { rows: [] };
      throw new Error("unhandled sql in reconcile fixture: " + s.replace(/\s+/g, " ").slice(0, 160));
    },
  };
}

beforeEach(() => {
  calendar.loadContext.mockResolvedValue(ctx());
});

describe("reconcileDate (PR1 calendar)", () => {
  it("writes ABSENT on a Mon–Sat Saturday with no punch — never WEEKEND", async () => {
    const c = clientFor();
    const out = await reconcileDate(c, { date: SAT });
    expect(out.written).toBe(1);
    expect(c.inserts[0].status).toBe("ABSENT");
    expect(c.inserts[0].status).not.toBe("WEEKEND");
    expect(c.inserts[0].expected_start_time).toBe("07:30");
  });

  it("lets approved leave beat the calendar", async () => {
    const c = clientFor({
      leaves: [{ employee_id: EMP, leave_request_id: "lv1", is_paid: true }],
    });
    await reconcileDate(c, { date: SAT });
    expect(c.inserts[0].status).toBe("ON_LEAVE");
    expect(c.inserts[0].leave_request_id).toBe("lv1");
    expect(Number(c.inserts[0].deduction_amount)).toBe(0);
  });

  it("matches today's punch, not yesterday's earlier one", async () => {
    const c = clientFor({
      punches: [
        { employee_id: EMP, attendance_id: "yest", clock_in_at: "2026-07-31T07:00:00Z", clock_out_at: "2026-07-31T16:00:00Z" },
        { employee_id: EMP, attendance_id: "today", clock_in_at: "2026-08-01T06:20:00Z", clock_out_at: null },
      ],
    });
    await reconcileDate(c, { date: SAT });
    expect(c.inserts[0].attendance_id).toBe("today");
    expect(c.inserts[0].status).toBe("PRESENT");
  });
});

describe("a day still running has no absences (TIM-04)", () => {
  afterEach(() => jest.useRealTimers());
  const on = (iso) => jest.useFakeTimers({ now: new Date(iso), doNotFake: ["nextTick", "setImmediate"] });

  it("writes nobody Absent at 10:00 today, whoever asks, and takes back a row that said so", async () => {
    on("2026-08-01T09:00:00Z");
    const c = clientFor();
    const out = await reconcileDate(c, { date: SAT });
    expect(c.inserts).toEqual([]);
    expect(out).toMatchObject({ written: 0, still_open: 1 });
    expect(c.dropped).toEqual([[EMP, SAT]]);
  });

  it("still writes the person who has clocked in today", async () => {
    on("2026-08-01T09:00:00Z");
    const c = clientFor({ punches: [{ employee_id: EMP, attendance_id: "p", clock_in_at: "2026-08-01T06:20:00Z", clock_out_at: null }] });
    await reconcileDate(c, { date: SAT });
    expect(c.inserts[0].status).toBe("PRESENT");
  });

  it("refuses Run a Day Again for today and for a day to come, and says why", async () => {
    on("2026-08-01T09:00:00Z");
    await expect(rerunDate(clientFor(), { date: SAT })).rejects.toMatchObject({ code: "DAY_NOT_OVER", status: 422, details: { date: ["Today is not over yet. Praxis settles it tonight."] } });
    await expect(rerunDate(clientFor(), { date: "2026-08-03" })).rejects.toMatchObject({ code: "DAY_NOT_OVER" });
    await expect(rerunDate(clientFor(), { date: "2026-07-31" })).resolves.toMatchObject({ work_date: "2026-07-31" });
  });
});

describe("away, but not on leave", () => {
  it("records a mission as On Mission, not as leave (TIM-20)", async () => {
    const c = clientFor({ leaves: [{ employee_id: EMP, leave_request_id: "m1", kind: "mission", is_paid: true }] });
    await reconcileDate(c, { date: SAT });
    expect(c.inserts[0]).toMatchObject({ status: "ON_MISSION", leave_request_id: "m1", deduction_amount: 0 });
  });

  it("records a suspended day as Suspended, never Absent (TIM-16)", async () => {
    const c = clientFor({ suspended: [EMP] });
    await reconcileDate(c, { date: SAT });
    expect(c.inserts[0]).toMatchObject({ status: "SUSPENDED", deduction_amount: 0, hr_rule_id: null });
  });

  it("closes the questions the settled day no longer asks (TIM-19)", async () => {
    const c = clientFor({ leaves: [{ employee_id: EMP, leave_request_id: "lv1", kind: "leave", is_paid: true }] });
    await reconcileDate(c, { date: SAT });
    expect(c.closed).toHaveLength(1);
    expect(c.closed[0].slice(0, 3)).toEqual([EMP, SAT, null]);
    expect(c.closed[0][4]).toBe("Closed by Praxis: 01/08/2026 is recorded as On Leave, so there is nothing left to explain.");
    // An absence under no rule (charging was switched off since) keeps its question.
    const absent = clientFor();
    await reconcileDate(absent, { date: SAT });
    expect(absent.closed).toEqual([]);
  });
});

describe("nobody decides their own day (TIM-15)", () => {
  const actor = { user_id: "u1", employee_id: EMP };
  const day = { attendance_day_id: "d1", employee_id: EMP, work_date: SAT };
  const client = () => {
    const writes = [];
    return { writes, query: async (sql) => {
      const s = String(sql);
      if (/^\s*(UPDATE|INSERT)/.test(s)) writes.push(s);
      return { rows: /FROM attendance_day WHERE attendance_day_id/.test(s) ? [day] : [] };
    } };
  };

  it("refuses a waiver and a correction of one's own, and writes nothing", async () => {
    const c = client();
    await expect(setJustified(c, { id: "d1", justified: true, justification: "traffic", actor })).rejects.toMatchObject({ code: "SELF_APPROVAL", status: 403 });
    await expect(correctDay(c, { id: "d1", status: "PRESENT", reason: "x", actor })).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    expect(c.writes).toEqual([]);
  });

  it("lets the CEO, and logs it", async () => {
    const c = client();
    await expect(assertNotOwnDay(c, { employeeId: EMP, actor: { ...actor, is_ceo: true }, entityRef: "attendance_day:d1" })).resolves.toBeUndefined();
    expect(c.writes.some((s) => /immutable_ledger/.test(s))).toBe(true);
  });

  it("lets somebody else", async () => {
    await expect(assertNotOwnDay(client(), { employeeId: EMP, actor: { user_id: "hr", employee_id: "other" }, entityRef: "x" })).resolves.toBeUndefined();
  });
});

describe("why somebody was on leave (TIM-35)", () => {
  const rows = [{ employee_id: "a", status: "ON_LEAVE", leave_type_name: "Sick leave" }, { employee_id: "b", status: "ON_LEAVE", leave_type_name: "Maternity leave" }];
  it("is only for readers of the Leave module, and for one's own days", () => {
    expect(forReader(rows, { leaveTypes: false, own: "b" }).map((d) => d.leave_type_name)).toEqual([null, "Maternity leave"]);
    expect(forReader(rows, { leaveTypes: true, own: null })).toEqual(rows);
  });
});

describe("the company-wide charges switch (10 Dec 2026)", () => {
  const rule = {
    hr_rule_id: "rule-late", kind: "LATENESS", effect: "DEDUCT_PCT_DAY", auto_query: false,
    tiers: [{ after_minutes: 10, deduction_pct: 50 }],
  };
  /** 08:00 in Douala against a 07:30 start: thirty minutes late. */
  const late = [{ employee_id: EMP, attendance_id: "p1", clock_in_at: "2026-08-01T07:00:00Z", clock_out_at: null }];

  /** The same fixture, with the setting that decides charging and an active rule. */
  function withSwitch(enabled) {
    const c = clientFor({ punches: late });
    const inner = c.query;
    c.query = async (sql, params = []) => {
      const s = String(sql);
      if (/FROM setting/.test(s) && params[1] === "attendance_charges") {
        return { rows: enabled === null ? [] : [{ value: { enabled } }] };
      }
      if (/FROM hr_rule/.test(s)) return { rows: params[0] === "LATENESS" ? [rule] : [] };
      return inner(sql, params);
    };
    return c;
  }

  it("charges lateness when HR has switched charging on", async () => {
    const c = withSwitch(true);
    await reconcileDate(c, { date: SAT });
    expect(c.inserts[0].status).toBe("LATE");
    expect(Number(c.inserts[0].deduction_amount)).toBeGreaterThan(0);
    expect(c.inserts[0].hr_rule_id).toBe("rule-late");
  });

  it.each([["switched off", false], ["never set, which is how it ships", null]])(
    "still reads Late with the minutes but takes no money when %s",
    async (_name, enabled) => {
      const c = withSwitch(enabled);
      await reconcileDate(c, { date: SAT });
      expect(c.inserts[0].status).toBe("LATE");
      expect(c.inserts[0].minutes_late).toBeGreaterThan(0);
      expect(Number(c.inserts[0].deduction_amount)).toBe(0);
      expect(c.inserts[0].hr_rule_id).toBeNull();
    },
  );

  it("does not write a ledger line when a punch refreshes its own day (quiet)", async () => {
    const c = withSwitch(true);
    let ledger = 0;
    const inner = c.query;
    c.query = async (sql, params) => {
      const text = String(sql);
      if (/INSERT INTO immutable_ledger/.test(text)) ledger += 1;
      // The narrowed pass reads the named people, not the active roster.
      if (/FROM employee WHERE employee_id = ANY/.test(text)) return inner("FROM employee WHERE is_active", []);
      return inner(sql, params);
    };
    await reconcileDate(c, { date: SAT, employeeIds: [EMP], quiet: true });
    expect(ledger).toBe(0);
    // The control: the same pass, not quiet, does write its line.
    await reconcileDate(c, { date: SAT, employeeIds: [EMP] });
    expect(ledger).toBe(1);
  });
});
