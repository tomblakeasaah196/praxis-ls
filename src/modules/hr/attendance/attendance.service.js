/**
 * Attendance (MOD-14) — geofenced clock-in/out.
 *
 * Clock-in captures the device GPS, resolves the nearest active worksite
 * (haversine), decides on-site/off-site vs its radius, reverse-geocodes the point
 * to an address (geoapify, best-effort), and applies the tenant geofence policy
 * `hr.geofence` = off | warn | block (default warn). Worksites are the geofence
 * centres, managed here. Admin CRUD stays for corrections; the day-to-day surface
 * is the clock in/out + worksite actions.
 */
"use strict";

const decisions = require("../../../services/workflow/decisions");
const { makeService } = require("../../../shared/crud/resource");
const { logger } = require("../../../config/logger");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { getSetting, putSetting } = require("../../../shared/config/settings");
const { AppError } = require("../../../utils/errors");
const repo = require("./attendance.repo");
const events = require("./attendance.events");
// 0704: the lateness query, raised at the punch and adopted by the reconciler.
const hrQuery = require("./attendance.query");
const employeeService = require("../../master/employees/employees.service");
const geoapify = require("../../../services/geoapify.service");
const rules = require("./attendance.rules");
const reconcile = require("./attendance.reconcile");
const { locationStatus, locationSourceFromFix } = require("./attendance.location");
// 14403: how a punch is recorded when it used to be refused.
const review = require("./attendance.review");
// PR2: the pure summarizer and the payroll-shaped export. Both are pure — the
// I/O to feed them lives in `reportScope` below.
const analytics = require("./attendance.analytics");
const attendanceExport = require("./attendance.export");
const calendar = require("./attendance.calendar");
const shift = require("./attendance.shift");
const standing = require("./attendance.standing");
const exemption = require("../hr_discipline/hr_discipline.exemption");
const reminders = require("./attendance.reminders");
const { bestEffort } = require("./attendance.best-effort");

const base = makeService({ repo, moduleKey: events.MODULE, entity: "attendance", events });
const { dayFirst } = require("./attendance.text");

/**
 * How many punches the map will plot.
 *
 * Lower than the export's 20k on purpose: this is a picture, and ten thousand
 * pins is not a denser picture but an opaque one — the browser renders every
 * marker and the reader sees a solid block. The cap is the point past which the
 * map has stopped answering its question, and the payload reports when it bit.
 */
const MAP_PIN_LIMIT = 5000;

/** Great-circle distance in metres between two WGS-84 points. */
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** off | warn | block (default warn). Stored as a plain string or { mode }. */
async function geofenceMode(client) {
  const v = await getSetting(client, "hr", "geofence", "warn");
  const mode = typeof v === "string" ? v : (v && v.mode) || "warn";
  return ["off", "warn", "block"].includes(mode) ? mode : "warn";
}

/**
 * off | warn | block, DEFAULT OFF — and the difference from the geofence
 * default is deliberate.
 *
 * A tenant that upgrades into this migration has no registered devices, by
 * definition. Defaulting to `warn` would mark every punch in the company
 * untrusted on day one, which trains everybody to ignore the flag before it
 * has ever meant anything. Defaulting to `block` would stop the clock outright.
 * Off means nothing changes until an administrator turns it on, having first
 * let people register.
 */
async function devicePolicy(client) {
  const v = await getSetting(client, "hr", "device_policy", "off");
  const mode = typeof v === "string" ? v : (v && v.mode) || "off";
  return ["off", "warn", "block"].includes(mode) ? mode : "off";
}

/**
 * A DISTINGUISHABLE name for a device nobody has named yet.
 *
 * "Windows · Chrome" was the first attempt and it is useless: it names a browser
 * category, not a machine, so every Windows laptop in the company produces the
 * identical string. A manager looking at two rows that both say "Windows ·
 * Chrome" cannot do the one thing this register exists for — tell them apart —
 * and a second device appearing, which is the whole signal, becomes invisible.
 *
 * The fingerprint's first four characters fix that. They are not meaningful and
 * are not meant to be read as meaningful; they are a discriminator, so two rows
 * are never the same string and a human can say "approve the 7f3a one". Short
 * enough not to look like a secret, and it is not one — the value is already
 * opaque and already stored.
 *
 * This is still only a PLACEHOLDER. The real name comes from a person: the
 * employee or the manager renaming it to "Faith's laptop" or "Yard tablet",
 * which is why `label` is patchable and why the upsert never overwrites it.
 */
function deviceLabelFrom(userAgent, fingerprint) {
  const ua = String(userAgent || "");
  const os =
    /Android/i.test(ua) ? "Android" :
    /iPhone|iPad|iPod/i.test(ua) ? "iOS" :
    /Windows/i.test(ua) ? "Windows" :
    /Mac OS X|Macintosh/i.test(ua) ? "Mac" :
    /Linux/i.test(ua) ? "Linux" : null;
  const browser =
    // Order matters: Edge and Opera both claim Chrome, Chrome claims Safari.
    /Edg\//i.test(ua) ? "Edge" :
    /OPR\/|Opera/i.test(ua) ? "Opera" :
    /Chrome\//i.test(ua) ? "Chrome" :
    /Firefox\//i.test(ua) ? "Firefox" :
    /Safari\//i.test(ua) ? "Safari" : null;
  // The discriminator is the only part that is actually per-device, so it is
  // never dropped — an unrecognised user agent still yields a unique label.
  const tag = String(fingerprint || "").replace(/[^a-z0-9]/gi, "").slice(0, 4).toLowerCase();
  return [os, browser].filter(Boolean).concat(tag || []).join(" · ") || "Unrecognised device";
}

/**
 * Resolve the device presented with a punch against the register + the policy.
 *
 * Returns { device, trusted, blocked, presented, isNew }. `trusted` is null when no
 * device was presented at all (an older client, or the policy is off) — the
 * same three-valued convention `within_geofence` uses, and for the same reason:
 * "we did not check" must not be recorded as "we checked and it failed".
 *
 * IT NEVER REFUSES (14403). Under `block` this used to return `blocked: true`
 * and the punch was turned away with a 422, which left a person at work with
 * no record and a manager with nothing to approve. What `block` means now is
 * decided by `review.reviewFor`: the punch is written and held.
 *
 * `blocked` is a manager's decision about THIS phone, so it is answered at
 * every policy, `off` included. It used to be read only under `warn` and
 * `block`, neither of which any screen can switch on, so pressing Block on a
 * lost phone changed nothing and it went on clocking its owner in (TIM-23).
 */
async function resolveDevice(client, { employeeId, device }) {
  const mode = await devicePolicy(client);
  const fingerprint = device && typeof device.fingerprint === "string" ? device.fingerprint.trim() : "";

  if (!fingerprint) {
    return { mode, device: null, trusted: null, blocked: false, presented: false, isNew: false };
  }

  /*
   * RECORDING IS NOT ENFORCEMENT, and the two must not share a switch.
   *
   * This used to return early when the policy was `off`, so no device was ever
   * written. The consequence was a trap of the setting's own making: the
   * register could only fill while enforcement was on, and enforcement could
   * only be turned on safely once the register had filled. An administrator who
   * left the default in place saw an empty Devices panel forever and had no
   * path to `warn` that did not begin by flagging every punch in the company.
   *
   * So the row is written at EVERY policy. `off` means "do not judge", not "do
   * not look" — the register builds passively, and turning enforcement on later
   * is then a decision made against real data instead of a leap.
   */
  const row = await repo.upsertDevice(client, {
    employeeId,
    fingerprint,
    label: (device.label && String(device.label).trim()) || deviceLabelFrom(device.user_agent, fingerprint),
    userAgent: device.user_agent || null,
    platform: device.platform || null,
    locationPermission: device.location_permission || null,
  });

  // Three-valued, like `within_geofence`. Under `off` we recorded WHICH device
  // this was but formed no opinion about it, and writing `false` there would
  // paint every historic punch "Unapproved" the moment somebody enables the
  // policy — the retrospective flag the snapshot column exists to prevent.
  const blocked = row.status === "REVOKED";
  const trusted = mode === "off" && !blocked ? null : row.status === "TRUSTED";
  return { mode, device: row, trusted, blocked, presented: true, isNew: row.inserted === true };
}

/**
 * Resolve a captured point against the entity's worksites + reverse-geocode it.
 * within = true/false when a site exists; null when no coords or no sites (so the
 * "block" policy never traps a tenant that hasn't defined any geofence yet).
 */
async function resolveGeo(client, { entityId, lat, lng }) {
  const has = lat !== null && lat !== undefined && lng !== null && lng !== undefined;
  const label = has ? await geoapify.reverseGeocode(lat, lng) : null;
  if (!has) return { work_site_id: null, distance_m: null, within: null, label: null };

  const sites = await repo.activeSitesForEntity(client, entityId);
  let nearest = null;
  for (const s of sites) {
    const d = haversineMeters(Number(lat), Number(lng), Number(s.latitude), Number(s.longitude));
    if (nearest === null || d < nearest.distance) nearest = { site: s, distance: d };
  }
  if (!nearest) return { work_site_id: null, distance_m: null, within: null, label };
  const within = nearest.distance <= Number(nearest.site.radius_m || 150);
  return { work_site_id: nearest.site.work_site_id, distance_m: Math.round(nearest.distance), within, label };
}

