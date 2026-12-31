/**
 * The person card: what opens when somebody taps a colleague's avatar
 * (owner's decision, 10 Dec 2026: "this helps know more about an employee").
 *
 * ONE READ, TWO DOORS. Smart Comms knows people by their LOGIN (`user_id`), the
 * Organisation chart knows them by their HR RECORD (`employee_id`), and plenty of
 * employees have no login. So the read takes either key and answers the same
 * card. The Smart Comms door is gated on Chat `view`, the chart's door on the
 * employees module's `view`, each the gate its screen already has.
 *
 * WHICH SCHEMA. The Smart Comms door reads LIVE: people are real in both modes
 * and Smart Comms is live in both (smartcomm.env.js), so its caller runs this
 * through `commsDb`. The chart's door reads the mode on screen, as the chart
 * does: read on LIVE, somebody added in TEST answered "Person not found" from
 * their own chart, and the rest showed their LIVE department (23/12/2026). What
 * the two people share in chat is LIVE's either way, so that door asks for it
 * apart (`sharedPart`). `live.` is written on the presence table for the same
 * reason.
 *
 * ── WHAT IS ON IT: WORK INFORMATION ONLY (owner, 10 Dec 2026) ──────────────
 * Everyone who can open the card sees the same card. It carries the post, the
 * department and its branch, the manager, the WORK email and phones, where they
 * work and their local time and hours, when they joined, whether they are away,
 * and what the reader and this person already share in chat.
 *
 * NOT on it, by construction (the projection is the mask, as in the org chart):
 * salary, bank, identity documents, the personal email and WhatsApp number, the
 * date of birth, the home address. And for leave, only THAT they are away and
 * until when, never the leave type: "sick leave" or "maternity leave" is
 * personal, and a colleague needs to know when to expect an answer, not why.
 * A mission is work, so it is named.
 *
 * Presence honours the member's own "hide last seen" choice, as the colleague
 * directory and the org chart do. "Online now" is the socket's, read by the
 * client, so this read only carries the floor.
 */
"use strict";
const { getSetting } = require("../../shared/config/settings");
const { isValidTimeZone } = require("../dashboard/workspace/workspace.time");
const { AppError } = require("../../utils/errors");
const { shownAvatar } = require("../../shared/people/shown-avatar");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How far ahead an approved leave is worth mentioning ("Away from 15/12"). */
const LEAVE_LOOKAHEAD_DAYS = 14;
const SHARED_GROUPS = 8;
const SHARED_PHOTOS = 6;
const FALLBACK_TZ = "Africa/Douala";

/** YYYY-MM-DD in a time zone. `en-CA` is used only for its ISO-shaped parts. */
function localIsoDate(at, timeZone) {
  // @date-format:parts — en-CA yields YYYY-MM-DD, the wire format the SQL compares; nothing is rendered.
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(at);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** A `date` column (or a Date) as YYYY-MM-DD, or null. */
function isoDay(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString().slice(0, 10);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(value));
  return m ? m[1] : null;
}

/** "HH:mm" from a time-ish text column, or null. */
function hhmm(value) {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(value || "").trim());
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/**
 * The person, by login or by HR record. One row, or null.
 * The branch is the department's parent when that parent is not the root of
 * the tree (company → branch → department): a department straight under the
 * company has no branch, and naming the company there would say nothing.
 */
