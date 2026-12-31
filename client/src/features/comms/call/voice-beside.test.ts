import { describe, expect, it } from "vitest";
import type { Pace } from "./group-show-stage";
import { BrokenVoices, PicturePace } from "./picture-pace";
import { BACK_S, LATE_S, OWN_MS, SETTLED_MS, VoiceBeside, type HeardBeside } from "./voice-beside";

/** A second of sound, as Chrome counts it: samples, and blocks of 20 ms. */
const S = 48_000;

/** A call that has been going on for a minute, heard twice a second. */
function call({ broken = 0, wait = 0.04 } = {}) {
  const it = { made: broken * 60 * S, all: 60 * S, waited: wait * 60 * S, sounds: 60 * S };
  const judge = new VoiceBeside();
  const line = { broken, wait };
  let voices = new BrokenVoices();
  let at = 1_000_000;
  let pace: Pace = "slow";
  const heard = (): number | null => {
    at += 500;
    it.all += S / 2;
    it.sounds += S / 2;
    it.made += (line.broken * S) / 2;
    it.waited += (line.wait * S) / 2;
    const now: HeardBeside = { ...it };
    return judge.harmed(now, voices.worst(new Map([["bob", now]]), at), pace, at);
  };
  return {
    line,
    /** What is said of it at the end of so many seconds. */
    for: (seconds: number): number | null => { let last: number | null = null; for (let i = 0; i < seconds * 2; i += 1) last = heard(); return last; },
    goes: (to: Pace) => { pace = to; },
    anotherPicture: (after: number) => { at += after; voices = new BrokenVoices(); it.all += after * 48; it.sounds += after * 48; it.waited += line.wait * after * 48; },
    newTrack: () => { Object.assign(it, { made: 0, all: 0, waited: 0, sounds: 0 }); },
    /** With the pace that listens to it: what the picture does for so many seconds. */
    paced: (seconds: number) => {
      const p = new PicturePace(false, at);
      const seen: Pace[] = [];
      for (let i = 0; i < seconds * 2; i += 1) {
        pace = p.now;
        p.hear(heard(), 300_000, at);
        if (seen[seen.length - 1] !== p.now) seen.push(p.now);
      }
      return seen;
    },
  };
}

describe("the voice of a call of two, beside a picture", () => {
  it("is not harmed while it is what it was", () => {
    const c = call();
    expect(c.for(1)).toBeNull();
    expect(c.for(60)).toBe(0);
  });

  it("a voice the picture breaks is judged as in a group", () => {
    const c = call();
    c.for(5);
    c.line.broken = 0.05;
    expect(c.for(5)).toBeCloseTo(0.05);
  });

  it("a line that breaks the voice by itself is not held against the picture", () => {
    const c = call({ broken: 0.05 });
    expect(c.for(5)).toBe(0);
    // A little more is still the line; more than twice as much is not.
    c.line.broken = 0.09;
    expect(c.for(5)).toBe(0);
    c.line.broken = 0.12;
    expect(c.for(5)).toBeCloseTo(0.12);
    expect(call({ broken: 0.05 }).paced(120)).toEqual(["slow"]);
  });

  it("a voice that comes late is taken for a broken one, but not in the first seconds of a picture", () => {
    const c = call();
    c.line.wait = 0.04 + LATE_S + 0.1;
    expect(c.for(SETTLED_MS / 1000 - 1)).toBe(0);
    expect(c.for(3)).toBeGreaterThan(0.03);
    c.line.wait = 0.04 + LATE_S - 0.1;
    expect(c.for(5)).toBe(0);
  });

  it("late on a line that is always late says nothing", () => {
    const c = call({ wait: 0.5 });
    expect(c.for(30)).toBe(0);
  });

  it("while the picture stands still, a voice that is not back at its own pace keeps it still", () => {
    const c = call();
    c.line.wait = 1;
    expect(c.paced(50)).toEqual(["slow", "paused"]);
    c.line.wait = 0.04 + BACK_S + 0.05;
    expect(c.paced(1)).toEqual(["slow"]);
    c.goes("paused");
    c.for(5);
    expect(c.for(20)).toBeGreaterThan(0.03);
    c.line.wait = 0.04 + BACK_S - 0.05;
    expect(c.for(5)).toBe(0);
  });

  it("after a minute without the picture, what is heard is the line's own", () => {
    const c = call();
    c.for(5);
    c.line.broken = 0.2;
    c.goes("paused");
    expect(c.for(OWN_MS / 1000 - 2)).toBeCloseTo(0.2);
    expect(c.for(4)).toBe(0);
    c.goes("slow");
    expect(c.for(20)).toBe(0);
  });

  it("another picture later in the call begins with what is known of the line", () => {
    const c = call();
    c.for(5);
    c.line.wait = 1;
    c.for(30);
    c.anotherPicture(60_000);
    expect(c.for(SETTLED_MS / 1000 - 1)).toBe(0);
    expect(c.for(3)).toBeGreaterThan(0.03);
  });

  it("a call that has just begun is no measure: its first sounds always stumble", () => {
    const judge = new VoiceBeside();
    const one = (seconds: number, made: number): HeardBeside => ({ made: made * S, all: seconds * S, waited: 0, sounds: seconds * S });
    judge.harmed(one(1, 0.4), null, "slow", 0);
    expect(judge.harmed(one(3, 0.5), 0.05, "slow", 2_000)).toBe(0.05);
  });

  it("another track, after a cut, is counted from its beginning", () => {
    const c = call();
    c.for(20);
    c.newTrack();
    expect(c.for(1)).toBeNull();
    expect(c.for(10)).toBe(0);
  });
});
