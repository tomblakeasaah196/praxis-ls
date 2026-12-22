/**
 * Expected working day for attendance (PR1).
 *
 * ── WHY THIS MODULE EXISTS ──────────────────────────────────────────────────
 *
 * Reconciliation used to decide "is this person expected today?" from
 * `employee.work_days` or the tenant `hr.weekend_days` setting, plus
 * `public_holiday`. The rest of the product already has a better answer: the
 * corporate **working calendar** (opens/closes per weekday, entity timezone,
 * entity holidays), which the milestone engine uses so a Douala yard and an
 * N'Djamena office are not the same week.
 *
 * Attendance that ignores that calendar marks Saturday absent for a Mon–Sat
 * yard and charges people for a day nobody asked them to work — or worse,
 * fails to charge a real working Saturday. One resolver, used by the
 * reconciler and (later) analytics, is the only way those answers stay the
 * same.
 *
 * ── PRECEDENCE ──────────────────────────────────────────────────────────────
 *
 *   1. Employee override (`work_days`, `expected_start_time`, `grace_minutes`)
 *      when set — a driver on Tue–Sat is not the office week.
 *   2. The employee's own week (`work_schedule`, 13775: the grid the contract
 *      prints and the only week the employee form edits). Added 3 Dec 2026
 *      (I-06): `work_days` has no input anywhere in the app, so before this the
 *      week HR actually recorded was ignored, and a Mon–Fri employee on a yard
 *      calendar open six or seven days was marked absent every Saturday.
 *      It decides the day AND, on a day it works, when that day starts. Until
 *      22 Dec 2026 the start was still the calendar's opening hour, so somebody
 *      recorded 09:00 to 18:00 in a company opening at 07:30 was reminded, and
 *      read Late, from 07:30.
 *   3. The entity working calendar (own, or inherited tenant default — same
 *      read as `corporate_entity.calendar.get`).
 *   4. Tenant `hr.weekend_days` + `hr.attendance_policy` + `public_holiday`.
 *
 * Holidays: an entity with its OWN calendar is the authority (entity holidays
 * only). An inherited calendar still UNIONS tenant `public_holiday` so a
 * national day is not dropped because nobody copied it onto the default.
 *
 * ── WHEN TRACKING BEGAN (I-06) ──────────────────────────────────────────────
 *
 * A day is only owed as attendance once there was a way to record it. The
 * owner, demoing the year view on 3 Dec 2026, found every day since 1 January
 * counted as absent although the company only started clocking in weeks ago.
 * `trackingStarts` reads when that was (the first punch recorded in each
 * entity), and `trackedSpan` puts the later of that and the hire date at the
 * start of each person's span, and the termination date at its end. Outside
 * the span nothing is expected, so nothing can be absent.
 *
 * `decideExpected` and `trackedSpan` are PURE. I/O lives in `loadContext` and
 * `trackingStarts`.
 */
"use strict";

const entityCalendar = require("../../master/corporate_entity/corporate_entity.calendar");
const { workSchedule } = require("@praxis/shared");
const { getSetting } = require("../../../shared/config/settings");
const leaveRules = require("../leave_allowance/leave.rules");
const rules = require("./attendance.rules");

const pad = (n) => String(n).padStart(2, "0");

/** getUTCDay() order, which is the order `working_calendar_day.weekday` uses. */
const DAY_CODE = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];

/** "07:30:00" / "07:30" → "07:30" for the lateness parser. */
function hhmm(value) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value || "").trim());
  if (!m) return null;
  return `${pad(Number(m[1]))}:${m[2]}`;
}

function weekdayOf(isoDate) {
  const p = leaveRules.parseDate(isoDate);
  if (!p) return null;
  return new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
}

