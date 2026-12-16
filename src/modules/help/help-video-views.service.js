"use strict";
/**
 * Who watched a training video, and for how long (owner request, 16 Dec 2026; tenant migration 15400).
 *
 *   the player   opens a view when the video page loads, then moves it forward every few seconds
 *                while the video plays in a visible tab: the seconds it PLAYED, the furthest point,
 *                and whether it ended. A paused or hidden video adds nothing.
 *   the library  each reader's own mark per video: Watched (opened) or Finished.
 *   MOD-81       the Viewers list on a video: each person who opened it, how many times, the seconds
 *                they played, how far they got, finished or not, when they last watched; and the
 *                active people who may watch it and never opened it.
 *
 * "May watch it" is asked the way the library asks it for the person themselves (help-access.js
 * mayWatch on their navigation access), resolved once per distinct set of roles rather than once per
 * person, so a company of three hundred people with six roles asks six times.
 */
const { AppError } = require("../../utils/errors");
const views = require("./help-video-views.repo");
const videos = require("./help-video.service");

/** A view for this reader on a video they may watch. */
async function open(client, readerAccess, slug, userId) {
  const m = await videos.watchable(readerAccess, slug);
  return { view_id: await views.open(client, { slug, userId, duration: m.duration }) };
}

/** Move this reader's own view forward. A view that is not theirs, or not this video's, is a 404. */
async function progress(client, slug, viewId, userId, body) {
  const row = await views.progress(client, { viewId, slug, userId, watched: body.watched, furthest: body.furthest, ended: body.ended });
  if (!row) throw new AppError("HELP_VIDEO_NOT_FOUND", "There is no such video.", 404);
  return row;
}

/** This reader's marks, for the library. */
const marksFor = (client, userId) => views.marksFor(client, userId);

/**
 * The Viewers list. `navAccess(person)` resolves a person's navigation access (permission.navAccess
 * on the same client); it is asked once per set of roles.
 */
async function viewers(client, slug, navAccess) {
  const m = await videos.publishedVideo(slug);
  const [seen, people] = await Promise.all([views.viewersOf(client, slug), views.activePeople(client)]);
  const watchedBy = new Set(seen.map((v) => v.user_id));

  const byRoles = new Map();
  const mayWatch = async (p) => {
    const key = p.is_ceo ? "ceo" : [...(p.role_ids || [])].sort().join(",");
    if (!byRoles.has(key)) byRoles.set(key, navAccess({ role_ids: p.role_ids || [], is_ceo: Boolean(p.is_ceo) }).then((a) => videos.mayWatch(m, a)));
    return byRoles.get(key);
  };
  const notWatched = [];
  for (const p of people) {
    if (watchedBy.has(p.user_id)) continue;
    if (await mayWatch(p)) notWatched.push({ user_id: p.user_id, name: p.name, avatar_ref: p.avatar_ref || null });
  }

  const duration = m.duration;
  return {
    slug: m.slug,
    title: m.title,
    duration,
    viewers: seen.map((v) => ({
      user_id: v.user_id,
      name: v.name,
      avatar_ref: v.avatar_ref || null,
      opens: v.opens,
      watched_seconds: v.watched_seconds,
      furthest_seconds: Math.min(v.furthest_seconds, duration),
      finished: Boolean(v.finished),
      first_opened_at: v.first_opened_at,
      last_seen_at: v.last_seen_at,
    })),
    not_watched: notWatched,
  };
}

module.exports = { open, progress, marksFor, viewers };
