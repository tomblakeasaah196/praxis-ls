"use strict";
/**
 * The attendance round of 4 Dec 2026 (owner: exact times, a real map, "how are
 * days reconciled"). Pins the three backend decisions it made:
 *
 *   · HR can change ONE person's settled day, and the change is what the day
 *     is: its status, its money, and the nightly run keeps it.
 *   · lateness on the log and on the clock-in query is measured against the
 *     person's own schedule, the same figure the reconciler charges on.
 *   · street-map tiles come through our own signed route, never with the
 *     provider key in the browser.
 */

const rules = require("../../src/modules/hr/attendance/attendance.rules");

/* ── The correction, in the pure rule ─────────────────────────────────────── */

describe("reconcileDay with HR's correction (14960)", () => {
  const absenceRule = { hr_rule_id: "abs", effect: "DEDUCT_PCT_DAY", effect_value: 100 };
  const latenessRule = { hr_rule_id: "late", effect: "DEDUCT_PCT_DAY", tiers: [{ after_minutes: 1, deduction_pct: 25 }] };
  const base = {
    expected_start_time: "08:00",
    grace_minutes: 10,
    timeZone: "Africa/Douala",
    daily_rate: 10000,
    latenessRule,
    absenceRule,
  };

  it("turns a no-punch absence into a present day with nothing charged", () => {
    const d = rules.reconcileDay({ ...base, corrected_status: "PRESENT" });
    expect(d).toMatchObject({ status: "PRESENT", deduction_amount: 0, hr_rule_id: null, minutes_late: 0 });
  });

  it("clears a lateness when HR says the day was worked as normal", () => {
    // 09:30 Douala is 08:30 UTC: eighty minutes late without the correction.
    const late = rules.reconcileDay({ ...base, clock_in_at: "2026-12-03T08:30:00Z" });
    expect(late.status).toBe("LATE");
    const fixed = rules.reconcileDay({ ...base, clock_in_at: "2026-12-03T08:30:00Z", corrected_status: "PRESENT" });
    expect(fixed).toMatchObject({ status: "PRESENT", deduction_amount: 0, minutes_late: 0 });
  });

  it("charges exactly the absence rule when HR marks a punched day ABSENT", () => {
    const d = rules.reconcileDay({ ...base, clock_in_at: "2026-12-03T07:00:00Z", corrected_status: "ABSENT" });
    expect(d).toMatchObject({ status: "ABSENT", deduction_pct: 100, deduction_amount: 10000, hr_rule_id: "abs" });
  });

  it("makes leave and a day off cost nothing", () => {
    expect(rules.reconcileDay({ ...base, corrected_status: "ON_LEAVE" })).toMatchObject({ status: "ON_LEAVE", deduction_amount: 0 });
    expect(rules.reconcileDay({ ...base, corrected_status: "OFF" })).toMatchObject({ status: "OFF", deduction_amount: 0 });
  });

  it("ignores a status HR may not set (LATE is a fact about a punch)", () => {
    const d = rules.reconcileDay({ ...base, corrected_status: "LATE" });
    expect(d.status).toBe("ABSENT");
  });
});

/* ── correctDay: the decision, written and kept ───────────────────────────── */