function holidayMatches(isoDate, holidays, dateKey) {
  const p = leaveRules.parseDate(isoDate);
  if (!p || !Array.isArray(holidays)) return false;
  return holidays.some((h) => {
    const raw = h[dateKey] ?? h.holiday_date ?? h.holiday_on;
    const hp = leaveRules.parseDate(raw);
    if (!hp) return false;
    if (h.is_recurring) return hp.m === p.m && hp.d === p.d;
    return hp.y === p.y && hp.m === p.m && hp.d === p.d;
  });
}

/**
 * What the employee's own week says about one weekday: the grid's row (worked
 * or not, start, end), or null when the week does not decide it, because
 * `work_days` overrides it or HR never recorded one. The start (`decideExpected`)
 * and the end (`attendance.shift`) both read it here, so a day cannot start by
 * one rule and end by another.
 */
function ownDay({ workDays = null, schedule = null, weekday = null } = {}) {
  if (weekday === null || (Array.isArray(workDays) && workDays.length > 0)) return null;
  const week = workSchedule.normalise(schedule);
  return week ? week.days.find((d) => d.day === DAY_CODE[weekday]) || null : null;
}

/**
 * Decide what this ISO date is for one employee.
 *
 * @returns {{
 *   weekday: number|null,
 *   isWorkingDay: boolean,
 *   isHoliday: boolean,
 *   expectedStart: string,
 *   graceMinutes: number,
 *   timezone: string,
 *   source: 'employee'|'schedule'|'entity'|'tenant',
 * }}
 */
function decideExpected({
  isoDate,
  workDays = null,
  schedule = null,
  expectedStart = null,
  graceMinutes = null,
  calendar = null,
  publicHolidays = [],
  weekendDays = [0, 6],
  policyStart = "08:00",
  policyGrace = 10,
  fallbackTimezone = "Africa/Douala",
} = {}) {
  const weekday = weekdayOf(isoDate);
  const timezone = (calendar && calendar.timezone) || fallbackTimezone;
  const ownCalendar = !!(calendar && calendar.inherited === false);
  const calDays = (calendar && calendar.days) || [];
  const calHolidays = (calendar && calendar.holidays) || [];

  const entityHoliday = holidayMatches(isoDate, calHolidays, "holiday_date");
  const publicHoliday = holidayMatches(isoDate, publicHolidays, "holiday_on");
  // Own calendar is the authority. Inherited still unions the tenant list so a
  // national day is not lost because nobody copied it onto the default.
  const isHoliday = ownCalendar ? entityHoliday : (entityHoliday || publicHoliday);

  const openDay = calDays.find((d) => Number(d.weekday) === weekday);
  const hasEmployeeDays = Array.isArray(workDays) && workDays.length > 0;
  const own = ownDay({ workDays, schedule, weekday });

  let isWorkingDay;
  let source;
  if (hasEmployeeDays) {
    isWorkingDay = workDays.map(Number).includes(Number(weekday));
    source = "employee";
  } else if (own) {
    isWorkingDay = own.worked;
    source = "schedule";
  } else if (calendar && calDays.length) {
    isWorkingDay = !!openDay;
    source = "entity";
  } else {
    isWorkingDay = rules.isWorkingDay(weekday, { weekendDays });
    source = "tenant";
  }

  // A day their week does not work has no start of its own: the grid still
  // holds hours for it, and they are nobody's.
  const start = hhmm(expectedStart)
    || (own && own.worked && hhmm(own.start))
    || (openDay && hhmm(openDay.opens_at))
    || hhmm(policyStart)
    || "08:00";
  const grace = graceMinutes === null || graceMinutes === undefined
    ? Number(policyGrace)
    : Number(graceMinutes);

  return {
    weekday,
    isWorkingDay: !!isWorkingDay && weekday !== null,
    isHoliday,
    expectedStart: start,
    graceMinutes: Number.isFinite(grace) ? grace : 10,
    timezone,
    source,
  };
}

