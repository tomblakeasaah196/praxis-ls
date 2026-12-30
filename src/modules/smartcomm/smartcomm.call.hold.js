/**
 * A call on hold, a second caller who waits, and going from one call to the
 * other (owner, 29/12/2026).
 *
 * The server owns it. The row says who is away and since when, both people are
 * told, and a hold ends the call by itself after five minutes. The 30-minute
 * limit goes on counting meanwhile. What a device does with it (stop sending,
 * stop recording, play the chords) is the device's.
 *
 * Somebody is away for one of two reasons, and the row does not tell them
 * apart: their phone took the microphone (another call came in, the app went out
 * of view), or they are talking on another call here. Either way the other
 * person reads that they are busy.
 *
 * One person has at most one live call, one on hold and one caller waiting. The
 * unique indexes of 16510 hold that per side of a call; a person can be the
 * caller of one and the one called on the other, so everything here first takes
 * both people's lock and looks at both sides.
 */
"use strict";

const repo = require("./smartcomm.call.repo");
const clock = require("./smartcomm.call.clock");
const presence = require("./smartcomm.presence");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const viewers = require("../../shared/db/viewer");
const { atomically } = require("../../shared/db/tx");
const { isDirectOf } = require("./smartcomm.call.vocab");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");

/** A hold ends the call after this long. */
const HOLD_MAX_S = 300;
/** A page that left the screen has this long to say that its microphone still
 *  works. A phone may have frozen it, and then nobody else can say it is away. */
const VIEW_CONFIRM_MS = 4_000;

const redis = () => require("../../config/redis").getClient();
const sideOf = (call, userId) => (call.caller_id === userId ? "caller" : "callee");
const otherOf = (call, userId) => (call.caller_id === userId ? call.callee_id : call.caller_id);
const awaySince = (call, side) => call[`${side}_away_since`] || null;

/** Since when the call has been on hold, or null. */
function heldSince(call) {
  const times = ["caller", "callee"].map((side) => awaySince(call, side)).filter(Boolean)
    .map((at) => new Date(at).getTime());
  return times.length ? Math.min(...times) : null;
}

/** Both people read the same thing about a hold: who is away, since when. `at`
 *  is this server's time now: a device puts two of these in order by it, and
 *  counts how long a hold has lasted without trusting its own clock. */
function holdState(call) {
  return {
    call_id: call.call_id,
    caller_away_since: awaySince(call, "caller"),
    callee_away_since: awaySince(call, "callee"),
    at: Date.now(),
  };
}

const tenantOf = (tenantMeta) => (tenantMeta && tenantMeta.slug) || requestContext.getTenant();

function tell(call, event, payload, tenantMeta, to = [call.caller_id, call.callee_id]) {
  const slug = tenantOf(tenantMeta);
  if (!slug) return;
  for (const userId of to) realtime.publishToCommsUser(slug, userId, event, payload);
}

const tellHold = (call, tenantMeta) => tell(call, "call:hold", holdState(call), tenantMeta);

const notFound = () => new AppError("NOT_FOUND", "Call not found", 404);
const movedOn = () => new AppError("CALL_MOVED_ON", "This call has already ended", 409);
const cannotHold = () => new AppError("CALL_CANNOT_HOLD", "This call cannot go on hold", 409, {
  user_message: "This call cannot go on hold: one of you already has a call on hold.",
});

async function mine(client, id, actor) {
  const call = await repo.findCall(client, id);
  if (!isDirectOf(call, actor.user_id)) throw notFound();
  return call;
}

/** A unique index said no: somebody already has a call where this one was going. */
async function orCannotHold(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err && err.code === "23505") throw cannotHold();
    throw err;
  }
}

/**
 * Put `userId` away from a call, inside a transaction. The other person's calls
 * may be hidden from the one asking (the company wall), so that look is the
 * system's; it answers yes or no.
 */
async function putAway(client, call, userId) {
  if (awaySince(call, sideOf(call, userId))) return call;
  const people = [call.caller_id, call.callee_id];
  if (!heldSince(call)
      && await viewers.asSystem(client, (c) => repo.anyHeldCall(c, { userIds: people, exceptId: call.call_id }))) {
    throw cannotHold();
  }
  const row = await repo.setAway(client, { callId: call.call_id, side: sideOf(call, userId) });
  if (!row) throw movedOn();
  return row;
}

