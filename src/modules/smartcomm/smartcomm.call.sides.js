/**
 * Whose voices a call has (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G4).
 *
 * Every person records their own microphone, so a recording, a transcript line
 * and a point of the summary each belong to one SIDE. A call of two has the
 * `caller` and the `callee`. A group has one side for each person who came in,
 * named after their seat: `p1`, `p2`, ... whoever leaves and comes back is the
 * same side.
 *
 * A side is recorded in RUNS. A call of two has one of each: parts 1, 2, 3 from
 * the answer to the end. In a group each time a person comes in is a run of its
 * own, with a hundred part numbers of its own (part 3 of the second is 103), and
 * it says by itself how many parts it has. What lies between two of them is not
 * missing: they were not there.
 */
"use strict";

const { isGroup, STAY_NUMBERS, PARTS_PER_STAY } = require("./smartcomm.call.vocab");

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

/**
 * Who may read what was said. Somebody the host took out may not: they would read
 * what was said after they were gone. Somebody who left by themselves may, and so
 * may whoever was taken out and came in again (`removed_at` is then empty).
 */
const mayRead = (person) => !!person && !!person.joined_at && !person.removed_at;
function readersOf(call, people = null) {
  if (!isGroup(call)) return usersOf(call);
  return usersOf(call, (people || []).filter(mayRead));
}

const personAt = (people, side) => (people || []).find((p) => seatSide(p.seat) === side) || null;

/** The part numbers of one stay start after this. */
const baseOf = (stay) => (stay - 1) * STAY_NUMBERS;

/** `{ stay, n }`: which stay a group's part belongs to, and which of it, or null
 *  for a number no stay has. */
function placeOf(partIndex) {
  const stay = Math.floor((partIndex - 1) / STAY_NUMBERS) + 1;
  const n = partIndex - baseOf(stay);
  return n >= 1 && n <= PARTS_PER_STAY ? { stay, n } : null;
}

/**
 * The runs of one side: `{ base, size, declared }`, and in a group when the
 * person came in (`from`), whether they arrived, and when they left (`to`, null
 * when the call ended with them on it). None for somebody whose records were
 * erased: nothing of theirs is waited for, and nothing is missing.
 *
 * A page that comes back after its line was cut goes on with the stay it had, and
 * arrives a second time. Its recording began the first time.
 */
function runsOf(call, side, people = null) {
  if (!isGroup(call)) return [{ base: 0, size: Infinity, declared: call[`${side}_parts_declared`] }];
  const person = personAt(people, side);
  if (!person || person.words_erased_at) return [];
  return (person.stays || []).map((s) => ({
    base: baseOf(s.stay),
    size: STAY_NUMBERS,
    declared: s.parts_declared,
    from: s.first_in_room_at || s.in_room_at || s.created_at,
    arrived: !!(s.first_in_room_at || s.in_room_at),
    to: s.left_at || call.ended_at || null,
  }));
}

/** The parts of one run, from one side's own. */
const partsOfRun = (mine, run) => mine.filter((p) => Number(p.part_index) > run.base && Number(p.part_index) <= run.base + run.size);

module.exports = { SIDES, sidesOf, usersOf, readersOf, mayRead, seatSide, personAt, baseOf, placeOf, runsOf, partsOfRun };