/** Working days in a calendar month under the same resolver as the day itself. */
function workingDaysInMonth(year, month, decide) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let n = 0;
  for (let d = 1; d <= last; d += 1) {
    const iso = `${year}-${pad(month)}-${pad(d)}`;
    const exp = decide(iso);
    if (exp.isWorkingDay && !exp.isHoliday) n += 1;
  }
  return n;
}

/**
 * Load calendars + tenant fallbacks once per reconcile pass.
 *
 * One `get` per distinct entity_id (plus a null-entity read for people with
 * no entity). A 300-person roster in two companies is two calendar reads, not
 * 300 — the old path already batched punches and leave for the same reason.
 */
async function loadContext(client, { entityIds = [] } = {}) {
  const [policyRaw, weekendRaw, tzRaw, holidaysRes] = await Promise.all([
    getSetting(client, "hr", "attendance_policy", null),
    getSetting(client, "hr", "weekend_days", null),
    getSetting(client, "hr", "timezone", "Africa/Douala"),
    client.query("SELECT holiday_on, is_recurring FROM public_holiday WHERE is_active"),
  ]);
  const policy = policyRaw || {};
  const list = Array.isArray(weekendRaw) ? weekendRaw : weekendRaw && Array.isArray(weekendRaw.days) ? weekendRaw.days : null;
  const weekendDays = (list || []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  const fallbackTimezone = typeof tzRaw === "string" && tzRaw.trim() ? tzRaw.trim() : "Africa/Douala";

  const ids = [...new Set((entityIds || []).filter(Boolean))];
  const byEntity = new Map();
  const unique = ids.length ? ids : [null];
  await Promise.all(unique.map(async (id) => {
    try {
      const cal = await entityCalendar.get(client, id);
      if (id) byEntity.set(id, cal);
      else byEntity.set(null, cal);
    } catch {
      // A missing calendar must not stop the reconciler. decideExpected falls
      // back to tenant weekend + policy.
      if (id) byEntity.set(id, null);
      else byEntity.set(null, null);
    }
  }));
  // People whose entity was not in the list still inherit the tenant default.
  if (!byEntity.has(null)) {
    try {
      byEntity.set(null, await entityCalendar.get(client, null));
    } catch {
      byEntity.set(null, null);
    }
  }

  return {
    policyStart: typeof policy.work_start === "string" && policy.work_start ? policy.work_start : "08:00",
    policyGrace: Number.isFinite(Number(policy.grace_minutes)) ? Number(policy.grace_minutes) : 10,
    weekendDays: weekendDays.length ? weekendDays : [0, 6],
    fallbackTimezone,
    publicHolidays: holidaysRes.rows,
    calendarFor: (entityId) => byEntity.get(entityId) || byEntity.get(null) || null,
  };
}

function forEmployee(ctx, emp, isoDate) {
  return decideExpected({
    isoDate,
    workDays: emp.work_days,
    schedule: emp.work_schedule,
    expectedStart: emp.expected_start_time,
    graceMinutes: emp.grace_minutes,
    calendar: ctx.calendarFor(emp.entity_id),
    publicHolidays: ctx.publicHolidays,
    weekendDays: ctx.weekendDays,
    policyStart: ctx.policyStart,
    policyGrace: ctx.policyGrace,
    fallbackTimezone: ctx.fallbackTimezone,
  });
}

/** A `date` column (or a Date) as YYYY-MM-DD, or null. */
function isoDay(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value).trim());
  return m ? m[1] : null;
}

/**
 * When attendance tracking began: the local date of the first punch recorded
 * in each entity, and across the whole tenant.
 *
 * Per entity because a group can start clocking in one company and not yet in
 * the next, and the second company's staff were not absent for the months
 * nobody there had a clock. An employee with no entity uses the tenant-wide
 * date. Any punch counts, held or rejected included: it proves the clock
 * existed, which is the only question here.
 *
 * @returns {{ byEntity: Map<string|null, string>, tenant: string|null }}
 */
