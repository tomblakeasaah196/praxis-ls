/**
 * Whose voices a call has (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G4).
 *
 * Every person records their own microphone, so a recording, a transcript line
 * and a point of the summary each belong to one SIDE. A call of two has the
 * `caller` and the `callee`. A group has one side for each person who came in,
 * named after their seat: `p1`, `p2`, ... whoever leaves and comes back is the
 * same side.
 */
"use strict";

const { isGroup } = require("./smartcomm.call.vocab");

const SIDES = Object.freeze(["caller", "callee"]);

const seatSide = (seat) => `p${seat}`;

/**
 * The sides of a call, in the order they are listed. `people` are the rows of a
 * group (smartcomm.group-call.repo.js peopleOf); whoever was called and never
 * came in has no side. A call of two needs none.
 */
function sidesOf(call, people = null) {
  if (!isGroup(call)) return SIDES;
  return (people || []).filter((p) => p.joined_at).map((p) => seatSide(p.seat));
}

/** `{ side, user_id }` of everybody with a side. */
function usersOf(call, people = null) {
  if (!isGroup(call)) return [{ side: "caller", user_id: call.caller_id }, { side: "callee", user_id: call.callee_id }];
  return (people || []).filter((p) => p.joined_at).map((p) => ({ side: seatSide(p.seat), user_id: p.user_id }));
}

module.exports = { SIDES, sidesOf, usersOf, seatSide };
