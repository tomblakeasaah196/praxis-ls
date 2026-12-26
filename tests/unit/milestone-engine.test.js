"use strict";
/**
 * Milestone engine (MOD-31) — working-time calendar + re-baselining scheduler.
 *
 * These are the tests that matter for this module: the scheduler is pure, and
 * every business rule the product committed to (frozen DONE, a locked SLA,
 * delays push but early finishes do not pull, time shared by weight alone,
 * attribution to the tier that actually slipped) is assertable here without a
 * database. If one of these breaks, a client is being told a date that is not
 * true.
 *
 * Dates are pinned in Africa/Douala (UTC+1, no DST) and February 2026 is used
 * throughout: 2026-02-06 is a Friday, so a single fixture exercises the Friday
 * cut-off, the short Saturday, and the closed Sunday.
 */
const cal = require("../../src/modules/operations/milestone/milestone.calendar");
const sched = require("../../src/modules/operations/milestone/milestone.schedule");

const SPEC = cal.DEFAULT_CALENDAR; // Mon–Fri 07:30–17:00, Sat 08:00–13:00, Sun closed
const at = (s) => new Date(s);

describe("working calendar", () => {
  it("consumes only open hours and skips the closed Sunday", () => {
    // Fri 15:00 → 2h to close, Sat gives 5h, Sun is closed, 1h into Monday.
    const out = cal.addWorkingHours(SPEC, at("2026-02-06T15:00:00+01:00"), 8);
    expect(cal.localDate(SPEC, out)).toBe("2026-02-09");
    expect(cal.toLocal(SPEC, out).min).toBe(8 * 60 + 30);
  });

  it("skips a public holiday", () => {
    const withHoliday = cal.buildCalendar({
      timezone: "Africa/Douala",
      days: [1, 2, 3, 4, 5]
        .map((weekday) => ({ weekday, opens_at: "07:30", closes_at: "17:00" }))
        .concat([{ weekday: 6, opens_at: "08:00", closes_at: "13:00" }]),
      holidays: [{ holiday_date: "2026-02-09", is_recurring: false }],
    });
    const out = cal.addWorkingHours(
      withHoliday,
      at("2026-02-06T15:00:00+01:00"),
      8,
    );
    expect(cal.localDate(withHoliday, out)).toBe("2026-02-10");
  });

  it("accepts a holiday_date as a Date, which is what the database returns", () => {
    // THE REGRESSION. `node-postgres` parses a `date` column into a JS Date, so
    // every holiday row arriving from the tenant DB is a Date — and the first
    // version of the parser stringified it to "Thu Jan 01", failed its own ISO
    // test, and DROPPED it. Every configured public holiday was silently
    // ignored and the engine scheduled straight through 20 May. Nothing threw;
    // only an end-to-end run against real Postgres could see it.
    const spec = cal.buildCalendar({
      days: [1, 2, 3, 4, 5].map((weekday) => ({
        weekday,
        opens_at: "08:00",
        closes_at: "17:00",
      })),
      holidays: [
        { holiday_date: new Date(2026, 4, 20), is_recurring: true }, // 20 May
        { holiday_date: new Date(2026, 3, 3), is_recurring: false }, // 3 April
      ],
    });
    expect(cal.isHoliday(spec, { y: 2027, m: 5, d: 20 })).toBe(true);
    expect(cal.isHoliday(spec, { y: 2026, m: 4, d: 3 })).toBe(true);
    expect(cal.isHoliday(spec, { y: 2027, m: 4, d: 3 })).toBe(false);
  });

  it("skips a holiday that falls mid-calculation rather than scheduling through it", () => {
    const spec = cal.buildCalendar({
      days: [1, 2, 3].map((weekday) => ({
        weekday,
        opens_at: "08:00",
        closes_at: "16:00",
      })),
      holidays: [
        {
          holiday_date: new Date(2026, 4, 20),
          is_recurring: true,
          name_fr: "Fête Nationale",
        },
      ],
    });
    // Tue 19 May 15:00 + 4h: 1h to close, Wed 20 May is the holiday, Thu–Sun
    // closed, so it lands on Monday 25 May.
    const out = cal.addWorkingHours(spec, at("2026-05-19T15:00:00+01:00"), 4);
    expect(cal.localDate(spec, out)).toBe("2026-05-25");
  });

  it("honours a recurring holiday in any year", () => {
    const spec = cal.buildCalendar({
      days: [{ weekday: 1, opens_at: "08:00", closes_at: "17:00" }],
      holidays: [{ holiday_date: "2020-05-20", is_recurring: true }],
    });
    expect(cal.isHoliday(spec, { y: 2027, m: 5, d: 20 })).toBe(true);
    expect(cal.isHoliday(spec, { y: 2027, m: 5, d: 21 })).toBe(false);
  });

  it("measures working hours between two instants", () => {
    const hours = cal.workingHoursBetween(
      SPEC,
      at("2026-02-06T15:00:00+01:00"),
      at("2026-02-09T08:30:00+01:00"),
    );
    expect(hours).toBeCloseTo(8, 5);
  });

  it("is the inverse of itself: add N hours, measure N hours", () => {
    const start = at("2026-02-03T09:15:00+01:00");
    for (const h of [1, 4, 9.5, 20, 47.25]) {
      const end = cal.addWorkingHours(SPEC, start, h);
      expect(cal.workingHoursBetween(SPEC, start, end)).toBeCloseTo(h, 5);
    }
  });

  it("counts working DAYS, skipping Sunday", () => {
    // Fri + 3 working days → Sat, Mon, Tue (Sunday is not a working day).
    const out = cal.addWorkingDays(SPEC, at("2026-02-06T09:00:00+01:00"), 3);
    expect(cal.localDate(SPEC, out)).toBe("2026-02-10");
  });

  it("counts working days back the way it counted them forward", () => {
    const friday = at("2026-02-06T09:00:00+01:00");
    for (const days of [1, 3, 10, 40]) {
      expect(cal.addWorkingDays(SPEC, cal.addWorkingDays(SPEC, friday, days), -days)).toEqual(friday);
    }
  });

  it("snaps a closed moment forward to the next opening", () => {
    const sunday = at("2026-02-08T10:00:00+01:00");
    expect(cal.localDate(SPEC, cal.nextOpen(SPEC, sunday))).toBe("2026-02-09");
  });

  it("writes a date and reads it back as the same day, in any zone, however late the doors close", () => {
    for (const timezone of ["Africa/Douala", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"]) {
      for (const closes_at of ["13:00", "17:00", "22:30", "24:00"]) {
        const days = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, opens_at: "07:30", closes_at }));
        const spec = cal.buildCalendar({ timezone, days });
        // A working day, a closed Sunday, and the days two of these zones change their clocks.
        for (const day of ["2026-03-06", "2026-02-08", "2026-03-08", "2026-04-05"]) {
          expect(cal.localDate(spec, cal.dueBy(spec, day))).toBe(day);
        }
      }
    }
  });

  it("calls a day over in the evening, or when its doors close if that is later", () => {
    expect(cal.toLocal(SPEC, cal.dueBy(SPEC, "2026-02-06")).min).toBe(18 * 60);
    const night = cal.buildCalendar({ days: [{ weekday: 5, opens_at: "08:00", closes_at: "22:00" }] });
    expect(cal.toLocal(night, cal.dueBy(night, "2026-02-06")).min).toBe(22 * 60);
  });

  it("refuses a calendar with no open day rather than assuming Mon–Fri", () => {
    expect(() => cal.buildCalendar({ days: [] })).toThrow(/no open days/);
  });
});

