/**
 * Monitoring · Faults, on top of the Error Center (doc/OPS_PLATFORM_PLAN.md PR 2;
 * the ideas of MyCity's system_health.rollup).
 *
 * The Error Center already groups every error by fingerprint, per tenant
 * (platform.error_event, one row per tenant and signature), and reopens a group
 * marked fixed when it fires again. Migration 0130 and error-store.js add what
 * MyCity's Faults has and this lacked:
 *
 *   Came Back   regressions / returned_at, set in the same upsert that reopens
 *   Today       occurrences since midnight Lagos, from platform.error_hour
 *   People      distinct users across error_hour rows
 *   Spiking     spiked_at, set here: an open error or fatal whose last hour is
 *               far above its own usual rate
 *
 * Spikes are told in the 8am summary, not straight away (decision 8: urgent is
 * only the app or a server down, a disk over 85% and a NEW fatal error).
 */
"use strict";

const _db = require("./db");

const read = (t, p) => _db.query(t, p);
const write = (t, p) => (_db.opsQuery || _db.query)(t, p);

/** A fault is spiking when its last hour is at least this many times its usual hour... */
const SPIKE_FACTOR = 5;
/** ...and at least this many occurrences, so 0 -> 3 is not a spike. */
const SPIKE_MIN = 10;
/** A spike is not called again for this long. */
const SPIKE_HOLD_HOURS = 6;

/** Midnight in Lagos, which is when Today starts for the people reading it. */
const TODAY_SQL = "(date_trunc('day', now() AT TIME ZONE 'Africa/Lagos') AT TIME ZONE 'Africa/Lagos')";

/**
 * Mark the faults that have started happening far faster than they usually
 * do. Idempotent: a spike is held off for six hours by spiked_at.
 * @returns {Promise<Array<{id: string, message: string, level: string, tenant_slug: string|null, recent: number, usual: number}>>}
 */
async function markSpikes() {
  const { rows } = await write(
    // "Recent" is the hour bucket now running plus the one before: up to two
    // hours, so it is compared with TWO usual hours, or "5 times usual" would
    // really fire at 2.5 times.
    `WITH recent AS (
       SELECT h.error_id,
              sum(h.occurrences) FILTER (WHERE h.hour >= date_trunc('hour', now()) - interval '1 hour')::int AS recent,
              (sum(h.occurrences) FILTER (WHERE h.hour < date_trunc('hour', now()) - interval '1 hour')::numeric
                 / (7 * 24) * 2) AS usual
         FROM platform.error_hour h
        WHERE h.hour >= now() - interval '8 days'
        GROUP BY h.error_id)
     UPDATE platform.error_event e
        SET spiked_at = now()
       FROM recent r
      WHERE r.error_id = e.error_id
        AND e.resolved_at IS NULL
        AND e.level IN ('fatal', 'error')
        AND r.recent >= $1
        AND r.recent >= $2 * GREATEST(COALESCE(r.usual, 0), 2)
        AND (e.spiked_at IS NULL OR e.spiked_at < now() - make_interval(hours => $3::int))
     RETURNING e.error_id AS id, e.message, e.level,
               (SELECT slug FROM platform.tenant t WHERE t.tenant_id = e.tenant_id) AS tenant_slug,
               r.recent, round(COALESCE(r.usual, 0), 1)::float AS usual`,
    [SPIKE_MIN, SPIKE_FACTOR, SPIKE_HOLD_HOURS],
  );
  return rows;
}

/** The Status tiles: Open Faults, New Today, Came Back (and Spiking for the summary). */
async function summary() {
  const { rows } = await read(
    `SELECT count(*) FILTER (WHERE resolved_at IS NULL AND level IN ('fatal', 'error'))::int AS open,
            count(*) FILTER (WHERE first_seen >= ${TODAY_SQL})::int AS new_today,
            count(*) FILTER (WHERE resolved_at IS NULL AND returned_at IS NOT NULL)::int AS came_back,
            count(*) FILTER (WHERE resolved_at IS NULL AND spiked_at > now() - interval '24 hours')::int AS spiking,
            count(*) FILTER (WHERE resolved_at IS NULL AND level = 'fatal')::int AS fatal_open
       FROM platform.error_event`,
  );
  return rows[0] || { open: 0, new_today: 0, came_back: 0, spiking: 0, fatal_open: 0 };
}

/**
 * Serious (fatal) faults first seen in the last `minutes`, from the SERVER
 * only, one row per signature with every organisation it hit. Grouped before
 * the limit, so one fault across twenty organisations cannot hide another.
 * Browser faults are left out: POST /api/client-errors needs no sign-in, so
 * anyone could otherwise write the urgent alerts. They are in the summary.
 */
async function newFatal({ minutes = 15 } = {}) {
  const { rows } = await read(
    `SELECT e.signature,
            (array_agg(e.error_id ORDER BY e.first_seen))[1] AS id,
            (array_agg(e.message ORDER BY e.first_seen))[1] AS message,
            (array_agg(e.name ORDER BY e.first_seen))[1] AS name,
            (array_agg(e.route ORDER BY e.first_seen))[1] AS route,
            min(e.first_seen) AS first_seen,
            array_remove(array_agg(DISTINCT t.slug::text), NULL)::text[] AS tenants
       FROM platform.error_event e
       LEFT JOIN platform.tenant t ON t.tenant_id = e.tenant_id
      WHERE e.level = 'fatal' AND e.resolved_at IS NULL AND e.origin <> 'browser'
        AND e.first_seen > now() - make_interval(mins => $1::int)
      GROUP BY e.signature
      ORDER BY min(e.first_seen) DESC
      LIMIT 20`,
    [minutes],
  );
  return rows;
}

/** For the 8am summary: what happened to faults in the last day. */
async function lastDay() {
  const { rows } = await read(
    `SELECT e.error_id AS id, e.level, e.message, e.route, t.slug AS tenant_slug, e.first_seen, e.returned_at,
            e.spiked_at, e.regressions,
            COALESCE((SELECT sum(h.occurrences) FROM platform.error_hour h
                       WHERE h.error_id = e.error_id AND h.hour >= now() - interval '24 hours'), 0)::int AS last_day
       FROM platform.error_event e
       LEFT JOIN platform.tenant t ON t.tenant_id = e.tenant_id
      WHERE e.resolved_at IS NULL
        AND (e.first_seen > now() - interval '24 hours'
             OR e.returned_at > now() - interval '24 hours'
             OR e.spiked_at > now() - interval '24 hours')
      ORDER BY array_position(ARRAY['fatal','error','warning','notice','info']::text[], e.level), e.last_seen DESC
      LIMIT 50`,
  );
  return {
    new: rows.filter((r) => new Date(r.first_seen).getTime() > Date.now() - 86_400_000),
    came_back: rows.filter((r) => r.returned_at && new Date(r.returned_at).getTime() > Date.now() - 86_400_000),
    spiking: rows.filter((r) => r.spiked_at && new Date(r.spiked_at).getTime() > Date.now() - 86_400_000),
  };
}

/** error_hour keeps the same 30 days as error_event. */
async function purge({ days = 30 } = {}) {
  const { rowCount } = await write(
    "DELETE FROM platform.error_hour WHERE hour < now() - make_interval(days => $1::int)",
    [days],
  );
  return { deleted: rowCount || 0 };
}

module.exports = { markSpikes, summary, newFatal, lastDay, purge, TODAY_SQL, SPIKE_FACTOR, SPIKE_MIN };
