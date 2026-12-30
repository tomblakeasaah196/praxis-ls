"use strict";
/**
 * The words of a group call, put together from facts alone (guide G4): whose
 * they are, what is missing, what two phones in one room both heard, and what the
 * summary may say of whom. The same through a real database and real sound is
 * tests/integration/group-call-transcript.test.js.
 */
const words = require("../../src/modules/smartcomm/smartcomm.call.transcript");
const { placeOf, runsOf } = require("../../src/modules/smartcomm/smartcomm.call.sides");
const { withoutEchoes } = require("../../src/modules/smartcomm/smartcomm.call.echo");
const { levelIn, isSilent } = require("../../src/modules/smartcomm/smartcomm.call.voice");
const { summaryPrompt } = require("../../src/modules/smartcomm/smartcomm.call.prompt");
const { callSummary } = require("@praxis/shared");

const T0 = Date.parse("2026-12-30T09:00:00Z");
const iso = (s) => new Date(T0 + s * 1000).toISOString();
/** A group that lasted `lasts` seconds, a minute ago. */
const call = (lasts, more = {}) => ({ call_id: "c", kind: "GROUP", status: "ENDED", connected_at: iso(0), ended_at: iso(lasts), caller_id: "u1", ...more });
/** Seat 1, 2, ...; each stay is `[from, to, declared]`, in seconds of the call. */
const person = (seat, stays, more = {}) => ({
  user_id: `u${seat}`, seat, joined_at: iso(0), name: NAMES[`p${seat}`], ...more,
  stays: stays.map(([from, to, declared = null, arrived = true], i) => ({
    stay: i + 1, created_at: iso(from), in_room_at: arrived ? iso(from) : null, left_at: to === null ? null : iso(to), parts_declared: declared,
  })),
});
const NAMES = { p1: "Ann", p2: "Bob", p3: "Cat" };
const part = (side, index, at, seconds, more = {}) => ({ side, part_index: index, started_ms: at * 1000, duration_seconds: seconds, transcript_status: "OK", ...more });
const row = (side, index, ...said) => ({ side, part_index: index, text: said.map((x) => x[2]).join(" "), segments: said.map(([start, end, text]) => ({ start, end, text })) });
const during = (s) => T0 + s * 1000;

