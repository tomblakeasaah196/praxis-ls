/**
 * Attendance repository (MOD-14). Factory base + a bespoke joined/filtered list
 * (employee name, filter by employee, open shifts, or date).
 */
"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { updateOne } = require("../../../shared/db/query-helpers");
const { page, TOTAL_COL, splitTotal } = require("../../../shared/db/query-helpers");

const base = makeRepo({ table: "attendance_log", pk: "attendance_id", activeColumn: null, searchColumn: null, orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
});

module.exports = {
  ...base,

  // ── Self-service resolution ──
  async employeeIdForUser(client, userId) {
    const { rows } = await client.query("SELECT employee_id FROM app_user WHERE user_id = $1", [userId]);
    return rows[0] ? rows[0].employee_id : null;
  },
  async entityForEmployee(client, employeeId) {
    const { rows } = await client.query("SELECT entity_id FROM employee WHERE employee_id = $1", [employeeId]);
    return rows[0] ? rows[0].entity_id : null;
  },
  /** The employee's most recent punch, open or closed (14403: an offline
   *  clock-in may not claim a moment before the last one ended). */
  async lastForEmployee(client, employeeId) {
    const { rows } = await client.query(
      "SELECT * FROM attendance_log WHERE employee_id = $1 ORDER BY clock_in_at DESC LIMIT 1",
      [employeeId],
    );
    return rows[0] || null;
  },
  /** What the clock needs to know about an employee to find their day. */
  async employeeForClock(client, employeeId) {
    const { rows } = await client.query(
      `SELECT employee_id, entity_id, work_schedule, work_days, expected_start_time, expected_end_time, grace_minutes
         FROM employee WHERE employee_id = $1`,
      [employeeId],
    );
    return rows[0] || null;
  },
  /** The schedule facts for a SET of employees, for lateness on the log
   *  (owner decision, 4 Dec 2026). No 50-person cap: the set comes from rows
   *  the server already read, never from a query string. */
  async schedulesFor(client, employeeIds) {
    const ids = Array.isArray(employeeIds) ? employeeIds.filter(Boolean) : [];
    if (!ids.length) return [];
    const { rows } = await client.query(
      `SELECT employee_id, entity_id, work_schedule, work_days, expected_start_time, expected_end_time, grace_minutes
         FROM employee WHERE employee_id = ANY($1::uuid[])`,
      [ids],
    );
    return rows;
  },
  /** A punch by the phone's own reference, scoped to the employee who made it. */
  async findByClientRef(client, employeeId, clientRef) {
    const { rows } = await client.query(
      "SELECT * FROM attendance_log WHERE employee_id = $1 AND client_ref = $2 LIMIT 1",
      [employeeId, clientRef],
    );
    return rows[0] || null;
  },
  /** Punches held for a manager, oldest first, with what the manager needs to decide. */
  async reviewQueue(client, { limit = 200 } = {}) {
    const { rows } = await client.query(
      `SELECT al.*, e.full_name AS employee_name, e.department, dev.label AS device_label,
              dev.status AS device_status
         FROM attendance_log al
         LEFT JOIN employee e ON e.employee_id = al.employee_id
         LEFT JOIN hr_device dev ON dev.hr_device_id = al.hr_device_id
        WHERE al.review_status = 'PENDING'
        ORDER BY al.clock_in_at ASC
        LIMIT $1`,
      [Math.min(Math.max(Number(limit) || 200, 1), 500)],
    );
    return rows;
  },
  /** Everybody a day could be expecting, with what decides whether it does. */
  async expectedRoster(client) {
    const { rows } = await client.query(
      `SELECT employee_id, full_name, department, entity_id, work_schedule, work_days,
              expected_start_time, expected_end_time, grace_minutes, hired_on, terminated_on
         FROM employee WHERE is_active ORDER BY full_name`,
    );
    return rows;
  },
  /** Clock-ins from the day before to the day after: a shift reached after
   *  midnight carries the next day's date (attendance.shift). */
  async clockInsAround(client, day) {
    const { rows } = await client.query(
      `SELECT employee_id, clock_in_at FROM attendance_log
        WHERE clock_in_at >= ($1::date)::timestamptz - interval '1 day'
          AND clock_in_at <  ($1::date)::timestamptz + interval '2 days'`,
      [day],
    );
    return rows;
  },
  async openForEmployee(client, employeeId) {
    const { rows } = await client.query(
      "SELECT * FROM attendance_log WHERE employee_id = $1 AND clock_out_at IS NULL ORDER BY clock_in_at DESC LIMIT 1",
      [employeeId],
    );
    return rows[0] || null;
  },

  // ── Worksites (geofence centres) ──
  activeSitesForEntity(client, entityId) {
    return client
      .query(
        "SELECT * FROM work_site WHERE is_active = true AND (entity_id = $1 OR entity_id IS NULL) ORDER BY name",
        [entityId],
      )
      .then((r) => r.rows);
  },
  listSites(client) {
    return client.query("SELECT * FROM work_site ORDER BY is_active DESC, name").then((r) => r.rows);
  },
  getSite(client, id) {
    return client.query("SELECT * FROM work_site WHERE work_site_id = $1", [id]).then((r) => r.rows[0] || null);
  },
  insertSite(client, data) {
    const { entity_id = null, name, latitude, longitude, radius_m = 150, is_active = true } = data;
    return client
      .query(
        "INSERT INTO work_site (entity_id, name, latitude, longitude, radius_m, is_active) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
        [entity_id, name, latitude, longitude, radius_m, is_active],
      )
      .then((r) => r.rows[0]);
  },
  async updateSite(client, id, fields) {
    // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
    // identifier validation and writable allow-list in query-helpers.
    if (!Object.keys(fields).length) return this.getSite(client, id);
    return updateOne(client, "work_site", "work_site_id", id, fields, "*", null, { touch: "updated_at" });
  },

  // ── Registered devices (0524) ──
  /**
   * See a device: create it PENDING, or bump `last_seen_at` on the row that is
   * already there. Returns the row either way.
   *
   * ON CONFLICT rather than SELECT-then-INSERT because two punches racing from
   * the same freshly-installed device would otherwise both miss the select and
   * both insert, and the unique index would fail the second — a punch lost to a
   * constraint violation the user cannot act on.
   *
   * `(xmax = 0) AS inserted` distinguishes the INSERT from the UPDATE — an
   * upsert otherwise returns the same row either way, and the caller cannot tell
   * a device it has just met from one it sees every morning. It is the signal
   * that lets the clock ask "name this device?" exactly once, on the punch that
   * created it, instead of nagging on every punch forever.
   *
   * The status is DELIBERATELY NOT in the update list. A revoked device that
   * reappears must stay revoked; letting the upsert reset it to PENDING would
   * make revocation decay back into "nobody has looked yet" every time the
   * device was used again, which is the opposite of what revoking means. The
   * label is only refreshed while it is still the auto-seeded one, so an
   * employee's rename survives them opening the app on a new browser version.
   */
  upsertDevice(client, { employeeId, fingerprint, label, userAgent = null, platform = null, locationPermission = null }) {
    return client
      .query(
        /*
         * `location_permission` (14403) is what the phone last said about
         * location, so HR can see which devices will punch without one BEFORE
         * they do. Only overwritten when the phone actually said something: an
         * older client that sends nothing must not erase what a newer one
         * reported.
         */
        `INSERT INTO hr_device (employee_id, fingerprint, label, user_agent, platform, location_permission, location_checked_at)
              VALUES ($1,$2,$3,$4,$5,$6, CASE WHEN $6::text IS NULL THEN NULL ELSE now() END)
         ON CONFLICT (employee_id, fingerprint) DO UPDATE
            SET last_seen_at = now(),
                updated_at   = now(),
                user_agent   = COALESCE(EXCLUDED.user_agent, hr_device.user_agent),
                platform     = COALESCE(EXCLUDED.platform, hr_device.platform),
                location_permission = COALESCE(EXCLUDED.location_permission, hr_device.location_permission),
                location_checked_at = COALESCE(EXCLUDED.location_checked_at, hr_device.location_checked_at)
          RETURNING *, (xmax = 0) AS inserted`,
        [employeeId, fingerprint, label, userAgent, platform, locationPermission],
      )
      .then((r) => r.rows[0]);
  },
  /** One employee's register row for one browser, or null. Read-only: unlike
   *  `upsertDevice` it never puts a row down, because asking "do I know this
   *  device?" must not be what registers it. */
  deviceForEmployee(client, employeeId, fingerprint) {
    return client
      .query(
        `SELECT hr_device_id, label, status FROM hr_device WHERE employee_id = $1 AND fingerprint = $2`,
        [employeeId, fingerprint],
      )
      .then((r) => r.rows[0] || null);
  },
  listDevices(client, { employeeId = null } = {}) {
    const params = [];
    let where = "";
    if (employeeId) { params.push(employeeId); where = "WHERE d.employee_id = $1"; }
    return client
      .query(
        /*
         * PENDING FIRST — this panel is a QUEUE, not a register. The rows that
         * need a decision are the reason anybody opens it, and sorting purely
         * by recency would bury a device awaiting approval under every trusted
         * one that punched this morning.
         *
         * The lateral is where the device was last SEEN, in words (PR3). A
         * manager deciding on "Windows · Chrome · 7f3a" is being asked whether
         * a machine they have never touched belongs to somebody — and "Bonabéri
         * yard" is the single most useful fact for answering that, because a
         * device that only ever appears at the yard is almost certainly the
         * yard's. Cheap: `ix_attendance_log_device` covers the lookup and each
         * subquery stops at one row.
         */
        `SELECT d.*, e.full_name AS employee_name,
                last_punch.geo_label AS last_geo_label,
                last_punch.clock_in_at AS last_punch_at
           FROM hr_device d
           LEFT JOIN employee e ON e.employee_id = d.employee_id
           LEFT JOIN LATERAL (
             SELECT al.geo_label, al.clock_in_at
               FROM attendance_log al
              WHERE al.hr_device_id = d.hr_device_id
                AND al.geo_label IS NOT NULL
              ORDER BY al.clock_in_at DESC
              LIMIT 1
           ) last_punch ON true
           ${where}
          ORDER BY (d.status = 'PENDING') DESC, d.last_seen_at DESC`,
        params,
      )
      .then((r) => r.rows);
  },
  getDevice(client, id) {
    return client.query("SELECT * FROM hr_device WHERE hr_device_id = $1", [id]).then((r) => r.rows[0] || null);
  },
  updateDevice(client, id, fields) {
    if (!Object.keys(fields).length) return this.getDevice(client, id);
    return updateOne(client, "hr_device", "hr_device_id", id, fields, "*", null, { touch: "updated_at" });
  },

  /**
   * The local-zone day window, as WHERE fragments — the ONE definition.
   *
   * Never `clock_in_at::date`: that is the UTC date, so a 00:30 Douala punch
   * lands on the previous day and disappears from Today. Extracted here when
   * the report range (PR2) needed the same predicate as the paged log — two
   * copies of this comparison is how one of them gets fixed and the other does
   * not.
   *
   * Mutates `params` (pushing the bind values it needs) and returns the
   * fragments, which is the shape every builder in this repo already uses.
   */
  dayWindowSql(params, q = {}, tz = "Africa/Douala") {
    const wh = [];
    const geAt = (value) => {
      params.push(value, tz);
      return "al.clock_in_at >= ($" + (params.length - 1) + "::timestamp AT TIME ZONE $" + params.length + ")";
    };
    const ltNextDay = (value) => {
      params.push(value, tz);
      return "al.clock_in_at <  (($" + (params.length - 1) + "::date + 1)::timestamp AT TIME ZONE $" + params.length + ")";
    };
    if (q.date) {
      wh.push(geAt(q.date), ltNextDay(q.date));
    } else {
      if (q.from) wh.push(geAt(q.from));
      if (q.to) wh.push(ltNextDay(q.to));
    }
    return wh;
  },

  /**
   * An employee-id filter off a query string, normalised and BOUNDED.
   *
   * `GET /attendance` has never had a query schema — it takes `date`,
   * `employee_id`, `open` and the page — so the PR2 `employee_ids` filter is
   * normalised here rather than by adding a strict validator that would start
   * refusing parameters existing callers already send.
   *
   * Express hands one value over as a string and several as an array; people
   * also paste comma-separated lists. All three collapse to an array. Non-uuid
   * elements are DROPPED rather than passed on: the array lands in Postgres as
   * a `uuid[]` bind, where junk is a driver-level 500 instead of an empty
   * result. Capped at 50, the same compare set the validator allows.
   */
  idList(value, cap = 50) {
    if (value === undefined || value === null || value === "") return [];
    const list = Array.isArray(value) ? value : String(value).split(",");
    const uuid = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
    return list.map((v) => String(v).trim()).filter((v) => uuid.test(v)).slice(0, cap);
  },

  /** The workplace zone a caller asked for, or Douala. */
  zoneOf(q = {}) {
    return typeof q.timeZone === "string" && q.timeZone.trim() ? q.timeZone.trim() : "Africa/Douala";
  },

  /**
   * One page of the log and how many rows match, so a busy day is read in
   * pages instead of stopping at the fiftieth clock-in. `q` matches the
   * person's name.
   */
  async listPage(client, q = {}) {
    const { limit, offset } = page(q);
    const params = [limit, offset];
    const wh = [];
    if (q.employee_id) { params.push(q.employee_id); wh.push("al.employee_id = $" + params.length); }
    const text = String(q.q || "").trim();
    if (text) { params.push("%" + text + "%"); wh.push("e.full_name ILIKE $" + params.length); }
    // PR2: the log accepts a SET of employees, not only one. `= ANY($n)` rather
    // than an interpolated IN list — the array is one bind parameter, so the
    // shape cannot be widened by whatever the caller put in it.
    const idSet = this.idList(q.employee_ids);
    if (idSet.length) {
      params.push(idSet);
      wh.push("al.employee_id = ANY($" + params.length + "::uuid[])");
    }
    if (q.department) {
      // Same match as employees.repo: case- and whitespace-insensitive, because
      // exact equality made "Operations" and "operations" two departments.
      params.push(q.department);
      wh.push(`lower(btrim(e.department)) = lower(btrim($${params.length}))`);
    }
    if (q.open === "true" || q.open === true) wh.push("al.clock_out_at IS NULL");
    wh.push(...this.dayWindowSql(params, q, this.zoneOf(q)));
    const where = wh.length ? "WHERE " + wh.join(" AND ") : "";
    const { rows } = await client.query(
      `SELECT al.*, e.full_name AS employee_name, e.department, ${TOTAL_COL}
         FROM attendance_log al
         LEFT JOIN employee e ON e.employee_id = al.employee_id
         ${where}
        ORDER BY al.clock_in_at DESC NULLS LAST, al.attendance_id DESC
        LIMIT $1 OFFSET $2`,
      params,
    );
    return splitTotal(rows);
  },

  /** The log as it always was: rows only, for the callers that read it whole. */
  async list(client, q = {}) {
    return (await this.listPage(client, q)).rows;
  },

  /**
   * The roster a report covers — WHO, before any punch or day row is read.
   *
   * Analytics counts expected working days per person, so it needs the people
   * even when they have no rows at all: an employee who was absent for the
   * whole window has nothing in `attendance_day` until reconciliation runs, and
   * without this they would simply not appear. "No data" and "never turned up"
   * must not look the same.
   *
   * `is_active` is applied ONLY when nobody was named. Asking for a specific
   * employee (their own history, an employee 360) must still answer after they
   * leave — their last month is exactly what payroll is looking at.
   */
  async rosterForReport(client, { employeeId = null, employeeIds = null, department = null, limit = 2000 } = {}) {
    const params = [];
    const wh = [];
    const set = this.idList(employeeIds);
    if (employeeId) { params.push(employeeId); wh.push("e.employee_id = $" + params.length); }
    if (set.length) { params.push(set); wh.push("e.employee_id = ANY($" + params.length + "::uuid[])"); }
    if (department) {
      params.push(department);
      wh.push(`lower(btrim(e.department)) = lower(btrim($${params.length}))`);
    }
    if (!employeeId && !set.length) wh.push("e.is_active");
    params.push(Math.min(Math.max(Number(limit) || 2000, 1), 2000));
    const { rows } = await client.query(
      `SELECT e.employee_id, e.full_name, e.department, e.entity_id,
              e.work_days, e.work_schedule, e.expected_start_time, e.expected_end_time, e.grace_minutes,
              e.hired_on, e.terminated_on
         FROM employee e
        ${wh.length ? "WHERE " + wh.join(" AND ") : ""}
        ORDER BY e.full_name
        LIMIT $${params.length}`,
      params,
    );
    return rows;
  },

  /** Whose payroll would pay a person, and the month they left in (attendance.bonus). */
  async bonusPeople(client, employeeIds) {
    if (!employeeIds.length) return [];
    const { rows } = await client.query(
      `SELECT e.employee_id, e.entity_id, to_char(e.terminated_on, 'YYYY-MM') AS left_month,
              upper(coalesce(nullif(btrim(c.payroll_country), ''), nullif(btrim(c.country_code), ''))) AS country
         FROM employee e LEFT JOIN corporate_entity c ON c.entity_id = e.entity_id
        WHERE e.employee_id = ANY($1::uuid[])`,
      [employeeIds],
    );
    return rows;
  },

  /**
   * Punches over a window, for a REPORT — analytics, export, and the employee's
   * own history.
   *
   * Separate from `list` because the two are bounded differently on purpose:
   * `list` is a page (`page()` clamps it to 200) and this is a file. It takes a
   * hard `limit` instead, and the caller compares the row count against it to
   * know whether the answer was cut short — an export that silently drops the
   * second half of a month is worse than one that says it did.
   *
   * The device label is joined here rather than looked up per row: an export of
   * 20k punches would otherwise be 20k queries.
   */
  async punchesForRange(client, { from, to, employeeIds = null, employeeId = null, department = null, timeZone = null, limit = 20000 } = {}) {
    const cap = Math.min(Math.max(Number(limit) || 20000, 1), 20000);
    const params = [];
    const wh = [];
    if (employeeId) { params.push(employeeId); wh.push("al.employee_id = $" + params.length); }
    const idSet = this.idList(employeeIds);
    if (idSet.length) {
      params.push(idSet);
      wh.push("al.employee_id = ANY($" + params.length + "::uuid[])");
    }
    if (department) {
      params.push(department);
      wh.push(`lower(btrim(e.department)) = lower(btrim($${params.length}))`);
    }
    wh.push(...this.dayWindowSql(params, { from, to }, this.zoneOf({ timeZone })));
    params.push(cap);
    const { rows } = await client.query(
      `SELECT al.*, e.full_name AS employee_name, e.department, e.entity_id,
              dev.label AS device_label
         FROM attendance_log al
         LEFT JOIN employee e ON e.employee_id = al.employee_id
         LEFT JOIN hr_device dev ON dev.hr_device_id = al.hr_device_id
        ${wh.length ? "WHERE " + wh.join(" AND ") : ""}
        ORDER BY al.clock_in_at DESC NULLS LAST
        LIMIT $${params.length}`,
      params,
    );
    return rows;
  },
};
