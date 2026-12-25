/**
 * Clock reminders and the automatic clock-out (Configure review 09/12/2026,
 * tracker rows TIM-01, TIM-02, TIM-03).
 *
 * ── WHAT PEOPLE WERE PROMISED ──────────────────────────────────────────────
 *
 *   Start time   a push to every registered device, and for anyone in the app a
 *                window that blurs the page with one button: Clock In. Nothing
 *                for somebody already clocked in, on approved leave, on a
 *                holiday, or on a day they do not work.
 *   End time     the same for Clock Out, plus "Still Working" for 30 minutes or
 *                an hour. Nothing once they have clocked out.
 *   End + 2 h    an open shift is closed at the end of their day, or at their
 *                last activity in Praxis if that was later; never at the moment
 *                the job happened to run. Tagged, so a manager can see it was
 *                automatic and enter the right time.
 *
 * Automatic clock-IN on sign-in was turned down: it would count a night-time
 * sign-in as work. Nothing here punches anybody in.
 *
 * ── WHY THE SERVER DECIDES, AND THE APP ONLY ASKS ──────────────────────────
 *
 * The window in the app is not a timer in the browser. `/attendance/me` carries
 * a `reminder` field computed here, and the app asks again every minute and
 * whenever the tab comes back. The same function (`decide`) answers the push
 * sweep and the window, so the two cannot disagree about whether somebody is
 * due, and a phone with the app closed, a laptop left open and a tablet on
 * another network all hear the same thing at the same minute.
 *
 * ── THE TIME OF DAY IS THE EMPLOYEE'S, IN THEIR OWN ZONE ───────────────────
 *
 * Which day a moment belongs to is `attendance.shift`: a night worker's evening
 * does not end at midnight.
 *
 * Start comes from the same resolver lateness already uses (their own
 * `expected_start_time`, else the day's start in their weekly schedule, else the
 * entity's working calendar, else the tenant policy, else 08:00), so "reminded
 * at 08:00" and "late after 08:00" are the same 08:00. End comes from their
 * `expected_end_time`, else the day's end in their weekly schedule, else the
 * calendar's closing time, else 17:00. Both are read in the entity's time zone:
 * a Douala yard and an N'Djamena office are different minutes.
 *
 * `decide` is PURE. All the I/O is in `loadFacts` and `sweep`.
 */
"use strict";

const rules = require("./attendance.rules");
const { bestEffort } = require("./attendance.best-effort");
const calendar = require("./attendance.calendar");
const shift = require("./attendance.shift");
const standing = require("./attendance.standing");
const events = require("./attendance.events");
const { zonedWallClockToUtc } = require("../../dashboard/workspace/workspace.time");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");

/** "Still Working" offers exactly these, in minutes. */
const SNOOZE_MINUTES = [30, 60];
/** An open shift is closed this long after the person's end time. */
const AUTO_CLOSE_AFTER_MIN = 120;
/**
 * A push is a nudge for NOW. If the worker was down and the start time was
 * three hours ago, buzzing a phone at 11:00 about 08:00 is noise; the window in
 * the app still shows, which is the right answer for somebody who opens it.
 */
const PUSH_CATCH_UP_MIN = 30;
/** After "Still Working" runs out and we ask again, this long to answer before
 *  the shift is closed (TIM-10). */
const ANSWER_MIN = 30;
const MINUTE = 60_000;
const { addDays, endTimeFor, DEFAULT_END } = shift;

/** The instant a local "HH:MM" on a local date falls, in `timeZone`. */
function instantOf(isoDate, hhmm, timeZone) {
  const p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  const m = rules.parseHHMM(hhmm);
  if (!p || m === null) return null;
  // `zonedWallClockToUtc` answers an ISO string; the rest of this file wants a Date.
  return new Date(zonedWallClockToUtc(
    { year: Number(p[1]), month: Number(p[2]), day: Number(p[3]), hour: Math.floor(m / 60), minute: m % 60 },
    timeZone,
  ));
}

/**
 * The moment an open shift is closed automatically.
 *
 * The end of their day, or their LAST ACTIVITY when that is later. Never
 * "now": a job that runs at 19:02 must not pay somebody until 19:02 because it
 * was the job that noticed. And never EARLIER than the end of their day: the
 * activity we can see is activity in Praxis, so somebody who clocked in at
 * 08:00, put the phone away and worked all day used to be closed at 08:01
 * (TIM-11). With no planned end (they came in after it) the activity stands.
 * It is never before the clock-in or after the moment of closing.
 */