/** How long after clocking out the person can take it back themselves. */
const UNDO_MS = 2 * 60_000;
/** Network and clock slack on the undo window, so a tap at 1:59 still counts. */
const UNDO_SLACK_MS = 30_000;

/**
 * The working day a moment belongs to, for ONE employee: their entity's
 * timezone (the working calendar's, else `hr.timezone`), the day the shift
 * began (attendance.shift: not always the date on the wall), and what that day
 * expects of them. One resolver for the clock's three questions — has today's
 * shift been done, how long is today, and is this second clock-in on the same
 * day as the first — so they cannot disagree about where a day ends.
 *
 * `dayOf` answers the same for any other moment, from the same read.
 */
async function employeeDay(client, empId, at = new Date()) {
  const emp = await repo.employeeForClock(client, empId);
  const ctx = await calendar.loadContext(client, { entityIds: emp && emp.entity_id ? [emp.entity_id] : [] });
  const cal = ctx.calendarFor(emp ? emp.entity_id : null);
  const timezone = (cal && cal.timezone) || ctx.fallbackTimezone;
  const dayOf = (moment) => (emp ? shift.shiftDayOf(ctx, emp, moment) : rules.localDate(moment, timezone));
  const date = dayOf(at);
  const exp = emp ? calendar.forEmployee(ctx, emp, date) : null;
  const expected = calendar.expectedMinutes({
    isoDate: date,
    schedule: emp ? emp.work_schedule : null,
    calendar: cal,
    isWorkingDay: exp ? exp.isWorkingDay : true,
    isHoliday: exp ? exp.isHoliday : false,
  });
  return { timezone, date, dayOf, expectedMinutes: expected.minutes };
}

/** A punch as the clock shows it: the device's name and the location word. */
async function forClock(client, row) {
  if (!row) return null;
  const device = row.hr_device_id ? await repo.getDevice(client, row.hr_device_id) : null;
  return { ...row, device_label: device ? device.label : null, location_status: locationStatus(row) };
}

/**
 * Bring ONE person's day up to date the moment they punch (owner decision,
 * 10 Dec 2026: "at the same millisecond someone clocks in it appears there").
 *
 * My HR, the HR history and the employee 360 read the reconciled day, which the
 * nightly run used to be the only thing to write, so a morning clock-in showed
 * nowhere until the next night. Re-running is safe by construction (upsert on
 * employee and day, waivers and raised queries kept), and it is narrowed to the
 * person who punched, so it never re-prices the roster. QUIET, so it adds no
 * ledger line of its own. A punch held for review is not presence yet and is
 * left to the review, which settles it once it is decided. Never fails the punch: a reconcile that errors is logged
 * and the nightly run writes the day as before.
 */
async function refreshDay(client, { employeeId, at, row = null, actor = {} }) {
  if (row && (row.review_status === "PENDING" || row.review_status === "REJECTED")) return;
  try {
    await bestEffort(client, "attendance_day_refresh", () => settleDayOf(client, { employeeId, at, actor }));
  } catch (err) {
    logger.warn({ err: err && err.message, employee: employeeId }, "[attendance] could not refresh the day at the punch, the nightly run will");
  }
}

/** Settle the day ONE person's punch belongs to, and nobody else's (TIM-04). A
 *  failure is the caller's: a manager who corrected a punch is told if the day
 *  did not follow, where a clock-in is never failed by it (refreshDay). */
async function settleDayOf(client, { employeeId, at, actor = {} }) {
  const day = await employeeDay(client, employeeId, at);
  return reconcile.reconcileDate(client, { date: day.date, actor, employeeIds: [employeeId], quiet: true });
}

/**
 * Take a clock-out back: the shift is running again, as if it had not been
 * closed. Shared by the employee's own two-minute Undo and a manager's Reopen,
 * so the two cannot clear different fields.
 */
async function clearClockOut(client, before, { actor = {}, eventKey, patch = {} }) {
  const row = await repo.update(client, before.attendance_id, {
    clock_out_at: null,
    out_latitude: null,
    out_longitude: null,
    out_within_geofence: null,
    out_geo_label: null,
    out_punched_offline: false,
    // The shift is running again, so it is nobody's automatic closing any more (15120).
    auto_closed_at: null,
    ...patch,
  });
  const entityRef = `attendance:${before.attendance_id}`;
  await emitEvent(client, { eventTypeKey: eventKey, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: eventKey, moduleKey: events.MODULE, entityRef, before, after: row });
  return row;
}

/** Why a clock-out time entered by hand cannot be right, or null when it can. */
function badClockOut({ clockInAt, at, now }) {
  if (Number.isNaN(at.getTime())) return "Enter the time the shift ended.";
  if (at <= new Date(clockInAt)) return "The shift must end after it began.";
  if (at > now) return "The shift cannot end in the future.";
  if (at.getTime() - new Date(clockInAt).getTime() > 24 * 3_600_000) return "A shift cannot last more than 24 hours.";
  return null;
}

async function resolveEmployee(client, employeeId, actor) {
  const id = employeeId || (actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null);
  if (!id) throw new AppError("NO_EMPLOYEE", "No employee is linked to your user. Ask HR to link your profile", 422);
  return id;
}

// ── Lateness (manager view). Expected start + grace from hr.attendance_policy. ──
const parseHHMM = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
/** The active LATENESS rule, or null. Same selection the reconciler makes
 *  (first by code, so the choice is stable) — the punch and the settlement must
 *  cite the same clause or the employee is told two different things. */
async function latenessRule(client) {
  // Off means no rule applies to anyone (see reconcile.chargesEnabled).
  if (!(await reconcile.chargesEnabled(client))) return null;
  const { rows } = await client.query(
    "SELECT * FROM hr_rule WHERE kind = 'LATENESS' AND is_active ORDER BY code LIMIT 1",
  );
  return rows[0] || null;
}

async function attendancePolicy(client) {
  const v = (await getSetting(client, "hr", "attendance_policy", null)) || {};
  return {
    workStart: parseHHMM(v.work_start) ?? 8 * 60,
    startText: typeof v.work_start === "string" && v.work_start ? v.work_start : "08:00",
    grace: Number(v.grace_minutes ?? 10),
    timeZone: await reconcile.timezoneOf(client),
  };
}
/**
 * Lateness for the admin log.
 *
 * The "(tz caveat)" that used to be on this function was a bug, not a caveat:
 * it read `new Date(clockInAt).getHours()`, i.e. the SERVER's clock. On a UTC
 * host — every container we deploy — a Cameroonian employee (UTC+1) arriving at
 * 08:30 read as 07:30 and was half an hour EARLY against an 08:00 start. Nobody
 * was ever late. `attendance.rules` reads the wall clock in the tenant's own
 * timezone; this is now a thin call onto the same code the reconciler uses, so
 * the log and the charged day can never disagree.
 */
function lateness(clockInAt, policy) {
  if (!clockInAt) return { is_late: false, minutes_late: 0 };
  const minutes = rules.minutesLate({
    clock_in_at: clockInAt,
    expected_start_time: policy.startText,
    grace_minutes: policy.grace,
    timeZone: policy.timeZone,
  });
  return { is_late: minutes > 0, minutes_late: minutes };
}

/** Statuses the reconciler writes when nobody punched: nothing happened on them. */
const NOTHING_RECORDED = new Set(["ABSENT", "WEEKEND", "OFF", "HOLIDAY"]);

/**
 * Lateness against each employee's OWN schedule (owner decision, 4 Dec 2026).
 *
 * The log and the clock-in query used to judge every punch against the tenant
 * policy (08:00 + 10 minutes) while the reconciler charged against the
 * person's own start and grace. Somebody who starts at 09:00 was shown "Late"
 * and sent a query at 08:30, then charged nothing that night. This resolves
 * the same calendar the reconciler uses, for a batch of rows in two queries.
 *
 * Returns a function: row -> { is_late, minutes_late, expected_start, timezone }.
 */
async function scheduleLateness(client, rows, policy) {
  const ids = [...new Set(rows.map((r) => r && r.employee_id).filter(Boolean))];
  const roster = await repo.schedulesFor(client, ids);
  const byId = new Map(roster.map((e) => [e.employee_id, e]));
  const ctx = roster.length
    ? await calendar.loadContext(client, { entityIds: roster.map((e) => e.entity_id) })
    : null;
  return (row) => {
    const none = { is_late: false, minutes_late: 0, expected_start: policy.startText, timezone: policy.timeZone };
    if (!row || !row.clock_in_at) return none;
    const emp = byId.get(row.employee_id);
    if (!emp || !ctx) return { ...none, ...lateness(row.clock_in_at, policy) };
    const zone = shift.zoneFor(ctx, emp) || policy.timeZone;
    const workDate = shift.shiftDayOf(ctx, emp, row.clock_in_at);
    const exp = calendar.forEmployee(ctx, emp, workDate);
    // A punch on a day off or a holiday is not late for anything.
    if (!exp.isWorkingDay || exp.isHoliday) return { ...none, expected_start: exp.expectedStart, timezone: zone, work_date: workDate };
    const minutes = rules.minutesLate({
      clock_in_at: row.clock_in_at,
      expected_start_time: exp.expectedStart,
      grace_minutes: exp.graceMinutes,
      timeZone: zone,
      work_date: workDate,
    });
    return { is_late: minutes > 0, minutes_late: minutes, expected_start: exp.expectedStart, timezone: zone, work_date: workDate };
  };
}

