"use strict";
/**
 * What a group call does at each moment, as pure decisions
 * (smartcomm.group-call.rules.js; guide §3.5, §3.7). The same table is driven
 * by requests in tests/integration/group-call-*.test.js; here every limit is
 * checked on both sides of its second.
 */
const rules = require("../../src/modules/smartcomm/smartcomm.group-call.rules");

const NOW = Date.parse("2026-12-30T10:00:00Z");
const ago = (s) => new Date(NOW - s * 1000).toISOString();
let seat = 0;
const person = (id, state, more = {}) => ({ user_id: id, seat: (seat += 1), state, state_at: ago(5), invited_at: ago(5), in_room_at: null, left_at: null, ...more });
const inside = (id, more = {}) => person(id, "JOINED", { in_room_at: ago(4), ...more });
const call = (more = {}) => ({ status: "RINGING", started_at: ago(10), connected_at: null, from_call_id: null, caller_id: "ann", host_id: "ann", ...more });
const on = (more = {}) => call({ status: "IN_CALL", connected_at: ago(60), ...more });
const verdict = (c, people, direct = null) => rules.verdict(c, people, { now: NOW, direct });
const says = (v) => (v.end ? `${v.end.status} ${v.end.reason}` : "goes on");
beforeEach(() => { seat = 0; });

describe("while it rings", () => {
  it("is over when whoever started it goes before anybody came", () => {
    expect(says(verdict(call(), [person("ann", "LEFT"), person("bob", "RINGING")]))).toBe("CANCELLED cancelled");
  });

  it.each([[119, "goes on"], [121, "NO_ANSWER no_answer"]])("nobody rings and nobody came for %i seconds: %s", (s, expected) => {
    expect(says(verdict(call({ started_at: ago(200) }), [person("ann", "JOINED"), person("bob", "MISSED", { state_at: ago(s) })]))).toBe(expected);
  });

  it.each([[599, "goes on"], [601, "NO_ANSWER no_answer"]])("however many are rung, it waits ten minutes: %i seconds, %s", (s, expected) => {
    expect(says(verdict(call({ started_at: ago(s) }), [person("ann", "JOINED"), person("bob", "RINGING")]))).toBe(expected);
  });

  it("looks again when the first ring is over", () => {
    const v = verdict(call(), [person("ann", "JOINED"), person("bob", "RINGING", { invited_at: ago(20) }), person("cat", "RINGING", { invited_at: ago(50) })]);
    expect(v.nextAt - NOW).toBe(10_000);
  });
});

describe("while people talk", () => {
  it.each([[1799, "goes on"], [1800, "ENDED max_duration"]])("after %i seconds: %s", (s, expected) => {
    expect(says(verdict(on({ connected_at: ago(s) }), [inside("ann"), inside("bob")]))).toBe(expected);
  });

  it.each([[119, "goes on"], [121, "ENDED everyone_left"]])("one alone for %i seconds: %s", (s, expected) => {
    expect(says(verdict(on({ connected_at: ago(900) }), [inside("ann", { state_at: ago(900) }), person("bob", "LEFT", { state_at: ago(s) })]))).toBe(expected);
  });

  it("one alone who is calling somebody is not alone", () => {
    expect(says(verdict(on({ connected_at: ago(900) }), [inside("ann", { state_at: ago(900) }), person("bob", "LEFT", { state_at: ago(500) }), person("cat", "RINGING")]))).toBe("goes on");
  });

  it("nobody left is the end, at once", () => {
    expect(says(verdict(on(), [person("ann", "LEFT"), person("bob", "REMOVED"), person("cat", "RINGING")]))).toBe("ENDED everyone_left");
  });
});

