/** The voices come first: when the picture gives way, and when it comes back. */
import { describe, expect, it } from "vitest";
import { BrokenVoices, CLEAN_MS, FIRST_MS, LineSpeed, MOST_CLEAN_MS, OVER_MS, PicturePace, SHARP_NEEDS } from "./picture-pace";

const FAST = 2 * SHARP_NEEDS;
/** Once a second, as the engine looks; what it said each time it changed. */
function run(pace: PicturePace, seconds: number, at: number, hears: (s: number, now: string) => number | null, speed: number | null = FAST) {
  const said: string[] = [];
  let now = pace.now;
  for (let s = 1; s <= seconds; s += 1) {
    pace.hear(hears(s, pace.now), speed, at + s * 1_000);
    if (pace.now !== now) said.push(`${s}:${(now = pace.now)}`);
  }
  return said;
}

describe("how much of a picture the line carries", () => {
  it("begins with the small one, and a computer gets the sharp one soon, a phone later", () => {
    expect(run(new PicturePace(false, 0), 20, 0, () => 0)).toEqual([`${FIRST_MS / 1000}:full`]);
    expect(run(new PicturePace(true, 0), 20, 0, () => 0)).toEqual([`${CLEAN_MS / 1000}:full`]);
  });

  it("nobody speaking is no trouble", () => {
    expect(run(new PicturePace(false, 0), 5, 0, () => null)).toEqual(["2:full"]);
  });

  it("one moment of trouble changes nothing: a new page came all at once", () => {
    const pace = new PicturePace(false, 0);
    // One burst is seen for as long as a voice is judged over.
    expect(run(pace, 20, 0, (s) => (s >= 5 && s <= 5 + OVER_MS / 1000 ? 0.08 : 0))).toEqual(["2:full"]);
    expect(pace.forVoices).toBe(false);
  });

  it("the sharp one is given up at once when the voices are badly broken", () => {
    const pace = new PicturePace(false, 0);
    expect(run(pace, 6, 0, (s) => (s === 5 ? 0.15 : 0))).toEqual(["2:full", "5:slow"]);
    expect(pace.forVoices).toBe(true);
  });

  it("trouble that goes on: small first, and still when that does not help", () => {
    const pace = new PicturePace(false, 0);
    expect(run(pace, 14, 0, (s) => (s >= 3 ? 0.05 : 0))).toEqual(["2:full", "7:slow", "11:paused"]);
    expect(pace.forVoices).toBe(true);
  });

  it("comes back in the same steps, and each pause makes the next wait twice as long, up to a minute", () => {
    const pace = new PicturePace(false, 0);
    // A line that carries the voices alone and nothing with them.
    const said = run(pace, 400, 0, (_s, now) => (now === "paused" ? 0 : 0.06));
    const pauses = said.filter((x) => x.endsWith("paused")).map((x) => Number.parseInt(x, 10));
    const back = said.filter((x) => x.endsWith("slow")).map((x) => Number.parseInt(x, 10));
    const waits = back.map((b, i) => b - pauses[i]);
    expect(waits.slice(0, 4)).toEqual([10, 20, 40, MOST_CLEAN_MS / 1000]);
    expect(Math.max(...waits)).toBe(MOST_CLEAN_MS / 1000);
  });

  it("a sharp picture that broke the voices is tried again later each time, and the small one stays", () => {
    const pace = new PicturePace(false, 0);
    const said = run(pace, 120, 0, (_s, now) => (now === "full" ? 0.2 : 0));
    expect(said.filter((x) => x.endsWith("full"))).toEqual(["2:full", "13:full", "34:full", "75:full"]);
    expect(said.some((x) => x.endsWith("paused"))).toBe(false);
  });

  it("two minutes without trouble, and what was before is forgotten", () => {
    const pace = new PicturePace(false, 0);
    run(pace, 60, 0, (_s, now) => (now === "full" ? 0.2 : 0));
    run(pace, 200, 60_000, () => 0);
    expect(pace.now).toBe("full");
    pace.hear(0.5, FAST, 261_000);
    expect(run(pace, 12, 261_000, () => 0)).toEqual(["10:full"]);
  });

  it("a line that is too slow for the sharp one is not tried, and it is said why the picture is slow", () => {
    const pace = new PicturePace(false, 0);
    expect(run(pace, 90, 0, () => 0, SHARP_NEEDS / 2)).toEqual([]);
    expect(pace.forVoices).toBe(true);
    // On another line by now.
    expect(run(pace, 3, 90_000, () => 0, FAST)).toEqual(["1:full"]);
    expect(pace.forVoices).toBe(false);
  });

  it("waits for the line's speed, and not for ever: a page that stands still tells nothing", () => {
    expect(run(new PicturePace(false, 0), 20, 0, () => 0, null)).toEqual(["10:full"]);
  });

  it("Show Anyway: it moves, slowly, and is never paused again for this picture", () => {
    const pace = new PicturePace(false, 0);
    run(pace, 14, 0, () => 0.06);
    expect(pace.now).toBe("paused");
    pace.show(14_000);
    expect(pace.now).toBe("slow");
    expect(run(pace, 60, 14_000, () => 0.06)).toEqual([]);
    pace.again(80_000);
    expect(run(pace, 6, 80_000, () => 0.06)).toEqual(["5:paused"]);
  });

  it("another picture on the same line begins small, with what is known of the line", () => {
    const pace = new PicturePace(false, 0);
    run(pace, 5, 0, (_s, now) => (now === "full" ? 0.3 : 0));
    pace.again(6_000);
    expect([pace.now, pace.forVoices]).toEqual(["slow", false]);
    expect(run(pace, 12, 6_000, () => 0)).toEqual(["10:full"]);
  });
});

