/**
 * Smart Comms group calls: what happens with nobody pressing anything
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.6).
 *
 * TWO KINDS OF JOB, on the queue every call's clocks are on.
 *
 *   The TICK comes at the exact moment the rules named: a ring that runs out,
 *   two minutes alone, thirty minutes in all. Every turn of the call queues the
 *   next one, so there is always one to come.
 *
 *   The LOOK comes every thirty seconds while the call lives, and asks who is
 *   really there. Somebody whose page has been silent for 45 seconds AND who is
 *   not in the room has left, at the moment they were last heard. One of the two
 *   alone proves nothing: a page can lose its way to us while its sound goes on,
 *   and a room can be between two connections.
 *
 * DOUBT KEEPS PEOPLE ON THE CALL. Redis that cannot be read, a call server that
 * does not answer, a server of ours that was itself away (`servingSince`): none
 * of them says that anybody left. Only a call server that has lost the room at
 * two looks in a row, while people still say they are on the call, ends it.
 *
 * The call server is asked before anything is locked, and told after.
 */
"use strict";

const callRepo = require("./smartcomm.call.repo");
const repo = require("./smartcomm.group-call.repo");
const rules = require("./smartcomm.group-call.rules");
const tell = require("./smartcomm.group-call.tell");
const room = require("./smartcomm.room.service");
const clock = require("./smartcomm.call.clock");
const presence = require("./smartcomm.presence");
const { turn, gone, setRights, putOut } = require("./smartcomm.group-call.turn");
const { isGroup, isLive } = require("./smartcomm.call.vocab");
const { afterCommit } = require("../../shared/db/tx");
const viewers = require("../../shared/db/viewer");
const { logger } = require("../../config/logger");

const LOOK_MS = 30_000;
/** A page says it is there every 20 seconds: two of them missed, and a little. */
const SILENT_MS = 45_000;
/** A page that closed may be a page that is being opened again. */
const CLOSING_MS = 30_000;
/** Two looks in a row: less than two of their intervals, more than a repeat. */
const LOST_MS = 25_000;
/** No call lasts longer than its ten minutes of ringing and its thirty. */
const ROOM_MAX_MS = 45 * 60_000;

/** A room is named by its call; a test run's own rooms are not. */
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const redis = () => require("../../config/redis").getClient();

function scheduleLook({ callId, now = Date.now(), ...where }) {
  return clock.schedule("group-look", {
    callId, ...where, delayMs: LOOK_MS, jobId: `callclock-glook-${callId}-${Math.ceil((now + LOOK_MS) / 1000)}`,
  });
}

/** Their page closed: is anybody there in thirty seconds? */
function scheduleClosing({ callId, userId, stay, at = Date.now(), ...where }) {
  return clock.schedule("group-closing", {
    callId, ...where, delayMs: CLOSING_MS, extra: { userId, stay, at }, jobId: `callclock-gclosing-${callId}-${userId}-${stay}-${Math.ceil(at / 1000)}`,
  });
}

/** A moment came: the rules are asked again, and that is all. */
async function tick(client, { callId, ...where }) {
  const t = await turn(client, { callId, ...where }, async () => null);
  return t ? { status: t.call.status, ended: !t.over && !isLive(t.call) } : { skipped: "not a group" };
}

/* ── Who has been heard ─────────────────────────────────────────────────── */

/**
 * `{ [userId]: lastHeardMs }` for everybody silent too long, or null when that
 * cannot be known. Silence is counted from their coming in when they never said
 * anything, and never from before there was a server to hear them.
 */
async function silentPeople(people, { callId, ...where }, now) {
  let heard;
  let serving;
  try {
    heard = await presence.heardOnGroup(redis(), { slug: tell.slugOf(where), callId });
    serving = await presence.servingSince(redis());
  } catch (err) {
    logger.warn({ err, callId }, "group call: who was heard cannot be read, so nobody is taken out");
    return null;
  }
  if (serving === null) return null;
  const out = {};
  for (const p of people) {
    const last = Math.max(heard[p.user_id] || 0, new Date(p.stay_at || p.state_at).getTime());
    if (now - Math.max(last, serving) >= SILENT_MS) out[p.user_id] = last;
  }
  return out;
}

/** These people have left, each at the time they were last heard, unless they
 *  have come in again since we looked. */
async function leftBehind(client, { callId, silent, looked, ...where }) {
  await turn(client, { callId, ...where }, async (t) => {
    for (const [userId, last] of Object.entries(silent)) {
      const p = t.person(userId);
      const then = looked.find((x) => x.user_id === userId);
      const same = p && p.state === "JOINED" && p.stay === then.stay && String(p.stay_at) === String(then.stay_at);
      if (same) await gone(t, userId, { state: "LEFT", at: new Date(last).toISOString() });
    }
  });
}

/* ── The look ───────────────────────────────────────────────────────────── */

/** Who is in the room: their list, null for no such room, undefined for no answer. */
async function whoIsThere(callId) {
  try {
    return await room.people(callId);
  } catch (err) {
    logger.warn({ callId, code: err.code }, "group call: the call server did not say who is there");
    return undefined;
  }
}

/** Everybody on the call as it is stored, for a decision about the room. */
const readAll = (client, callId) => viewers.asSystem(client, async (c) => {
  const call = await callRepo.findCall(c, callId);
  return { call, people: isGroup(call) ? await repo.peopleOf(c, callId) : [] };
});