function closeMoment({ clockInAt, lastActivity = null, endAt = null, now }) {
  const start = new Date(clockInAt).getTime();
  const nowMs = new Date(now).getTime();
  const act = lastActivity ? new Date(lastActivity).getTime() : NaN;
  const end = endAt ? new Date(endAt).getTime() : NaN;
  const at = Math.max(start, Number.isFinite(end) ? end : start, Number.isFinite(act) ? act : start);
  return new Date(Math.min(at, nowMs));
}

/**
 * What is due for ONE person at ONE moment.
 *
 * @param {object} f
 * @param {Date}   f.now
 * @param {string} f.timeZone
 * @param {string} f.today           local date now, YYYY-MM-DD
 * @param {boolean} f.expectedToday  working day, not a holiday, not away
 * @param {string} f.start           "HH:MM" today
 * @param {string} f.end             "HH:MM" today
 * @param {boolean} f.punchedToday   they already clocked in today (open or done)
 * @param {object|null} f.open       the open shift: { clock_in_at, reopened_at, day, start, end }
 * @param {object|null} f.reminderIn  today's CLOCK_IN row
 * @param {object|null} f.reminderOut the open shift's CLOCK_OUT row
 */
function decide(f) {
  const now = new Date(f.now);
  const out = {
    clockIn: { window: false, pushDue: false, dueAt: null },
    clockOut: { window: false, pushDue: false, resendDue: false, dueAt: null, snoozedUntil: null, autoCloseAt: null, autoCloseDue: false, endAt: null },
  };

  if (f.open) {
    const day = f.open.day;
    const start = f.open.start || "08:00";
    const end = f.open.end || DEFAULT_END;
    // A shift that ends "before" it starts is a night shift: it ends tomorrow.
    const endDay = rules.parseHHMM(end) <= rules.parseHHMM(start) ? addDays(day, 1) : day;
    const planned = instantOf(endDay, end, f.timeZone);
    const clockIn = new Date(f.open.clock_in_at);
    // Clocked in after their own end time (overtime on a day off, a wrong
    // schedule): there is no end to remind about, only the two-hour clean-up,
    // counted from the clock-in.
    const afterEnd = !planned || planned <= clockIn;
    const endAt = afterEnd ? null : planned;
    const anchor = endAt || clockIn;
    const snoozedUntil = f.reminderOut && f.reminderOut.snoozed_until ? new Date(f.reminderOut.snoozed_until) : null;
    const snoozing = !!snoozedUntil && snoozedUntil > now;
    // Two hours after the end of the day; two hours after a manager set the
    // shift running again (TIM-05: it was closed again within the minute); and
    // time to answer once "Still Working" has run out and we have asked again.
    const autoCloseAt = new Date(Math.max(
      anchor.getTime() + AUTO_CLOSE_AFTER_MIN * MINUTE,
      f.open.reopened_at ? new Date(f.open.reopened_at).getTime() + AUTO_CLOSE_AFTER_MIN * MINUTE : 0,
      snoozedUntil ? snoozedUntil.getTime() + ANSWER_MIN * MINUTE : 0,
    ));
    out.clockOut.endAt = endAt;
    out.clockOut.dueAt = endAt;
    out.clockOut.autoCloseAt = autoCloseAt;
    out.clockOut.snoozedUntil = snoozing ? snoozedUntil : null;
    out.clockOut.autoCloseDue = now >= autoCloseAt && !snoozing;
    if (endAt && now >= endAt && !snoozing) {
      out.clockOut.window = true;
      const row = f.reminderOut;
      if (!row) out.clockOut.pushDue = now.getTime() - endAt.getTime() < 60 * MINUTE;
      else if (row.snoozed_until && new Date(row.snoozed_until) <= now && new Date(row.last_sent_at) < new Date(row.snoozed_until)) {
        out.clockOut.resendDue = true;
        out.clockOut.pushDue = true;
      }
    }
    return out;
  }

  if (f.expectedToday && !f.punchedToday) {
    const startAt = instantOf(f.today, f.start, f.timeZone);
    const endDay = rules.parseHHMM(f.end) <= rules.parseHHMM(f.start) ? addDays(f.today, 1) : f.today;
    const endAt = instantOf(endDay, f.end, f.timeZone);
    if (startAt && endAt && now >= startAt && now < endAt) {
      out.clockIn.window = true;
      out.clockIn.dueAt = startAt;
      out.clockIn.pushDue = !f.reminderIn && now.getTime() - startAt.getTime() < PUSH_CATCH_UP_MIN * MINUTE;
    }
  }
  return out;
}