async function personRow(client, { userId = null, employeeId = null }) {
  const byUser = Boolean(userId);
  // The two doors differ only in which table leads and which key is matched.
  const lead = byUser
    ? "FROM app_user u LEFT JOIN employee e ON e.employee_id = u.employee_id"
    : `FROM employee e
       LEFT JOIN LATERAL (
         SELECT * FROM app_user au
          WHERE au.employee_id = e.employee_id AND au.status = 'ACTIVE'
          ORDER BY au.user_id LIMIT 1) u ON true`;
  const where = byUser ? "u.user_id = $1" : "e.employee_id = $1 AND e.status <> 'TERMINATED'";
  const { rows } = await client.query(
    // A CEO read from the other company has no staff record here (the company
    // wall): their post and photo come from the card everybody may see, and
    // nothing says how to reach them outside Praxis.
    `SELECT u.user_id, CASE WHEN st.employee_id IS NULL OR e.employee_id IS NOT NULL THEN u.email END AS login_email,
            e.employee_id, e.entity_id,
            COALESCE(e.full_name, u.full_name) AS full_name,
            COALESCE(${shownAvatar("u", "e")}, st.avatar_ref) AS avatar_ref,
            COALESCE(e.job_title, st.job_title) AS job_title, e.department, e.email, e.phone_mobile, e.phone_desk,
            e.place_of_work, e.hired_on, e.expected_start_time, e.expected_end_time,
            s.name AS department_name,
            CASE WHEN ps.parent_scope_id IS NOT NULL THEN ps.name END AS branch_name,
            mgr.employee_id AS manager_employee_id, mgr.full_name AS manager_name,
            (SELECT mu.user_id FROM app_user mu
              WHERE mu.employee_id = mgr.employee_id AND mu.status = 'ACTIVE'
              ORDER BY mu.user_id LIMIT 1) AS manager_user_id,
            (u.user_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM live.user_preference hp
                WHERE hp.user_id = u.user_id AND hp.section = 'calls'
                  AND hp.key = 'hide_last_seen' AND hp.value = 'true'::jsonb)) AS presence_hidden,
            p.last_seen_at
       ${lead}
       LEFT JOIN staff_seen st ON st.employee_id = u.employee_id
       LEFT JOIN scope s ON s.scope_id = e.scope_id
       LEFT JOIN scope ps ON ps.scope_id = s.parent_scope_id
       LEFT JOIN employee mgr ON mgr.employee_id = e.reports_to AND mgr.status <> 'TERMINATED'
       LEFT JOIN live.comms_user_presence p ON p.user_id = u.user_id
      WHERE ${where}`,
    [byUser ? userId : employeeId],
  );
  return rows[0] || null;
}

/** The person's time zone: their company's working calendar, else HR's setting. */
async function timeZoneFor(client, entityId) {
  try {
    const { rows } = await client.query(
      `SELECT timezone FROM working_calendar
        WHERE is_active AND (entity_id = $1 OR entity_id IS NULL)
        ORDER BY (entity_id IS NOT NULL) DESC, is_default DESC LIMIT 1`,
      [entityId || null],
    );
    if (rows[0] && isValidTimeZone(rows[0].timezone)) return rows[0].timezone.trim();
    const hr = await getSetting(client, "hr", "timezone", FALLBACK_TZ);
    return isValidTimeZone(hr) ? String(hr).trim() : FALLBACK_TZ;
  } catch {
    // @silent:fallback — the local time is a courtesy; a missing calendar shows the house zone.
    return FALLBACK_TZ;
  }
}

/** The approved leave or mission running today, else the next one within a fortnight. */
async function awayFor(client, employeeId, today) {
  const { rows } = await client.query(
    `SELECT COALESCE(lr.kind, 'leave') AS kind, lr.starts_on, lr.ends_on
       FROM leave_request lr
      WHERE lr.employee_id = $1
        AND lr.status IN ('APPROVED','TAKEN')
        AND COALESCE(lr.kind, 'leave') <> 'salary_advance'
        AND lr.ends_on >= $2::date
        AND lr.starts_on <= $2::date + $3::int
      ORDER BY lr.starts_on ASC LIMIT 1`,
    [employeeId, today, LEAVE_LOOKAHEAD_DAYS],
  );
  const r = rows[0];
  if (!r) return null;
  const starts = isoDay(r.starts_on);
  const ends = isoDay(r.ends_on);
  return {
    kind: r.kind === "mission" ? "mission" : "leave",
    starts_on: starts,
    ends_on: ends,
    current: Boolean(starts && starts <= today),
  };
}