/**
 * A reconciled row that records nothing true about the day (I-06).
 *
 * Two kinds, both left behind by the nightly run before it knew better:
 *
 *   · any no-punch status on a day before the person's attendance was tracked
 *     (before their entity's first clock-in, before they were hired, after
 *     they left). The run wrote ABSENT on every working day since the record
 *     existed, and WEEKEND on the rest, whether or not anyone had a clock.
 *   · ABSENT on a day the calendar now says was not a working day for them
 *     (their own week off, a holiday entered afterwards).
 *
 * A row that still CHARGES money is never dropped, whatever its date: the
 * deduction is real until HR waives it, and hiding it here would hide money
 * payroll is going to take. Presence and leave are facts, and always stay.
 */
function phantomDay(d, expectedFor) {
  const status = String(d.status || "").toUpperCase();
  if (!NOTHING_RECORDED.has(status)) return false;
  if (Number(d.deduction_amount) > 0 && !d.justified) return false;
  let exp = null;
  try {
    exp = expectedFor(d.employee_id, String(d.work_date || "").slice(0, 10));
  } catch {
    // @silent:parse an unreadable calendar for one person keeps their row as it is.
    return false;
  }
  if (!exp) return false;
  if (exp.tracked === false) return true;
  return status === "ABSENT" && (!exp.isWorkingDay || exp.isHoliday);
}

/**
 * Everything a report over a window needs, read ONCE: the roster, the
 * reconciled days, the punches, and the calendar resolver bound to both.
 *
 * ── WHY ANALYTICS AND EXPORT SHARE THIS ────────────────────────────────────
 *
 * They are the same report in two renderings. If the export gathered its own
 * rows, a manager could read 96% punctuality on the screen and hand payroll a
 * file that says something else, and neither number would be checkable. One
 * gatherer, two consumers.
 *
 * ── SELF SCOPING IS ENFORCED HERE, NOT ONLY AT THE ROUTE ───────────────────
 *
 * When `employeeId` is set the caller is asking about ONE person — the `/mine`
 * endpoints resolve it from the authenticated user. Any `employeeIds` or
 * `department` that arrived alongside it is DROPPED rather than merged: a query
 * string must not be able to widen a self-scoped request into somebody else's
 * rows. The route already refuses to pass them; this is the second lock, and
 * the one a future route cannot forget to apply.
 */
async function reportScope(client, { from, to, employeeId = null, employeeIds = null, department = null, reader = null } = {}) {
  const selfOnly = !!employeeId;
  const ids = selfOnly ? null : employeeIds;
  const dept = selfOnly ? null : department;

  const policy = await attendancePolicy(client);
  const roster = await repo.rosterForReport(client, { employeeId, employeeIds: ids, department: dept });
  const ctx = await calendar.loadContext(client, { entityIds: roster.map((e) => e.entity_id) });
  const byId = new Map(roster.map((e) => [e.employee_id, e]));
  // From when each person's attendance is owed (I-06): the later of their hire
  // date and the day their entity started clocking in, to their termination.
  const starts = await calendar.trackingStarts(client, { timeZone: policy.timeZone });
  const spanById = new Map(roster.map((e) => [e.employee_id, calendar.trackedSpan(e, starts)]));

  /** The calendar resolver, per employee per date. THE only source of "was this
   *  a working day" in analytics and in the export (see their headers).
   *
   *  Outside the person's tracked span the day is answered as NOT a working
   *  day, flagged `tracked: false`, rather than null: null means "unknown" to
   *  the export, and a day before the clock existed is known. It was not owed. */
  const expectedFor = (id, isoDate) => {
    const emp = byId.get(id);
    if (!emp) return null;
    const decided = calendar.forEmployee(ctx, emp, isoDate);
    if (calendar.isTracked(spanById.get(id), isoDate)) return decided;
    return { ...decided, isWorkingDay: false, tracked: false };
  };

  // The workplace ZONE is a property of the calendar itself, not of the date,
  // so it is resolved once per employee. The expected START is not — see below.
  const zoneById = new Map();
  for (const emp of roster) {
    zoneById.set(emp.employee_id, calendar.forEmployee(ctx, emp, from).timezone || policy.timeZone);
  }

  const [dayRows, punches] = await Promise.all([
    reconcile.daysFor(client, { employeeId, employeeIds: ids, department: dept, from, to }),
    repo.punchesForRange(client, { from, to, employeeId, employeeIds: ids, department: dept, timeZone: policy.timeZone }),
  ]);

  /*
   * Decorate the day with the punch's location word, the same way `list` does
   * for the log. GUARDED ON `attendance_id`: a day with no punch never
   * presented a location to have failed, and `locationStatus` on an empty row
   * would answer "no_gps" — which would put a red No-GPS pill on every
   * approved leave day and every weekend. That is the conflation 10740 exists
   * to end, reintroduced one layer up.
   */
  const days = reconcile.forReader(dayRows, reader)
    .filter((d) => !phantomDay(d, expectedFor))
    .map((d) => (d.attendance_id ? { ...d, location_status: locationStatus(d) } : d));

  /*
   * Decorate each punch with the day it belongs to and whether it was late.
   * The day its SHIFT began, in the employee's own zone (attendance.shift) —
   * never `clock_in_at::date`, which is the UTC date and drops a 00:30 Douala
   * punch onto the day before.
   *
   * Lateness is measured against the employee's OWN expected start from the
   * resolver (their override, else their own week, else the entity calendar's
   * opens_at, else the tenant policy), the order the reconciler charges by. Using
   * the tenant policy here instead would make the punches sheet disagree with
   * the days sheet in the same workbook.
   */
  const decorated = punches.map((p) => {
    const emp = byId.get(p.employee_id);
    const zone = zoneById.get(p.employee_id) || policy.timeZone;
    const workDate = emp ? shift.shiftDayOf(ctx, emp, p.clock_in_at) : rules.localDate(p.clock_in_at, zone);
    /*
     * Resolved for THE PUNCH'S OWN DATE, not once per employee. A person's week
     * and a working calendar both start per weekday, so a yard that opens at 07:30 on
     * weekdays and 08:00 on Saturday would otherwise judge every Saturday punch
     * against the weekday time and report half the Saturday shift as late.
     * `decideExpected` is pure and does no I/O, so this costs a lookup.
     */
    const exp = emp && workDate ? calendar.forEmployee(ctx, emp, workDate) : null;
    const minutes = exp
      ? rules.minutesLate({
        clock_in_at: p.clock_in_at,
        expected_start_time: exp.expectedStart,
        grace_minutes: exp.graceMinutes,
        timeZone: zone,
        work_date: workDate,
      })
      : lateness(p.clock_in_at, policy).minutes_late;
    return {
      ...p,
      work_date: workDate,
      location_status: locationStatus(p),
      is_late: minutes > 0,
      minutes_late: minutes,
    };
  });

  // `fetched` is the row count BEFORE the phantom filter: whether the read hit
  // its ceiling is a fact about the read, not about what was kept.
  return { from, to, roster, days, fetched: dayRows.length, punches: decorated, expectedFor, policy };
}

/**
 * KPIs, heatmap, department rollup and per-employee compare rows for a window.
 *
 * Returns the summary PLUS the day rows, because the widget that draws the KPIs
 * also draws the table under them: two round trips for one screen would be two
 * chances for the halves to disagree about the same window.
 */
async function analyticsFor(client, { from, to, employeeId = null, employeeIds = null, department = null, reader = null, now = new Date() } = {}) {
  const scope = await reportScope(client, { from, to, employeeId, employeeIds, department, reader });
  const summary = analytics.summarize({
    from,
    to,
    days: scope.days,
    punches: scope.punches,
    employees: scope.roster,
    expectedFor: scope.expectedFor,
    // A running shift counts up to now (analytics `runningHours`), and the
    // expected days stop at the workplace's today.
    now,
    today: rules.localDate(now, scope.policy.timeZone),
  });
  return {
    ...summary,
    days: scope.days,
    // The window was cut short — say so rather than reporting a confident total
    // over half the month.
    truncated: scope.fetched >= reconcile.DAYS_LIMIT,
    timezone: scope.policy.timeZone,
  };
}

/** The same window as a downloadable file. `context` is the tenant
 *  WorkbookContext, resolved by the CONTROLLER inside its tenant connection —
 *  the contract `services/spreadsheet` states, so the builder stays pure. */
async function exportFor(client, { from, to, employeeId = null, employeeIds = null, department = null, format = "xlsx", sheet = "days", context = null, env = null, reader = null } = {}) {
  const scope = await reportScope(client, { from, to, employeeId, employeeIds, department, reader });
  return attendanceExport.toExport({
    days: scope.days,
    punches: scope.punches,
    from,
    to,
    format,
    sheet,
    context,
    env,
    expectedFor: scope.expectedFor,
  });
}

/**
 * The map layer (PR3, guide §3.6): punches that can be PINNED, plus the
 * worksite geofences to judge them against.
 *
 * ── SCOPE IS A PARAMETER, AND IT IS NOT OPTIONAL ───────────────────────────
 *
 * `scope` is one of `team` | `self` | `none`, decided by the CONTROLLER from
 * the actor's grants, and there is no default. A map is the one attendance
 * surface where a leak is not a row in a table somebody has to read — it is a
 * pin on a picture showing where a named colleague physically was, which is a
 * different order of disclosure. So the caller must state what it resolved,
 * and `self` without an `employeeId` returns nothing rather than falling
 * through to everybody (the failure mode `myAnalytics` records).
 *
 * ── ONLY PUNCHES THAT HAVE A POINT ─────────────────────────────────────────
 *
 * A no-GPS punch cannot be a pin — there is no coordinate, and inventing one
 * from the worksite or a last-known fix is exactly the spoofing rule 8 forbids.
 * They are COUNTED instead (`no_gps_count`), so the map can say "4 punches had
 * no location" rather than quietly showing fewer pins than the day had punches,
 * which reads as "everybody was here" and is the opposite of the truth.
 */
