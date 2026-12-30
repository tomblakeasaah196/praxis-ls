/**
 * Smart Comms group calls: what somebody who comes into one lets go of
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.4, §3.10).
 *
 * Nobody is on two calls. Whoever rings them, or waits for them, reads what
 * anybody reads who calls a person on a call. A call they are on themselves is
 * theirs to end: `join` refuses, unless the page says that this is what they
 * pressed (`leave_current`, End and Join).
 *
 * ONE TRANSACTION WITH THE COMING IN. This runs inside `join`'s, before its turn.
 * When the call they go to has no place, is over or will not have them, the turn
 * refuses, and what is written here is taken back with it: nobody loses a call
 * and is on neither.
 *
 * THE ORDER OF THE LOCKS. It is the one place that holds two calls which are not
 * one becoming the other. So it takes every row it may need before it changes
 * any: the one-to-one calls first, then the groups, each sorted by its id, after
 * the people. Two who cross between the same two calls ask for the same row
 * first, and one of them waits there with nothing in hand.
 */
"use strict";

const callRepo = require("./smartcomm.call.repo");
const repo = require("./smartcomm.group-call.repo");
const calls = require("./smartcomm.call.service");
const { turn, gone, directEnded } = require("./smartcomm.group-call.turn");
const { heldSince } = require("./smartcomm.call.hold");
const { isLive } = require("./smartcomm.call.vocab");
const viewers = require("../../shared/db/viewer");
const { AppError } = require("../../utils/errors");

const ringsMe = (d, me) => d.status === "RINGING" && d.callee_id === me;

/** How a one-to-one call ends when one of its two goes to another call: as if
 *  they had pressed End Call, or, for a call to them, as busy. */
function howItEnds(d, me) {
  if (d.status === "IN_CALL") return { fromStatus: "IN_CALL", status: "ENDED", reason: "hangup" };
  if (ringsMe(d, me) || d.waiting) return calls.GAVE_UP_WAITING;
  return { fromStatus: "RINGING", status: "CANCELLED", reason: "cancelled", notifyEvent: "call:cancelled" };
}

/** Every row that is changed from here to the end of `join`, by its id. */
async function holdInOrder(client, { call, two, directs, groups }) {
  const grown = [];
  for (const d of directs) grown.push(await repo.grownFrom(client, d.call_id));
  const waiting = two.length ? await callRepo.callsWaitingFor(client, two) : [];
  const together = [call, ...groups, ...grown.filter(Boolean)];
  const ids = [
    [...directs, ...waiting].map((d) => d.call_id).concat(together.map((g) => g.from_call_id).filter(Boolean)),
    together.map((g) => g.call_id),
  ];
  const rows = new Map();
  for (const kind of ids) for (const id of [...new Set(kind)].sort()) rows.set(id, await repo.lockCall(client, id));
  return rows;
}

async function close(client, d, { me }) {
  const how = howItEnds(d, me);
  const closed = await calls.closeRow(client, { id: d.call_id, ...how, actorUserId: ringsMe(d, me) ? null : me });
  return { closed, how };
}

/**
 * Before `actor` comes into the group `call`. Whoever calls this holds the person
 * (`lockPeople`), so nothing can put them on another call meanwhile. Returns what
 * ended, to be announced once it is saved (`announce`).
 */
async function leaveOthers(client, { actor, call, two, leaveCurrent = false, where }) {
  const me = actor.user_id;
  return viewers.asSystem(client, async (c) => {
    // The call that is becoming this one is not another call.
    const directs = (await repo.openDirect(c, me)).filter((d) => d.call_id !== call.from_call_id);
    const groups = await repo.groupsOf(c, { userId: me, states: ["JOINED", "WAITING"], exceptId: call.call_id });
    if (!leaveCurrent && (groups.length || directs.some((d) => !ringsMe(d, me)))) {
      throw new AppError("ON_ANOTHER_CALL", "You are on another call", 409);
    }
    const rows = await holdInOrder(c, { call, two, directs, groups });
    const ended = [];
    // The one on hold first: a page whose call ends goes back to the one it holds.
    const mine = directs.map((d) => rows.get(d.call_id)).filter((d) => d && isLive(d))
      .sort((a, b) => Number(!!heldSince(b)) - Number(!!heldSince(a)));
    for (const d of mine) {
      const one = await close(c, d, { me });
      ended.push(one);
      if (d.status === "IN_CALL") await directEnded(c, one.closed.updated, { reason: one.how.reason, actorUserId: me, ...where });
    }
    for (const g of groups) {
      await turn(c, { callId: g.call_id, actor, ...where }, async (t) => {
        const p = t.person(me);
        if (p && (p.state === "JOINED" || p.state === "WAITING")) await gone(t, me, { state: "LEFT" });
      });
    }
    return ended;
  });
}

/** The two are in a group now: whoever waited for one of them can no longer be
 *  put through. */
async function closeWaiting(client, two) {
  return viewers.asSystem(client, async (c) => {
    const ended = [];
    for (const d of await callRepo.callsWaitingFor(c, two)) ended.push(await close(c, d, { me: d.callee_id }));
    return ended;
  });
}

async function announce(client, ended, where) {
  for (const { closed, how } of ended) {
    await calls.announceEnd(client, closed, { fromStatus: how.fromStatus, notifyEvent: how.notifyEvent, ...where });
  }
}

module.exports = { leaveOthers, closeWaiting, announce };
