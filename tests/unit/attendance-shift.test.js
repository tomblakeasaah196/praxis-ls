"use strict";
/**
 * Which shift a clock-in belongs to (TIM-21).
 *
 * Due at 22:00, in at 00:10: the punch was filed under the next day, so the
 * evening they were due read Absent, and that night the clock refused them with
 * "You have already clocked out today".
 */

const shift = require("../../src/modules/hr/attendance/attendance.shift");
const rules = require("../../src/modules/hr/attendance/attendance.rules");

const ctx = {
  policyStart: "08:00", policyGrace: 10, weekendDays: [0, 6], fallbackTimezone: "Africa/Douala",
  publicHolidays: [], calendarFor: () => null,
};
const night = { expected_start_time: "22:00", expected_end_time: "06:00" };
const day = {};
/** A wall-clock time in Douala (UTC+1). */
const at = (iso) => new Date(`${iso}:00+01:00`);

describe("the day a clock-in belongs to", () => {
  it.each([
    ["the evening it is due", "2026-12-22T21:50", "2026-12-22"],
    ["after midnight, late", "2026-12-23T00:10", "2026-12-22"],
    ["at the last minute of the shift", "2026-12-23T05:59", "2026-12-22"],
    ["the next evening", "2026-12-23T21:58", "2026-12-23"],
  ])("a night shift reached %s", (_name, when, expected) => {
    expect(shift.shiftDayOf(ctx, night, at(when))).toBe(expected);
  });

  it("leaves everybody who works in the day on the date on the wall", () => {
    expect(shift.shiftDayOf(ctx, day, at("2026-12-22T00:30"))).toBe("2026-12-22");
    expect(shift.shiftDayOf(ctx, day, at("2026-12-22T08:00"))).toBe("2026-12-22");
    expect(shift.shiftDayOf(ctx, day, at("2026-12-22T23:30"))).toBe("2026-12-22");
  });

  it("files somebody early for a shift that starts after midnight under that shift", () => {
    const early = { expected_start_time: "00:30", expected_end_time: "08:30" };
    expect(shift.shiftDayOf(ctx, early, at("2026-12-22T23:50"))).toBe("2026-12-23");
    expect(shift.shiftDayOf(ctx, early, at("2026-12-22T07:00"))).toBe("2026-12-22");
  });

  it("does not carry a night shift over from a day off", () => {
    // 19 Dec 2026 is a Saturday: no shift began that evening.
    expect(shift.shiftDayOf(ctx, night, at("2026-12-20T00:10"))).toBe("2026-12-20");
  });
});

describe("a shift whose end nobody typed", () => {
  it("gives a night start a normal length instead of the company's closing time", () => {
    // Start 22:00, the calendar closes at 17:00: that is not a 19-hour shift.
    expect(shift.shiftOn(ctx, { expected_start_time: "22:00" }, "2026-12-22")).toMatchObject({ start: "22:00", end: "07:00", night: true });
    expect(shift.shiftOn(ctx, { expected_start_time: "17:00" }, "2026-12-22")).toMatchObject({ end: "02:00", night: true });
    expect(shift.shiftOn(ctx, day, "2026-12-22")).toMatchObject({ start: "08:00", end: "17:00", night: false });
  });
});

describe("how late a night worker is", () => {
  const late = (when, work_date) => rules.minutesLate({
    clock_in_at: at(when), expected_start_time: "22:00", grace_minutes: 10, timeZone: "Africa/Douala", work_date,
  });
  it("counts across midnight", () => {
    expect(late("2026-12-23T00:10", "2026-12-22")).toBe(130);
    expect(late("2026-12-22T22:05", "2026-12-22")).toBe(0);
    expect(late("2026-12-22T21:40", "2026-12-22")).toBe(0);
  });
});

describe("is the day over?", () => {
  it("never for today or a day to come, always for a day shift of yesterday", () => {
    const now = at("2026-12-22T10:00");
    expect(shift.isRunning(ctx, day, "2026-12-22", now)).toBe(true);
    expect(shift.isRunning(ctx, day, "2026-12-23", now)).toBe(true);
    expect(shift.isRunning(ctx, day, "2026-12-21", now)).toBe(false);
  });
  it("not for last night's shift until the hour it ends", () => {
    expect(shift.isRunning(ctx, night, "2026-12-21", at("2026-12-22T01:00"))).toBe(true);
    expect(shift.isRunning(ctx, night, "2026-12-21", at("2026-12-22T06:00"))).toBe(false);
  });
});