describe("distribute: time goes by weight, and by nothing else", () => {
  const shares = (weights, hours) => [...sched.distribute(weights.map((weight, i) => ({ key: `s${i}`, weight })), hours).values()];

  it("gives each stage its share, and always all of the time", () => {
    expect(shares([25, 25, 50], 100)).toEqual([25, 25, 50]);
    // Shares that do not make 100 are still shares of the whole.
    expect(shares([10, 30], 8)).toEqual([2, 6]);
    expect(shares([3, 3, 3], 10).reduce((a, b) => a + b, 0)).toBeCloseTo(10, 9);
  });

  it("splits it alike when no stage has a weight, and shares nothing as nothing", () => {
    expect(shares([0, 0], 10)).toEqual([5, 5]);
    expect(shares([40, 60], 0)).toEqual([0, 0]);
  });
});

/** A four-stage chain with an anchor at #2 and the SLA locked on #4. */
function chain(overrides = {}) {
  const base = [
    {
      key: "a",
      seq: 1,
      code: "BOOKING",
      weight: 20,
      ownerTier: "INTERNAL",
    },
    {
      key: "b",
      seq: 2,
      code: "ARRIVAL",
      weight: 30,
      ownerTier: "CARRIER",
      isAnchor: true,
    },
    {
      key: "c",
      seq: 3,
      code: "CUSTOMS",
      weight: 30,
      ownerTier: "AUTHORITY",
    },
    {
      key: "d",
      seq: 4,
      code: "DELIVERY",
      weight: 20,
      ownerTier: "INTERNAL",
      isTargetLock: true,
    },
  ];
  return base.map((s) => ({
    status: "PENDING",
    ...s,
    ...(overrides[s.key] || {}),
  }));
}

