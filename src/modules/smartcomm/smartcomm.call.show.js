/**
 * Smart Comms calls: sharing a screen in a call of two
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, chapter G5).
 *
 * THE CALL STAYS WHAT IT IS. The two voices go on over their own connection, and
 * only the picture goes through the call server: in a room under the call's own
 * id, which is there while a screen is shared and not before or after. So hold,
 * recording, a page that is refreshed and the way a call ends are not touched,
 * and a call server that fails takes a picture away and never a call.
 *
 * `presenter_id` on the call says who shows, as in a group; `people_rev` goes up
 * with every change of it, so a page that hears an older one ignores it.
 *
 * NOBODY MAY BE LEFT READING "already sharing" BY A PICTURE THAT IS NOT THERE.
 * There is no look every thirty seconds here, as in a group, and none is needed:
 * when the page of whoever shows is gone, the other one hears nobody and ends the
 * call after thirty seconds; and whoever comes back on a new page shows nothing
 * any more (`cameBack`).
 */
"use strict";

const repo = require("./smartcomm.call.repo");
const holds = require("./smartcomm.call.hold");
const room = require("./smartcomm.room.service");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const { APP_LEVELS, isDirectOf, isLive } = require("./smartcomm.call.vocab");
const { config } = require("../../config/env");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");

/** Two people, and each of them once more while a page takes over from another. */
const PLACES = 4;

const calls = () => require("./smartcomm.call.service");

const refuse = {
  notFound: () => new AppError("NOT_FOUND", "Call not found", 404),
  over: () => new AppError("CALL_MOVED_ON", "This call has already ended", 409),
  onHold: () => new AppError("CALL_ON_HOLD", "This call is on hold.", 409),
  notYours: () => new AppError("NOT_YOUR_SCREEN", "Only your own screen.", 403),
  locked: () => new AppError("NOT_ON_THIS_CALL", "Unlock Praxis first.", 409),
  nobody: () => new AppError("NOBODY_SHOWS", "Nobody is sharing a screen.", 409),
  someoneElse: (name, userId) => new AppError("SOMEONE_IS_SHOWING", `${name} is already sharing a screen.`, 409, { user_id: userId }),
  old: (name) => new AppError(
    "OTHER_APP_OLD", `${name} has an old version open and cannot see your screen. After the call, ask them to press Reload.`, 409,
  ),
  full: () => new AppError("GROUP_CALLS_FULL", "Too many calls and screens are open right now. Try again in a few minutes.", 409),
  away: () => new AppError("GROUP_CALLS_UNAVAILABLE", "Your screen could not be shared. The call goes on.", 424),
};

/**
 * THE CALL SERVER IS AWAY, PRAXIS IS NOT. A 503 means to every page that Praxis
 * itself cannot be reached: the page that tries again to pick the picture up read
 * "Connection restored." after each try, and loaded everything anew. 424 (failed
 * dependency) says what happened, as for the exchange rates (currency.sync.js).
 */
const plainly = (fn) => async (...given) => {
  try {
    return await fn(...given);
  } catch (err) {
    throw err.code === "GROUP_CALLS_UNAVAILABLE" ? refuse.away() : err;
  }
};

/** What both pages know of it, with the call and in the event. */
const stateOf = (call) => ({ presenter_id: call.presenter_id || null, people_rev: Number(call.people_rev || 0) });

function tell(call, { tenantMeta }) {
  const slug = (tenantMeta && tenantMeta.slug) || requestContext.getTenant();
  if (!slug) return;
  for (const userId of [call.caller_id, call.callee_id]) {
    realtime.publishToCommsUser(slug, userId, "call:screen", { call_id: call.call_id, ...stateOf(call) });
  }
}

/** POST /calls/:id/show, for a call of two. `userId`: a group's host names somebody. */
async function show(client, call, { actor, on, userId = null, locked = false, ...where }) {
  if (!isDirectOf(call, actor.user_id)) throw refuse.notFound();
  if (userId && userId !== actor.user_id) throw refuse.notYours();
  if (!on) return end(client, call, actor.user_id, where);
  if (locked) throw refuse.locked();
  return begin(client, call, actor.user_id, where);
}

async function begin(client, call, me, where) {
  assertCanShow(call);
  await assertOtherCanSee(client, call, me);
  await assertPlace(call);
  await makeRoom(call);
  const now = await repo.setPresenter(client, { callId: call.call_id, userId: me });
  if (!now) throw await whyNot(client, call, me);
  tell(now, where);
  logger.info({ callId: call.call_id }, "call: a screen is shared");
  return wayIn(now, me);
}

function assertCanShow(call) {
  if (call.status !== "IN_CALL") throw refuse.over();
  if (holds.heldSince(call)) throw refuse.onHold();
}