describe("a person's recording, one run for each time they came in", () => {
  it("a part number says which stay it is of, and which of its pieces", () => {
    expect([1, 60, 61, 100, 101, 160, 161, 9860].map(placeOf)).toEqual([
      { stay: 1, n: 1 }, { stay: 1, n: 60 }, null, null, { stay: 2, n: 1 }, { stay: 2, n: 60 }, null, { stay: 99, n: 60 },
    ]);
  });

  it("nobody's records are waited for once they are erased, or before they came in", () => {
    const people = [person(1, [[0, null, 1]], { words_erased_at: iso(5) }), person(2, [[0, null, 1]], { joined_at: null })];
    expect(runsOf(call(60), "p1", people)).toEqual([]);
    expect(words.finaliseReady(call(60), [], during(61), people)).toBe(true);
  });

  it("it is finished when every stay is", () => {
    const people = [person(1, [[0, null, 1]]), person(2, [[0, 20, 1], [30, null, null]])];
    const parts = [part("p1", 1, 0, 60), part("p2", 1, 0, 20)];
    const ready = (at) => words.finaliseReady(call(60), parts, during(at), people);
    expect(ready(65)).toBe(false);
    expect(ready(60 + 9 * 60)).toBe(false);
    expect(ready(60 + 10 * 60)).toBe(true);
    people[1].stays[1].parts_declared = 1;
    expect(ready(65)).toBe(false);
    parts.push(part("p2", 101, 30, 30, { transcript_status: "PENDING" }));
    expect(ready(65)).toBe(false);
    parts[2].transcript_status = "FAILED";
    expect(ready(65)).toBe(true);
  });

  it("nothing waits for a page that was there for a moment, or that left as the recording was turned on", () => {
    const parts = [part("p1", 1, 0, 60)];
    expect(words.finaliseReady(call(60), parts, during(61), [person(1, [[0, null, 1]]), person(2, [[10, 13]])])).toBe(true);
    // The start of the recording is a whole second, and the person left inside it.
    const on = { recording_on_at: new Date(T0 + 40_353).toISOString() };
    const left = [person(1, [[0, null, 1]]), person(2, [[0, 40.238]])];
    expect(words.finaliseReady(call(90, on), [part("p1", 1, 41, 49)], during(91), left)).toBe(true);
    expect(words.unrecordedSides(call(90, on), [part("p1", 1, 41, 49)], left)).toEqual([]);
  });

  describe("a line that was cut: the page goes on with its stay, and comes into the room a second time", () => {
    // In at 0, out for a moment at 300 s: five parts of two minutes.
    const back = (more = {}) => {
      const p = person(1, [[0, null, 5]]);
      Object.assign(p.stays[0], { created_at: iso(300), first_in_room_at: iso(0), in_room_at: iso(302), ...more });
      return [p];
    };
    const five = [1, 2, 3, 4, 5].map((n) => part("p1", n, (n - 1) * 120, 120));
    const without = (...lost) => five.filter((p) => !lost.includes(p.part_index));
    const gaps = (parts, people = back()) => words.transcriptGaps({ call: call(600), parts, people }).map((g) => [g.from_s, g.to_s, g.parts]);
    const ready = (parts, people = back()) => words.finaliseReady(call(600), parts, during(601), people);

    it("nothing is missing when nothing is", () => {
      expect([gaps(five), ready(five)]).toEqual([[], true]);
    });

    it.each([["first", [1], [[0, 120, [1]]]], ["second", [2], [[120, 240, [2]]]], ["one the line was cut in", [3], [[240, 360, [3]]]], ["last", [5], [[480, 600, [5]]]], ["first two", [1, 2], [[0, 240, [1, 2]]]]])("its %s piece never arrived: named, and waited for", (_which, lost, expected) => {
      expect([gaps(without(...lost)), ready(without(...lost))]).toEqual([expected, false]);
    });

    it("a clock that is wrong hides nothing either: a part that begins before what is in front of it", () => {
      // Nobody noted the first arrival: the first piece is given its two minutes.
      const late = back({ first_in_room_at: null });
      expect([gaps(without(1), late), ready(without(1), late)]).toEqual([[[0, 120, [1]]], false]);
      const early = five.map((p) => (p.part_index === 3 ? { ...p, started_ms: 60_000 } : p)).filter((p) => p.part_index !== 2);
      expect(gaps(early)).toEqual([[60, 120, [2]]]);
      expect(ready(early)).toBe(false);
    });
  });

  it("a page that never came into the room is waited for one minute, one that did for ten", () => {
    const parts = [part("p1", 1, 0, 60)];
    const ready = (arrived, at) => words.finaliseReady(call(60), parts, during(at), [person(1, [[0, null, 1]]), person(2, [[0, null, null, arrived]])]);
    expect([ready(false, 100), ready(false, 121), ready(true, 121), ready(true, 661)]).toEqual([false, true, false, true]);
  });
});