/* ── I/O ─────────────────────────────────────────────────────────────────── */

/**
 * Everyone who can be reminded: an active employee with a way to sign in.
 * A person with no login has no device to buzz and no app to blur, and the
 * reconciler already deals with the day they did not punch.
 */
async function loadRoster(client, { employeeId = null } = {}) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.entity_id, e.full_name, e.work_schedule, e.work_days,
            e.expected_start_time, e.expected_end_time, e.grace_minutes,
            e.hired_on, e.terminated_on, e.reports_to,
            array_agg(u.user_id) AS user_ids
       FROM employee e
       JOIN app_user u ON u.employee_id = e.employee_id AND u.status = 'ACTIVE'
      WHERE e.is_active
        AND ($1::uuid IS NULL OR e.employee_id = $1::uuid)
      GROUP BY e.employee_id`,
    [employeeId],
  );
  return rows;
}

/** The latest of these moments, compared as times. Sorted as text, a Tuesday
 *  came after a Wednesday, and somebody with two sign-ins was closed at the
 *  older of the two (TIM-38). */
function latest(moments) {
  const times = moments.map((m) => (m ? new Date(m).getTime() : NaN)).filter(Number.isFinite);
  return times.length ? new Date(Math.max(...times)) : null;
}

/** Last time each of these users did anything: their sessions and Smart Comms presence. */
async function lastActivity(client, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    `SELECT u.user_id,
            GREATEST(
              (SELECT max(s.last_seen_at) FROM user_session s WHERE s.user_id = u.user_id),
              (SELECT max(m.last_seen_at) FROM comms_member m WHERE m.user_id = u.user_id)
            ) AS last_seen_at
       FROM app_user u
      WHERE u.user_id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.user_id, r.last_seen_at]));
}

/**
 * The facts `decide` needs for a set of people, in four reads rather than four
 * per person: their punches of the last two days, their approved leave around
 * today, and the reminders already sent.
 */
async function loadFacts(client, roster, { now }) {
  const ids = roster.map((e) => e.employee_id);
  if (!ids.length) return { ctx: null, punches: new Map(), away: new Map(), reminders: new Map() };
  const ctx = await calendar.loadContext(client, { entityIds: roster.map((e) => e.entity_id) });
  const nowMs = new Date(now).getTime();
  // "Today" is each person's own, so the day before and after are read too.
  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  const away = new Map();
  for (const day of [addDays(utcDay, -1), utcDay, addDays(utcDay, 1)]) {
    away.set(day, await standing.awayOn(client, day, { employeeIds: ids }));
  }
  const [punchRes, remRes] = await Promise.all([
    client.query(
      `SELECT attendance_id, employee_id, clock_in_at, clock_out_at, reopened_at, review_status
         FROM attendance_log
        WHERE employee_id = ANY($1::uuid[])
          AND (clock_out_at IS NULL OR clock_in_at >= $2::timestamptz)
          AND clock_in_at >= $3::timestamptz
        ORDER BY clock_in_at`,
      [ids, new Date(nowMs - 2 * 86_400_000).toISOString(), new Date(nowMs - 10 * 86_400_000).toISOString()],
    ),
    client.query(
      `SELECT * FROM attendance_reminder
        WHERE employee_id = ANY($1::uuid[]) AND work_date >= (($2::timestamptz)::date - 3)`,
      [ids, new Date(nowMs).toISOString()],
    ),
  ]);
  const group = (rows) => {
    const m = new Map();
    for (const r of rows) {
      if (!m.has(r.employee_id)) m.set(r.employee_id, []);
      m.get(r.employee_id).push(r);
    }
    return m;
  };
  return { ctx, punches: group(punchRes.rows), away, reminders: group(remRes.rows) };
}

const dateOnly = (v) => calendar.isoDay(v);