/** What the reader and this person already share in chat. */
async function sharedWith(client, viewerId, subjectId) {
  // One connection, so one query at a time.
  const groups = await client.query(
      `SELECT g.group_id, g.name, count(*) OVER () AS total
         FROM comms_group g
         JOIN comms_member a ON a.group_id = g.group_id AND a.user_id = $1
         JOIN comms_member b ON b.group_id = g.group_id AND b.user_id = $2
        WHERE g.kind IS DISTINCT FROM 'DIRECT' AND g.kind IS DISTINCT FROM 'CLIENT'
          AND g.status = 'ACTIVE'
        ORDER BY g.updated_at DESC NULLS LAST, g.name
        LIMIT ${SHARED_GROUPS}`,
      [viewerId, subjectId],
  );
  const direct = await client.query(
      `SELECT g.group_id
         FROM comms_group g
         JOIN comms_member a ON a.group_id = g.group_id AND a.user_id = $1
         JOIN comms_member b ON b.group_id = g.group_id AND b.user_id = $2
        WHERE g.kind = 'DIRECT'
        ORDER BY g.created_at ASC LIMIT 1`,
      [viewerId, subjectId],
  );
  const directId = direct.rows[0] ? direct.rows[0].group_id : null;
  let photos = [];
  let photoCount = 0;
  let fileCount = 0;
  if (directId) {
    const recent = await client.query(
        `SELECT md.media_id, md.width, md.height, msg.message_id
           FROM comms_attachment a
           JOIN comms_message msg ON msg.message_id = a.message_id
           JOIN comms_media md ON md.media_id = a.media_id
          WHERE msg.group_id = $1 AND msg.deleted_at IS NULL AND md.kind = 'IMAGE'
          ORDER BY msg.created_at DESC, msg.message_id DESC
          LIMIT ${SHARED_PHOTOS}`,
        [directId],
    );
    const counts = await client.query(
        `SELECT count(*) FILTER (WHERE md.kind = 'IMAGE')::int AS photos,
                count(*) FILTER (WHERE a.media_id IS NULL AND a.vault_id IS NOT NULL)::int AS files
           FROM comms_attachment a
           JOIN comms_message msg ON msg.message_id = a.message_id
           LEFT JOIN comms_media md ON md.media_id = a.media_id
          WHERE msg.group_id = $1 AND msg.deleted_at IS NULL`,
        [directId],
    );
    // Each photo with the message it came in: a tap opens it and then that
    // message in the chat (owner, 16 Dec 2026).
    photos = recent.rows.map((r) => ({ media_id: r.media_id, message_id: r.message_id, width: r.width || null, height: r.height || null }));
    photoCount = (counts.rows[0] && counts.rows[0].photos) || 0;
    fileCount = (counts.rows[0] && counts.rows[0].files) || 0;
  }
  return {
    groups: groups.rows.map((g) => ({ group_id: g.group_id, name: g.name })),
    group_count: groups.rows[0] ? Number(groups.rows[0].total) : 0,
    direct_group_id: directId,
    photos,
    photo_count: photoCount,
    file_count: fileCount,
  };
}

/**
 * Shape the card. Pure, so the tests pin what leaves the server.
 * `extras` carries the parts read separately (time zone, away, shared).
 */
function shapeCard(row, { timeZone = FALLBACK_TZ, away = null, shared = null } = {}) {
  const hidden = Boolean(row.presence_hidden);
  return {
    user_id: row.user_id || null,
    employee_id: row.employee_id || null,
    full_name: row.full_name || row.login_email || "",
    avatar_ref: row.avatar_ref || null,
    job_title: row.job_title || null,
    department: row.department_name || row.department || null,
    branch: row.branch_name || null,
    place_of_work: row.place_of_work || null,
    manager: row.manager_name
      ? { employee_id: row.manager_employee_id, user_id: row.manager_user_id || null, full_name: row.manager_name }
      : null,
    // WORK contacts only. A person with no HR record shows their login's email.
    email: row.email ? String(row.email) : row.employee_id ? null : row.login_email ? String(row.login_email) : null,
    phone_mobile: row.phone_mobile || null,
    phone_desk: row.phone_desk || null,
    hired_on: isoDay(row.hired_on),
    time_zone: row.employee_id ? timeZone : null,
    working_hours:
      hhmm(row.expected_start_time) && hhmm(row.expected_end_time)
        ? { start: hhmm(row.expected_start_time), end: hhmm(row.expected_end_time) }
        : null,
    away,
    has_account: Boolean(row.user_id),
    presence_hidden: hidden,
    last_seen_at: hidden || !row.last_seen_at ? null : new Date(row.last_seen_at).toISOString(),
    shared,
  };
}

/**
 * The card, by login (`userId`) or by HR record (`employeeId`).
 * `viewerId` is the reader's login, for the "shared with you" part.
 */
async function personCard(client, { userId = null, employeeId = null, viewerId = null, now = new Date() }) {
  const key = userId || employeeId;
  if (!key || !UUID.test(String(key))) throw new AppError("NOT_FOUND", "Person not found", 404);
  const row = await personRow(client, { userId, employeeId });
  if (!row) throw new AppError("NOT_FOUND", "Person not found", 404);
  const timeZone = row.employee_id ? await timeZoneFor(client, row.entity_id) : FALLBACK_TZ;
  const today = localIsoDate(now, timeZone);
  const away = row.employee_id ? await awayFor(client, row.employee_id, today) : null;
  const shared = await sharedPart(client, { viewerId, userId: row.user_id });
  return shapeCard(row, { timeZone, away, shared });
}

/** What the reader and this login share in chat; null for no login, or the reader's own. */
async function sharedPart(client, { viewerId = null, userId = null }) {
  return viewerId && userId && viewerId !== userId ? sharedWith(client, viewerId, userId) : null;
}

module.exports = { personCard, sharedPart, shapeCard, localIsoDate, LEAVE_LOOKAHEAD_DAYS };
