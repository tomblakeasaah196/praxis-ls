"use strict";
/**
 * What the Time and Conduct chapter is pictured on (doc/manual/hr-time.md): a month of attendance, one morning in
 * progress, leave waiting for an answer, and discipline cases at each stage.
 *
 * Attendance is one clock (attendance.env `oneClock`): its screens read LIVE and TEST is read-only, so the punches,
 * the days and the devices are written in the filming copy's LIVE, as ground.js ensureMyHrData already does for one
 * person. Leave and Discipline are in TEST like every other sample. The same rules hold as in people-ground.js: every
 * person, number and reason is invented, and each record is made once.
 *
 * The pictures' browser stands at 10:00 on Tuesday 1 December 2026, so that is the morning in progress and November is
 * the month behind it. The server decides what is overdue on its own clock, so an answer still awaited is counted from
 * the day the ground runs.
 */
const ground = require("./ground");
const { ensurePeopleData, silently, colleague, ahead } = require("./people-ground");

const TODAY = "2026-12-01";
const MONTH = ["2026-11-02", "2026-11-30"];
const PORT = { name: "Douala Port", latitude: 4.045, longitude: 9.693 };
const OFFICE = { name: "Bonanjo Office", latitude: 4.0438, longitude: 9.6878, radius_m: 150 };
const at = (day, time) => `${day} ${time}+01`;

/** What each person's November held beside ordinary days. `late` is minutes after 08:00. */
const NOVEMBER = Object.freeze({
  arlette: { in: 47, leave: ["2026-11-16", "2026-11-17"] },
  carine: { in: 52, late: { "2026-11-10": 12, "2026-11-24": 31, "2026-11-25": 52, "2026-11-27": 24 }, forgot: "2026-11-30" },
  clarisse: { in: 41 },
  josiane: { in: 50 },
  lydie: { in: 54, late: { "2026-11-19": 18 } },
  nadege: { in: 49, mission: ["2026-11-18", "2026-11-19"] },
  patrick: { in: 38, mission: ["2026-11-30"] },
  serge: { in: 55, late: { "2026-11-05": 74 }, absent: "2026-11-30" },
});

/** The morning of 1 December, in the order people arrived. Serge has not come yet; Patrick is on a mission. */
const MORNING = Object.freeze([
  { who: "clarisse", time: "07:41", site: "office", device: "Clarisse's Laptop" },
  { who: "brice", time: "07:49", site: "port", device: "Brice's Phone" },
  { who: "arlette", time: "07:52", site: "office", device: "Arlette's Phone" },
  { who: "josiane", time: "07:55", site: "office", device: "Front Desk Computer" },
  { who: "lydie", time: "07:58", site: "office", device: "Lydie's Laptop" },
  { who: "carine", time: "08:34", site: "port", device: "Carine's Phone" },
  { who: "nadege", time: "08:06", away: "Bassa, Douala", device: "New Android Phone", held: ["off_site", "device"] },
]);

const DEVICES = Object.freeze({
  "Clarisse's Laptop": ["windows", "TRUSTED", "granted"],
  "Brice's Phone": ["android", "TRUSTED", "granted"],
  "Arlette's Phone": ["ios", "TRUSTED", "granted"],
  "Front Desk Computer": ["windows", "TRUSTED", "denied"],
  "Lydie's Laptop": ["windows", "TRUSTED", "granted"],
  "Carine's Phone": ["android", "TRUSTED", "granted"],
  "New Android Phone": ["android", "PENDING", "granted"],
});

async function site(live, entityId, s, radius) {
  await live.query(
    `INSERT INTO work_site (entity_id, name, latitude, longitude, radius_m, is_active)
     SELECT $1, $2, $3, $4, $5, true WHERE NOT EXISTS (SELECT 1 FROM work_site WHERE entity_id = $1 AND name = $2)`,
    [entityId, s.name, s.latitude, s.longitude, radius],
  );
  return (await live.query("SELECT work_site_id FROM work_site WHERE entity_id = $1 AND name = $2", [entityId, s.name])).rows[0].work_site_id;
}

