/**
 * The backup ladder (OPS_PLATFORM_PLAN decision 4), as pure functions.
 *
 *   every 6-hour set   kept 7 days
 *   one set a day      kept 90 days
 *   one set a month    kept forever
 *
 * WHY THIS FILE HAS NO REQUIRES
 *
 *   The same rules run in four places: the main server's local copy, the cloud
 *   copy (R2), the ops server and Google Drive. The ops server runs
 *   `ops-server/backup-agent/agent.js`, which copies THIS file beside itself rather
 *   than re-stating the rules. Two copies of "how long do we keep a backup" is
 *   how one place quietly keeps less than the owner was promised. So nothing
 *   here may reach for the database, the config or the logger.
 *
 * TIERS ARE DECIDED ONCE, WHEN A SET IS MADE
 *
 *   A set is born `monthly` if no good set exists yet in its Lagos month,
 *   `daily` if none exists yet in its Lagos day, and `6h` otherwise. The tier
 *   rides in the set's manifest and in its cloud key (`sets/<tier>/<id>/`), so
 *   every place applies the same answer and the R2 bucket locks can be set per
 *   prefix. Deciding "first of the day" at prune time instead would let two
 *   places disagree whenever one of them missed a set.
 *
 *   The 02:00 run is normally the daily one. When it fails, the 08:00 run finds
 *   no good set that day and becomes the daily one instead, so a failed night
 *   never leaves a hole in the 90-day ladder.
 *
 * LAGOS TIME
 *
 *   Africa/Lagos is UTC+1 all year (no daylight saving), so the day and month
 *   boundaries are computed by adding one hour to UTC. Doing it this way keeps
 *   the file free of Intl, which the ops server's minimal runtime may not carry
 *   with full time-zone data.
 */
"use strict";

const LAGOS_OFFSET_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const TIERS = ["6h", "daily", "monthly"];

/** How long each tier is kept, in days. `null` is forever. */
const KEEP_DAYS = { "6h": 7, daily: 90, monthly: null };

/** How long the MAIN server keeps a set: the last 2 nights only (decision 5). */
const MAIN_KEEP_HOURS = 48;

/** A set id is its UTC start, to the minute: `20261203T0100Z`. Sortable as text. */
function setIdFor(at) {
  const d = at instanceof Date ? at : new Date(at);
  const iso = d.toISOString(); // 2026-12-03T01:00:00.000Z
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}Z`;
}

const SET_ID_RE = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})Z$/;

function isSetId(id) {
  return SET_ID_RE.test(String(id || ""));
}

/** The instant a set id names, or null when it is not a set id. */
function setIdToDate(id) {
  const m = SET_ID_RE.exec(String(id || ""));
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
}

/** `YYYY-MM-DD` of the Lagos calendar day the instant falls on. */
function lagosDay(at) {
  const d = new Date(new Date(at).getTime() + LAGOS_OFFSET_MS);
  return d.toISOString().slice(0, 10);
}

/** `YYYY-MM` of the Lagos calendar month the instant falls on. */
function lagosMonth(at) {
  return lagosDay(at).slice(0, 7);
}

/**
 * The tier of a new set, given when the earlier GOOD sets were made.
 *
 * `priorOk` is a list of instants (Dates, ISO strings or set ids). Only good
 * sets count: a failed 02:00 set must not take the day's slot.
 */
function tierFor(at, priorOk = []) {
  const when = new Date(at);
  const days = new Set();
  const months = new Set();
  for (const p of priorOk) {
    const d = isSetId(p) ? setIdToDate(p) : new Date(p);
    if (!d || Number.isNaN(d.getTime()) || d.getTime() >= when.getTime()) continue;
    days.add(lagosDay(d));
    months.add(lagosMonth(d));
  }
  if (!months.has(lagosMonth(when))) return "monthly";
  if (!days.has(lagosDay(when))) return "daily";
  return "6h";
}

/**
 * Split a list of sets into what to keep and what to remove.
 *
 * Each item is `{ id, tier }` (a set id, so the age comes from the id and not
 * from a file time a copy may have changed). An item with no known tier is
 * kept: removing something because we could not read its label is the one
 * mistake a retention rule must never make.
 *
 * `keepHours` overrides the ladder with a flat window, which is how the main
 * server keeps its last 2 nights.
 */
function applyLadder(items, { now = new Date(), keepHours = null } = {}) {
  const keep = [];
  const remove = [];
  const nowMs = new Date(now).getTime();

  for (const item of items) {
    const at = setIdToDate(item.id);
    if (!at) {
      keep.push(item);
      continue;
    }
    const ageMs = nowMs - at.getTime();

    if (keepHours !== null && keepHours !== undefined) {
      (ageMs <= keepHours * 3600 * 1000 ? keep : remove).push(item);
      continue;
    }

    if (!TIERS.includes(item.tier)) {
      keep.push(item);
      continue;
    }
    const days = KEEP_DAYS[item.tier];
    if (days === null || ageMs <= days * DAY_MS) keep.push(item);
    else remove.push(item);
  }
  return { keep, remove };
}

/** Where a set lives in a cloud bucket or on Drive: `sets/<tier>/<id>/`. */
function cloudSetPrefix(id, tier) {
  return `sets/${tier}/${id}/`;
}

module.exports = {
  TIERS,
  KEEP_DAYS,
  MAIN_KEEP_HOURS,
  setIdFor,
  isSetId,
  setIdToDate,
  lagosDay,
  lagosMonth,
  tierFor,
  applyLadder,
  cloudSetPrefix,
};