describe("reconcile.correctDay", () => {
  const reconcile = require("../../src/modules/hr/attendance/attendance.reconcile");

  function clientFor(day) {
    const calls = [];
    const row = { ...day };
    return {
      calls,
      row,
      query: async (sql, params = []) => {
        const s = String(sql).replace(/\s+/g, " ");
        calls.push({ s, params });
        if (/SELECT \* FROM attendance_day WHERE attendance_day_id/.test(s)) return { rows: [row] };
        if (/UPDATE attendance_day SET corrected_status/.test(s)) {
          row.corrected_status = params[1];
          return { rows: [] };
        }
        if (/UPDATE hr_query/.test(s)) return { rows: [] };
        if (/FROM app_user/.test(s)) return { rows: [] };
        if (/INSERT INTO immutable_ledger/.test(s)) return { rows: [] };
        // reconcileDate's own reads: an inactive roster keeps this test about
        // correctDay rather than the whole reconciler (covered elsewhere).
        if (/FROM setting/.test(s)) return { rows: [] };
        if (/FROM hr_rule/.test(s)) return { rows: [] };
        if (/FROM employee WHERE (is_active|employee_id = ANY)/.test(s)) return { rows: [] };
        if (/first_day/.test(s)) return { rows: [] };
        if (/FROM attendance_log/.test(s)) return { rows: [] };
        if (/FROM leave_request/.test(s)) return { rows: [] };
        if (/corrected_status IS NOT NULL/.test(s)) return { rows: [] };
        return { rows: [] };
      },
    };
  }

  it("records the status and reason, re-runs only that person's day, and closes the open query", async () => {
    const c = clientFor({
      attendance_day_id: "d1", employee_id: "e1", work_date: "2026-12-03",
      status: "ABSENT", hr_query_id: "q1", hr_rule_id: null, deduction_amount: 0,
    });
    const row = await reconcile.correctDay(c, { id: "d1", status: "PRESENT", reason: "Forgot to clock in", actor: {} });
    expect(row).toBeTruthy();
    const upd = c.calls.find((x) => /UPDATE attendance_day SET corrected_status/.test(x.s));
    expect(upd.params.slice(0, 3)).toEqual(["d1", "PRESENT", "Forgot to clock in"]);
    // Only that person, and read even if they have since left.
    const roster = c.calls.find((x) => /FROM employee WHERE employee_id = ANY\(\$1::uuid\[\]\)/.test(x.s));
    expect(roster.s).not.toMatch(/is_active/);
    expect(roster.params).toEqual([["e1"]]);
    expect(c.calls.some((x) => /UPDATE hr_query SET status = 'CLOSED'/.test(x.s))).toBe(true);
  });

  it("hands the day back with status null and closes nothing", async () => {
    const c = clientFor({
      attendance_day_id: "d1", employee_id: "e1", work_date: "2026-12-03",
      status: "PRESENT", corrected_status: "PRESENT", hr_query_id: "q1", hr_rule_id: null,
    });
    await reconcile.correctDay(c, { id: "d1", status: null, actor: {} });
    const upd = c.calls.find((x) => /UPDATE attendance_day SET corrected_status/.test(x.s));
    expect(upd.params[1]).toBeNull();
    expect(c.calls.some((x) => /UPDATE hr_query/.test(x.s))).toBe(false);
  });

  it("returns null for a day that does not exist", async () => {
    const c = { query: async () => ({ rows: [] }) };
    expect(await reconcile.correctDay(c, { id: "nope", status: "PRESENT", reason: "x" })).toBeNull();
  });
});

/* ── The validator ────────────────────────────────────────────────────────── */

describe("correctDay validator", () => {
  const { schemas } = require("../../src/modules/hr/attendance/attendance.validator");
  it("needs a reason to change a day, and none to undo the change", () => {
    expect(schemas.correctDay.safeParse({ status: "PRESENT" }).success).toBe(false);
    expect(schemas.correctDay.safeParse({ status: "PRESENT", reason: "seen at the yard" }).success).toBe(true);
    expect(schemas.correctDay.safeParse({ status: null }).success).toBe(true);
    expect(schemas.correctDay.safeParse({ status: "LATE", reason: "x" }).success).toBe(false);
  });
});

/* ── Lateness on the log follows the person's own schedule ───────────────── */

describe("attendance.service.list lateness", () => {
  const service = require("../../src/modules/hr/attendance/attendance.service");
  const repo = require("../../src/modules/hr/attendance/attendance.repo");
  const calendar = require("../../src/modules/hr/attendance/attendance.calendar");

  afterEach(() => jest.restoreAllMocks());

  it("does not call a 09:00 starter late at 08:30, and still flags the 08:00 starter", async () => {
    // 08:30 Douala = 07:30 UTC.
    jest.spyOn(repo, "listPage").mockResolvedValue({
      total: 2,
      rows: [
        { attendance_id: "a1", employee_id: "nine", clock_in_at: "2026-12-03T07:30:00Z" },
        { attendance_id: "a2", employee_id: "eight", clock_in_at: "2026-12-03T07:30:00Z" },
      ],
    });
    jest.spyOn(repo, "schedulesFor").mockResolvedValue([
      { employee_id: "nine", entity_id: null, expected_start_time: "09:00", grace_minutes: 10, work_days: null, work_schedule: null },
      { employee_id: "eight", entity_id: null, expected_start_time: null, grace_minutes: null, work_days: null, work_schedule: null },
    ]);
    jest.spyOn(calendar, "loadContext").mockResolvedValue({
      policyStart: "08:00",
      policyGrace: 10,
      weekendDays: [0, 6],
      fallbackTimezone: "Africa/Douala",
      publicHolidays: [],
      calendarFor: () => null,
    });
    const client = { query: async () => ({ rows: [] }) };
    const rows = await service.list(client, { date: "2026-12-03" });
    const nine = rows.find((r) => r.employee_id === "nine");
    const eight = rows.find((r) => r.employee_id === "eight");
    expect(nine).toMatchObject({ is_late: false, minutes_late: 0, expected_start: "09:00", timezone: "Africa/Douala" });
    // Grace decides WHETHER it is late; the minutes count from the start time.
    expect(eight).toMatchObject({ is_late: true, minutes_late: 30, expected_start: "08:00" });
  });
});