/** It was free a moment ago: the call as it is now says why it is not. */
async function whyNot(client, { call_id: callId }, me) {
  const now = await repo.findCall(client, callId);
  if (!now) return refuse.notFound();
  try {
    assertCanShow(now);
  } catch (err) {
    return err;
  }
  return refuse.someoneElse(await nameOf(client, holds.otherOf(now, me)), now.presenter_id);
}
const nameOf = async (client, userId) => (await calls().fullName(client, userId)) || "The other person";

/** Their page would draw nothing, and nobody would know. */
async function assertOtherCanSee(client, call, me) {
  const other = holds.otherOf(call, me);
  if (Number(call[`${holds.sideOf(call, other)}_app`] || 0) >= APP_LEVELS.screenOfTwo) return;
  throw refuse.old(await nameOf(client, other));
}

/** The call server carries so many rooms and no more, whatever is in them. */
async function assertPlace({ call_id: callId }) {
  if (!(await room.healthy())) throw room.unavailable();
  const open = (await room.rooms()).filter((r) => r.callId !== callId);
  if (open.length >= config.GROUP_CALL_MAX_LIVE) throw refuse.full();
}
const makeRoom = ({ call_id: callId }) => room.makeRoom({ callId, maxPeople: PLACES });

const rightsOf = (call, userId) => room.rightsOf({ mics_locked: true, presenter_id: call.presenter_id }, { user_id: userId });

/**
 * The way in for one of the two: a pass that sends a picture for whoever shows,
 * and nothing for the other. NEVER A MICROPHONE: their voices have their own way.
 * The relay is on a name of its own, so it takes no place from the call's.
 */
async function wayIn(call, me) {
  const [pass, relay] = await Promise.all([
    room.passFor({ callId: call.call_id, userId: me, rights: rightsOf(call, me) }),
    call.turn_token
      ? calls().iceForToken({ token: `${call.turn_token}-s${holds.sideOf(call, me) === "caller" ? 1 : 2}`, ttlSeconds: calls().credentialTtl(call) })
      : null,
  ]);
  // Null: the address the page itself is on (the controller writes it out).
  return { call_id: call.call_id, ...stateOf(call), url: room.publicUrl(), pass, relay };
}

/**
 * POST /calls/:id/screen: the way in while a screen is shared, for whoever looks,
 * and for both after a cut. A locked page is shown nothing; whoever shows a window
 * goes on over a locked Praxis.
 */
async function enter(client, { id, actor, locked = false }) {
  const call = await repo.findCall(client, id);
  if (!isDirectOf(call, actor.user_id)) throw refuse.notFound();
  if (call.status !== "IN_CALL") throw refuse.over();
  if (!call.presenter_id) throw refuse.nobody();
  if (locked && call.presenter_id !== actor.user_id) throw refuse.locked();
  // It may have been closed behind the picture before this one, a moment too late.
  await makeRoom(call);
  return wayIn(call, actor.user_id);
}

/** Stopped, by whoever showed it. Late or twice, it changes nothing. */
async function end(client, call, me, where) {
  const now = await repo.clearPresenter(client, { callId: call.call_id, userId: me });
  if (!now) return { call_id: call.call_id, ...stateOf((await repo.findCall(client, call.call_id)) || call) };
  tell(now, where);
  await closeUnlessShown(client, now.call_id, me);
  return { call_id: now.call_id, ...stateOf(now) };
}

/**
 * This person is on a new page: whatever the one before it showed is gone with
 * it. `screen_lost` is for them, who did not stop it.
 */
async function cameBack(client, call, me, where) {
  if (call.presenter_id !== me) return stateOf(call);
  const { call_id: _id, ...state } = await end(client, call, me, where);
  return { ...state, screen_lost: true };
}

/** The other one may have begun meanwhile, in the same room: then whoever stopped
 *  may stay in it to look, and sends nothing any more. */
async function closeUnlessShown(client, callId, me) {
  const now = await repo.findCall(client, callId);
  if (!isLive(now) || !now.presenter_id) void closeRoom(callId);
  else if (now.presenter_id !== me) void onlyLooks(now, me);
}

/** Nobody waits for it, and it never rejects. */
async function onlyLooks(call, userId) {
  try {
    await room.setRights({ callId: call.call_id, userId, rights: rightsOf(call, userId) });
  } catch (err) {
    logger.warn({ callId: call.call_id, code: err.code }, "call: the right to share was not taken back in the room, their page has stopped");
  }
}

/**
 * Nobody waits for it, and it never rejects: both pages leave by themselves, and
 * the call server closes a room that is empty.
 */
async function closeRoom(callId) {
  try {
    await room.closeRoom(callId);
  } catch (err) {
    logger.warn({ callId, code: err.code }, "call: the room of a shared screen was not closed now, it closes when it is empty");
  }
}

/** The call is over, or has become a group: so is what was shown in it. */
function over(before) {
  if (before.presenter_id) void closeRoom(before.call_id);
}

module.exports = { show: plainly(show), enter: plainly(enter), cameBack, over, stateOf };