/** One punch, made once: found again by the person and the minute they clocked in. */
async function punch(live, { employeeId, inAt, outAt = null, place = null, siteId = null, deviceId = null, trusted = null, held = null, away = null, autoClosed = null }) {
  const p = place || { latitude: 4.0312, longitude: 9.7385 };
  await live.query(
    `INSERT INTO attendance_log (employee_id, clock_in_at, clock_out_at, latitude, longitude, accuracy_m, work_site_id, distance_m, within_geofence,
                                 geo_label, location_source, received_at, hr_device_id, device_trusted, review_status, review_reasons, auto_closed_at)
     SELECT $1, $2::timestamptz, $3::timestamptz, $4, $5, 14, $6, $7, $8, $9, 'gps', $2::timestamptz, $10, $11, $12, $13, $14::timestamptz
      WHERE NOT EXISTS (SELECT 1 FROM attendance_log WHERE employee_id = $1 AND clock_in_at = $2::timestamptz)`,
    [employeeId, inAt, outAt, p.latitude + 0.0002, p.longitude + 0.0001, siteId, siteId ? 28 : 5210, !!siteId,
      away || (place && place.name), deviceId, trusted, held ? "PENDING" : null, held || [], autoClosed],
  );
  return (await live.query("SELECT attendance_id FROM attendance_log WHERE employee_id = $1 AND clock_in_at = $2::timestamptz", [employeeId, inAt])).rows[0].attendance_id;
}