/** `decide` for one roster row, with its facts. */
function decideFor(emp, facts, now) {
  const { ctx } = facts;
  const timeZone = shift.zoneFor(ctx, emp);
  // The day whose shift this moment is in: at 02:00, a night worker's is
  // yesterday's, and that is the shift they may not have clocked in for.
  const today = shift.shiftDayOf(ctx, emp, now);
  const punches = facts.punches.get(emp.employee_id) || [];
  const reminders = facts.reminders.get(emp.employee_id) || [];

  const openRow = [...punches].reverse().find((p) => !p.clock_out_at) || null;

  let open = null;
  if (openRow) {
    const day = shift.shiftDayOf(ctx, emp, openRow.clock_in_at);
    const s = shift.shiftOn(ctx, emp, day);
    open = {
      attendance_id: openRow.attendance_id, clock_in_at: openRow.clock_in_at,
      reopened_at: openRow.reopened_at || null, day, start: s.start, end: s.end,
    };
  }

  const t = shift.shiftOn(ctx, emp, today);
  // On leave, on a mission or suspended: nobody is asking them to clock in.
  const away = !!facts.away.get(today) && facts.away.get(today).has(emp.employee_id);
  // The span of a person's employment: not before they were hired, not after
  // they left. Same bounds the reconciler uses for "was this day owed".
  const hired = dateOnly(emp.hired_on);
  const left = dateOnly(emp.terminated_on);
  const employed = (!hired || hired <= today) && (!left || left > today);
  const expectedToday = employed && t.owed && !away;
  // A held or rejected punch is still a punch for this purpose: asking somebody
  // to clock in again because a manager has not decided yet would be a second
  // punch and a second argument.
  const punchedToday = punches.some((p) => shift.shiftDayOf(ctx, emp, p.clock_in_at) === today);

  const reminderIn = reminders.find((r) => r.kind === "CLOCK_IN" && dateOnly(r.work_date) === today) || null;
  const reminderOut = open
    ? reminders.find((r) => r.kind === "CLOCK_OUT" && dateOnly(r.work_date) === open.day) || null
    : null;

  const plan = decide({
    now, timeZone, today, expectedToday,
    start: t.start, end: t.end,
    punchedToday, open, reminderIn, reminderOut,
  });
  return { plan, timeZone, today, open, openRow, reminderIn, reminderOut };
}

/**
 * The in-app window for ONE person, for `/attendance/me`.
 * `null` when nothing is due: the app draws nothing.
 */
async function reminderFor(client, employeeId, { now = new Date() } = {}) {
  const roster = await loadRoster(client, { employeeId });
  if (!roster.length) return null;
  const facts = await loadFacts(client, roster, { now });
  const d = decideFor(roster[0], facts, now);
  if (d.plan.clockOut.window) {
    return {
      kind: "CLOCK_OUT",
      due_at: d.plan.clockOut.dueAt ? d.plan.clockOut.dueAt.toISOString() : null,
      // The workplace's zone, so the window prints "your day ends at 17:00" on
      // the workplace's clock, not the device's: a phone set to another zone
      // read a start an hour off the one the log measures lateness against.
      timezone: d.timeZone || null,
      snooze_minutes: SNOOZE_MINUTES,
      snoozed_until: null,
    };
  }
  if (d.plan.clockIn.window) {
    return { kind: "CLOCK_IN", due_at: d.plan.clockIn.dueAt.toISOString(), timezone: d.timeZone || null, snooze_minutes: [], snoozed_until: null };
  }
  return null;
}

/**
 * "Still Working": no clock-out reminder for 30 minutes or an hour. Needs an
 * open shift, and only ever changes the caller's own.
 */
async function snooze(client, { employeeId, minutes, now = new Date() }) {
  const roster = await loadRoster(client, { employeeId });
  if (!roster.length) return null;
  const facts = await loadFacts(client, roster, { now });
  const d = decideFor(roster[0], facts, now);
  if (!d.open) return null;
  const until = new Date(new Date(now).getTime() + minutes * MINUTE);
  const { rows } = await client.query(
    `INSERT INTO attendance_reminder (employee_id, kind, work_date, attendance_id, snoozed_until, sends)
          VALUES ($1, 'CLOCK_OUT', $2::date, $3, $4, 0)
     ON CONFLICT (employee_id, kind, work_date)
       DO UPDATE SET snoozed_until = EXCLUDED.snoozed_until, attendance_id = EXCLUDED.attendance_id
       RETURNING *`,
    [employeeId, d.open.day, d.open.attendance_id, until.toISOString()],
  );
  return rows[0];
}

/**
 * One push to every device of every login this person has. Never throws: a
 * reminder that cannot be delivered is a log line, not a failed sweep.
 */
