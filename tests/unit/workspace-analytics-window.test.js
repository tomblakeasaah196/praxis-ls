"use strict";
/**
 * "Last 7 Days" is seven days (audit item 49).
 *
 * The screen asked for `from` seven days back and `to` tomorrow, which is
 * eight tenant days under a label promising seven. The client now sends six
 * back to tomorrow (`to` is exclusive); these tests pin the server's half of
 * that contract: the window it resolves from those two bare days, and the day
 * series the charts are drawn on, are exactly N days for every preset.
 */

const service = require("../../src/modules/dashboard/workspace/tasks.service");
const repo = require("../../src/modules/dashboard/workspace/tasks.repo");

const ZONE = "Africa/Douala";
const DAY = 86400000;

/** No settings row, so the tenant clock is its default, Douala (UTC+1). */
function client() {
  const calls = [];
  return {
    calls,
    query: async (sql, params = []) => {
      calls.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };
}

/** `YYYY-MM-DD` plus `n` days, on the calendar (no clock involved). */
function addDays(day, n) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The tenant day an instant falls on, as the SQL's `AT TIME ZONE` reads it. */
function tenantDay(instant, timeZone = ZONE) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(instant));
}

/**
 * The days `WINDOW_DAYS_SELECT` generates for a window, computed the way the SQL
 * bounds it: from the tenant day of `$1` to the tenant day of `$2 - 1 second`.
 */
function seriesDays(from, to) {
  const first = tenantDay(from);
  const last = tenantDay(new Date(new Date(to).getTime() - 1000));
  const out = [];
  for (let d = first; d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}

/** What the Analytics page sends for a preset of `n` days, ending `today`. */
const presetWindow = (today, n) => ({ from: addDays(today, -(n - 1)), to: addDays(today, 1) });

describe("each preset resolves to exactly its number of days", () => {
  it.each([7, 30, 90, 365])("a %i day preset: that many tenant days, today included", async (n) => {
    const today = "2026-12-08";
    const w = await service.resolveAnalyticsWindow(client(), presetWindow(today, n));
    expect(w.clamped).toBe(false);
    expect(w.timeZone).toBe(ZONE);
    // Douala has no daylight saving, so N tenant days are N * 24 hours.
    expect((new Date(w.to) - new Date(w.from)) / DAY).toBe(n);
    // It starts at the tenant's midnight on the first day, and ends at the
    // tenant's midnight AFTER today, so today is in it and tomorrow is not.
    expect(w.from).toBe(`${addDays(today, -n)}T23:00:00.000Z`);
    expect(w.to).toBe(`${today}T23:00:00.000Z`);

    const days = seriesDays(w.from, w.to);
    expect(days).toHaveLength(n);
    expect(days[0]).toBe(addDays(today, -(n - 1)));
    expect(days[days.length - 1]).toBe(today);
  });

  it("the old window (seven back to tomorrow) was eight days, which is the bug", async () => {
    const w = await service.resolveAnalyticsWindow(client(), { from: "2026-12-01", to: "2026-12-09" });
    expect(seriesDays(w.from, w.to)).toHaveLength(8);
  });
});

describe("the day series is bounded the way these tests read it", () => {
  it.each(["analyticsThroughput", "analyticsBurndown"])("%s: tenant day of from, to the tenant day before the exclusive to", async (panel) => {
    const c = client();
    await repo[panel](c, {
      visibility: { audience: "all", userId: "11111111-1111-1111-1111-111111111111", scopeIds: null },
      filters: { from: "2026-12-01T23:00:00.000Z", to: "2026-12-08T23:00:00.000Z" },
      timeZone: ZONE,
      nowIso: "2026-12-08T10:00:00.000Z",
    });
    const sql = c.calls[0].sql;
    expect(sql).toMatch(/date_trunc\('day', \$1::timestamptz AT TIME ZONE \$3\)/);
    expect(sql).toMatch(/date_trunc\('day', \(\$2::timestamptz - interval '1 second'\) AT TIME ZONE \$3\)/);
    expect(sql).toMatch(/interval '1 day'/);
    expect(c.calls[0].params.slice(0, 3)).toEqual(["2026-12-01T23:00:00.000Z", "2026-12-08T23:00:00.000Z", ZONE]);
  });
});
