/**
 * The meeting a person is in at this moment, for the note they are about to
 * take (My Notes, 15830).
 *
 * Theirs only: one they organise or were invited to and did not decline. Ten
 * minutes early counts, because notes are opened while people are sitting down.
 * An all-day entry is a day and not a meeting. When two overlap, the one that
 * started last is the one being entered.
 */
"use strict";

const EARLY = "10 minutes";
const MOST_NAMED = 20;

async function eventNow(client, userId) {
  if (!userId) return null;
  const { rows } = await client.query(
    `SELECT e.calendar_event_id, e.title, e.start_at, e.end_at, e.location,
            (SELECT COALESCE(array_agg(x.name ORDER BY x.is_organiser DESC, x.name), '{}') FROM (
               SELECT COALESCE(u.full_name, p.external_name) AS name, p.is_organiser
                 FROM calendar_participant p LEFT JOIN person_seen u ON u.user_id = p.user_id
                WHERE p.calendar_event_id = e.calendar_event_id AND p.response_status <> 'DECLINED'
                  AND p.user_id IS DISTINCT FROM $1
                LIMIT ${MOST_NAMED}) x WHERE x.name IS NOT NULL) AS people
       FROM calendar_event e
      WHERE e.is_deleted = false AND e.all_day = false
        AND e.start_at <= now() + interval '${EARLY}' AND e.end_at > now()
        AND (e.created_by = $1 OR EXISTS (
          SELECT 1 FROM calendar_participant me
           WHERE me.calendar_event_id = e.calendar_event_id AND me.user_id = $1 AND me.response_status <> 'DECLINED'))
      ORDER BY e.start_at DESC, e.calendar_event_id LIMIT 1`,
    [userId],
  );
  return rows[0] || null;
}

module.exports = { eventNow };
