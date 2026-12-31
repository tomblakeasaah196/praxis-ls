/**
 * Smart Comms group calls: sharing a screen
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.3, chapter G5).
 *
 * One person at a time shows a page or a window. `presenter_id` on the call says
 * who, and the call server lets nobody else send a picture: `rightsOf` gives that
 * one person the right, and taking it back removes the picture at once.
 *
 * THE PAGE HAS ITS PICTURE BEFORE IT ASKS. The browser's own chooser comes first,
 * so nobody is told "already showing" by somebody who is still choosing; and the
 * answer comes once the call server has given the right, so the page sends its
 * picture at the first try.
 *
 * NOBODY MAY BE LEFT READING "already showing" BY A PICTURE THAT IS NOT THERE.
 * Whoever leaves, is taken out or comes back on a page that was refreshed shows
 * nothing any more (turn.gone, service.comeIn). A page that died between the two
 * is found by the clock's look (`withoutPicture`).
 *
 * Nothing of a picture is ever kept, and nobody's right to open the page that is
 * shown is looked at: what is shown is up to the person showing it (owner, answer 5).
 */
"use strict";

const callRepo = require("./smartcomm.call.repo");
const reads = require("./smartcomm.group-call.reads");
const rules = require("./smartcomm.group-call.rules");
const tell = require("./smartcomm.group-call.tell");
const room = require("./smartcomm.room.service");
const { turn, applyRights } = require("./smartcomm.group-call.turn");
const { isGroup, isLive } = require("./smartcomm.call.vocab");
const viewers = require("../../shared/db/viewer");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");

const refuse = {
  over: () => new AppError("CALL_MOVED_ON", "This call has already ended", 409),
  notOnIt: () => new AppError("NOT_ON_THIS_CALL", "Join this call first.", 409),
  notHost: () => new AppError("NOT_HOST", "Only the host can do this.", 403),
  someoneElse: (p) => new AppError(
    "SOMEONE_IS_SHOWING", `${(p && p.name) || "Someone"} is already sharing a screen.`, 409, { user_id: p ? p.user_id : null },
  ),
  notShown: () => new AppError("SCREEN_NOT_SHOWN", "Your screen could not be shared. Try again.", 424),
};

/** POST /calls/:id/show. `stay` is the page that says it, as with leaving. */
async function show(client, { id, actor, on, userId = null, stay = null, locked = false, tenantMeta = null, env = "live" }) {
  const where = { tenantMeta, env };
  const two = await callRepo.findCall(client, id);
  if (two && !isGroup(two)) return require("./smartcomm.call.show").show(client, two, { actor, on, userId, locked, ...where });
  const open = await reads.openTo(client, { id, actor });
  if (!isLive(open.call)) throw refuse.over();
  // A locked page can end its picture, and begin none: it shows nobody anything.
  if (on && locked) throw refuse.notOnIt();
  if (on) await begin(client, { id, actor, stay, where });
  else await end(client, { id, actor, whose: userId || actor.user_id, stay, locked, where });
  const now = await tell.readState(client, id);
  if (!now) throw refuse.over();
  return locked ? rules.nameless(now.state) : now.state;
}

/** The place is theirs while they are on it with this very page. */
const isHere = (p, stay) => !!p && p.state === "JOINED" && (stay === null || p.stay === stay);

async function begin(client, { id, actor, stay, where }) {
  const me = actor.user_id;
  const t = await turn(client, { callId: id, actor, ...where }, async (now) => {
    if (!isHere(now.person(me), stay)) throw refuse.notOnIt();
    const { presenter_id: shows } = now.call;
    if (shows && shows !== me) throw refuse.someoneElse(now.person(shows));
    if (!shows) now.change({ presenter_id: me });
  });
  if (!t || t.over) throw refuse.over();
  await forgetMissing(id, me, where);
  if (await mayShow(client, { id, me })) return;
  // The call server did not give the right: nobody shows, rather than a call that
  // says somebody does.
  await turn(client, { callId: id, actor, ...where }, async (now) => {
    if (now.call.presenter_id === me) now.change({ presenter_id: null });
  });
  throw refuse.notShown();
}

/** The right, given now. Read again just before: the microphones may have been
 *  locked, or the host may have said no, since the turn. */
async function mayShow(client, { id, me }) {
  const now = await viewers.asSystem(client, () => callRepo.findCall(client, id));
  if (now.presenter_id !== me) return true;
  try {
    return await room.setRights({ callId: id, userId: me, rights: room.rightsOf(now, { user_id: me }) });
  } catch (err) {
    logger.warn({ err, callId: id }, "group call: the right to show a screen was not given");
    return false;
  }
}

/**
 * Their own picture, or the one the host names. It says whose it means: a Stop
 * that arrives late must never end what the next person has just begun to show.
 */
async function end(client, { id, actor, whose, stay, locked, where }) {
  const me = actor.user_id;
  // The key a locked page holds is that of its own place: it leads nobody.
  if (locked && whose !== me) throw refuse.notOnIt();
  await turn(client, { callId: id, actor, ...where }, async (now) => {
    if (whose !== me && now.call.host_id !== me) throw refuse.notHost();
    if (now.call.presenter_id !== whose) return;
    if (whose === me && !isHere(now.person(me), stay)) return;
    now.change({ presenter_id: null });
    now.later(() => applyRights(client, id, [whose]));
    if (whose !== me) now.notice("show_stopped", { by: me, who: whose });
  });
}

/* ── A picture that is not there ────────────────────────────────────────── */

/** Two looks of the clock in a row, less a little. */
const MISSING_MS = 25_000;
const missingKey = (callId, slug, userId) => `praxis:comms:group-no-picture:${slug}:${callId}:${userId}`;

/** A picture that begins has its two looks for itself, whatever was noted of the
 *  one before. */
async function forgetMissing(callId, userId, where) {
  try {
    await require("../../config/redis").getClient().del(missingKey(callId, tell.slugOf(where), userId));
  } catch (err) {
    logger.warn({ err, callId }, "group call: what was noted of an earlier picture stays for its 90 s");
  }
}

/**
 * From the clock's look, with who is in the room: somebody who is said to show,
 * and has sent no picture at two looks in a row, shows nothing.
 */
async function withoutPicture(client, { callId, there, redis, ...where }) {
  const call = await viewers.asSystem(client, () => callRepo.findCall(client, callId));
  const shows = isLive(call) && call.presenter_id;
  if (!shows) return;
  const one = there.find((x) => x.userId === shows);
  const sends = !!one && one.tracks.some((x) => x.source === room.TrackSource.SCREEN_SHARE);
  const key = missingKey(callId, tell.slugOf(where), shows);
  try {
    if (!sends) await redis.set(key, String(Date.now()), "EX", 90, "NX");
    const since = sends ? null : Number(await redis.get(key));
    if (since && Date.now() - since < MISSING_MS) return;
    await redis.del(key);
    if (!since) return;
  } catch (err) {
    logger.warn({ err, callId }, "group call: a missing picture cannot be noted, so nothing changes");
    return;
  }
  await turn(client, { callId, ...where }, async (now) => {
    if (now.call.presenter_id !== shows) return;
    now.change({ presenter_id: null });
    now.later(() => applyRights(client, callId, [shows]));
  });
}

module.exports = { show, withoutPicture, MISSING_MS };
