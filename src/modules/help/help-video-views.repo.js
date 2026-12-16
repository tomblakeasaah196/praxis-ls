"use strict";
/**
 * SQL for who watched a training video (tenant migration 15410). Every function takes the LIVE
 * identity client (req.identityDb): views are about people, and stay the same whichever environment
 * the reader has switched to.
 */

/** Open a view: one row each time a person loads the player. */
async function open(client, { slug, userId, duration }) {
  const { rows } = await client.query(
    `INSERT INTO help_video_view (slug, user_id, duration_seconds) VALUES ($1, $2, $3) RETURNING view_id`,
    [slug, userId, Math.max(0, Math.round(duration || 0))],
  );
  return rows[0].view_id;
}

/**
 * Move a view forward. `watched` is the seconds this opening has PLAYED so far, as the player counts
 * them, and the server keeps the larger of it and what it holds, never more than the time since the
 * row was opened (plus a few seconds of clock slack), so no client can claim an hour in a minute.
 * `furthest` only grows and stops at the video's length. Finished is set once the reader is past 90%
 * of the video having played at least half of it (skipping to the end is not finishing it), and is
 * never unset. Another person's view, or another video's, is no row.
 */
async function progress(client, { viewId, slug, userId, watched, furthest, ended }) {
  const { rows } = await client.query(
    `WITH next AS (
       SELECT view_id,
              LEAST(GREATEST(watched_seconds, $4::int), CEIL(date_part('epoch', now() - opened_at))::int + 5) AS watched,
              GREATEST(furthest_seconds, LEAST($5::int, duration_seconds)) AS furthest,
              duration_seconds AS duration,
              finished
         FROM help_video_view
        WHERE view_id = $1 AND slug = $2 AND user_id = $3
     )
     UPDATE help_video_view v
        SET watched_seconds  = next.watched,
            furthest_seconds = next.furthest,
            finished = next.finished OR (
              next.duration > 0 AND next.watched * 2 >= next.duration
              AND ($6::boolean OR next.furthest * 10 >= next.duration * 9)
            ),
            last_seen_at = now()
       FROM next
      WHERE v.view_id = next.view_id
      RETURNING v.view_id, v.watched_seconds, v.furthest_seconds, v.finished`,
    [viewId, slug, userId, Math.max(0, Math.round(watched)), Math.max(0, Math.round(furthest)), Boolean(ended)],
  );
  return rows[0] || null;
}

/** This person's mark on each video they ever opened: "finished" or "opened". */
async function marksFor(client, userId) {
  const { rows } = await client.query(
    `SELECT slug, bool_or(finished) AS finished FROM help_video_view WHERE user_id = $1 GROUP BY slug`,
    [userId],
  );
  return new Map(rows.map((r) => [r.slug, r.finished ? "finished" : "opened"]));
}

/** Everyone who ever opened this video, one line each, the most recent first. */
async function viewersOf(client, slug) {
  const { rows } = await client.query(
    `SELECT v.user_id,
            u.full_name AS name,
            u.avatar_ref,
            count(*)::int                 AS opens,
            sum(v.watched_seconds)::int   AS watched_seconds,
            max(v.furthest_seconds)::int  AS furthest_seconds,
            bool_or(v.finished)           AS finished,
            min(v.opened_at)              AS first_opened_at,
            max(v.last_seen_at)           AS last_seen_at
       FROM help_video_view v
       JOIN app_user u ON u.user_id = v.user_id
      WHERE v.slug = $1
      GROUP BY v.user_id, u.full_name, u.avatar_ref
      ORDER BY max(v.last_seen_at) DESC`,
    [slug],
  );
  return rows;
}

/** The company's active, unarchived people, with what decides what they can open. */
async function activePeople(client) {
  const { rows } = await client.query(
    `SELECT u.user_id,
            u.full_name AS name,
            u.avatar_ref,
            COALESCE(array_agg(DISTINCT ur.role_id) FILTER (WHERE ur.role_id IS NOT NULL), '{}') AS role_ids,
            COALESCE(bool_or(r.code = 'CEO'), false) AS is_ceo
       FROM app_user u
       LEFT JOIN user_role ur ON ur.user_id = u.user_id
       LEFT JOIN role r ON r.role_id = ur.role_id
      WHERE u.status = 'ACTIVE' AND u.archived_at IS NULL
      GROUP BY u.user_id, u.full_name, u.avatar_ref
      ORDER BY u.full_name`,
  );
  return rows;
}

module.exports = { open, progress, marksFor, viewersOf, activePeople };