/** What starts with a hold: its end, the news, and no judging by sound. */
async function holdStarted(call, { tenantMeta, env }) {
  tellHold(call, tenantMeta);
  await clock.scheduleHoldEnd({ callId: call.call_id, tenantMeta, env, atMs: heldSince(call) + HOLD_MAX_S * 1000 });
  logger.info({ callId: call.call_id }, "call: on hold");
}

/** Sound is expected again from now on: a beat stands for the one the hold had
 *  no use for, so the call is not judged by a silence that was agreed. */
async function holdOver(call, userId, { tenantMeta, env }) {
  tellHold(call, tenantMeta);
  if (heldSince(call)) return;
  const slug = tenantOf(tenantMeta);
  try {
    if (slug) await presence.markMediaAlive(redis(), { slug, env, userId, callId: call.call_id });
  } catch (err) {
    logger.debug({ err, callId: call.call_id }, "call: no beat after a hold; nothing is ended while Redis is away");
  }
  await clock.scheduleLiveness({
    callId: call.call_id, tenantMeta, env, atMs: Date.now() + presence.PRESENCE.mediaBeatS * 1000 + clock.GRACE_MS,
  });
  logger.info({ callId: call.call_id }, "call: off hold");
}

/**
 * This person is away: their device lost its microphone. `of: "them"` is the
 * other person's device saying it for them, and only counts for somebody whose
 * page is known to have left the screen: a phone freezes such a page before it
 * can say anything itself.
 */
async function hold(client, { id, actor, of = "me", tenantMeta = null, env = "live" }) {
  const call = await mine(client, id, actor);
  if (call.status !== "IN_CALL") throw movedOn();
  const who = of === "them" ? otherOf(call, actor.user_id) : actor.user_id;
  if (of === "them" && !(await outOfView(call, who, { tenantMeta, env }))) return holdState(call);
  if (awaySince(call, sideOf(call, who))) return holdState(call);
  const held = await orCannotHold(() => atomically(client, async () => {
    await repo.lockPeople(client, [call.caller_id, call.callee_id]);
    return putAway(client, call, who);
  }));
  await holdStarted(held, { tenantMeta, env });
  return holdState(held);
}

/** This person is back. The call stays on hold while the other one is away. */
async function resume(client, { id, actor, tenantMeta = null, env = "live" }) {
  const call = await mine(client, id, actor);
  if (call.status !== "IN_CALL") throw movedOn();
  const side = sideOf(call, actor.user_id);
  if (!awaySince(call, side)) return holdState(call);
  const back = await atomically(client, async () => {
    await repo.lockPeople(client, [call.caller_id, call.callee_id]);
    const other = await repo.callTheyAreOn(client, { userId: actor.user_id, exceptId: id });
    if (other) throw new AppError("ON_ANOTHER_CALL", "You are on another call", 409);
    return repo.clearAway(client, { callId: id, side });
  });
  if (!back) throw movedOn();
  await holdOver(back, actor.user_id, { tenantMeta, env });
  return holdState(back);
}

/** Go to the call that is on hold, and put the one I am on there instead. */
async function switchTo(client, { id, actor, tenantMeta = null, env = "live" }) {
  const target = await mine(client, id, actor);
  if (target.status !== "IN_CALL") throw movedOn();
  const me = actor.user_id;
  const current = await repo.callTheyAreOn(client, { userId: me, exceptId: id });
  if (!current) return resume(client, { id, actor, tenantMeta, env });
  const { left, joined } = await orCannotHold(() => atomically(client, async () => {
    await repo.lockPeople(client, [target.caller_id, target.callee_id, current.caller_id, current.callee_id]);
    // Both are away from it: it would stay on hold, and so would the other one.
    const now = await repo.findCall(client, id);
    if (awaySince(now, sideOf(now, otherOf(now, me)))) {
      throw new AppError("CALL_STILL_AWAY", "The other person is on another call", 409, {
        user_message: "That person is busy too. Your call with them stays on hold.",
      });
    }
    const theirs = otherOf(current, me);
    // Somebody is being called into the one they are on: it is not left behind.
    if (await require("./smartcomm.group-call.repo").grownFrom(client, current.call_id)) throw cannotHold();
    if (await viewers.asSystem(client, (c) => repo.anyHeldCall(c, { userIds: [theirs], exceptId: id }))) throw cannotHold();
    return repo.swapCalls(client, {
      from: { callId: current.call_id, side: sideOf(current, me) },
      to: { callId: id, side: sideOf(target, me) },
    });
  }));
  if (!left || !joined) throw movedOn();
  await holdStarted(left, { tenantMeta, env });
  await holdOver(joined, me, { tenantMeta, env });
  return { ...holdState(joined), on_hold: holdState(left) };
}