const run = (stages, opts = {}) =>
  sched.computeSchedule({
    stages,
    now: at("2026-02-02T08:00:00+01:00"),
    openedAt: at("2026-02-02T08:00:00+01:00"),
    targetDate: at("2026-02-13T17:00:00+01:00"),
    calendar: SPEC,
    ...opts,
  });

const byKey = (res) => Object.fromEntries(res.stages.map((s) => [s.key, s]));

describe("computeSchedule", () => {
  it("orders the chain and lands the last stage on the target", () => {
    const out = byKey(run(chain()));
    expect(cal.localDate(SPEC, out.d.forecastDue)).toBe("2026-02-13");
    const seq = ["a", "b", "c", "d"].map((k) => out[k].forecastDue.getTime());
    expect(seq).toEqual([...seq].sort((x, y) => x - y));
  });

  it("marks the chain provisional until the anchor stage completes", () => {
    expect(run(chain()).meta.provisional).toBe(true);
    const met = run(
      chain({
        b: { status: "DONE", completedAt: at("2026-02-04T10:00:00+01:00") },
      }),
    );
    expect(met.meta.provisional).toBe(false);
  });

  // Service Types says this of the mark, in these words (service-stages.tsx).
  it("the mark moves no date in the first part, and starts a later one", () => {
    const days = (stages) => run(stages).stages.map((s) => s.forecastDue);
    expect(days(chain())).toEqual(days(chain({ b: { isAnchor: false } })));
    const out = (isAnchor) => [
      ...chain(),
      { key: "e", seq: 5, code: "RELEASE_ORDER", weight: 50, segment: "OUTBOUND", status: "PENDING", isAnchor },
      { key: "f", seq: 6, code: "GATE_OUT", weight: 50, segment: "OUTBOUND", status: "PENDING", isTargetLock: true },
    ];
    const usual = { usual: { count: 3, basis: "WORKING_DAYS" } };
    expect(run(out(true), usual).stages.slice(4).map((s) => s.forecastDue)).toEqual([null, null]);
    expect(run(out(false), usual).stages.slice(4).every((s) => s.forecastDue)).toBe(true);
  });

  it("a DONE stage is frozen and never recomputed", () => {
    const done = {
      status: "DONE",
      completedAt: at("2026-02-04T10:00:00+01:00"),
      baselineDue: at("2026-02-03T17:00:00+01:00"),
      plannedDue: at("2026-02-03T17:00:00+01:00"),
      forecastDue: at("2026-02-03T17:00:00+01:00"),
    };
    const out = byKey(run(chain({ a: done })));
    expect(out.a.frozen).toBe(true);
    expect(out.a.plannedDue).toEqual(done.plannedDue);
    expect(out.a.health).toBe(sched.HEALTH.DONE);
  });

  it("re-anchors the remainder on the ACTUAL completion, not the plan", () => {
    // The carrier berths two days late; everything after is measured from the
    // real event, so customs cannot still be forecast at its original slot.
    const onTime = byKey(
      run(
        chain({
          b: { status: "DONE", completedAt: at("2026-02-04T10:00:00+01:00") },
        }),
      ),
    );
    const late = byKey(
      run(
        chain({
          b: { status: "DONE", completedAt: at("2026-02-06T10:00:00+01:00") },
        }),
      ),
    );
    expect(late.c.forecastDue.getTime()).toBeGreaterThan(
      onTime.c.forecastDue.getTime(),
    );
  });

  it("a stage finished on the day it was due was on time, at any hour of it", () => {
    const next = (completedAt) => byKey(run(chain({
      a: { status: "DONE", plannedDue: cal.dueBy(SPEC, "2026-02-04"), completedAt: at(completedAt) },
    }))).b.forecastDue;
    const morning = next("2026-02-04T07:30:00+01:00");
    expect(next("2026-02-04T16:45:00+01:00")).toEqual(morning);
    // The day after it is late, and counted to the minute.
    expect(next("2026-02-05T16:45:00+01:00").getTime()).toBeGreaterThan(morning.getTime());
  });

  it("with no date given, plans the service's usual duration", () => {
    const lands = (count, basis, more) => {
      const out = run(chain(), { targetDate: null, usual: { count, basis }, ...more });
      expect(out.meta.breached).toBe(false);
      return cal.localDate(SPEC, byKey(out).d.plannedDue);
    };
    // From Monday the 2nd: five working days (Saturday is one), five of any kind, two months.
    expect(lands(5, "WORKING_DAYS")).toBe("2026-02-07");
    expect(lands(8, "CALENDAR_DAYS")).toBe("2026-02-10");
    expect(lands(2, "MONTHS")).toBe("2026-04-02");
    // A service that takes a day is planned in a day, however many stages it has.
    expect(lands(1, "WORKING_DAYS")).toBe("2026-02-03");
    // A date somebody gave is the one that counts.
    expect(lands(5, "WORKING_DAYS", { targetDate: at("2026-02-13T17:00:00+01:00") })).toBe("2026-02-13");
  });

  describe("the work after the delivery", () => {
    const tail = { key: "e", seq: 5, code: "FILE_CLOSED", weight: 20, status: "PENDING" };
    const done = (completedAt) => ({ status: "DONE", completedAt: at(completedAt) });

    it("keeps its length, however early the work before it runs", () => {
      const length = (overrides) => {
        const out = byKey(run([...chain(overrides), tail]));
        return cal.workingHoursBetween(SPEC, out.d.forecastDue, out.e.forecastDue);
      };
      const early = { a: done("2026-02-02T09:00:00+01:00"), b: done("2026-02-02T11:00:00+01:00"), c: done("2026-02-02T16:00:00+01:00") };
      expect(length(early)).toBeCloseTo(length({}), 1);
    });

    it("breaks no promise: a delivery that was missed is missed alone, and once made nothing is", () => {
      const out = byKey(run([...chain(), tail], { promised: true, targetDate: at("2026-02-03T17:00:00+01:00"), now: at("2026-02-05T09:00:00+01:00") }));
      expect(out.d.health).toBe(sched.HEALTH.BREACH);
      expect(["a", "b", "c", "e"].map((k) => out[k].health)).not.toContain(sched.HEALTH.BREACH);

      const all = done("2026-02-13T16:00:00+01:00");
      const delivered = run([...chain({ a: all, b: all, c: all, d: { ...all, plannedDue: cal.dueBy(SPEC, "2026-02-13") } }), tail], {
        promised: true, now: at("2026-02-14T09:00:00+01:00"),
      });
      expect(delivered.meta.breached).toBe(false);
      expect(byKey(delivered).e.health).not.toBe(sched.HEALTH.BREACH);
    });
  });

  describe("a short promise is a short plan", () => {
    const slipped = {
      a: { status: "DONE", completedAt: at("2026-02-13T15:00:00+01:00") },
      b: { status: "DONE", completedAt: at("2026-02-13T15:30:00+01:00") },
    };

    it("fits what is left in the time that is left, down to its last hour, and nothing is late", () => {
      const out = run(chain(slipped), { promised: true, now: at("2026-02-13T15:30:00+01:00") });
      expect(out.meta.breached).toBe(false);
      const { c, d } = byKey(out);
      // Two hours and a half until the day is over, shared 30 to 20.
      expect(c.forecastDue).toEqual(at("2026-02-13T16:24:00+01:00"));
      expect(d.forecastDue).toEqual(at("2026-02-13T17:00:00+01:00"));
      expect([c.health, d.health]).toEqual([sched.HEALTH.DUE, sched.HEALTH.DUE]);
    });

    it("still is that day when it is asked for after closing time, or on a day nobody works", () => {
      for (const [now, target] of [["2026-02-13T17:30:00+01:00", "2026-02-13"], ["2026-02-07T20:00:00+01:00", "2026-02-08"]]) {
        const out = run(chain(), { promised: true, now: at(now), openedAt: at(now), targetDate: cal.dueBy(SPEC, target) });
        expect(out.stages.map((s) => cal.localDate(SPEC, s.plannedDue))).toEqual([target, target, target, target]);
        expect(cal.localDate(SPEC, out.stages[3].forecastDue)).toBe(target);
        expect(out.stages.map((s) => s.health)).toEqual(Array(4).fill(sched.HEALTH.DUE));
      }
    });
  });

  describe("the promised day has passed", () => {
    const slipped = {
      a: { status: "DONE", completedAt: at("2026-02-12T15:00:00+01:00") },
      b: { status: "DONE", completedAt: at("2026-02-12T15:30:00+01:00") },
      c: { plannedDue: cal.dueBy(SPEC, "2026-02-13") },
      d: { plannedDue: cal.dueBy(SPEC, "2026-02-13") },
    };
    const monday = { promised: true, now: at("2026-02-16T09:00:00+01:00") };

    it("the promise stands and is missed; what is left is expected at the pace of the plan", () => {
      const out = run(chain(slipped), monday);
      expect(out.meta).toMatchObject({ breached: true, lockReleased: false });
      const { c, d } = byKey(out);
      expect(cal.localDate(SPEC, d.plannedDue)).toBe("2026-02-13");
      expect([c.health, d.health]).toEqual([sched.HEALTH.DELAYED, sched.HEALTH.BREACH]);
      expect(d.outcome).toBe(sched.OUTCOME.BREACH);
      // Ten working days for a hundred points: fifty are left.
      expect(c.forecastDue > monday.now).toBe(true);
      expect(cal.localDate(SPEC, d.forecastDue)).toBe("2026-02-21");
    });

    it("a company that lets the date go has it move with the work", () => {
      const out = run(chain(slipped), { ...monday, policy: { onFloorReached: "AUTO_RELEASE" } });
      expect(out.meta.lockReleased).toBe(true);
      expect(byKey(out).d).toMatchObject({ outcome: sched.OUTCOME.LOCK_RELEASED });
      expect(byKey(out).d.plannedDue).toEqual(byKey(out).d.forecastDue);
    });

    it("a date nobody gave the client is late, not a broken promise", () => {
      const out = run(chain(slipped), { ...monday, promised: false });
      expect(out.meta.breached).toBe(false);
      expect(byKey(out).d.health).toBe(sched.HEALTH.DELAYED);
    });
  });

  describe("only what holds the file up is late", () => {
    const due = (days) => Object.fromEntries(Object.entries(days).map(([k, day]) => [k, { plannedDue: cal.dueBy(SPEC, day) }]));
    const days = { a: "2026-02-04", b: "2026-02-05", c: "2026-02-06", d: "2026-02-13" };
    const health = (out) => out.stages.map((s) => s.health);

    it("marks the first open stage; the ones behind it are planned again from today", () => {
      // Three days after "a" was due, and a day after "c" was.
      const now = at("2026-02-07T09:00:00+01:00");
      const out = run(chain(due(days)), { now });
      expect(health(out)).toEqual(["DELAYED", "AT_RISK", "AT_RISK", "AT_RISK"]);
      const planned = out.stages.map((s) => cal.localDate(SPEC, s.plannedDue));
      expect(planned[0]).toBe("2026-02-04");
      expect(planned.slice(1).every((d) => d >= "2026-02-07" && d <= "2026-02-13")).toBe(true);
      expect(planned[3]).toBe("2026-02-13");
    });

    it("marks nothing the morning after the late one is done", () => {
      const late = run(chain(due(days)), { now: at("2026-02-07T09:00:00+01:00") });
      const next = late.stages.map((s) => ({ ...chain().find((c) => c.key === s.key), plannedDue: s.plannedDue, baselineDue: s.baselineDue }));
      Object.assign(next[0], { status: "DONE", completedAt: at("2026-02-07T10:00:00+01:00") });
      const out = run(next, { now: at("2026-02-07T10:00:00+01:00") });
      expect(health(out)).not.toContain("DELAYED");
      expect(health(out)).not.toContain("AT_RISK");
    });
  });

  describe("a person moves the delivery", () => {
    const tail = { key: "e", seq: 5, code: "EMPTY_RETURN", weight: 20, status: "PENDING" };
    /** The chain as it was planned for the 13th, its delivery then given another day. */
    const moved = (target, now, more = {}) => {
      const before = run([...chain(), tail]).stages;
      const rows = [...chain(), tail].map((s) => ({ ...s, ...before.find((b) => b.key === s.key), health: undefined }));
      rows.find((r) => r.key === "d").plannedDue = cal.dueBy(SPEC, target);
      return { before, out: run(rows, { now: at(now), replan: "DATE", ...more }).stages };
    };
    const day = (s) => cal.localDate(SPEC, s.plannedDue);

    it("earlier: every open stage comes earlier, the ones after the delivery too", () => {
      const { before, out } = moved("2026-02-05", "2026-02-02T09:00:00+01:00");
      expect(day(out[3])).toBe("2026-02-05");
      expect(day(before[4]) > "2026-02-13").toBe(true);
      expect(day(out[4]) > "2026-02-05" && day(out[4]) <= "2026-02-07").toBe(true);
      expect(out.every((s, i) => s.plannedDue < before[i].plannedDue)).toBe(true);
      expect(out.map((s) => s.health)).not.toContain("DELAYED");
      expect(out.map((s) => s.baselineDue)).toEqual(before.map((s) => s.baselineDue));
    });

    it("to a Sunday: the delivery is that Sunday, not the Saturday before", () => {
      const { out } = moved("2026-02-08", "2026-02-02T09:00:00+01:00");
      expect([out[3].plannedDue, out[3].forecastDue].map((d) => cal.localDate(SPEC, d))).toEqual(["2026-02-08", "2026-02-08"]);
      expect(day(out[4]) > "2026-02-08").toBe(true);
    });

    it("later: they follow as well, and one that was late starts again with the plan", () => {
      const { before, out } = moved("2026-03-06", "2026-02-10T09:00:00+01:00");
      expect(out.every((s, i) => s.plannedDue > before[i].plannedDue)).toBe(true);
      expect(out.map((s) => s.health)).not.toContain("DELAYED");
    });

    it("to a day so near that the first stage would already be over: it is planned from now", () => {
      const { out } = moved("2026-02-11", "2026-02-10T09:00:00+01:00");
      expect(out.slice(0, 4).every((s) => ["2026-02-10", "2026-02-11"].includes(day(s)))).toBe(true);
      expect(out.map((s) => s.health)).not.toContain("DELAYED");
    });

    it("the stages changed, not the date: a late one stays late, the rest is shared again", () => {
      const { out } = moved("2026-02-13", "2026-02-10T09:00:00+01:00", { replan: "SHARES" });
      expect(out[0].health).toBe("DELAYED");
      expect(day(out[3])).toBe("2026-02-13");
    });
  });

  it("LATE pushes the commitment out", () => {
    const planned = at("2026-02-09T12:00:00+01:00");
    const out = byKey(
      run(
        chain({
          a: { status: "DONE", completedAt: at("2026-02-10T16:00:00+01:00") },
          c: { plannedDue: planned },
        }),
      ),
    );
    expect(out.c.plannedDue.getTime()).toBeGreaterThan(planned.getTime());
    expect(out.c.outcome).toBe(sched.OUTCOME.SHIFTED);
  });

  it("EARLY improves the forecast but NOT the promise", () => {
    // Generous, but still inside the locked delivery date — a commitment
    // that sits AFTER the lock is incoherent for a different reason.
    const generousPromise = at("2026-02-12T17:00:00+01:00");
    const out = byKey(
      run(
        chain({
          a: { status: "DONE", completedAt: at("2026-02-02T09:00:00+01:00") },
          b: { status: "DONE", completedAt: at("2026-02-02T10:00:00+01:00") },
          c: { plannedDue: generousPromise },
        }),
      ),
    );
    expect(out.c.plannedDue).toEqual(generousPromise); // promise held
    expect(out.c.forecastDue.getTime()).toBeLessThan(generousPromise.getTime()); // truth told
    expect(out.c.outcome).toBe(sched.OUTCOME.NO_CHANGE);
  });

  it("PULL_ALWAYS lets the promise track the forecast when a tenant wants that", () => {
    // Generous, but still inside the locked delivery date — a commitment
    // that sits AFTER the lock is incoherent for a different reason.
    const generousPromise = at("2026-02-12T17:00:00+01:00");
    const out = byKey(
      run(
        chain({
          a: { status: "DONE", completedAt: at("2026-02-02T09:00:00+01:00") },
          b: { status: "DONE", completedAt: at("2026-02-02T10:00:00+01:00") },
          c: { plannedDue: generousPromise },
        }),
        { policy: { earlyCompletion: "PULL_ALWAYS" } },
      ),
    );
    expect(out.c.plannedDue.getTime()).toBeLessThan(generousPromise.getTime());
  });

  it("writes the baseline once and never moves it", () => {
    const first = byKey(run(chain()));
    const baseline = first.a.baselineDue;
    const second = byKey(
      run(
        chain({
          a: { baselineDue: baseline },
          b: { status: "DONE", completedAt: at("2026-02-10T10:00:00+01:00") },
        }),
      ),
    );
    expect(second.a.baselineDue).toEqual(baseline);
  });

  it("respects a manual per-dossier date override", () => {
    const manual = at("2026-02-12T09:00:00+01:00");
    const out = byKey(run(chain({ c: { manualDueOverride: manual } })));
    expect(out.c.forecastDue).toEqual(manual);
  });

  it("lands the LOCKED stage on the target, not the end of the chain", () => {
    // "Delivery by the 13th" is a promise about DELIVERY. Stages after it —
    // empty return, final invoice — are real work that happens afterwards, and
    // spreading the horizon across them would deliver early and then breach a
    // promise nobody made about the paperwork.
    const withTail = chain().concat([
      {
        key: "e",
        seq: 5,
        code: "EMPTY_RETURN",
        weight: 10,
        ownerTier: "INTERNAL",
        status: "PENDING",
      },
      {
        key: "f",
        seq: 6,
        code: "FILE_CLOSED",
        weight: 10,
        ownerTier: "INTERNAL",
        status: "PENDING",
      },
    ]);
    const out = byKey(run(withTail));
    expect(cal.localDate(SPEC, out.d.forecastDue)).toBe("2026-02-13");
    expect(out.e.forecastDue.getTime()).toBeGreaterThan(
      out.d.forecastDue.getTime(),
    );
    expect(out.f.forecastDue.getTime()).toBeGreaterThan(
      out.e.forecastDue.getTime(),
    );
  });

  it("never commits an upstream stage LATER than the locked stage it precedes", () => {
    // The incoherent plan this pins: delivery committed for the 13th while the
    // customs clearance that must precede it is committed for the 14th.
    const out = byKey(
      run(
        chain({
          a: { status: "DONE", completedAt: at("2026-02-13T14:00:00+01:00") },
          b: { status: "DONE", completedAt: at("2026-02-13T15:00:00+01:00") },
        }),
      ),
    );
    expect(out.c.plannedDue.getTime()).toBeLessThanOrEqual(
      out.d.plannedDue.getTime(),
    );
  });

  it("a target that has ALREADY passed is a breach, not silence", () => {
    // The regression this pins: `target <= anchor` used to fall into the
    // no-horizon branch, so a file that blew its promised date quietly stopped
    // forecasting — at exactly the moment somebody needed to know.
    const out = run(
      chain({
        a: { status: "DONE", completedAt: at("2026-02-20T10:00:00+01:00") },
        b: { status: "DONE", completedAt: at("2026-02-20T11:00:00+01:00") },
      }),
      { promised: true, now: at("2026-02-20T11:00:00+01:00") },
    );
    expect(out.meta.breached).toBe(true);
    const stages = byKey(out);
    expect(stages.d.health).toBe(sched.HEALTH.BREACH);
    expect(stages.c.forecastDue.getTime()).toBeGreaterThan(
      at("2026-02-20T11:00:00+01:00").getTime(),
    );
  });

  it("keeps the offset dates when the dossier has no target at all", () => {
    const out = run(chain(), { targetDate: null });
    expect(out.stages.every((s) => s.noHorizon || s.frozen)).toBe(true);
  });

  it("scores health against the commitment", () => {
    const out = byKey(
      sched.computeSchedule({
        stages: chain({ a: { plannedDue: at("2026-02-02T09:00:00+01:00") } }),
        now: at("2026-02-05T08:00:00+01:00"),
        openedAt: at("2026-02-02T08:00:00+01:00"),
        targetDate: at("2026-02-13T17:00:00+01:00"),
        calendar: SPEC,
      }),
    );
    expect(out.a.health).toBe(sched.HEALTH.DELAYED);
  });
});