const clock = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function weekdays([from, to]) {
  const out = [];
  for (const d = new Date(`${from}T12:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() % 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

async function ensureAttendance(log) {
  const live = await ground.tenantClient(ground.SLUG, "live");
  try {
    const people = {};
    for (const key of [...Object.keys(NOVEMBER), "brice"]) people[key] = await colleague(live, key);
    const week = require("@praxis/shared").workSchedule.defaultSchedule();
    for (const d of week.days) Object.assign(d, { start: "08:00", end: "17:00" });
    await live.query(
      `UPDATE employee SET work_schedule = coalesce(work_schedule, $2::jsonb), expected_start_time = coalesce(expected_start_time, '08:00')
        WHERE employee_id = ANY($1::uuid[])`,
      [Object.values(people).map((p) => p.employee_id), JSON.stringify(week)],
    );

    const port = await site(live, people.brice.entity_id, PORT, 600);
    const office = await site(live, people.brice.entity_id, OFFICE, OFFICE.radius_m);
    const where = { port: [PORT, port], office: [OFFICE, office] };

    if (!(await live.query("SELECT 1 FROM attendance_day WHERE employee_id = $1", [people.clarisse.employee_id])).rows[0]) {
      log("LIVE of the filming copy: a month of attendance for the team");
    }
    for (const [key, month] of Object.entries(NOVEMBER)) {
      const { employee_id: employeeId } = people[key];
      const [place, siteId] = where[key === "carine" || key === "nadege" ? "port" : "office"];
      for (const day of weekdays(MONTH)) {
        const away = (month.leave || []).includes(day) ? "ON_LEAVE" : (month.mission || []).includes(day) ? "ON_MISSION" : month.absent === day ? "ABSENT" : null;
        const late = (month.late || {})[day] || 0;
        const start = late ? 480 + late : 420 + month.in + (Number(day.slice(8)) % 5);
        const inAt = away ? null : at(day, clock(start));
        const outAt = away ? null : at(day, month.forgot === day ? "19:00" : clock(1022 + (Number(day.slice(8)) % 9)));
        const punchId = away ? null : await punch(live, { employeeId, inAt, outAt, place, siteId, autoClosed: month.forgot === day ? outAt : null });
        await live.query(
          `INSERT INTO attendance_day (employee_id, work_date, status, expected_start_time, grace_minutes, first_clock_in_at, last_clock_out_at, minutes_late, attendance_id)
           VALUES ($1, $2, $3, '08:00', 10, $4, $5, $6, $7) ON CONFLICT (employee_id, work_date) DO NOTHING`,
          [employeeId, day, away || (late ? "LATE" : "PRESENT"), inAt, outAt, late, punchId],
        );
      }
    }
    // The Managing Director is in Kribi: a mission is not a day not in yet.
    await live.query(
      `INSERT INTO leave_request (employee_id, kind, starts_on, ends_on, status, reason, decided_at)
       SELECT $1, 'mission', '2026-11-30', '2026-12-02', 'APPROVED', 'Kribi, terminal visit', '2026-11-26 11:00+01'
        WHERE NOT EXISTS (SELECT 1 FROM leave_request WHERE employee_id = $1 AND starts_on = '2026-11-30')`,
      [people.patrick.employee_id],
    );

    for (const m of MORNING) {
      const { employee_id: employeeId } = people[m.who];
      const [platform, status, permission] = DEVICES[m.device];
      await live.query(
        `INSERT INTO hr_device (employee_id, fingerprint, label, platform, status, first_seen_at, last_seen_at, location_permission, location_checked_at)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz - ($7 || ' days')::interval, $6::timestamptz, $8, $6::timestamptz)
         ON CONFLICT (employee_id, fingerprint) DO NOTHING`,
        [employeeId, `film-device-${m.who}`, m.device, platform, status, at(TODAY, m.time), m.held ? 0 : 60, permission],
      );
      const deviceId = (await live.query("SELECT hr_device_id FROM hr_device WHERE employee_id = $1 AND fingerprint = $2", [employeeId, `film-device-${m.who}`])).rows[0].hr_device_id;
      const [place, siteId] = m.site ? where[m.site] : [null, null];
      await punch(live, { employeeId, inAt: at(TODAY, m.time), place, siteId, deviceId, trusted: status === "TRUSTED", held: m.held || null, away: m.away || null });
    }
  } finally {
    await live.end();
  }
}

/** What people have asked for, by the code of the leave type. `decided` is who already said yes. */
const REQUESTS = Object.freeze([
  { email: "arlette", type: "ANNUAL", from: "2026-12-28", to: "2026-12-31", reason: "Family time over the holidays" },
  { email: "rodrigue", type: "UNPAID", from: "2026-12-29", to: "2026-12-30", reason: "House move" },
  { email: "nadege", kind: "mission", from: "2027-01-12", to: "2027-01-13", reason: "Kribi, warehouse visit" },
  { email: "lydie", type: "COMPASSIONATE", from: "2026-11-30", to: "2026-12-02", reason: "Funeral in Edéa", decided: "2026-11-27 15:10+01" },
  { email: "carine", type: "ANNUAL", from: "2026-10-12", to: "2026-10-16", reason: "Visit to Bafoussam", decided: "2026-09-30 10:05+01" },
]);

async function employeeByKey(client, key) {
  const { CAST } = require("./cast");
  if (CAST[key]) return colleague(client, key);
  const { rows } = await client.query("SELECT employee_id, full_name, entity_id, gender, hired_on FROM employee WHERE full_name ILIKE $1 || '%' ORDER BY created_at LIMIT 1", [key]);
  if (!rows[0]) throw new Error(`No employee called ${key} in TEST: run ensurePeopleData first.`);
  return rows[0];
}

async function ensureLeave(client, { actor, log }) {
  const leave = require("../../src/modules/hr/leave_allowance/leave_allowance.service");
  const accrual = require("../../src/modules/hr/leave_allowance/leave.accrual");
  const types = (await client.query("SELECT * FROM leave_type WHERE is_active")).rows;
  const byCode = Object.fromEntries(types.map((t) => [t.code, t]));

  // What the nightly job would have earned them: without it every balance reads zero.
  const { rows: staff } = await client.query("SELECT employee_id, gender, hired_on FROM employee WHERE status = 'ACTIVE' AND hired_on IS NOT NULL AND hired_on < '2026-12-01'");
  // Brice's annual leave is written month by month in ground.js for My HR: December on top would change the balance there.
  const brice = await colleague(client, "brice");
  for (const emp of staff) {
    for (const type of types) {
      if (emp.employee_id === brice.employee_id && type.code === "ANNUAL") continue;
      await accrual.accrueEmployee(client, { emp, type, upto: TODAY, year: 2026 });
    }
  }

  for (const r of REQUESTS) {
    const who = await employeeByKey(client, r.email);
    const found = await client.query("SELECT 1 FROM leave_request WHERE employee_id = $1 AND starts_on = $2", [who.employee_id, r.from]);
    if (found.rows[0]) continue;
    log(`TEST data: ${who.full_name} asks for ${r.kind || byCode[r.type].name.toLowerCase()}`);
    const row = await leave.create(client, {
      data: { employee_id: who.employee_id, kind: r.kind || "leave", leave_type_id: r.type ? byCode[r.type].leave_type_id : undefined, starts_on: r.from, ends_on: r.to, reason: r.reason },
      actor: who.user_id ? { user_id: who.user_id } : actor,
    });
    if (r.decided) {
      await require("../../src/services/workflow/executor").closeForEntity(client, `leave_allowance:${row.leave_request_id}`, { note: "Approved" });
      await leave.decide(client, { id: row.leave_request_id, status: "APPROVED", actor });
    }
    await client.query("UPDATE leave_request SET created_at = coalesce($2::timestamptz - interval '3 days', '2026-11-30 09:12+01'), decided_at = $2::timestamptz WHERE leave_request_id = $1",
      [row.leave_request_id, r.decided || null]);
  }

  // Serge has his own annual allowance since 1 October: Leave Settings, Personal Allowances.
  const serge = await colleague(client, "serge");
  if (!(await client.query("SELECT 1 FROM leave_entitlement_override WHERE employee_id = $1", [serge.employee_id])).rows[0]) {
    await leave.setOverride(client, {
      data: { employee_id: serge.employee_id, leave_type_id: byCode.ANNUAL.leave_type_id, days: 2, effective_from: "2026-10-01", reason: "Seven years of service" },
      actor,
    });
  }
}

/** A week of late arrivals, as the Monday run states it. */
const LATE_WEEKS = Object.freeze([
  { back: 10, minutes: [22, 35, 41], answer: "The road works at Ndokoti. I now leave 30 minutes earlier." },
  { back: 6, minutes: [18, 47, 26], answer: "My son started at a new school that week and I drop him at 7:45." },
  { back: 1, minutes: [31, 52, 24], answer: null },
]);

async function ensureDiscipline(client, { actor, log }) {
  const queries = require("../../src/modules/hr/hr_query/hr_query.service");
  const sanctions = require("../../src/modules/hr/hr_sanction/hr_sanction.service");
  const prepared = require("../../src/modules/hr/hr_sanction/hr_sanction.prepared");
  const weekly = require("../../src/modules/hr/attendance/attendance.weekly");
  const has = async (table, id) => (await client.query(`SELECT 1 FROM ${table} WHERE employee_id = $1 LIMIT 1`, [id])).rows[0];
  const soon = (n) => new Date(`${ahead(n)}T16:00:00Z`).toISOString();

  // Yannick: three weeks of lateness in three months, so Praxis has prepared a warning.
  const yannick = await employeeByKey(client, "Yannick Essomba");
  if (!(await has("hr_query", yannick.employee_id))) {
    log("TEST data: three lateness queries and the warning Praxis prepares from them");
    const monday = weekly.lastCompletedWeek(ahead(0)).weekStart;
    const plus = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
    for (const w of LATE_WEEKS) {
      const weekStart = plus(monday, -7 * (w.back - 1));
      const lateDays = [1, 2, 4].map((d, i) => ({ work_date: plus(weekStart, d), due: "08:00", clock_in: clock(480 + w.minutes[i]), minutes_late: w.minutes[i] }));
      const row = await weekly.upsertWeeklyQuery(client, {
        employeeId: yannick.employee_id, weekStart, weekEnd: plus(weekStart, 6), lateDays,
        totalMinutes: w.minutes.reduce((a, b) => a + b, 0), dueAt: w.answer ? `${plus(weekStart, 10)}T16:00:00Z` : soon(2),
      });
      if (w.answer) await client.query("UPDATE hr_query SET status = 'RESPONDED', response = $2, responded_at = $3 WHERE hr_query_id = $1", [row.hr_query_id, w.answer, `${plus(weekStart, 8)}T09:20:00Z`]);
      await client.query("UPDATE hr_query SET created_at = $2 WHERE hr_query_id = $1", [row.hr_query_id, `${plus(weekStart, 7)}T06:00:00Z`]);
    }
    await prepared.prepareWarning(client, { employeeId: yannick.employee_id });
  }

  // ensureMyHrData asked Brice about his late day with an answer due that week, on whatever day it ran.
  await client.query("UPDATE hr_query SET created_at = due_at - interval '2 days' WHERE source = 'MANUAL' AND created_at > due_at");

  const raise = (who, subject, body, severity, dueAt) => queries.create(client, { data: { employee_id: who.employee_id, subject, body, severity, due_at: dueAt }, actor });

  // Rodrigue has answered: HR's turn.
  const rodrigue = await employeeByKey(client, "Rodrigue Talla");
  if (!(await has("hr_query", rodrigue.employee_id))) {
    const q = await raise(rodrigue, "Truck left unlocked at the depot",
      "On the evening round, the security guard found truck LT 482 AB in the depot with the cab unlocked and the keys inside. You had returned it at 18:10. Please explain what happened.", "WARNING", soon(1));
    await queries.respond(client, { id: q.hr_query_id, employeeId: rodrigue.employee_id, response: "I handed the papers to the office and was called to help unload. I forgot to go back and lock the cab. It will not happen again." });
  }

  // Emmanuel has until tomorrow or the day after: nothing to decide yet.
  const emmanuel = await employeeByKey(client, "Emmanuel Tchoua");
  if (!(await has("hr_query", emmanuel.employee_id))) {
    await raise(emmanuel, "Delivery note not returned", "The signed delivery note for the Bassa delivery has not come back to the office after three days. Please say where it is.", "INFO", soon(3));
  }

  // Francis: a suspension that waits for the Managing Director, proposed by someone who cannot approve one.
  const francis = await employeeByKey(client, "Francis Ekwalla");
  if (!(await has("hr_sanction", francis.employee_id))) {
    await sanctions.create(client, {
      data: { employee_id: francis.employee_id, type: "SUSPENSION", reason: "Used the telephone while driving a loaded truck, seen by the client at the gate.", effective_date: ahead(6), end_date: ahead(8) },
      actor: { user_id: actor.user_id },
    });
  }

  // Grace: a reprimand in force.
  const grace = await employeeByKey(client, "Grace Abena");
  if (!(await has("hr_sanction", grace.employee_id))) {
    await sanctions.create(client, {
      data: { employee_id: grace.employee_id, type: "REPRIMAND", reason: "Stock count sheet signed without counting bay 3.", effective_date: ahead(-7) },
      actor,
    });
  }
}

async function ensureTimeData(log = console.warn, { people = null } = {}) {
  if (!people) await ensurePeopleData(log);
  await ensureAttendance(log);
  const client = await ground.tenantClient(ground.SLUG, "sandbox");
  try {
    return await silently(async () => {
      const { user_id: userId, full_name: name } = await colleague(client, "clarisse");
      const actor = { user_id: userId, display_name: name };
      await ensureLeave(client, { actor, log });
      await ensureDiscipline(client, { actor, log });
      return { month: MONTH, today: TODAY };
    });
  } finally {
    await client.end();
  }
}

module.exports = { ensureTimeData, NOVEMBER, MORNING, DEVICES, REQUESTS, LATE_WEEKS };