/* ── Map tiles: signed, cached, key never sent to the browser ─────────────── */

describe("map tiles", () => {
  const tiles = require("../../src/services/map-tiles.service");
  const geoapify = require("../../src/services/geoapify.service");
  const express = require("express");
  const request = require("supertest");
  const router = require("../../src/routes/map-tiles");

  const app = express();
  app.use("/api", router);

  afterEach(() => {
    jest.restoreAllMocks();
    router._cache.clear();
  });

  it("signs for the day and refuses a forged or expired signature", () => {
    const now = Date.UTC(2026, 11, 4, 10);
    const t = tiles.sign(now);
    expect(tiles.verify(t, now)).toBe(true);
    expect(tiles.verify(t.replace(/.$/, (ch) => (ch === "A" ? "B" : "A")), now)).toBe(false);
    expect(tiles.verify(t, now + 3 * 86400000)).toBe(false);
    // Bucketed: every tile URL is the same for the whole day, so browsers cache.
    expect(tiles.sign(now + 3600000)).toBe(t);
  });

  it("hands out a template on our own origin, with no provider key in it", () => {
    const url = tiles.template();
    expect(url).toMatch(/^\/api\/map-tiles\/\{z\}\/\{x\}\/\{y\}\{r\}\.png\?t=/);
    expect(url).not.toMatch(/apiKey/i);
  });

  it("serves a tile once fetched and answers the second request from memory", async () => {
    const fetch = jest.spyOn(geoapify, "fetchTile").mockResolvedValue({ body: Buffer.from("png"), contentType: "image/png" });
    const t = tiles.sign();
    const a = await request(app).get(`/api/map-tiles/15/17256/15990.png?t=${t}`);
    const b = await request(app).get(`/api/map-tiles/15/17256/15990.png?t=${t}`);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.headers["cache-control"]).toMatch(/max-age=86400/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith({ z: 15, x: 17256, y: 15990, retina: false });
  });

  it("asks for the sharp tile when the URL says @2x", async () => {
    const fetch = jest.spyOn(geoapify, "fetchTile").mockResolvedValue({ body: Buffer.from("png"), contentType: "image/png" });
    await request(app).get(`/api/map-tiles/3/4/3@2x.png?t=${tiles.sign()}`);
    expect(fetch).toHaveBeenCalledWith({ z: 3, x: 4, y: 3, retina: true });
  });

  it("refuses an unsigned request and an impossible tile without calling the provider", async () => {
    const fetch = jest.spyOn(geoapify, "fetchTile");
    expect((await request(app).get("/api/map-tiles/3/4/3.png")).status).toBe(403);
    expect((await request(app).get(`/api/map-tiles/3/9/3.png?t=${tiles.sign()}`)).status).toBe(400);
    expect((await request(app).get(`/api/map-tiles/25/1/1.png?t=${tiles.sign()}`)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("says 424, never a gateway status, when the provider has nothing, and caches nothing", async () => {
    jest.spyOn(geoapify, "fetchTile").mockResolvedValue(null);
    const r = await request(app).get(`/api/map-tiles/3/4/3.png?t=${tiles.sign()}`);
    // A 502 here was counted by the host as our own app not answering.
    expect(r.status).toBe(424);
    expect(router._cache.size).toBe(0);
  });
});