describe("segments", () => {
  const warehousing = [
    {
      key: "i1",
      seq: 1,
      code: "GATE_IN",
      weight: 40,
      segment: "INBOUND",
      status: "PENDING",
      ownerTier: "INTERNAL",
    },
    {
      key: "i2",
      seq: 2,
      code: "GRN",
      weight: 60,
      segment: "INBOUND",
      status: "PENDING",
      ownerTier: "INTERNAL",
      isTargetLock: true,
    },
    {
      key: "s1",
      seq: 3,
      code: "CYCLE_COUNT",
      weight: 0,
      segment: "STEADY",
      cadence: "MONTHLY",
      status: "PENDING",
      ownerTier: "INTERNAL",
    },
    {
      key: "o1",
      seq: 4,
      code: "GATE_OUT",
      weight: 100,
      segment: "OUTBOUND",
      status: "PENDING",
      ownerTier: "INTERNAL",
    },
  ];

  it("gives steady-state stages no dates and never marks them late", () => {
    const out = byKey(run(warehousing));
    expect(out.s1.steady).toBe(true);
    expect(out.s1.plannedDue).toBeNull();
    expect(out.s1.health).toBe(sched.HEALTH.OK);
  });

  it("follows the file's own date after work that repeats from the first day", () => {
    const tracking = { key: "t", seq: 0, weight: 0, segment: "STEADY", cadence: "DAILY", status: "PENDING" };
    const out = run([tracking, ...chain()]);
    expect(byKey(out).t.plannedDue).toBeNull();
    expect(out.stages.slice(1).map((s) => s.plannedDue)).toEqual(run(chain()).stages.map((s) => s.plannedDue));
  });

  it("schedules each bounded segment on its own horizon", () => {
    const out = run(warehousing, { usual: { count: 3, basis: "WORKING_DAYS" } });
    expect(Object.keys(out.meta.segments).sort()).toEqual([
      "INBOUND",
      "OUTBOUND",
    ]);
    // The date the file was given is about the goods coming in. These leave on
    // their own: three working days from Monday the 2nd.
    expect(cal.localDate(SPEC, byKey(out).i2.plannedDue)).toBe("2026-02-13");
    expect(cal.localDate(SPEC, byKey(out).o1.plannedDue)).toBe("2026-02-05");
  });
});