async function mapLayer(client, { from, to, scope = "none", actor = {} } = {}) {
  const empty = { from, to, scope, punches: [], worksites: [], no_gps_count: 0, truncated: false, timezone: null };
  if (scope === "none") return empty;
  // Resolved from the TOKEN, never from the query string — the same reason the
  // `/mine` endpoints resolve it rather than accepting it, and the reason an
  // unlinked user gets an empty map instead of an unscoped one.
  const employeeId = scope === "self"
    ? (actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null)
    : null;
  if (scope === "self" && !employeeId) return empty;

  const policy = await attendancePolicy(client);
  const rows = await repo.punchesForRange(client, {
    from,
    to,
    // The self lock, again at the data layer: `punchesForRange` builds
    // `al.employee_id = $n` from this, so a self-scoped call cannot widen.
    employeeId: scope === "self" ? employeeId : null,
    timeZone: policy.timeZone,
    limit: MAP_PIN_LIMIT,
  });

  /*
   * `Number(null)` is 0, not NaN — so a finite-check alone would place every
   * no-GPS punch at 0°N 0°E, in the Gulf of Guinea, as a confident pin. That is
   * the invented location rule 8 forbids, arrived at by arithmetic rather than
   * by intent, and on a Douala tenant it lands 500km offshore of real ones
   * where it reads as a plausible outlier rather than as an obvious null.
   * Presence is therefore tested BEFORE the coercion.
   */
  const num = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const pinnable = [];
  let noGps = 0;
  for (const p of rows) {
    const status = locationStatus(p);
    const lat = num(p.latitude);
    const lng = num(p.longitude);
    if (lat === null || lng === null) {
      noGps += 1;
      continue;
    }
    pinnable.push({
      attendance_id: p.attendance_id,
      employee_id: p.employee_id,
      employee_name: p.employee_name || null,
      department: p.department || null,
      clock_in_at: p.clock_in_at,
      clock_out_at: p.clock_out_at,
      latitude: lat,
      longitude: lng,
      accuracy_m: num(p.accuracy_m),
      distance_m: num(p.distance_m),
      within_geofence: p.within_geofence,
      geo_label: p.geo_label || null,
      work_site_id: p.work_site_id || null,
      device_label: p.device_label || null,
      location_status: status,
    });
  }

  // Worksites are the frame the pins are read against — an off-site pin means
  // nothing without the fence it is outside of — so they are drawn for anyone
  // who may see other people's pins at all. A self-scoped caller gets none:
  // the register of every company site is not part of "my own attendance".
  const worksites = scope === "team"
    ? (await repo.listSites(client))
      .filter((w) => w.is_active)
      .map((w) => ({
        work_site_id: w.work_site_id,
        entity_id: w.entity_id || null,
        name: w.name,
        latitude: num(w.latitude),
        longitude: num(w.longitude),
        radius_m: num(w.radius_m) || 150,
      }))
      // A fence with no centre cannot be drawn as a circle. Same rule as the
      // pins: nothing is placed at a coordinate nobody recorded.
      .filter((w) => w.latitude !== null && w.longitude !== null)
    : [];

  return {
    from,
    to,
    scope,
    punches: pinnable,
    worksites,
    no_gps_count: noGps,
    truncated: rows.length >= MAP_PIN_LIMIT,
    timezone: policy.timeZone,
  };
}

/** What a user with no linked employee record sees: a real, empty report. Not
 *  an error — they are not broken, they simply have no attendance. */
function emptyAnalytics(from, to) {
  return {
    ...analytics.summarize({ from, to }),
    days: [],
    truncated: false,
    timezone: null,
  };
}

/**
 * Everyone expected on `day` who has not clocked in yet. The provisional half
 * of `absence`, used for a day still in progress and for one never reconciled.
 *
 * "Expected" is the same answer the nightly run will give (TIM-22): a working
 * day in the person's own calendar, not a holiday, inside the span they are
 * tracked for (not before their first day, not after their last), and not on
 * leave, on a mission or suspended. It used to be every active employee, so on
 * a Saturday the panel listed the whole company, and somebody starting next
 * month was already missing.
 *
 * `expected` is how many people the day expects in all, so the screen can tell
 * "everybody is in" from "nobody works today".
 */
async function provisionalAbsence(client, day, tz) {
  const roster = await repo.expectedRoster(client);
  const ctx = await calendar.loadContext(client, { entityIds: roster.map((e) => e.entity_id) });
  const starts = await calendar.trackingStarts(client, { timeZone: tz });
  const away = await standing.awayOn(client, day);
  const punches = await repo.clockInsAround(client, day);
  const byId = new Map(roster.map((e) => [e.employee_id, e]));
  const inToday = new Set(punches
    .filter((p) => byId.has(p.employee_id) && shift.shiftDayOf(ctx, byId.get(p.employee_id), p.clock_in_at) === day)
    .map((p) => p.employee_id));
  const expected = roster.filter((e) => {
    if (!calendar.isTracked(calendar.trackedSpan(e, starts), day)) return false;
    if (away.has(e.employee_id)) return false;
    const exp = calendar.forEmployee(ctx, e, day);
    return exp.isWorkingDay && !exp.isHoliday;
  });
  const absent = expected
    .filter((e) => !inToday.has(e.employee_id))
    .map((e) => ({ employee_id: e.employee_id, full_name: e.full_name, department: e.department }));
  return { date: day, reconciled: false, count: absent.length, expected: expected.length, absent };
}

async function listLogPage(client, q) {
  const policy = await attendancePolicy(client);
  const out = await repo.listPage(client, { ...q, timeZone: policy.timeZone });
  const lateFor = await scheduleLateness(client, out.rows, policy);
  // `timezone` on each row so the screen prints the clock time in the
  // workplace's zone and says which zone that is, not the reader's device.
  return {
    total: out.total,
    rows: out.rows.map((r) => ({
      ...r,
      ...lateFor(r),
      location_status: locationStatus(r),
    })),
  };
}

