"use strict";
/**
 * When a "minutes before" reminder rings. The one place that works it out.
 *
 * ── WHY IT EXISTS ───────────────────────────────────────────────────────────
 *
 * The sweep rings a row whose `remind_at` has come. A reminder set as "1 hour
 * before" was saved with its minutes and no `remind_at`, so on 22/12/2026 not
 * one of them had ever rung on a one-off task or event. Every write path now
 * goes through `tasks.repo.armReminders`, which asks this file.
 *
 * ── WHAT THE MINUTES COUNT BACK FROM ────────────────────────────────────────
 *
 * A task counts back from its due moment, which already has a time: a date
 * typed without one is stored as 17:00 by the task writer. An event counts
 * back from its start. An all-day event starts at midnight, and "At the Time"
 * must not ring a phone at midnight, so it counts back from 08:00 on the
 * company's clock.
 *
 * Pure: the caller supplies the moment, the clock and the zone.
 */

const { zonedWallClockToUtc } = require("./workspace.time");
const { zonedParts } = require("./recurrence");

/** Where an all-day event's reminders count back from, on the company's clock. */
const ALL_DAY_HOUR = 8;

/** How long after its task or event a reminder may still arrive. The sweep runs
 *  every minute; this only matters after it has been stopped for a while. */
const LATEST_MS = 60 * 60 * 1000;

function countsBackFrom(at, allDay, timeZone) {
  if (!at) return null;
  if (!allDay) return new Date(at).getTime();
  const { year, month, day } = zonedParts(at, timeZone);
  return new Date(zonedWallClockToUtc({ year, month, day, hour: ALL_DAY_HOUR }, timeZone)).getTime();
}

/**
 * The instant a reminder rings, or null when it must stay silent.
 *
 * Silent when there is no date, and when its moment has already gone: "1 day
 * before" on a meeting this afternoon would otherwise ring the second it is
 * saved. `late` is for an occurrence the repeat has just created. A daily
 * task's "1 day before" falls at the very moment the next day's task appears,
 * so there it still rings as long as the occurrence itself is ahead.
 */
function ringAt({ at, allDay = false, minutes, timeZone, now = new Date(), late = false }) {
  const from = countsBackFrom(at, allDay, timeZone);
  if (from === null || Number.isNaN(from)) return null;
  const ring = from - Number(minutes) * 60000;
  return (late ? from : ring) > now.getTime() ? new Date(ring).toISOString() : null;
}

/** Is a "minutes before" reminder too late to be worth sending? `end` is the
 *  task's due moment or the event's end. One set at a chosen time never is. */
function isOver({ minutes, end, now }) {
  if (minutes === null || minutes === undefined || !end) return false;
  return new Date(end).getTime() + LATEST_MS < now.getTime();
}

module.exports = { ringAt, isOver, ALL_DAY_HOUR };