describe("attributeVariance", () => {
  const stage = {
    ownerTier: "CARRIER",
    plannedDue: at("2026-02-04T12:00:00+01:00"),
    baselineDue: at("2026-02-03T12:00:00+01:00"),
  };

  it("charges the slip to the tier that owns the slipping stage", () => {
    const v = sched.attributeVariance({
      stage,
      completedAt: at("2026-02-05T12:00:00+01:00"),
      calendar: SPEC,
    });
    expect(v.attributedTo).toBe("CARRIER");
    expect(v.late).toBe(true);
    expect(v.varianceHours).toBeGreaterThan(0);
  });

  it("measures the slip in WORKING hours, not wall-clock", () => {
    // Fri 12:00 → Mon 12:00 is 72 wall-clock hours but only 15 working ones
    // (5h Fri + 5h Sat + 4.5h Mon).
    const v = sched.attributeVariance({
      stage: { ...stage, plannedDue: at("2026-02-06T12:00:00+01:00") },
      completedAt: at("2026-02-09T12:00:00+01:00"),
      calendar: SPEC,
    });
    expect(v.varianceHours).toBe(15);
  });

  it("attributes nothing when a stage finishes early", () => {
    const v = sched.attributeVariance({
      stage,
      completedAt: at("2026-02-03T12:00:00+01:00"),
      calendar: SPEC,
    });
    expect(v.attributedTo).toBeNull();
    expect(v.varianceHours).toBeLessThan(0);
  });

  it("records a force-majeure code alongside the measured variance, not instead of it", () => {
    const v = sched.attributeVariance({
      stage,
      completedAt: at("2026-02-06T12:00:00+01:00"),
      calendar: SPEC,
      causeReasonCode: "FORCE_MAJEURE",
    });
    expect(v.causeReasonCode).toBe("FORCE_MAJEURE");
    expect(v.varianceHours).toBeGreaterThan(0);
    expect(v.attributedTo).toBe("CARRIER");
  });
});