module.exports = {
  ...base,
  resolveGeo,

  /**
   * Correct a punch by hand. Nobody corrects their own (TIM-15), and the day it
   * belongs to follows at once, on both dates if the clock-in moved to another.
   */
  async update(client, { id, patch = {}, actor = {} }) {
    const before = await repo.findById(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Punch not found", 404);
    await reconcile.assertNotOwnDay(client, {
      employeeId: before.employee_id, actor, entityRef: `attendance:${id}`, what: "attendance correction",
      message: "This is your own shift, so someone else must correct it.",
    });
    const row = await base.update(client, { id, patch, actor });
    for (const p of [before, row]) {
      if (p && p.employee_id && p.clock_in_at) await settleDayOf(client, { employeeId: p.employee_id, at: p.clock_in_at, actor });
    }
    return row;
  },

  /** Attendance log decorated with lateness + location_status (manager view). */
  list: async (client, q = {}) => (await listLogPage(client, q)).rows,

  /** The same decorated log, one page of it, with the true count of rows. */
  listPage: (client, q = {}) => listLogPage(client, q),

  /**
   * Who was actually absent on a day.
   *
   * ── WHAT THIS USED TO REPORT ─────────────────────────────────────────────
   *
   * "Every active employee with no clock-in." That counted as absent: everybody
   * on approved leave, everybody whose shift does not include that weekday,
   * everybody on a public holiday, and — because it defaulted to TODAY —
   * everybody who simply had not arrived yet at the time the page was opened.
   * A manager checking absences at 08:30 saw most of the company.
   *
   * It now reads the reconciled day (0697), where those cases are distinct
   * states rather than the same missing row. `attendance_log.clock_in_at::date`
   * is gone with it: that compared a UTC date to a local one, so a punch after
   * 23:00 Douala counted for the following day.
   *
   * ── AND WHEN A DAY HAS NOT BEEN RECONCILED YET ───────────────────────────
   *
   * The reconciler runs on completed days, so TODAY has no rows. Rather than
   * report a quiet, wrong zero, this says so — `reconciled: false` — and falls
   * back to the raw "no punch yet" list, labelled as provisional. A screen can
   * then tell the truth instead of implying the day is settled.
   *
   * ── TODAY IS NEVER SETTLED ───────────────────────────────────────────────
   *
   * "Any day row exists" used to stand for "the day was reconciled". Since a
   * punch refreshes its own person's day (refreshDay, 10 Dec 2026), the first
   * clock-in of the morning writes a row for TODAY, so the panel flipped to
   * "Absent 0, Nobody was absent" and hid everyone who had not arrived. A day
   * still in progress, or one ahead, is answered provisionally whatever rows it
   * holds; only a day that has ENDED in the workplace's zone reads as settled.
   * `now` is a parameter so a test can pin it.
   */
  async absence(client, { date = null, now = new Date() } = {}) {
    const tz = (await attendancePolicy(client)).timeZone;
    const today = rules.localDate(now, tz);
    const day = date || today;
    if (today && day >= today) return provisionalAbsence(client, day, tz);
    const { rows } = await client.query(
      `SELECT d.employee_id, e.full_name, e.department, d.status, d.minutes_late,
              d.deduction_amount, d.justified
         FROM attendance_day d
         JOIN employee e ON e.employee_id = d.employee_id
        WHERE d.work_date = $1 AND d.status = 'ABSENT'
        ORDER BY e.full_name`,
      [day],
    );
    const { rows: any } = await client.query("SELECT 1 FROM attendance_day WHERE work_date = $1 LIMIT 1", [day]);
    if (any[0]) return { date: day, reconciled: true, count: rows.length, absent: rows };
    return provisionalAbsence(client, day, tz);
  },


  /**
   * The caller's currently-open punch (or null). Unlike clock-in/out this never
   * 422s on a non-employee user (e.g. an admin/manager viewing the app): the
   * always-visible clock widget polls this on mount for everyone, so a user with
   * no linked employee simply has "no open punch" rather than an error.
   */
  async open(client, { employeeId = null, actor = {} }) {
    const empId = employeeId || (actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null);
    if (!empId) return null;
    return repo.openForEmployee(client, empId);
  },

  /**
   * The clock's own question, answered in one call: is the caller an employee
   * at all, and if so, are they on the clock (14403).
   *
   * `open` answers null for both "not an employee" and "not on shift", and the
   * clock needs to tell those apart: only an employee should ever be asked for
   * location. No grant beyond being signed in, for the same reason as the
   * `/mine` routes — it only ever describes the caller.
   */
  async me(client, { actor = {}, fingerprint = null }) {
    const empId = actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null;
    if (!empId) return { linked: false, open: null, done: null, expected_minutes: null, undo_until: null, device: null, reminder: null };
    const open = await repo.openForEmployee(client, empId);
    /*
     * The day is the OPEN shift's day when there is one — a night shift that
     * started yesterday is still yesterday's shift — and today otherwise.
     */
    const day = await employeeDay(client, empId, open ? new Date(open.clock_in_at) : new Date());
    let done = null;
    let undoUntil = null;
    if (!open) {
      const last = await repo.lastForEmployee(client, empId);
      const until = last && last.clock_out_at ? new Date(last.clock_out_at).getTime() + UNDO_MS : 0;
      if (until > Date.now()) undoUntil = new Date(until).toISOString();
      // A night shift that ended after midnight began yesterday: it is shown while it can be undone.
      if (undoUntil || (until && day.dayOf(last.clock_in_at) === day.date)) done = await forClock(client, last);
    }
    /*
     * Is THIS browser on the caller's register yet (28 Nov 2026)? The clock
     * asks for a name before the first punch from a device, not after it, so
     * it has to know before the tap. Keyed by (employee, fingerprint), exactly
     * as the register is: a shared yard tablet is a new device to each person
     * who picks it up. Null when the browser sent no id: nothing to answer.
     */
    let device = null;
    if (fingerprint) {
      const row = await repo.deviceForEmployee(client, empId, fingerprint);
      device = row
        ? { known: true, hr_device_id: row.hr_device_id, label: row.label, status: row.status }
        : { known: false, hr_device_id: null, label: null, status: null };
    }
    /*
     * The in-app reminder window (TIM-01, TIM-02): what is due of this person
     * right now, decided by the same function the push sweep uses. Never fails
     * the clock's own read: no window is the safe answer.
     */
    let reminder = null;
    try {
      reminder = await bestEffort(client, "attendance_reminder_read", () => reminders.reminderFor(client, empId));
    } catch (err) {
      logger.warn({ err: err && err.message }, "[attendance] could not work out the clock reminder");
    }
    return {
      linked: true,
      open: await forClock(client, open),
      done,
      expected_minutes: day.expectedMinutes,
      undo_until: undoUntil,
      device,
      reminder,
    };
  },

  /**
   * The employee's own two-minute Undo after a clock-out (owner's decision).
   *
   * Clocking out locks the clock for the rest of the day, so a mis-tap needs a
   * way back that does not involve finding a manager. Two minutes on the
   * server's clock, plus slack for the network; after that only a manager can
   * reopen the shift.
   */
  async undoClockOut(client, { actor = {} }) {
    const empId = await resolveEmployee(client, null, actor);
    if (await repo.openForEmployee(client, empId)) {
      throw new AppError("ALREADY_CLOCKED_IN", "You are already on the clock", 409);
    }
    const last = await repo.lastForEmployee(client, empId);
    if (!last || !last.clock_out_at) throw new AppError("NOTHING_TO_UNDO", "There is no clock-out to undo", 409);
    if (Date.now() - new Date(last.clock_out_at).getTime() > UNDO_MS + UNDO_SLACK_MS) {
      throw new AppError("UNDO_EXPIRED", "It is too late to undo. Ask a manager to reopen the shift", 409);
    }
    const reopened = await clearClockOut(client, last, { actor, eventKey: events.CLOCK_OUT_UNDONE });
    await refreshDay(client, { employeeId: empId, at: reopened.clock_in_at, row: reopened, actor });
    return forClock(client, reopened);
  },

  /**
   * A manager corrects how a shift ended (TIM-05).
   *
   * With `clock_out_at`, the shift ends at that time, whatever was there: a
   * wrong automatic clock-out, a mis-tap, or nothing at all because it is still
   * running. This is the way to put right a shift the system closed: reopening
   * one left it running, so the next one-minute check closed it again at the
   * same wrong moment.
   *
   * Without a time the clock-out is taken off and the shift runs again, which
   * only makes sense for a shift of today. For an earlier one it is refused and
   * the time is asked for. `reopened_at` tells the automatic clock-out to count
   * its two hours from now, not from an end time that has already passed.
   *
   * That one person's day is brought up to date, never the whole company's.
   */
  async reopen(client, { id, clock_out_at = null, clockOutAt = clock_out_at, actor = {}, now = new Date() }) {
    const before = await repo.findById(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Punch not found", 404);
    await reconcile.assertNotOwnDay(client, {
      employeeId: before.employee_id, actor, entityRef: `attendance:${id}`, what: "attendance correction",
      message: "This is your own shift, so someone else must correct it.",
    });
    const day = await employeeDay(client, before.employee_id, new Date(before.clock_in_at));
    const mark = { reopened_at: now, reopened_by: await resolveActorId(client, actor.user_id) };
    let row;
    if (clockOutAt) {
      const at = new Date(clockOutAt);
      const message = badClockOut({ clockInAt: before.clock_in_at, at, now });
      if (message) throw new AppError("VALIDATION_ERROR", message, 422, { clock_out_at: [message] });
      row = await clearClockOut(client, before, {
        actor, eventKey: events.CLOCK_OUT_CORRECTED, patch: { ...mark, clock_out_at: at },
      });
    } else {
      if (!before.clock_out_at) throw new AppError("NOT_CLOSED", "This shift is still running", 409);
      if (day.date < day.dayOf(now)) {
        const message = `This shift was on ${dayFirst(day.date)}. Give the time it ended.`;
        throw new AppError("CLOCK_OUT_TIME_NEEDED", message, 422, { clock_out_at: [message] });
      }
      if (await repo.openForEmployee(client, before.employee_id)) {
        throw new AppError("ALREADY_CLOCKED_IN", "This employee already has a shift running", 409);
      }
      row = await clearClockOut(client, before, { actor, eventKey: events.REOPENED, patch: mark });
    }
    await settleDayOf(client, { employeeId: row.employee_id, at: row.clock_in_at, actor });
    return { ...row, location_status: locationStatus(row) };
  },

  /**
   * Clock in: geofenced, device-checked, one open shift at a time — and NEVER
   * refused for where, on what, or when (14403).
   *
   * `block` policies hold the punch for a manager (`review_status = 'PENDING'`)
   * instead of throwing. The 422s this used to raise — OUT_OF_GEOFENCE and
   * DEVICE_NOT_REGISTERED — turned a person standing at work into a person
   * with no record, which is the one outcome strictly worse than a flagged
   * punch. The only refusals left are the ones a punch cannot exist without:
   * no employee behind the login, an inactive employee, and a shift that is
   * already open.
   *
   * The snake_case keys are the request body as the controller passes it; the
   * camelCase ones are for callers inside the backend. Both are accepted
   * because the body has always been spread straight in.
   */
  async clockIn(client, {
    employeeId = null, latitude = null, longitude = null, accuracy = null, device = null,
    location_error = null, client_ref = null, tapped_at = null,
    locationError = location_error, clientRef = client_ref, tappedAt = tapped_at,
    actor = {},
  }) {
    const empId = await resolveEmployee(client, employeeId, actor);
    await employeeService.assertActive(client, empId);
    const open = await repo.openForEmployee(client, empId);
    if (open) {
      /*
       * The same punch, sent again. A phone that queued a clock-in offline
       * replays it with the same reference, and if the idempotency record has
       * expired by then this is the only thing standing between that replay
       * and a 409 that strands the punch in the outbox as "rejected" — while
       * the shift it describes is right here.
       */
      if (clientRef && open.client_ref === clientRef) {
        return { ...open, device_new: false, location_status: locationStatus(open) };
      }
      throw new AppError("ALREADY_CLOCKED_IN", "You already have an open shift. Clock out first", 409);
    }

    const receivedAt = new Date();
    const last = await repo.lastForEmployee(client, empId);
    const tap = review.resolveTapTime({
      tappedAt,
      receivedAt,
      notBefore: last ? last.clock_out_at || last.clock_in_at : null,
    });

    /*
     * ONE SHIFT A DAY (owner's decision). Once today's shift is clocked out,
     * the clock is done until tomorrow: the button is disabled, and this is
     * the same rule for a second device, an old tab or a replayed queue. The
     * way back from a mistaken clock-out is the two-minute Undo, then a
     * manager's Reopen — never a second shift. "Today" is the day of the
     * CLOCK-IN, so somebody who worked through midnight starts a new day.
     */
    if (last && last.clock_out_at) {
      const day = await employeeDay(client, empId, tap.at);
      if (day.dayOf(last.clock_in_at) === day.date) {
        throw new AppError("SHIFT_DONE_TODAY", "You have already clocked out today", 409);
      }
    }

    const entityId = await repo.entityForEmployee(client, empId);
    const geo = await resolveGeo(client, { entityId, lat: latitude, lng: longitude });
    const mode = await geofenceMode(client);
    /*
     * The device is resolved BEFORE the verdict, and recorded at every policy:
     * an unapproved device must be ON THE REGISTER, dated, for the manager who
     * has to decide about it.
     */
    const dev = await resolveDevice(client, { employeeId: empId, device });
    const verdict = review.reviewFor({
      geofenceMode: mode,
      within: geo.within,
      devicePolicy: dev.mode,
      devicePresented: dev.presented,
      deviceTrusted: dev.trusted,
      deviceBlocked: dev.blocked,
      timeImplausible: tap.implausible,
    });

    /*
     * One source of truth for "did a fix arrive". `locationSourceFromFix` is
     * what the column stores and what `locationStatus` reads back, so deriving
     * `hasFix` FROM it — rather than re-testing the coordinates here — keeps the
     * stored snapshot and the `location` payload from ever disagreeing.
     */
    const location_source = locationSourceFromFix(latitude, longitude);
    const hasFix = location_source === "gps";
    // `repo.create`, not `repo.insert`: the factory has never exposed `insert`,
    // and calling it threw on EVERY clock-in until the punch was made visible
    // enough for somebody to press it.
    const row = await repo.create(client, {
      employee_id: empId,
      clock_in_at: tap.at,
      received_at: receivedAt,
      punched_offline: tap.offline,
      client_ref: clientRef || null,
      latitude, longitude, accuracy_m: accuracy,
      work_site_id: geo.work_site_id, distance_m: geo.distance_m,
      within_geofence: geo.within, geo_label: geo.label,
      location_source,
      // The phone's reason is kept only when there is nothing to explain away:
      // a punch that carried a location has no "why not".
      location_error: hasFix ? null : (review.LOCATION_ERRORS.includes(locationError) ? locationError : null),
      hr_device_id: dev.device ? dev.device.hr_device_id : null,
      device_trusted: dev.trusted,
      location: hasFix ? { lat: latitude, lng: longitude, accuracy } : null,
      review_status: verdict.status,
      review_reasons: verdict.reasons,
    });
    const entityRef = `attendance:${row.attendance_id}`;
    await emitEvent(client, { eventTypeKey: events.CLOCKED_IN, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: { within_geofence: geo.within, work_site_id: geo.work_site_id } });
    // A punch held for a manager is a decision waiting: on the Approvals list
    // and in Awaiting Me, and the managers told. Nobody was, so a held punch
    // sat until somebody happened to open the attendance screen.
    if (row.review_status === "PENDING") {
      await decisions.open(client, {
        entityRef, moduleKey: events.MODULE, label: "Held punch",
        requestedBy: actor.user_id || null, url: "/hr/attendance",
      });
    }
    if (geo.within === false) {
      await emitEvent(client, { eventTypeKey: events.OFFSITE, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: { distance_m: geo.distance_m } });
    }
    // A punch from a device nobody has approved is the signal this table exists
    // to raise — under `warn` it is accepted, so the event is the ONLY trace a
    // manager gets in the moment.
    // `=== false`, not `!dev.trusted`. Under the `off` policy `trusted` is null
    // — recorded but not judged — and the loose test would raise this alert on
    // every punch in a workspace that has deliberately not switched enforcement
    // on. An alert that fires when nobody asked for it is one nobody reads.
    if (dev.device && dev.trusted === false) {
      await emitEvent(client, {
        eventTypeKey: events.UNTRUSTED_DEVICE, moduleKey: events.MODULE, entityRef,
        actorUserId: actor.user_id || null,
        payload: { hr_device_id: dev.device.hr_device_id, status: dev.device.status },
      });
    }
    if (verdict.held) {
      await emitEvent(client, {
        eventTypeKey: events.HELD, moduleKey: events.MODULE, entityRef,
        actorUserId: actor.user_id || null,
        payload: { reasons: verdict.reasons },
      });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.CLOCKED_IN, moduleKey: events.MODULE, entityRef, after: row });

    /*
     * ASK THEM NOW (0704).
     *
     * The auto-query used to be raised by the nightly reconciler, so somebody
     * ninety minutes late on Tuesday was asked about it on Wednesday — when the
     * true answer has to be recalled rather than given, and the manager who
     * watched them arrive has moved on.
     *
     * Three things about the shape of this:
     *
     *   It NEVER fails the punch. Clocking in is how somebody gets paid, and a
     *   missing rule, a missing policy or a database hiccup in the query path
     *   must not be the reason they cannot start work. Caught, logged, ignored.
     *
     *   The deduction is stated as a PROSPECT, not a fact — the day is not over
     *   and leave, a correction or a waiver can still change it. `composeQuery`
     *   handles that with `settled: false`.
     *
     *   The row it writes is the SAME row the reconciler will adopt tonight,
     *   keyed on (employee, work_date, rule). Without that the employee gets
     *   asked twice about one late morning.
     *
     * And it asks nobody who was not expected (TIM-19): somebody on approved
     * leave who comes in to sign a paper, or who has the morning off, is not
     * late for anything.
     */
    {
      try {
        // Inside the try: resolving the schedule reads the database, and a
        // failure there must not be the reason somebody cannot clock in.
        const policy = await attendancePolicy(client);
        const late = (await scheduleLateness(client, [row], policy))(row);
        const rule = late.is_late ? await latenessRule(client) : null;
        const asks = rules.asksAboutTheDay(rule, late.minutes_late)
          && !(await exemption.exemptAmong(client, [empId])).has(empId)
          && !(await standing.awayOn(client, late.work_date, { employeeIds: [empId] })).has(empId);
        if (asks) {
          await hrQuery.upsertAutoQuery(client, {
            employeeId: empId,
            workDate: late.work_date,
            rule,
            source: "CLOCK_IN",
            minutesLate: late.minutes_late,
            expectedStart: late.expected_start,
            // Not computed here: the daily rate depends on the month's working
            // days and the reconciler owns that arithmetic. Quoting a figure
            // the settlement might not match is worse than quoting none.
            deduction: 0,
            settled: false,
            attendanceId: row.attendance_id,
            timeZone: late.timezone,
            actorId: await resolveActorId(client, actor.user_id),
          });
        }
      } catch (err) {
        logger.warn({ err, employee: empId }, "[attendance] could not raise the clock-in query — the punch stands");
      }
    }

    // The day shows in My HR and the HR history from this moment, not tomorrow.
    await refreshDay(client, { employeeId: empId, at: row.clock_in_at, row, actor });

    /*
     * `device_new` is TRANSIENT — not a column, and deliberately not one.
     *
     * It answers one question, once: "has this person just clocked in from a
     * device nobody has named?" The clock uses it to offer a naming prompt on
     * that punch alone. Storing it would mean a row that is permanently "new",
     * and every later reader would have to know it meant "was new, then".
     */
    return { ...row, device_new: dev.isNew === true, location_status: locationStatus(row) };
  },

  /**
   * Rename YOUR OWN device.
   *
   * Separate from `setDeviceStatus` because the permissions are genuinely
   * different, not as a convenience. Deciding a device is TRUSTED is a manager's
   * call and sits behind MOD-14 `edit`; calling your own phone "my phone" is not,
   * and gating it the same way would mean the only person who knows what the
   * device actually is cannot say so. This is gated on `create` — the grant that
   * already lets them punch.
   *
   * It can therefore ONLY set the label, and ONLY on a row belonging to the
   * caller's own employee record. A 404 rather than a 403 for somebody else's
   * device: whether a given device id exists is not a question this endpoint
   * should answer.
   */
  async renameOwnDevice(client, { id, label, actor = {} }) {
    const empId = await resolveEmployee(client, null, actor);
    const before = await repo.getDevice(client, id);
    if (!before || before.employee_id !== empId) {
      throw new AppError("NOT_FOUND", "Device not found", 404);
    }
    const row = await repo.updateDevice(client, id, { label: String(label).trim() });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DEVICE_CHANGED, moduleKey: events.MODULE, entityRef: `hr_device:${id}`, before, after: row });
    return row;
  },

  /**
   * Clock out the caller's (or a given) open shift, optionally with geo.
   *
   * `tapped_at` is honoured the same way as on the way in (14403): a clock-out
   * held on the phone while offline keeps the moment it was tapped, and one
   * whose time does not add up — before the clock-in it closes, more than a day
   * old, or in the future — is written anyway and held for a manager.
   */
  async clockOut(client, {
    id = null, employeeId = null, latitude = null, longitude = null,
    tapped_at = null, tappedAt = tapped_at,
    actor = {},
  }) {
    let before = null;
    if (id) before = await repo.findById(client, id);
    else {
      const empId = await resolveEmployee(client, employeeId, actor);
      before = await repo.openForEmployee(client, empId);
    }
    if (!before) throw new AppError("NO_OPEN_SHIFT", "No open shift to clock out", 404);
    if (before.clock_out_at) throw new AppError("ALREADY_CLOSED", "Attendance already clocked out", 422);

    const tap = review.resolveTapTime({ tappedAt, receivedAt: new Date(), notBefore: before.clock_in_at });
    // A clock-out cannot precede its own clock-in, whatever the phone's clock
    // says. The claimed time is kept in the audit row below; the stored one is
    // the earliest moment that is not a contradiction.
    const at = before.clock_in_at && tap.at < new Date(before.clock_in_at) ? new Date(before.clock_in_at) : tap.at;

    let outGeo = { within: null, label: null };
    if (latitude !== null && latitude !== undefined && longitude !== null && longitude !== undefined) {
      const entityId = await repo.entityForEmployee(client, before.employee_id);
      const g = await resolveGeo(client, { entityId, lat: latitude, lng: longitude });
      outGeo = { within: g.within, label: g.label };
    }
    const held = tap.implausible
      ? review.mergeReview(before, { reasons: ["offline_time"], held: true })
      : {};
    const row = await repo.update(client, before.attendance_id, {
      clock_out_at: at,
      out_punched_offline: tap.offline,
      out_latitude: latitude, out_longitude: longitude,
      out_within_geofence: outGeo.within, out_geo_label: outGeo.label,
      ...held,
    });
    const entityRef = `attendance:${before.attendance_id}`;
    await emitEvent(client, { eventTypeKey: events.CLOCKED_OUT, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CLOCKED_OUT, moduleKey: events.MODULE, entityRef, before, after: row });
    await refreshDay(client, { employeeId: before.employee_id, at: before.clock_in_at, row, actor });
    return row;
  },

  /**
   * Attach a location reading that reached the server AFTER its punch (14403).
   *
   * The clock no longer makes somebody wait on a slow GPS: it punches after at
   * most five seconds and keeps listening. When a reading lands it is sent
   * here, addressed by the phone's own `client_ref` because a punch queued
   * offline has no server id the phone ever learned.
   *
   * WHAT THE DELAY IS MEASURED AGAINST. For a live punch, the server's own
   * clock: the moment this request arrived, which a client cannot dress up as
   * earlier. For a punch that was held offline the arrival time means nothing,
   * so the phone's `fix_at` is used, bounded to the punch and to now.
   *
   * Inside the judging window the reading is where the tap happened and decides
   * on-site exactly as if it had come with the punch, including holding it
   * under `block`. Later, it is shown and labelled `late` and decides nothing.
   * Later still, it is dropped. None of these can fail the punch: the worst a
   * late reading can do is nothing.
   */
  async attachFix(client, {
    client_ref = null, attendance_id = null, phase = "in",
    latitude, longitude, accuracy = null, fix_at = null,
    actor = {},
  }) {
    const empId = await resolveEmployee(client, null, actor);
    const before = client_ref
      ? await repo.findByClientRef(client, empId, client_ref)
      : attendance_id ? await repo.findById(client, attendance_id) : null;
    if (!before || before.employee_id !== empId) {
      throw new AppError("NOT_FOUND", "Punch not found", 404);
    }

    const out = phase === "out";
    const punchAt = out ? before.clock_out_at : before.clock_in_at;
    const already = out
      ? before.out_latitude !== null && before.out_latitude !== undefined
      : before.location_source === "gps";
    if (!punchAt || already) return { ...before, location_status: locationStatus(before) };

    const now = new Date();
    const offline = out ? before.out_punched_offline : before.punched_offline;
    let seenAt = now;
    if (offline && fix_at) {
      const claimed = new Date(fix_at);
      if (!Number.isNaN(claimed.getTime())) {
        seenAt = new Date(Math.min(Math.max(claimed.getTime(), new Date(punchAt).getTime()), now.getTime()));
      }
    }
    const { kind } = review.classifyLateFix({ punchAt, fixAt: seenAt });
    if (kind === "ignore") return { ...before, location_status: locationStatus(before) };

    const entityId = await repo.entityForEmployee(client, empId);
    const geo = await resolveGeo(client, { entityId, lat: latitude, lng: longitude });
    let patch;
    if (out) {
      // The way out has no policy behind it, so only a timely reading is kept.
      if (kind !== "judge") return { ...before, location_status: locationStatus(before) };
      patch = { out_latitude: latitude, out_longitude: longitude, out_within_geofence: geo.within, out_geo_label: geo.label };
    } else if (kind === "judge") {
      const mode = await geofenceMode(client);
      const verdict = review.reviewFor({ geofenceMode: mode, within: geo.within, devicePolicy: "off" });
      patch = {
        latitude, longitude, accuracy_m: accuracy,
        location_source: "gps",
        location: { lat: latitude, lng: longitude, accuracy },
        work_site_id: geo.work_site_id, distance_m: geo.distance_m,
        within_geofence: geo.within, geo_label: geo.label,
        fix_at: seenAt,
        ...review.mergeReview(before, verdict),
      };
    } else {
      // Shown, never judged: no worksite, no distance, no on-site verdict.
      patch = {
        latitude, longitude, accuracy_m: accuracy,
        location_source: "late",
        geo_label: geo.label,
        fix_at: seenAt,
      };
    }
    const row = await repo.update(client, before.attendance_id, patch);
    const entityRef = `attendance:${before.attendance_id}`;
    await emitEvent(client, {
      eventTypeKey: events.LOCATION_ATTACHED, moduleKey: events.MODULE, entityRef,
      actorUserId: actor.user_id || null,
      payload: { phase: out ? "out" : "in", kind, within_geofence: out ? null : row.within_geofence },
    });
    if (!out && kind === "judge" && geo.within === false) {
      await emitEvent(client, { eventTypeKey: events.OFFSITE, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: { distance_m: geo.distance_m } });
    }
    await audit(client, { actorUserId: actor.user_id || null, action: events.LOCATION_ATTACHED, moduleKey: events.MODULE, entityRef, before, after: row });
    return { ...row, location_status: locationStatus(row) };
  },

  /**
   * Punches held for a manager (14403), oldest first: the queue a `block`
   * policy fills instead of refusing people at the door.
   */
  /**
   * "Still Working" (TIM-02): no clock-out reminder for 30 minutes or an hour.
   * The caller's own shift only, and no grant beyond being signed in, like the
   * clock itself.
   */
  async snoozeReminder(client, { minutes, actor = {} }) {
    const empId = await resolveEmployee(client, null, actor);
    const m = Number(minutes);
    if (!reminders.SNOOZE_MINUTES.includes(m)) {
      throw new AppError("INVALID_SNOOZE", "Choose 30 minutes or 1 hour", 422);
    }
    const row = await reminders.snooze(client, { employeeId: empId, minutes: m });
    if (!row) throw new AppError("NO_OPEN_SHIFT", "You are not clocked in", 409);
    return { snoozed_until: row.snoozed_until };
  },

  /** The company-wide switch for lateness and absence charges, and how many house rules sit behind it. */
  async charges(client) {
    const { rows } = await client.query("SELECT count(*)::int AS n FROM hr_rule WHERE kind IN ('LATENESS','ABSENCE') AND is_active");
    return { enabled: await reconcile.chargesEnabled(client), active_rules: rows[0] ? rows[0].n : 0 };
  },

  /**
   * Switch charging on or off for the whole company (owner decision,
   * 10 Dec 2026). Takes effect for days reconciled from now on; days already
   * charged stay as they are, and every house rule is kept.
   */
  async setCharges(client, { enabled, actor = {} }) {
    const before = await reconcile.chargesEnabled(client);
    const next = enabled === true;
    await putSetting(client, { section: "hr", key: "attendance_charges", value: { enabled: next }, actor });
    const entityRef = "setting:hr.attendance_charges";
    await emitEvent(client, { eventTypeKey: events.CHARGES_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: { enabled: next } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CHARGES_CHANGED, moduleKey: events.MODULE, entityRef, before: { enabled: before }, after: { enabled: next } });
    return this.charges(client);
  },

  /** What happens to a clock-in away from every worksite, and to one from a device nobody has approved. */
  async clockRules(client) {
    return { away: await geofenceMode(client), device: await devicePolicy(client) };
  },

  /**
   * Choose either rule for the whole company: count it, count it and flag it,
   * or hold it for a manager. Both settings have always been read by the clock
   * and no screen could write them. Only clock-ins made from now on follow the
   * new choice; a rule left out keeps its own.
   */
  async setClockRules(client, { away, device, actor = {} }) {
    const before = await this.clockRules(client);
    const after = { away: away || before.away, device: device || before.device };
    if (after.away !== before.away) await putSetting(client, { section: "hr", key: "geofence", value: { mode: after.away }, actor });
    if (after.device !== before.device) await putSetting(client, { section: "hr", key: "device_policy", value: { mode: after.device }, actor });
    if (after.away === before.away && after.device === before.device) return before;
    const entityRef = "setting:hr.clock_rules";
    await emitEvent(client, { eventTypeKey: events.CLOCK_RULES_CHANGED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null, payload: after });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CLOCK_RULES_CHANGED, moduleKey: events.MODULE, entityRef, before, after });
    return this.clockRules(client);
  },

  async reviewQueue(client) {
    const rows = await repo.reviewQueue(client);
    const timezone = (await attendancePolicy(client)).timeZone;
    return rows.map((r) => ({ ...r, timezone, location_status: locationStatus(r) }));
  },

  /**
   * Approve or reject a held punch.
   *
   * `approve`, not `edit`, at the route: this decides whether a day is paid,
   * the same authority as waiving one. Only a PENDING punch can be decided, so
   * two managers working the queue at once cannot overwrite each other.
   *
   * That person's day is brought up to date at once, whether or not it had
   * been written: "counts once approved" must mean the day moves when the
   * button is pressed, not after a nightly run nobody is watching (TIM-34).
   * Only theirs: it used to settle the date for the whole company (TIM-04).
   *
   * Nobody decides their own punch, the CEO excepted (TIM-15).
   */
  async reviewPunch(client, { id, decision, note = null, actor = {} }) {
    // Restated here, not only in the route's validator: the AI write reaches
    // this function through its own schema, and a rejection with no reason is
    // a deduction nobody can explain to the employee.
    if (decision !== "APPROVED" && decision !== "REJECTED") {
      throw new AppError("VALIDATION_ERROR", "Approve or reject the punch", 422, { decision: ["Approve or reject the punch"] });
    }
    if (decision === "REJECTED" && !(note && String(note).trim())) {
      throw new AppError("VALIDATION_ERROR", "Say why this punch is rejected", 422, { note: ["Say why this punch is rejected"] });
    }
    const before = await repo.findById(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Punch not found", 404);
    if (before.review_status !== "PENDING") {
      throw new AppError("NOT_PENDING", "This punch is not waiting for a decision", 409);
    }
    await reconcile.assertNotOwnDay(client, {
      employeeId: before.employee_id, actor, entityRef: `attendance:${id}`, what: "held punch",
      message: "This is your own punch, so someone else must decide it.",
    });
    const reviewer = await resolveActorId(client, actor.user_id);
    const row = await repo.update(client, id, {
      review_status: decision,
      review_note: note ? String(note).trim() || null : null,
      reviewed_by: reviewer,
      reviewed_at: new Date(),
    });
    const entityRef = `attendance:${id}`;
    // Off the list; the employee told the outcome (with the reason for a refusal).
    await decisions.settle(client, entityRef, { approved: decision === "APPROVED", actor, note });
    await emitEvent(client, {
      eventTypeKey: events.REVIEWED, moduleKey: events.MODULE, entityRef,
      actorUserId: actor.user_id || null,
      payload: { decision, reasons: before.review_reasons || [] },
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.REVIEWED, moduleKey: events.MODULE, entityRef, before, after: row });

    await settleDayOf(client, { employeeId: row.employee_id, at: row.clock_in_at, actor });
    return { ...row, location_status: locationStatus(row) };
  },

  /**
   * Candidate places for the worksite form — "where is the Douala yard?"
   *
   * WHY THIS EXISTS RATHER THAN REUSING /geo-places/search. That endpoint is
   * gated on MOD-29 + the `operations` feature, because it writes into the ports
   * catalogue every dossier and the Control Tower map inherit. An HR admin
   * defining a geofence has neither grant and should not need them: they are
   * placing ONE pin on ONE worksite row, not adding reference data. So this is a
   * read-only pass-through to the provider gated on MOD-14 edit — the same grant
   * that creates the worksite the coordinate is for. Nothing is persisted here.
   *
   * Never throws: `searchPlaces` returns a { status, results } taxonomy so the
   * form can distinguish "no such place" from "nobody configured a provider key",
   * which are different problems with different owners.
   */
  searchPlaces: (q, { country = null, limit = 6 } = {}) =>
    geoapify.searchPlaces(q, { limit, countryCodes: country ? [country] : null }),

  // ── Registered devices (0524) ──
  listDevices: (client, q = {}) => repo.listDevices(client, { employeeId: q.employee_id || null }),

  /**
   * Register the caller's current device, without punching.
   *
   * The clock registers on first use anyway, so this exists for the case that
   * would otherwise have no route: a tenant on `block`, where the first punch
   * from a new device is refused and the employee needs SOMETHING that puts the
   * row in front of a manager. Idempotent — the same device twice is one row.
   */
  async registerDevice(client, { employeeId = null, device = {}, actor = {} }) {
    const empId = await resolveEmployee(client, employeeId, actor);
    const fingerprint = String(device.fingerprint || "").trim();
    if (!fingerprint) throw new AppError("NO_FINGERPRINT", "This browser didn't provide a device id", 422);
    const row = await repo.upsertDevice(client, {
      employeeId: empId,
      fingerprint,
      label: (device.label && String(device.label).trim()) || deviceLabelFrom(device.user_agent, fingerprint),
      userAgent: device.user_agent || null,
      platform: device.platform || null,
      locationPermission: device.location_permission || null,
    });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DEVICE_CHANGED, moduleKey: events.MODULE, entityRef: `hr_device:${row.hr_device_id}`, after: row });
    return row;
  },

  /**
   * Approve, revoke or rename a device.
   *
   * A BLOCKED DEVICE CAN BE APPROVED AGAIN, and never quietly: from blocked it
   * can only go straight to approved, one person's deliberate decision, written
   * to the audit log with what it was before. It used to be refused with
   * "remove it and register it again", and no screen has a Remove, so a phone
   * blocked by mistake was blocked for good (TIM-23). Back to "pending" stays
   * refused: whoever handles the queue next would not see it had been blocked.
   */
  async setDeviceStatus(client, { id, patch = {}, actor = {} }) {
    const before = await repo.getDevice(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Device not found", 404);
    const fields = {};
    if (patch.label !== undefined) fields.label = String(patch.label).trim();
    if (patch.status !== undefined) {
      if (before.status === "REVOKED" && patch.status === "PENDING") {
        throw new AppError("DEVICE_REVOKED", "This device is blocked. Approve it to let it clock in again.", 422);
      }
      fields.status = patch.status;
    }
    const row = await repo.updateDevice(client, id, fields);
    await emitEvent(client, { eventTypeKey: events.DEVICE_CHANGED, moduleKey: events.MODULE, entityRef: `hr_device:${id}`, actorUserId: actor.user_id || null, payload: { status: row.status } });
    await audit(client, { actorUserId: actor.user_id || null, action: events.DEVICE_CHANGED, moduleKey: events.MODULE, entityRef: `hr_device:${id}`, before, after: row });
    return row;
  },

  // ── Worksites (geofence centres) ──
  listSites: (client) => repo.listSites(client),
  async createSite(client, { data, actor = {} }) {
    const row = await repo.insertSite(client, data);
    await emitEvent(client, { eventTypeKey: events.SITE_CHANGED, moduleKey: events.MODULE, entityRef: `work_site:${row.work_site_id}`, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.SITE_CHANGED, moduleKey: events.MODULE, entityRef: `work_site:${row.work_site_id}`, after: row });
    return row;
  },
  async updateSite(client, { id, patch = {}, actor = {} }) {
    const before = await repo.getSite(client, id);
    if (!before) throw new AppError("NOT_FOUND", "Worksite not found", 404);
    const fields = {};
    for (const k of ["name", "latitude", "longitude", "radius_m", "is_active", "entity_id"]) if (patch[k] !== undefined) fields[k] = patch[k];
    const row = await repo.updateSite(client, id, fields);
    await audit(client, { actorUserId: actor.user_id || null, action: events.SITE_CHANGED, moduleKey: events.MODULE, entityRef: `work_site:${id}`, before, after: row });
    return row;
  },

  /* ── History & analytics (PR2) ──────────────────────────────────────────── */

  analytics: (client, opts = {}) => analyticsFor(client, opts),
  exportWindow: (client, opts = {}) => exportFor(client, opts),

  /**
   * The SELF variants. They resolve the employee from the authenticated user
   * and pass it as `employeeId`, which is what makes `reportScope` drop every
   * other selector.
   *
   * An unlinked user gets the EMPTY report, never the unscoped one. That is the
   * whole reason these are separate functions rather than a null default on the
   * ones above: `employeeId: null` means "everybody" to `reportScope`, so a
   * self endpoint that forwarded an unresolved id would hand a director with no
   * employee record the entire company's attendance. Failing closed here costs
   * one branch; getting it wrong is a data breach.
   */
  async myAnalytics(client, { from, to, actor = {} } = {}) {
    const empId = actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null;
    if (!empId) return emptyAnalytics(from, to);
    return analyticsFor(client, { from, to, employeeId: empId });
  },
  async myExport(client, { from, to, format = "xlsx", sheet = "days", context = null, env = null, actor = {} } = {}) {
    const empId = actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null;
    if (!empId) {
      return attendanceExport.toExport({ days: [], punches: [], from, to, format, sheet, context, env });
    }
    return exportFor(client, { from, to, employeeId: empId, format, sheet, context, env });
  },

  /** The map layer. See `mapLayer` — `scope` is the controller's decision. */
  mapLayer: (client, opts = {}) => mapLayer(client, opts),

  /** The caller's own punches over a range — My HR's punch list and map pins. */
  async myPunches(client, { from, to, actor = {} } = {}) {
    const empId = actor && actor.user_id ? await repo.employeeIdForUser(client, actor.user_id) : null;
    // No linked employee is not an error, the same way `open` returns null: a
    // director with no employee record has no punches, not a broken screen.
    if (!empId) return [];
    const scope = await reportScope(client, { from, to, employeeId: empId });
    return scope.punches;
  },
};