/**
 * The hold's five minutes are over (the clock job). `end` is the call service's
 * endCall: guarded once more on the row, so somebody who comes back at that
 * very instant keeps their call.
 */
async function expireHold(client, { callId, tenantMeta = null, env = "live" }, end) {
  const call = await repo.findCall(client, callId);
  if (!call || call.status !== "IN_CALL") return { moved: false, reason: "not in a call" };
  const since = heldSince(call);
  if (!since) return { moved: false, reason: "not on hold" };
  const dueAt = since + HOLD_MAX_S * 1000;
  if (dueAt > Date.now()) {
    await clock.scheduleHoldEnd({ callId, tenantMeta, env, atMs: dueAt });
    return { moved: false, reason: "not due" };
  }
  return { moved: await end(call) };
}

/* ── A page that leaves the screen (points 17 and 18) ───────────────────── */

const viewKey = (call, userId, { tenantMeta, env }) => ({ slug: tenantOf(tenantMeta), env, userId, callId: call.call_id });

/** The page that said it had left the screen is not the one they use now. */
async function backInView(call, userId, where) {
  try {
    await presence.clearOutOfView(redis(), viewKey(call, userId, where));
  } catch (err) {
    logger.debug({ err, callId: call.call_id }, "call: whether the page is in view was not cleared");
  }
}

/** Is this person's page out of view, by its own last word? */
async function outOfView(call, userId, where) {
  try {
    return !!(await presence.viewOf(redis(), viewKey(call, userId, where)));
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: Redis unreadable, so whether a page is out of view is unknown");
    return false;
  }
}

/**
 * A phone's page says it left the screen, that its microphone works all the
 * same, or that it is back. Leaving the screen is not a hold: the microphone
 * stopping is. But a phone may freeze the page before it can say so, and then
 * silence is the answer: no word within VIEW_CONFIRM_MS is a hold.
 */
async function view(client, { id, actor, out, mic = false, tenantMeta = null, env = "live" }) {
  const call = await mine(client, id, actor);
  if (call.status !== "IN_CALL") return { ...holdState(call), status: call.status };
  const key = viewKey(call, actor.user_id, { tenantMeta, env });
  const at = Date.now();
  try {
    if (out) await presence.markOutOfView(redis(), { ...key, at, mic });
    else await presence.clearOutOfView(redis(), key);
  } catch (err) {
    logger.debug({ err, callId: id }, "call: whether the page is in view was not kept");
  }
  tell(call, "call:view", { call_id: id, user_id: actor.user_id, out, mic: !!mic }, tenantMeta, [otherOf(call, actor.user_id)]);
  if (out && !mic) {
    await clock.scheduleViewCheck({ callId: id, tenantMeta, env, userId: actor.user_id, atMs: at + VIEW_CONFIRM_MS });
  }
  return { ...holdState(call), status: call.status };
}

/** The job after `view`: still out of view, and not a word about a microphone. */
async function checkView(client, { callId, userId, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, callId);
  if (!call || call.status !== "IN_CALL") return { held: false, reason: "not in a call" };
  if (awaySince(call, sideOf(call, userId))) return { held: false, reason: "already away" };
  let seen = null;
  try {
    seen = await presence.viewOf(redis(), viewKey(call, userId, { tenantMeta, env }));
  } catch (err) {
    logger.warn({ err, callId }, "call: Redis unreadable, so no hold is assumed");
  }
  if (!seen || seen.mic) return { held: false, reason: "in view, or its microphone works" };
  try {
    await hold(client, { id: callId, actor: { user_id: userId }, tenantMeta, env });
    return { held: true };
  } catch (err) {
    if (err && err.status === 409) return { held: false, reason: err.code };
    throw err;
  }
}

module.exports = {
  cannotHold,
  HOLD_MAX_S,
  VIEW_CONFIRM_MS,
  sideOf,
  otherOf,
  heldSince,
  holdState,
  putAway,
  orCannotHold,
  holdStarted,
  hold,
  resume,
  switchTo,
  expireHold,
  view,
  checkView,
  backInView,
};
