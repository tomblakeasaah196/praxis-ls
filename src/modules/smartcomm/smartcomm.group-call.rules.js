/**
 * Smart Comms group calls: every decision that needs only the facts
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.5, §3.7).
 *
 * Nothing here reads a database, a clock or the call server: it is given the
 * call, its people and the time, and answers. `verdict` is asked after every
 * change and by the clock alike, so what ends a call is written once.
 */
"use strict";

/** All in seconds. */
const LIMITS = Object.freeze({
  /** One ring, like a one-to-one call's. */
  ringS: 60,
  /** A whole call, from the moment the second person came in. */
  callS: 1800,
  /** Nobody came and nobody is being rung: this long, then it is over. */
  quietS: 120,
  /** A call nobody ever joined lasts this long at most, however many are rung. */
  waitingS: 600,
  /** One person left alone, with nobody being rung. */
  aloneS: 120,
  /** The two of a one-to-one call have this long to arrive in the group. */
  moveS: 30,
});

const at = (v) => (v ? new Date(v).getTime() : 0);
const inState = (people, ...states) => people.filter((p) => states.includes(p.state));
const isIn = (p) => p.state === "JOINED";
/** On the call and their page has said so from inside the room. */
const inRoom = (p) => isIn(p) && !!p.in_room_at && !p.left_at;
/** Places taken: whoever is on it, is being rung, or is on their way in. */
const placesTaken = (people) => inState(people, "JOINED", "RINGING", "WAITING").length;
/** How many can still come in, of `most`. */
const placesLeft = (people, most) => Math.max(0, most - placesTaken(people));
const ringEndsAt = (p) => at(p.invited_at) + LIMITS.ringS * 1000;
const endsAt = (call) => (call.connected_at ? at(call.connected_at) + LIMITS.callS * 1000 : null);
/** Whoever has been on it longest first. */
const longestFirst = (a, b) => at(a.state_at) - at(b.state_at) || a.seat - b.seat;

/**
 * Who leads the call once `leaving` has gone: the one the host named, else
 * whoever has been on it longest. While a one-to-one call is still becoming a
 * group, the other of the two may not have arrived yet, and is asked before a
 * call is left without anybody to lead it.
 */
function nextHost(call, people, leaving) {
  const rest = people.filter((p) => p.user_id !== leaving);
  const on = inState(rest, "JOINED").sort(longestFirst);
  if (on.some((p) => p.user_id === call.next_host_id)) return call.next_host_id;
  return ((on[0] || inState(rest, "WAITING")[0] || {}).user_id) || null;
}

/** Whose ring has run out. */
const ringsOver = (people, now) => inState(people, "RINGING").filter((p) => ringEndsAt(p) <= now).map((p) => p.user_id);

/**
 * How the call stands at `now`, once the rings that ran out are written down.
 *
 * `direct` is the one-to-one call it grew from while that one is still on, or
 * null. `{ end, endDirect, late, nextAt }`:
 *   end        how the group is over, or null
 *   endDirect  the one-to-one call is over: its two people are in the group
 *   late       who had their time to arrive and did not
 *   nextAt     when to look again (ms), if nothing happens before
 */
function verdict(call, people, { now, direct = null }) {
  return call.status === "RINGING" ? whileItRings(call, people, { now, direct }) : whileOn(call, people, { now, direct });
}

const over = (status, reason) => ({ end: { status, reason }, endDirect: false, late: [], nextAt: null });
const on = (moments, more = {}) => ({ end: null, endDirect: false, late: [], nextAt: Math.min(...moments), ...more });

function whileItRings(call, people, { now, direct }) {
  const rings = inState(people, "RINGING").map(ringEndsAt);
  if (call.from_call_id) {
    // The two are still talking on their own call. When that is over, so is this.
    if (!direct) return over("CANCELLED", "cancelled");
    // Somebody who was busy reads a line on their screen and may still say yes.
    const asked = [...rings, ...inState(people, "BUSY").map(ringEndsAt)].filter((t) => t > now);
    return asked.length ? on(asked) : over("NO_ANSWER", "no_answer");
  }
  if (!inState(people, "JOINED").length) return over("CANCELLED", "cancelled");
  const longest = at(call.started_at) + LIMITS.waitingS * 1000;
  if (now >= longest) return over("NO_ANSWER", "no_answer");
  if (rings.length) return on([...rings, longest]);
  const since = Math.max(at(call.started_at), ...people.filter((p) => !isIn(p)).map((p) => at(p.state_at)));
  const quiet = since + LIMITS.quietS * 1000;
  return now >= quiet ? over("NO_ANSWER", "no_answer") : on([quiet, longest]);
}

function whileOn(call, people, { now, direct }) {
  if (now >= endsAt(call)) return over("ENDED", "max_duration");
  const moments = [endsAt(call), ...inState(people, "RINGING").map(ringEndsAt)];
  const arriveBy = at(call.connected_at) + LIMITS.moveS * 1000;
  const waiting = inState(people, "WAITING").map((p) => p.user_id);
  let endDirect = false;
  let late = [];
  if (direct) {
    const two = people.filter((p) => p.user_id === direct.caller_id || p.user_id === direct.callee_id);
    const arrived = two.filter(inRoom).length;
    if (now < arriveBy && arrived < 2) return on([...moments, arriveBy]);
    // Neither made it: the call they have goes on, and the group is given up.
    if (!arrived) return over("FAILED", "call_server");
    endDirect = true;
    if (now >= arriveBy) late = waiting;
  } else if (waiting.length) {
    if (now < arriveBy) return on([...moments, arriveBy]);
    late = waiting;
  }
  const here = people.filter((p) => isIn(p) || (p.state === "WAITING" && !late.includes(p.user_id)));
  const settled = { endDirect, late };
  if (!here.length) return { ...over("ENDED", "everyone_left"), ...settled };
  if (here.length > 1 || inState(people, "RINGING").length) return on(moments, settled);
  // One person alone. Counted from the last thing that happened to anybody.
  const since = Math.max(at(call.connected_at), ...people.map((p) => at(p.state_at)));
  const alone = since + LIMITS.aloneS * 1000;
  return now >= alone ? { ...over("ENDED", "everyone_left"), ...settled } : on([...moments, alone], settled);
}

/**
 * What a page may read while Praxis is locked: who is on the call by number,
 * never by name or face, and not which conversation it came from. Anybody can
 * walk up to a locked screen.
 */
const nameless = (state) => ({
  ...state,
  channel_name: null,
  people: (state.people || []).map((p) => ({ user_id: p.user_id, seat: p.seat, state: p.state, in_room: p.in_room })),
});

module.exports = { nameless, LIMITS, inState, isIn, inRoom, placesTaken, placesLeft, ringEndsAt, endsAt, nextHost, ringsOver, verdict };