describe("the part of a voice that was made up", () => {
  const heard = (made: number, all: number) => ({ made, all });

  it("is the worst of them, over the last three seconds only", () => {
    const v = new BrokenVoices();
    expect(v.worst(new Map([["ama", heard(0, 48_000)], ["ben", heard(0, 48_000)]]), 0)).toBeNull();
    expect(v.worst(new Map([["ama", heard(0, 96_000)], ["ben", heard(4_800, 96_000)]]), 1_000)).toBeNull();
    expect(v.worst(new Map([["ama", heard(0, 144_000)], ["ben", heard(4_800, 144_000)]]), 2_000)).toBeCloseTo(0.05);
    expect(v.worst(new Map([["ama", heard(0, 288_000)], ["ben", heard(4_800, 288_000)]]), 5_000)).toBe(0);
  });

  it("begins again with another track, and forgets whoever left", () => {
    const v = new BrokenVoices();
    v.worst(new Map([["ama", heard(9_000, 480_000)]]), 0);
    expect(v.worst(new Map([["ama", heard(0, 96_000)]]), 2_000)).toBeNull();
    expect(v.worst(new Map(), 3_000)).toBeNull();
    expect(v.worst(new Map([["ama", heard(0, 240_000)]]), 5_000)).toBeNull();
  });
});

describe("how fast the line is", () => {
  /** One look more: a frame of so many packets of 1 000 bytes, that took so long. */
  function watch() {
    const line = new LineSpeed();
    const sum = { bytes: 0, packets: 0, frames: 0, seconds: 0 };
    let at = 0;
    const look = (packets: number, seconds: number, frames = 1) => {
      sum.bytes += packets * 1_000;
      sum.packets += packets;
      sum.frames += frames;
      sum.seconds += seconds;
      line.arrived({ ...sum }, (at += 500));
      return line.now();
    };
    return { line, look, wait: (ms: number) => void (at += ms) };
  }

  it("is what a page took to come in, and is not known from a little", () => {
    const { line, look } = watch();
    expect(line.now()).toBeNull();
    expect(look(2, 0.01)).toBeNull();
    expect(look(33, 0.512)).toBe(500_000);
  });

  it("small pictures do not make it look faster: the first packet of each took no time", () => {
    // Four packets with three waits, on a line of a megabit.
    expect(watch().look(4, 3 * 0.008)).toBeCloseTo(1_000_000);
  });

  it("a page in the middle of its way is waited for", () => {
    const { look } = watch();
    expect(look(30, 0, 0)).toBeNull();
    expect(look(21, 0.8)).toBe(500_000);
  });

  it("a fast look is believed when nothing slower follows", () => {
    const { look } = watch();
    expect(look(21, 0.05)).toBeNull();
    expect(look(0, 0, 0)).toBeNull();
    expect(look(0, 0, 0)).toBe(3_200_000);
    // The end of a page, whose beginning was counted with the look before.
    const other = watch();
    other.look(40, 0.05);
    expect(other.look(1, 0.7)).toBe(0);
  });

  it("pages that broke on their way do not make a slow line look fast", () => {
    const { look } = watch();
    for (let i = 0; i < 5; i += 1) look(26, 0.4);
    let speed: number | null = 0;
    // Their bytes came, and they never ended: the next one that does has them all.
    for (let i = 0; i < 3; i += 1) {
      for (let k = 0; k < 6; k += 1) look(40, 0, 0);
      speed = look(26, 0.4);
    }
    expect(speed).toBeCloseTo(500_000);
  });

  it("what is over a minute old says nothing any more; another picture on the same line does not begin from nothing", () => {
    const { line, look } = watch();
    look(26, 0.4);
    line.again();
    expect(line.now()).toBe(500_000);
    const old = watch();
    old.look(26, 0.4);
    old.wait(61_000);
    expect(old.look(0, 0, 0)).toBeNull();
    // A browser that does not count it: no line is too slow to try.
    line.untold = true;
    expect(line.now()).toBeGreaterThan(SHARP_NEEDS);
  });
});