describe("a call of two becoming a group", () => {
  const direct = { caller_id: "ann", callee_id: "bob" };
  const grown = (more = {}) => call({ from_call_id: "two", ...more });
  const move = (s) => on({ from_call_id: "two", connected_at: ago(s) });

  it("rings: over when their own call is, or as soon as nobody is asked any more", () => {
    const two = [person("ann", "WAITING"), person("bob", "WAITING")];
    expect(says(verdict(grown(), [...two, person("cat", "RINGING")], direct))).toBe("goes on");
    expect(says(verdict(grown(), [...two, person("cat", "RINGING")], null))).toBe("CANCELLED cancelled");
    expect(says(verdict(grown(), [...two, person("cat", "DECLINED")], direct))).toBe("NO_ANSWER no_answer");
    expect(says(verdict(grown(), [...two, person("cat", "BUSY", { invited_at: ago(59) })], direct))).toBe("goes on");
    expect(says(verdict(grown(), [...two, person("cat", "BUSY", { invited_at: ago(61) })], direct))).toBe("NO_ANSWER no_answer");
  });

  it("their own call ends once both are heard in the room, not when they ask to come in", () => {
    const cat = inside("cat");
    expect(verdict(move(5), [inside("ann"), inside("bob"), cat], direct)).toMatchObject({ end: null, endDirect: true, late: [] });
    expect(verdict(move(5), [inside("ann"), person("bob", "JOINED"), cat], direct)).toMatchObject({ end: null, endDirect: false });
  });

  it("after thirty seconds: whoever is in keeps the group, and neither gives it up", () => {
    const cat = inside("cat");
    expect(verdict(move(31), [inside("ann"), person("bob", "WAITING"), cat], direct)).toMatchObject({ end: null, endDirect: true, late: ["bob"] });
    expect(says(verdict(move(31), [person("ann", "WAITING"), person("bob", "WAITING"), cat], direct))).toBe("FAILED call_server");
    expect(says(verdict(move(29), [person("ann", "WAITING"), person("bob", "WAITING"), cat], direct))).toBe("goes on");
  });

  it("one of the two hung up: the other still has their thirty seconds to arrive", () => {
    const people = [person("ann", "WAITING"), person("bob", "LEFT"), inside("cat")];
    expect(verdict(move(10), people)).toMatchObject({ end: null, late: [] });
    expect(verdict(move(31), people)).toMatchObject({ late: ["ann"] });
  });
});

describe("who leads", () => {
  it("whoever the host named, if they are on it; else who has been on it longest; else one still on their way in", () => {
    const people = [inside("ann"), inside("bob", { state_at: ago(10) }), inside("cat", { state_at: ago(50) }), person("dan", "RINGING")];
    expect(rules.nextHost(call({ next_host_id: "bob" }), people, "ann")).toBe("bob");
    expect(rules.nextHost(call({ next_host_id: "dan" }), people, "ann")).toBe("cat");
    expect(rules.nextHost(call(), [inside("ann"), person("bob", "WAITING"), person("cat", "RINGING")], "ann")).toBe("bob");
    expect(rules.nextHost(call(), [inside("ann"), person("cat", "RINGING")], "ann")).toBeNull();
  });
});

describe("the rest", () => {
  it("a place is taken by whoever is on it, being rung or on their way in", () => {
    const people = ["JOINED", "RINGING", "WAITING", "BUSY", "DND", "LEFT", "DECLINED", "MISSED", "REMOVED"].map((s, i) => person(`p${i}`, s));
    expect(rules.placesTaken(people)).toBe(3);
  });

  it("a ring runs out after its sixtieth second", () => {
    expect(rules.ringsOver([person("a", "RINGING", { invited_at: ago(59) }), person("b", "RINGING", { invited_at: ago(60) })], NOW)).toEqual(["b"]);
  });

  it("a locked page reads numbers, never a name, a face or the conversation", () => {
    const state = { call_id: "c", channel_name: "Secret", people: [{ user_id: "a", name: "Ann", avatar_ref: "x.png", seat: 1, state: "JOINED", in_room: true, invited_by: "b" }] };
    expect(rules.nameless(state)).toEqual({ call_id: "c", channel_name: null, people: [{ user_id: "a", seat: 1, state: "JOINED", in_room: true }] });
  });
});
