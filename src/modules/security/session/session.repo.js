"use strict";
const { makeRepo } = require("../../../shared/crud/resource");
const { config } = require("../../../config/env");

const crud = makeRepo({
  // SEC H3. This is the table the audit's attack scenario names. PATCH
  // /sessions/:id reached updateOne against user_session with an unfiltered
  // body, so MOD-67 `edit` could clear killed_at — resurrecting an
  // administrator session security staff believed they had terminated — or
  // repoint user_id to hijack one.
  //
  // A session is CREATED by logging in and ENDED through the revoke endpoint.
  // Nothing about it is legitimately editable by a request body except the
  // label a user gives their device.
  writable: ["device_label"],
  table: "user_session",
  pk: "session_id",
  activeColumn: null,
  searchColumn: null,
  orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

/**
 * How long a session row is kept, and the window the list reads. Ended and
 * revoked rows older than this are deleted daily (jobs/handlers/session-
 * retention.js); the list also refuses to read past it, so a purge that has not
 * run yet changes nothing on screen.
 */
const RETENTION_MONTHS = 12;
const PAGE_DEFAULT = 25;
const PAGE_MAX = 100;
const STATES = ["active", "ended", "revoked"];

/** Escape LIKE wildcards so a typed `%` or `_` is searched for, not obeyed. */
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * "Everyone... only their own sessions" (RBAC journey doc, Stop 1/22) —
 * doesn't need a permission grant, just authentication.
 *
 * One PAGE of a person's sessions plus the true match count. The query had no
 * LIMIT: about seven rows a day for one person, so a year in, every visit to My
 * Security shipped and drew some 2,500 rows.
 *
 * Order: live sessions first (the reason anyone opens the screen), then newest
 * first, with the id as a tiebreak so a "load more" never repeats or skips a row.
 *
 * `q` matches the IP, the device text, the label, and either date the way the
 * screen prints it ("04 Dec 2026"), as dd/mm/yyyy, or as yyyy-mm-dd. `state` is
 * active | ended | revoked. Dates are read in the database's time zone.
 */
async function listForUser(client, userId, opts = {}) {
  const limit = Math.min(Math.max(parseInt(opts.limit, 10) || PAGE_DEFAULT, 1), PAGE_MAX);
  const offset = Math.max(parseInt(opts.offset, 10) || 0, 0);
  const q = typeof opts.q === "string" ? opts.q.trim().slice(0, 80) : "";
  const state = STATES.includes(opts.state) ? opts.state : null;

  const params = [
    userId,
    config.SESSION_HARD_MAX_MIN,
    config.SESSION_IDLE_MIN,
    config.SESSION_LENGTH_MIN,
    config.SESSION_PAUSE_MIN,
    RETENTION_MONTHS,
  ];
  const where = [];
  if (state === "active") where.push("killed_at IS NULL AND NOT expired");
  if (state === "ended") where.push("killed_at IS NULL AND expired");
  if (state === "revoked") where.push("killed_at IS NOT NULL");
  if (q) {
    params.push(`%${likeEscape(q)}%`);
    const p = `$${params.length}`;
    const fields = [
      "ip::text",
      "user_agent",
      "device_label",
      "to_char(created_at, 'DD Mon YYYY')",
      "to_char(last_seen_at, 'DD Mon YYYY')",
      "to_char(created_at, 'DD/MM/YYYY')",
      "to_char(last_seen_at, 'DD/MM/YYYY')",
      "to_char(created_at, 'YYYY-MM-DD')",
      "to_char(last_seen_at, 'YYYY-MM-DD')",
    ];
    where.push(`(${fields.map((f) => `${f} ILIKE ${p} ESCAPE '\\'`).join(" OR ")})`);
  }
  params.push(limit, offset);

  // `expired`: never killed, but past what refresh would accept
  // (session-policy.js): the day-long backstop, the idle window, or the
  // sign-in length with no activity in the last pause window. `last_seen_at`
  // is the person's last activity. Nothing marks such a row (refresh simply
  // refuses it), so without this the list showed every session that ever
  // timed out as "Active", forever, on the one screen people open to check
  // nobody else is in their account.
  const { rows } = await client.query(
    `WITH s AS (
       SELECT session_id, device_label, ip, user_agent, environment,
              created_at, last_seen_at, killed_at,
              (killed_at IS NULL AND (
                 created_at   < now() - make_interval(mins => $2::int)
              OR last_seen_at < now() - make_interval(mins => $3::int)
              OR (created_at < now() - make_interval(mins => $4::int)
                  AND last_seen_at < now() - make_interval(mins => $5::int))
              )) AS expired
       FROM user_session
       WHERE user_id = $1
         AND created_at > now() - make_interval(months => $6::int)
     )
     SELECT *, count(*) OVER () AS total_count
     FROM s
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY (killed_at IS NULL AND NOT expired) DESC, created_at DESC, session_id
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  // count(*) OVER () is the match count before LIMIT, but it is on every row
  // and absent when the offset is past the end, so it is lifted off here.
  const total = rows.length ? Number(rows[0].total_count) : 0;
  return { rows: rows.map(({ total_count: _total, ...row }) => row), total };
}

/** Delete ended and revoked rows past the retention window. Live rows stay. */
async function purgeExpired(client, { months = RETENTION_MONTHS } = {}) {
  const { rowCount } = await client.query(
    `DELETE FROM user_session
     WHERE created_at < now() - make_interval(months => $1::int)
       AND (killed_at IS NOT NULL
            OR last_seen_at < now() - make_interval(mins => $2::int))`,
    [months, config.SESSION_HARD_MAX_MIN],
  );
  return { deleted: rowCount };
}

async function kill(client, sessionId, killedBy) {
  const { rows } = await client.query(
    `UPDATE user_session SET killed_at = now(), killed_by = $2
     WHERE session_id = $1 AND killed_at IS NULL
     RETURNING session_id, user_id`,
    [sessionId, killedBy || null],
  );
  return rows[0] || null;
}


/**
 * Kill all live sessions for a user (revoke-all). Returns the killed session ids.
 *
 * `except` is the session making the request. "Revoke All Others" on My
 * Security passes it, so the person pressing the button is not signed out by
 * it: the query used to take every live row, the current one included, and
 * the confirm dialog's "This session stays" was untrue.
 */
async function killAllForUser(client, userId, killedBy, { except = null } = {}) {
  const params = [userId, killedBy || null];
  let keep = "";
  if (except) {
    params.push(except);
    keep = " AND session_id <> $3";
  }
  const { rows } = await client.query(
    `UPDATE user_session SET killed_at = now(), killed_by = $2 WHERE user_id = $1 AND killed_at IS NULL${keep} RETURNING session_id`,
    params,
  );
  return rows.map((r) => r.session_id);
}
module.exports = { ...crud, listForUser, purgeExpired, RETENTION_MONTHS, kill, killAllForUser };
