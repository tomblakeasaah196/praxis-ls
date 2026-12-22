/**
 * Which shift a moment belongs to, and when that shift starts and ends.
 *
 * ── WHY A PUNCH NEEDS THIS ──────────────────────────────────────────────────
 *
 * A punch used to be filed under its calendar date. That is right for everyone
 * who works in the day and wrong for everyone who works through midnight: due
 * at 22:00, in at 00:10, the punch was dated to the NEXT day. The evening they
 * were due read Absent, and that night at 22:00 the clock refused them with
 * "You have already clocked out today" (TIM-21).
 *
 * `shiftDayOf` answers with the day the shift BEGAN, and the clock, the log,
 * the reminders and the nightly run all ask it, so none of them can file the
 * same punch under two different days.
 *
 * Everything here is pure, given a calendar context (`calendar.loadContext`).
 */
"use strict";

const calendar = require("./attendance.calendar");
const rules = require("./attendance.rules");

const DEFAULT_START = "08:00";
const DEFAULT_END = "17:00";
/** Arriving this long before a shift that starts after midnight is arriving
 *  for that shift, not for the day that is ending. */
const EARLY_MINUTES = 3 * 60;
/** Longer than this from start to end is not a shift: the start is the person's
 *  own and the end is somebody else's (the company closes at 17:00, they start
 *  at 22:00 and nobody typed when they finish). A normal day is assumed. Not
 *  when both are one day of their own week, 06:00 to 21:00: HR wrote that. */
const LONGEST_SHIFT = 14 * 60;
const USUAL_SHIFT = 9 * 60;

const pad = (n) => String(n).padStart(2, "0");

/** YYYY-MM-DD + n days, with no time-zone arithmetic: it is a calendar date. */
function addDays(iso, n) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!p) return null;
  const d = new Date(Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]) + n));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** This date's row in their own week, or null when their week does not decide it. */
const ownDayOf = (emp, isoDate) =>
  calendar.ownDay({ workDays: emp.work_days, schedule: emp.work_schedule, weekday: calendar.weekdayOf(isoDate) });

/**
 * The end of somebody's working day, "HH:MM".
 *
 * Their own override first, then what their weekly schedule says for THIS
 * weekday (only when it is a worked day), then when the entity's calendar
 * closes, then 17:00. The default is the answer for a person nobody ever filled
 * a time in for, which is most of them.
 */
function endTimeFor({ emp = {}, isoDate, calendarDay = null }) {
  const own = calendar.hhmm(emp.expected_end_time);
  if (own) return own;
  const day = ownDayOf(emp, isoDate);
  if (day && day.worked && calendar.hhmm(day.end)) return calendar.hhmm(day.end);
  if (calendarDay && calendar.hhmm(calendarDay.closes_at)) return calendar.hhmm(calendarDay.closes_at);
  return DEFAULT_END;
}

/** The zone one person's days are read in: their entity's, else the company's. */
function zoneFor(ctx, emp = {}) {
  const cal = ctx.calendarFor(emp.entity_id || null);
  return (cal && cal.timezone) || ctx.fallbackTimezone || "UTC";
}

/**
 * One person's shift on one date.
 * `night`: it ends "before" it starts, so it ends the next morning.
 */
function shiftOn(ctx, emp, isoDate) {
  const exp = calendar.forEmployee(ctx, emp, isoDate);
  const cal = ctx.calendarFor(emp.entity_id || null);
  const calendarDay = ((cal && cal.days) || []).find((d) => Number(d.weekday) === exp.weekday) || null;
  const start = exp.expectedStart || DEFAULT_START;
  let end = endTimeFor({ emp, isoDate, calendarDay });
  const from = rules.parseHHMM(start);
  const length = (rules.parseHHMM(end) - from + 1440) % 1440 || 1440;
  // Both ends from one row of their own week, and the same day: a long day HR
  // entered. Past midnight it stays suspect (08:00 to 05:00 is a typo for 17:00).
  const own = ownDayOf(emp, isoDate);
  const written = !!own && own.worked && own.start === start && own.end === end && end > start;
  if (length > LONGEST_SHIFT && !written) {
    const usual = (from + USUAL_SHIFT) % 1440;
    end = `${pad(Math.floor(usual / 60))}:${pad(usual % 60)}`;
  }
  return {
    exp, start, end,
    owed: exp.isWorkingDay && !exp.isHoliday,
    night: rules.parseHHMM(end) <= rules.parseHHMM(start),
  };
}

/**
 * The day whose shift this moment belongs to, YYYY-MM-DD.
 *
 * The local date, except twice: before the end of a night shift that began
 * yesterday it is yesterday, and shortly before a shift that starts after
 * midnight it is tomorrow.
 */
function shiftDayOf(ctx, emp, at) {
  const zone = zoneFor(ctx, emp);
  const day = rules.localDate(at, zone);
  const wall = rules.wallClock(at, zone);
  if (!day || !wall) return day;
  const yesterday = addDays(day, -1);
  const last = shiftOn(ctx, emp, yesterday);
  if (last.owed && last.night && wall.minutes < rules.parseHHMM(last.end)) return yesterday;

  const today = shiftOn(ctx, emp, day);
  const done = !today.owed || (!today.night && wall.minutes >= rules.parseHHMM(today.end));
  if (done) {
    const next = shiftOn(ctx, emp, addDays(day, 1));
    if (next.owed && 24 * 60 - wall.minutes + rules.parseHHMM(next.start) <= EARLY_MINUTES) return addDays(day, 1);
  }
  return day;
}

/**
 * Is this day's shift still to come, or still under way? Today always is: the
 * reconciler settles a day once it has ended. So is last night's, until the
 * hour it ends.
 */
function isRunning(ctx, emp, isoDate, now = new Date()) {
  const zone = zoneFor(ctx, emp);
  const today = rules.localDate(now, zone);
  if (!today) return false;
  if (isoDate >= today) return true;
  if (isoDate !== addDays(today, -1)) return false;
  const s = shiftOn(ctx, emp, isoDate);
  return s.night && rules.wallClock(now, zone).minutes < rules.parseHHMM(s.end);
}

module.exports = { DEFAULT_END, isRunning, addDays, endTimeFor, zoneFor, shiftOn, shiftDayOf };