describe("what is missing in a group", () => {
  const gaps = (c, parts, people) => words.transcriptGaps({ call: c, parts, people }).map((g) => [g.side, g.from_s, g.to_s]);

  it("the time somebody was not there is not", () => {
    const people = [person(1, [[0, null, 1]]), person(2, [[0, 60, 1], [400, null, 1]])];
    expect(gaps(call(500), [part("p1", 1, 0, 100), part("p2", 1, 0, 60), part("p2", 101, 400, 100)], people)).toEqual([]);
  });

  it("a stay that recorded nothing is, for as long as it was, and so is the end a page never recorded", () => {
    const people = [person(1, [[0, null, 1]]), person(2, [[0, 60, 1], [100, 250, 0], [300, null]])];
    const parts = [part("p1", 1, 0, 100), part("p2", 1, 0, 60), part("p2", 201, 300, 100)];
    expect(gaps(call(500), parts, people)).toEqual([["p2", 100, 250], ["p2", 400, 500]]);
    // Said how many pieces there are: there is no more to come.
    people[1].stays[2].parts_declared = 1;
    expect(gaps(call(500), parts, people)).toEqual([["p2", 100, 250]]);
  });

  it("a piece that never came is, and never longer than the person was there", () => {
    const people = [person(1, [[0, 150, 2]])];
    expect(gaps(call(500), [part("p1", 1, 0, 120)], people)).toEqual([["p1", 120, 150]]);
    expect(gaps(call(500), [part("p1", 1, 0, 120), part("p1", 2, 120, 30, { transcript_status: "FAILED" })], people)).toEqual([["p1", 120, 150]]);
  });

  it("somebody with nothing at all is named once, unless there was nothing to record of them", () => {
    const people = [person(1, [[0, null, 1]]), person(2, [[0, null, 0]]), person(3, [[0, 30]])];
    const c = call(300, { recording_on_at: iso(60) });
    const parts = [part("p1", 1, 60, 100)];
    expect(gaps(c, parts, people)).toEqual([]);
    expect(words.unrecordedSides(c, parts, people)).toEqual(["p2"]);
    expect(words.gapNote({ gaps: [], unrecorded: ["p2"], names: NAMES, language: "en" })).toMatch(/Bob/);
  });

  it("a name that is not known is somebody's, never the caller's", () => {
    const note = (language) => words.gapNote({ gaps: [{ side: "p4", from_s: 0, to_s: 60, parts: [1] }], unrecorded: [], names: {}, language });
    expect(note("en")).toMatch(/someone/);
    expect(note("fr")).toMatch(/quelqu'un/);
  });
});

describe("two phones in one room", () => {
  const offsets = new Map([["p1:1", 0], ["p2:1", 0], ["p3:1", 0]]);
  const loud = (side, level, more = []) => part(side, 1, 0, 60, { voice: [[0, 60_000, level], ...more] });
  const left = (rows, parts) => Object.fromEntries(withoutEchoes({ rows, parts, offsets }).map((r) => [r.side, r.text]));
  const SAID = "the truck is at the gate since this morning";

  it("the same sentence twice at the same moment is said once, by the louder", () => {
    const rows = [row("p1", 1, [10, 13, SAID]), row("p2", 1, [10.8, 13.6, "The truck is at the gate, since this morning."])];
    expect(left(rows, [loud("p1", -30), loud("p2", -12)])).toEqual({ p1: "", p2: "The truck is at the gate, since this morning." });
    expect(left(rows, [loud("p1", -12), loud("p2", -30)])).toEqual({ p1: SAID, p2: "" });
    // Nobody measured: the one that began first, and never neither.
    expect(Object.values(left(rows, [part("p1", 1, 0, 60), part("p2", 1, 0, 60)])).filter(Boolean)).toHaveLength(1);
  });

  it("three phones, and a sentence cut in two on one of them", () => {
    const rows = [
      row("p1", 1, [10, 13, SAID]), row("p2", 1, [10.2, 11.4, "the truck is at the gate"], [11.5, 13.2, "since this morning"]), row("p3", 1, [10.1, 13, SAID]),
    ];
    expect(left(rows, [loud("p1", -10), loud("p2", -25), loud("p3", -28)])).toEqual({ p1: SAID, p2: "", p3: "" });
    expect(left(rows, [loud("p1", -28), loud("p2", -10), loud("p3", -25)])).toEqual({ p1: "", p2: "the truck is at the gate since this morning", p3: "" });
  });

  it("what somebody says of their own stays, and so does the same sentence at another moment", () => {
    const rows = [row("p1", 1, [10, 13, SAID]), row("p2", 1, [10.5, 14, "the gate is closed on sunday and the driver sleeps"], [30, 33, SAID])];
    expect(left(rows, [loud("p1", -10), loud("p2", -30)])).toEqual({ p1: SAID, p2: `the gate is closed on sunday and the driver sleeps ${SAID}` });
  });

  it("two people agree in the same words at once: both did, unless one is far quieter; and nobody knows how loud: both stay", () => {
    const AGREED = "je suis d'accord avec ça";
    const rows = [row("p1", 1, [10, 12, AGREED]), row("p2", 1, [10.6, 12.4, "Je suis d'accord avec ça."])];
    expect(left(rows, [loud("p1", -14), loud("p2", -20)])).toEqual({ p1: AGREED, p2: "Je suis d'accord avec ça." });
    expect(left(rows, [part("p1", 1, 0, 60), part("p2", 1, 0, 60)])).toEqual({ p1: AGREED, p2: "Je suis d'accord avec ça." });
    expect(left(rows, [loud("p1", -14), part("p2", 1, 0, 60)])).toEqual({ p1: AGREED, p2: "Je suis d'accord avec ça." });
    expect(left(rows, [loud("p1", -14), loud("p2", -25)])).toEqual({ p1: AGREED, p2: "" });
  });

  it("everybody says yes at once: every yes stays, unless it is far quieter than the other", () => {
    const rows = [row("p1", 1, [10, 10.5, "Yes."]), row("p2", 1, [10.2, 10.6, "Yes"])];
    expect(left(rows, [loud("p1", -14), loud("p2", -19)])).toEqual({ p1: "Yes.", p2: "Yes" });
    expect(left(rows, [part("p1", 1, 0, 60), part("p2", 1, 0, 60)])).toEqual({ p1: "Yes.", p2: "Yes" });
    expect(left(rows, [loud("p1", -14), loud("p2", -34)])).toEqual({ p1: "Yes.", p2: "" });
  });

  it("how loud a moment is comes from the stretches in it, and a part with under a second of voice is silent", () => {
    const p = part("p1", 1, 0, 60, { voice: [[0, 2000, -20], [5000, 9000, -40]] });
    expect([levelIn(p, 0, 1000), levelIn(p, 1000, 6000), levelIn(p, 2500, 4000), levelIn(part("p1", 1, 0, 60), 0, 1000)]).toEqual([-20, -30, null, null]);
    expect([null, undefined, 0, 999, 1000].map((ms) => isSilent({ voice_ms: ms }))).toEqual([false, false, true, true, false]);
  });
});

describe("the conversation of a group", () => {
  const people = [person(1, [[0, null, 1]]), person(2, [[0, null, 1]]), person(3, [[0, null, 1]])];
  const parts = [part("p1", 1, 0, 60), part("p2", 1, 0, 60), part("p3", 1, 0, 60)];
  const built = (rows, more = {}) => words.buildAttributedTranscript({ rows, names: NAMES, parts, call: call(60), people, ...more });
  const status = (t) => t.people.map((p) => p.status);

  it("is told in the order it was said, under names and not sides", () => {
    const t = built([row("p1", 1, [2, 4, "Hello"], [20, 22, "Friday then"]), row("p2", 1, [10, 12, "The truck?"]), row("p3", 1)]);
    expect(t.text).toBe("[00:02] Ann: Hello\n[00:10] Bob: The truck?\n[00:20] Ann: Friday then");
    expect(t.sides.map((s) => s.label)).toEqual(["Ann", "Bob", "Cat"]);
    expect(status(t)).toEqual(["SPOKE", "SPOKE", "SAID_NOTHING"]);
  });

  it("without times it is a block for each person, and still their name", () => {
    const t = built([{ side: "p1", part_index: 1, text: "Hello", language: "en", segments: null }, { side: "p2", part_index: 1, text: "Oui", language: "fr", segments: null }]);
    expect(t.timed).toBe(false);
    expect(t.text).toBe("Ann:\n[en] Hello\n\nBob:\n[fr] Oui");
  });

  it("whose phone only overheard somebody else said nothing", () => {
    const across = [-12, -30].map((level, i) => ({ ...parts[i], voice: [[2000, 4500, level]], voice_ms: 2500 }));
    const t = built([row("p1", 1, [2, 4, "The truck is at the gate"]), row("p2", 1, [2.3, 4.2, "the truck is at the gate"])], { parts: [...across, parts[2]] });
    expect(t.turns.map((x) => x.name)).toEqual(["Ann"]);
    expect(status(t)).toEqual(["SPOKE", "SAID_NOTHING", "DELETED"]);
  });

  it("a silent part was sent to nobody, and its person said nothing", () => {
    const silent = [parts[0], { ...parts[1], voice: [], voice_ms: 0 }, { ...parts[2], transcript_status: "PENDING" }];
    expect(status(built([row("p1", 1, [2, 4, "Hello"])], { parts: silent }))).toEqual(["SPOKE", "SAID_NOTHING", "PENDING"]);
    expect(status(built([], { parts: [{ ...parts[0], transcript_status: "FAILED" }], gaps: [{ side: "p1", from_s: 0, to_s: 60, parts: [1] }] })).slice(0, 1)).toEqual(["NOT_TRANSCRIBED"]);
  });
});

describe("a long call", () => {
  const people = [{ side: "p1", name: "Ann", status: "SPOKE" }];
  const line = "[00:02] p1 Ann: we load on Friday and the papers are ready\n";
  const ask = (chars, meta) => summaryPrompt({ transcript: line.repeat(Math.ceil(chars / line.length)).slice(0, chars), meta: { language: "en", ...meta } });

  it("a group's transcript goes whole to twice the length of a call of two, and what does not fit is said", () => {
    expect([60_000, 60_001, 120_000, 120_001].map((n) => [ask(n, {}).cut, ask(n, { people }).cut].map(Boolean))).toEqual([[false, false], [true, false], [true, false], [true, true]]);
    expect(ask(130_000, { people }).cut).toBe("The call was too long to be summarised whole: the end of it is not in this summary. The transcript has everything.");
    expect(ask(130_000, { people, language: "fr" }).cut).toMatch(/^L'appel était trop long .* La transcription contient tout\.$/);
    expect(ask(130_000, { people }).user).toContain("[transcript truncated: 10000 characters omitted]");
  });
});

describe("the summary of a group", () => {
  const answer = (raisedBy) => ({ summary: "They agreed.", key_points: [{ text: "Friday", raised_by: raisedBy }], follow_ups: [] });
  const by = (said, people = NAMES) => callSummary.sanitise(answer(said), { people }).key_points[0].raised_by;

  it("a speaker is read by their code or their whole name, and anything else is nobody: never whoever started the call", () => {
    expect(["p2", "P2", "p2 Bob", "Bob (p2)", "Bob", "bob"].map((x) => by(x))).toEqual(Array(6).fill("p2"));
    expect(["p9", "p1 and p2", "caller", "everybody", "", null, "Bo", "constructor", "p"].map((x) => by(x))).toEqual(Array(9).fill(null));
    expect(by("Ann", { p1: "Ann", p2: "Ann" })).toBeNull();
    // Two people: as ever.
    expect(callSummary.sanitise(answer("everybody")).key_points[0].raised_by).toBe("caller");
  });

  it("what is sent names only people who were on it, or nobody", () => {
    const ok = (v) => callSummary.schemaFor(["p1", "p2"]).safeParse(answer(v)).success;
    expect(["p1", "p2", null, "p3", "caller", undefined].map(ok)).toEqual([true, true, true, false, false, false]);
    expect(["caller", null, "p1"].map((v) => callSummary.schema.safeParse(answer(v)).success)).toEqual([true, false, false]);
  });

  it("the question lists everybody by code and name, and what is known of them", () => {
    const { system, user } = summaryPrompt({
      transcript: "[00:02] p1 Ann: Hello",
      meta: {
        language: "fr", startedBy: "p1", reviewed: false, durationSeconds: 600,
        people: [{ side: "p1", name: "Ann", status: "SPOKE" }, { side: "p2", name: "Bob", status: "SAID_NOTHING" }, { side: "p3", name: null, status: "NOT_RECORDED" }],
      },
    });
    expect(user).toContain("Group call, 3 people: p1 Ann (started the call), p2 Bob (said nothing), p3 (name not known) (was not recorded)");
    expect(system).toContain("an internal voice call between 3 colleagues");
    expect(system).toContain('("p1", "p2", "p3")');
    expect(system).toContain("nobody edits it");
    expect(`${system}${user}`).not.toMatch(/"caller"|CALLER|callee|two employees|undefined/);
  });
});