async function pushTo(client, userIds, payload) {
  const push = require("../../../shared/push/push.service");
  let reached = 0;
  for (const userId of userIds || []) {
    try {
      const r = await push.sendToUser(client, { user_id: userId, urgency: "high", ...payload });
      reached += (r && r.sent) || 0;
    } catch (err) {
      logger.warn({ err: err && err.message }, "[attendance] reminder push failed");
    }
  }
  return reached;
}

const TAP_IN = "/?clock=in";
const TAP_OUT = "/?clock=out";

/**
 * The once-a-minute pass for ONE tenant environment: send what is due, then
 * close what has been open too long. Returns counts, for the job's log line.
 */
async function sweep(client, { now = new Date(), push = pushTo } = {}) {
  const roster = await loadRoster(client);
  const out = { people: roster.length, clock_in: 0, clock_out: 0, resent: 0, auto_closed: 0 };
  if (!roster.length) return out;
  const facts = await loadFacts(client, roster, { now });
  const activity = await lastActivity(client, roster.flatMap((e) => e.user_ids || []));

  for (const emp of roster) {
    const d = decideFor(emp, facts, now);
    const users = emp.user_ids || [];

    if (d.plan.clockIn.pushDue) {
      // Claim the day's row BEFORE sending, so a second worker in the same
      // minute finds it taken and stays quiet.
      const claim = await client.query(
        `INSERT INTO attendance_reminder (employee_id, kind, work_date) VALUES ($1, 'CLOCK_IN', $2::date)
         ON CONFLICT (employee_id, kind, work_date) DO NOTHING RETURNING attendance_reminder_id`,
        [emp.employee_id, d.today],
      );
      if (claim.rows[0]) {
        const reached = await push(client, users, {
          title: "Time to Clock In",
          body: "Tap to clock in and start your day.",
          // @french:keep both languages are written here
          fr: { title: "Pointez votre arrivée", body: "Touchez pour pointer et commencer votre journée." },
          url: TAP_IN,
          tag: "clock-reminder",
          renotify: true,
          requireInteraction: true,
          data: { kind: "clock_in", url: TAP_IN },
        });
        await client.query("UPDATE attendance_reminder SET devices_reached = $2 WHERE attendance_reminder_id = $1", [claim.rows[0].attendance_reminder_id, reached]);
        out.clock_in += 1;
      }
    }

    if (d.plan.clockOut.pushDue && d.open) {
      let claimed = null;
      if (d.plan.clockOut.resendDue && d.reminderOut) {
        const r = await client.query(
          `UPDATE attendance_reminder SET last_sent_at = now(), sends = sends + 1
            WHERE attendance_reminder_id = $1 AND snoozed_until IS NOT NULL AND snoozed_until <= now()
              AND last_sent_at < snoozed_until
          RETURNING attendance_reminder_id`,
          [d.reminderOut.attendance_reminder_id],
        );
        claimed = r.rows[0] || null;
        if (claimed) out.resent += 1;
      } else {
        const r = await client.query(
          `INSERT INTO attendance_reminder (employee_id, kind, work_date, attendance_id)
                VALUES ($1, 'CLOCK_OUT', $2::date, $3)
           ON CONFLICT (employee_id, kind, work_date) DO NOTHING RETURNING attendance_reminder_id`,
          [emp.employee_id, d.open.day, d.open.attendance_id],
        );
        claimed = r.rows[0] || null;
        if (claimed) out.clock_out += 1;
      }
      if (claimed) {
        const reached = await push(client, users, {
          title: "Time to Clock Out",
          body: "Your day is over. Tap to clock out, or tell us you are still working.",
          // @french:keep both languages are written here
          fr: { title: "Pointez votre départ", body: "Votre journée est finie. Touchez pour pointer votre départ, ou indiquez que vous travaillez encore." },
          url: TAP_OUT,
          tag: "clock-reminder",
          renotify: true,
          requireInteraction: true,
          data: { kind: "clock_out", url: TAP_OUT },
        });
        await client.query("UPDATE attendance_reminder SET devices_reached = $2 WHERE attendance_reminder_id = $1", [claimed.attendance_reminder_id, reached]);
      }
    }

    if (d.plan.clockOut.autoCloseDue && d.openRow) {
      const seen = latest(users.map((u) => activity.get(u)));
      try {
        const closed = await bestEffort(client, "attendance_auto_close", () => autoClose(client, {
          row: d.openRow, employee: emp, lastActivity: seen, endAt: d.plan.clockOut.endAt, now, timeZone: d.timeZone, workDate: d.open.day,
        }));
        if (closed) out.auto_closed += 1;
      } catch (err) {
        logger.error({ err: err && err.message, employee: emp.employee_id }, "[attendance] automatic clock-out failed");
      }
    }
  }
  return out;
}