async function look(client, { callId, ...where }) {
  const { call, people } = await readAll(client, callId);
  if (!isGroup(call) || !isLive(call)) return { skipped: "over" };
  // The next one first: whatever goes wrong below, somebody looks again.
  await scheduleLook({ callId, ...where });
  const joined = people.filter(rules.isIn);
  if (!joined.length) return { here: 0 };
  const there = await whoIsThere(callId);
  const silent = await silentPeople(joined, { callId, ...where }, Date.now());
  return there
    ? compare(client, { callId, there, silent, joined, where })
    : withoutRoom(client, { callId, silent, joined, where });
}

/** The room answered: whoever is neither there nor heard has left, whoever is
 *  there without a place is taken out, and rights that differ are set again. */
async function compare(client, { callId, there, silent, joined, where }) {
  await forgetLost(callId, where);
  const inRoom = new Set(there.map((x) => x.userId));
  const left = Object.fromEntries(Object.entries(silent || {}).filter(([userId]) => !inRoom.has(userId)));
  if (Object.keys(left).length) await leftBehind(client, { callId, silent: left, looked: joined, ...where });
  await afterCommit(client, () => tidyRoom(client, { callId, there }));
  await require("./smartcomm.group-call.show").withoutPicture(client, { callId, there, redis: redis(), ...where });
  return { here: inRoom.size, left: Object.keys(left).length };
}

/** Read again just before: somebody may have joined, or been let go, meanwhile. */
async function tidyRoom(client, { callId, there }) {
  const { call, people } = await readAll(client, callId);
  if (!isLive(call)) return;
  for (const one of there) {
    const p = people.find((x) => x.user_id === one.userId);
    if (!p || p.state !== "JOINED") await putOut(callId, one.userId);
    else if (!sameRights(one.may, room.rightsOf(call, p).canPublishSources)) await setRights(call, p);
  }
}
const sameRights = (a, b) => a.length === b.length && b.every((x) => a.includes(x));

/**
 * No room, or no answer. When nobody is heard any more, everybody has gone and
 * the room closed behind them. When somebody still is, the call server is in
 * trouble, and one look is not enough to end a call for: it may be starting
 * again, and the pages come back by themselves.
 */
async function withoutRoom(client, { callId, silent, joined, where }) {
  if (!silent) return { here: null };
  if (Object.keys(silent).length === joined.length) {
    await leftBehind(client, { callId, silent, looked: joined, ...where });
    return { here: 0, left: joined.length };
  }
  const since = await lostSince(callId, where);
  if (since === null || Date.now() - since < LOST_MS) return { here: null, lost: 1 };
  await turn(client, { callId, ...where }, async (t) => {
    t.ending = { status: "FAILED", reason: "call_server" };
  });
  return { here: null, lost: 2 };
}

const lostKey = (callId, where) => `praxis:comms:group-lost:${tell.slugOf(where)}:${callId}`;
/** When the room was first found missing in this run of looks; null: unknown. */
async function lostSince(callId, where) {
  try {
    await redis().set(lostKey(callId, where), String(Date.now()), "EX", 90, "NX");
    return Number(await redis().get(lostKey(callId, where))) || null;
  } catch (err) {
    logger.warn({ err, callId }, "group call: a missing room cannot be noted, so nothing ends");
    return null;
  }
}
async function forgetLost(callId, where) {
  try {
    await redis().del(lostKey(callId, where));
  } catch {
    /* @silent:storage the note expires by itself in a minute and a half. */
  }
}

/** Thirty seconds after a page closed: gone, unless they said anything since. */
async function closing(client, { callId, userId, stay, at, ...where }) {
  let heard;
  try {
    heard = await presence.heardOnGroup(redis(), { slug: tell.slugOf(where), callId });
  } catch (err) {
    logger.warn({ err, callId }, "group call: a page that closed is left to the next look");
    return { left: false };
  }
  if ((heard[userId] || 0) > at) return { left: false };
  const t = await turn(client, { callId, ...where }, async (now) => {
    const p = now.person(userId);
    if (!p || p.state !== "JOINED" || p.stay !== stay || new Date(p.stay_at).getTime() > at) return false;
    await gone(now, userId, { state: "LEFT", at: new Date(at).toISOString() });
    return true;
  });
  return { left: !!(t && t.out) };
}

/* ── Every five minutes, for whatever a lost job left behind ─────────────── */

async function sweep(client, { calls: live, ...where }) {
  for (const call of live.filter(isGroup)) {
    await tick(client, { callId: call.call_id, ...where });
    await scheduleLook({ callId: call.call_id, ...where });
  }
  await afterCommit(client, () => closeLeftOver(client));
}

/** Rooms of calls that are over, and any room older than a call can be. */
async function closeLeftOver(client, now = Date.now()) {
  if (!room.configured()) return;
  let open;
  try {
    open = await room.rooms();
  } catch (err) {
    logger.warn({ code: err.code }, "group call: the open rooms could not be read, the next sweep looks again");
    return;
  }
  const { known, live } = await viewers.asSystem(client, (c) => repo.liveAmong(c, open.map((r) => r.callId).filter((id) => UUID.test(id))));
  for (const r of open) {
    const over = known.includes(r.callId) && !live.includes(r.callId);
    if (over || now - r.since.getTime() > ROOM_MAX_MS) await room.closeRoom(r.callId);
  }
}

/** The jobs, by name (jobs/handlers/comms-call-clock.js). */
const RUN = Object.freeze({
  group: tick,
  "group-look": look,
  "group-closing": closing,
  "group-progress": (client, { callId, ...where }) => tell.sayProgress(client, callId, where),
  // Throws when the call server still does not answer, and the queue tries again.
  "group-close": (_client, { callId }) => room.closeRoom(callId),
});

module.exports = { RUN, LOOK_MS, SILENT_MS, CLOSING_MS, scheduleLook, scheduleClosing, tick, look, closing, sweep, closeLeftOver };
