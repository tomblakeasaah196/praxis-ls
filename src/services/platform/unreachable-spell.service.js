/**
 * "The app could not reach the server": whose side was it?
 *
 * A browser that lost the server for 30 seconds or more says so when it is
 * back (client/src/lib/connection.ts). With a gateway status in hand the
 * answer is ours. With NO answer at all it is a guess: our server down, or a
 * phone on a weak mobile network with the device still calling itself online.
 * The guess was always filed as a fault, and fault 14fbebaa (68 times, came
 * back three times by 22/12/2026) was largely the second kind: the last one, a
 * phone, says it lost us for four minutes while the uptime record shows us up.
 *
 * So ask our own record before accusing the server. `platform.perf_sample`
 * holds, for every minute, what nginx answered and whether the app was up. If
 * others were being answered right through the spell, the server was not out of
 * reach: that person's connection was. By the owner's rule (08/12/2026, "their
 * wifi, not our server") that is not a fault, and it goes to the app log.
 *
 * WHAT STILL MAKES A FAULT, because the doubt goes to the person:
 *   · any minute of the spell with no sample, no answers, the app down, or
 *     gateway errors outside planned work;
 *   · the database not answering, so nothing can be shown either way;
 *   · several people on different networks in the same quarter hour. Each phone
 *     alone looks like a weak signal; together they are a route to us that is
 *     broken in front of nginx, which nginx cannot see.
 */

"use strict";

const { EDGE_MIN } = require("./edge-watch.service");

/** A spell older than this is not worth reading minute by minute, nor believable. */
const MAX_SPELL_MS = 6 * 60 * 60_000;
/** Different networks inside CROWD_WINDOW_MS that make it more than one person's signal. */
const CROWD_MIN = 3;
const CROWD_WINDOW_MS = 15 * 60_000;
const MINUTE = 60_000;

/** One minute's sample shows the server answering. */
function answering(row) {
  if (!row || row.api_up === false || !row.edge) return false;
  const e = row.edge;
  const gateway = (Number(e.s502) || 0) + (Number(e.s503) || 0) + (Number(e.s504) || 0);
  if (gateway >= EDGE_MIN && !row.planned) return false;
  return (Number(e.total) || 0) - (Number(e.s5xx) || 0) > 0;
}

/**
 * Does the record show the server answering from `from` to `to`? Pure.
 *
 * The sample stamped 10:41 was taken as 10:41 began and counts what nginx
 * answered since the one before. The minute still running has none yet; if this
 * very process has been up since before the spell, that is the evidence for it.
 * A process that started DURING the spell (a deploy) proves nothing of the
 * kind, so then every whole minute needs its sample.
 *
 * @param {{ from: number, to: number, rows: object[], upSince: number }} a  epoch ms
 */
function serverWasAnswering({ from, to, rows, upSince }) {
  if (!rows.length || !rows.every(answering)) return false;
  if (upSince <= from) return true;
  const have = new Set(rows.map((r) => Math.floor(new Date(r.minute).getTime() / MINUTE)));
  for (let m = Math.floor(from / MINUTE) + 1; m <= Math.floor(to / MINUTE); m += 1) if (!have.has(m)) return false;
  return true;
}

let recent = [];
/** How many different networks said this in the last quarter hour, this one included. */
function crowd(ip, now) {
  recent = recent.filter((r) => now - r.at < CROWD_WINDOW_MS && r.ip !== ip).slice(-50);
  recent.push({ at: now, ip });
  return recent.length;
}

/** When the spell began, from what the browser says; null when it does not say. */
function startOf(detail, now) {
  // `started_ms_ago` since 22/12/2026; a tab opened before that sends the time
  // from the first failure to the recovery as `duration_ms`.
  const ago = Number(detail && (detail.started_ms_ago ?? detail.duration_ms));
  return Number.isFinite(ago) && ago > 0 && ago <= MAX_SPELL_MS ? now - ago : null;
}

/**
 * True when our own record shows this spell was the person's connection.
 * Never throws, and false (file the fault) whenever it cannot be shown.
 *
 * @param {{ detail?: object, ip?: string }} report
 */
async function wasTheirConnection({ detail, ip }, { now = Date.now(), upSince = now - process.uptime() * 1000, query = null } = {}) {
  try {
    if (!detail || detail.last_status) return false;
    const from = startOf(detail, now);
    if (from === null) return false;
    if (crowd(ip || "unknown", now) >= CROWD_MIN) return false;
    const db = query ? null : require("./db");
    const { rows } = await (query || db.opsQuery || db.query)(
      `SELECT minute, api_up, planned, edge FROM platform.perf_sample
        WHERE minute >= date_trunc('minute', $1::timestamptz) AND minute <= $2::timestamptz
        ORDER BY minute`,
      [new Date(from).toISOString(), new Date(now).toISOString()],
    );
    return serverWasAnswering({ from, to: now, rows, upSince });
  } catch {
    // @silent:teardown — nothing can be shown, so the caller files the fault.
    return false;
  }
}

module.exports = { wasTheirConnection, serverWasAnswering, CROWD_MIN, _reset: () => { recent = []; } };