/**
 * Close ONE open shift on the system's behalf.
 *
 * Guarded in SQL on `clock_out_at IS NULL`, so a person who clocks out in the
 * same second the job decides to close their shift keeps their own punch.
 * Tells the person and their manager, best-effort: the closing is the fact, the
 * bell is not.
 */
async function autoClose(client, { row, employee, lastActivity: seen = null, endAt = null, now = new Date(), timeZone = "UTC", workDate = null }) {
  const at = closeMoment({ clockInAt: row.clock_in_at, lastActivity: seen, endAt, now });
  const { rows } = await client.query(
    `UPDATE attendance_log SET clock_out_at = $2, auto_closed_at = now(), out_punched_offline = false
      WHERE attendance_id = $1 AND clock_out_at IS NULL RETURNING *`,
    [row.attendance_id, at.toISOString()],
  );
  const closed = rows[0];
  if (!closed) return null;
  const entityRef = `attendance:${closed.attendance_id}`;
  await emitEvent(client, { eventTypeKey: events.AUTO_CLOSED, moduleKey: events.MODULE, entityRef, actorUserId: null, payload: { employee_id: row.employee_id, closed_at: at.toISOString() } });
  await audit(client, { actorUserId: null, action: events.AUTO_CLOSED, moduleKey: events.MODULE, entityRef, before: row, after: closed });

  // The person's day, brought up to date with the closing (best effort, in its
  // own savepoint so a failure here cannot undo the closing).
  try {
    await bestEffort(client, "attendance_auto_close_day", () =>
      require("./attendance.reconcile").reconcileDate(client, {
        date: workDate || rules.localDate(closed.clock_in_at, timeZone), employeeIds: [row.employee_id], quiet: true,
      }));
  } catch (err) {
    logger.warn({ err: err && err.message }, "[attendance] could not refresh the day after the automatic clock-out");
  }

  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(at);
  // Which of the two it is, in words: the end of the day unless they were
  // still busy in Praxis after it.
  const atEnd = !!endAt && at.getTime() === new Date(endAt).getTime();
  const about = {
    time: at.toISOString(), person: employee.full_name,
    facts: [[["Closed at", "Clôture"], { say: atEnd ? ["The end of the working day", "La fin de la journée de travail"] : ["The last activity in Praxis", "La dernière activité dans Praxis"] }]],
  };
  try {
    const { notify } = require("../../notification/notification.service");
    for (const userId of employee.user_ids || []) {
      await notify(client, {
        userId,
        eventTypeKey: events.AUTO_CLOSED,
        title: "Your shift was closed automatically",
        body: `You were still clocked in, so it was closed at ${time}, ${atEnd ? "the end of your working day" : "your last activity in Praxis"}. Tell your manager if that is wrong.`,
        entityRef,
        about,
        url: "/my-hr",
        dedupeKey: `attendance-auto-close:${closed.attendance_id}:${userId}`,
      });
    }
    if (employee.reports_to) {
      const { rows: mgr } = await client.query(
        "SELECT user_id FROM app_user WHERE employee_id = $1 AND status = 'ACTIVE'",
        [employee.reports_to],
      );
      for (const m of mgr) {
        await notify(client, {
          userId: m.user_id,
          eventTypeKey: events.AUTO_CLOSED,
          title: `${employee.full_name}'s shift was closed automatically`,
          body: `They were still clocked in. It was closed at ${time}, ${atEnd ? "the end of their working day" : "their last activity in Praxis"}. You can enter the right time in Attendance.`,
          entityRef,
          about: { ...about, variant: "manager" },
          url: "/hr/attendance",
          dedupeKey: `attendance-auto-close:${closed.attendance_id}:${m.user_id}`,
        });
      }
    }
  } catch (err) {
    logger.warn({ err: err && err.message }, "[attendance] could not tell anyone about the automatic clock-out");
  }
  return closed;
}

module.exports = {
  SNOOZE_MINUTES,
  AUTO_CLOSE_AFTER_MIN,
  PUSH_CATCH_UP_MIN,
  ANSWER_MIN,
  latest,
  addDays,
  instantOf,
  endTimeFor,
  closeMoment,
  decide,
  decideFor,
  loadRoster,
  loadFacts,
  lastActivity,
  reminderFor,
  snooze,
  sweep,
  autoClose,
};