async function trackingStarts(client, { timeZone = "Africa/Douala" } = {}) {
  const { rows } = await client.query(
    `SELECT e.entity_id, min((l.clock_in_at AT TIME ZONE $1)::date)::text AS first_day
       FROM attendance_log l
       JOIN employee e ON e.employee_id = l.employee_id
      GROUP BY e.entity_id`,
    [timeZone],
  );
  const byEntity = new Map();
  let tenant = null;
  for (const r of rows) {
    const day = isoDay(r.first_day);
    if (!day) continue;
    byEntity.set(r.entity_id || null, day);
    if (!tenant || day < tenant) tenant = day;
  }
  return { byEntity, tenant };
}

/**
 * The days this person's attendance is owed on: from the later of their hire
 * date and the day tracking began for their entity, to their termination date.
 *
 * `null` when tracking has not begun for them at all: nothing is expected, so
 * nothing can be absent. `to` is null for somebody still employed. PURE.
 */
function trackedSpan(emp, starts) {
  if (!emp || !starts) return null;
  const began = emp.entity_id && starts.byEntity.has(emp.entity_id)
    ? starts.byEntity.get(emp.entity_id)
    : emp.entity_id ? null : starts.tenant;
  if (!began) return null;
  const hired = isoDay(emp.hired_on);
  return {
    from: hired && hired > began ? hired : began,
    to: isoDay(emp.terminated_on),
  };
}

/** Is this date inside the span? A null span holds no dates. */
function isTracked(span, isoDate) {
  const day = isoDay(isoDate);
  if (!span || !day) return false;
  if (day < span.from) return false;
  return !(span.to && day > span.to);
}

/** A full working day when nothing says otherwise. */
const DEFAULT_DAY_MINUTES = 8 * 60;

/** Minutes from one `HH:MM` to another; a shift that ends past midnight wraps. */
function minutesBetween(start, end) {
  const a = hhmm(start);
  const b = hhmm(end);
  if (!a || !b) return null;
  const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const diff = toMin(b) - toMin(a);
  return diff > 0 ? diff : diff + 24 * 60;
}

/**
 * How long this person is expected to work on this date, in minutes — the
 * figure the clock-out confirmation compares the shift against.
 *
 * Their OWN schedule first (`employee.work_schedule`, the grid the contract
 * prints), then the entity's working calendar for that weekday, then a plain
 * eight hours on a working day. A day off, a holiday, or a weekday the
 * schedule does not work answers `null`: there is no target, and the clock
 * says so rather than inventing one. Pure.
 */
function expectedMinutes({ isoDate, schedule = null, calendar = null, isWorkingDay = true, isHoliday = false } = {}) {
  if (isHoliday) return { minutes: null, source: "holiday" };
  const weekday = weekdayOf(isoDate);
  if (weekday === null) return { minutes: null, source: "none" };
  const own = workSchedule.normalise(schedule);
  if (own) {
    const day = own.days.find((d) => d.day === DAY_CODE[weekday]);
    if (!day || !day.worked) return { minutes: null, source: "schedule" };
    return { minutes: minutesBetween(day.start, day.end), source: "schedule" };
  }
  if (!isWorkingDay) return { minutes: null, source: "calendar" };
  const calDay = calendar && (calendar.days || []).find((d) => Number(d.weekday) === weekday);
  const fromCalendar = calDay ? minutesBetween(calDay.opens_at, calDay.closes_at) : null;
  if (fromCalendar) return { minutes: fromCalendar, source: "entity" };
  return { minutes: DEFAULT_DAY_MINUTES, source: "default" };
}

module.exports = {
  hhmm,
  expectedMinutes,
  minutesBetween,
  DEFAULT_DAY_MINUTES,
  weekdayOf,
  ownDay,
  decideExpected,
  workingDaysInMonth,
  loadContext,
  forEmployee,
  isoDay,
  trackingStarts,
  trackedSpan,
  isTracked,
};
