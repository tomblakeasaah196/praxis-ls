/**
 * When a call goes on hold and when it comes off it (owner, 29/12/2026, point
 * 18). The sign is always "the microphone stopped", never "the page is hidden".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MicWatch } from "./call-mic-watch";

/** What the microphone gives: zeros or not. A clone gives what its source does. */
let sound = true;
class Track {
  muted = false;
  enabled = true;
  readyState = "live";
  clones: Track[] = [];
  clone() {
    const t = new Track();
    this.clones.push(t);
    return t;
  }
  stop() {
    this.readyState = "ended";
  }
}
function fakeContext() {
  return {
    state: "running",
    get currentTime() { return Date.now() / 1000; },
    resume: vi.fn(async () => {}),
    createMediaStreamSource: (stream: { tracks: Track[] }) => ({ connect: (to: { from: Track }) => { to.from = stream.tracks[0]; }, disconnect: () => {} }),
    createAnalyser: () => ({
      from: null as Track | null,
      fftSize: 2048,
      getFloatTimeDomainData(out: Float32Array) { out.fill(sound && this.from?.enabled ? 0.001 : 0); },
    }),
  };
}

let visible = "visible";
const show = (on: boolean) => {
  visible = on ? "visible" : "hidden";
  document.dispatchEvent(new Event("visibilitychange"));
};

function watch({ handheld = true, context = fakeContext() as unknown as AudioContext | null } = {}) {
  let track = new Track();
  const said: string[] = [];
  const at = Date.now();
  const say = (what: string) => said.push(`${Date.now() - at} ${what}`);
  const world = {
    said, context,
    get track() { return track; },
    /** What the server and the device answer. */
    holds: true, heard: true, opens: true as boolean | "muted",
    say: said,
  };
  const w = new MicWatch({
    handheld,
    track: () => track as unknown as MediaStreamTrack,
    context: () => context,
    hold: async () => {
      say("hold");
      if (world.heard && world.holds) w.setAway(true);
      return world.holds;
    },
    resume: async () => {
      say("resume");
      if (world.heard) w.setAway(false);
    },
    view: (v) => say(v.out ? (v.mic ? "out, still heard" : "out") : "in"),
    reopen: async () => {
      say("reopen");
      if (!world.opens) return false;
      track = new Track();
      track.muted = world.opens === "muted";
      return true;
    },
    needsTap: (on) => say(on ? "tap" : "no tap"),
  });
  made.push(w);
  return Object.assign(world, { w });
}
const made: MicWatch[] = [];
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
  sound = true;
  visible = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visible as DocumentVisibilityState);
  vi.stubGlobal("MediaStream", class { constructor(public tracks: Track[]) {} });
});
afterEach(() => {
  for (const w of made.splice(0)) w.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a phone", () => {
  it("another app takes the microphone: the server knows at once, and it is a hold after three seconds", async () => {
    const t = watch();
    await wait(5_000);
    expect(t.said).toEqual([]);
    sound = false;
    show(false);
    // Before anything is measured: the phone may freeze the page right now.
    expect(t.said).toEqual(["5000 out"]);
    await wait(10_000);
    expect(t.said).toEqual(["5000 out", "8500 hold"]);
  });

  it("comes back by itself when the microphone gives sound again, in view or not", async () => {
    const t = watch();
    sound = false;
    show(false);
    await wait(20_000);
    expect(t.said).toEqual(["0 out", "3500 hold"]);
    sound = true;
    await wait(600);
    expect(t.said.slice(2)).toEqual(["20500 resume"]);
  });

  it("out of view with a microphone that works is no hold, and the server is told that too", async () => {
    const t = watch();
    show(false);
    await wait(60_000);
    expect(t.said).toEqual(["0 out", "3000 out, still heard"]);
    show(true);
    await wait(5_000);
    expect(t.said.slice(2)).toEqual(["60000 in"]);
  });

  it("in view, exact silence is a headset's mute button and nothing else", async () => {
    const t = watch();
    sound = false;
    await wait(60_000);
    expect(t.said).toEqual([]);
  });

  it("the person's own Mute is never a hold: it listens to a copy that stays on", async () => {
    const t = watch();
    t.track.enabled = false;
    show(false);
    await wait(10_000);
    expect(t.said).toEqual(["0 out", "3000 out, still heard"]);
  });

  it("an iPhone says it itself: muted, ended, or an interrupted audio session", async () => {
    const byMute = watch();
    byMute.opens = "muted";
    byMute.track.muted = true;
    await wait(3_500);
    expect(byMute.said).toContain("3500 hold");
    byMute.w.stop();

    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { audioSession: { state: "interrupted" } }));
    const bySession = watch();
    await wait(3_500);
    expect(bySession.said).toContain("3500 hold");
  });

  it("back in view with the track still muted, the microphone is opened again", async () => {
    const t = watch();
    show(false);
    t.track.muted = true;
    await wait(30_000);
    expect(t.said).toEqual(["0 out", "3500 hold"]);
    show(true);
    await wait(3_000);
    expect(t.said.slice(2)).toEqual(["30000 in", "31000 reopen", "31500 resume"]);
  });

  it("one button only when that did not help, and the tap brings it back", async () => {
    const t = watch();
    show(false);
    t.track.muted = true;
    t.opens = "muted";
    await wait(10_000);
    show(true);
    await wait(20_000);
    // Opened once, not over and over: an iPhone asks the person each time.
    expect(t.said.slice(2)).toEqual(["10000 in", "11000 reopen", "13000 tap"]);
    t.opens = true;
    await t.w.tapped();
    expect(t.said.slice(5)).toEqual(["30000 no tap", "30000 reopen", "30000 resume"]);
  });

  it("still in another call when they tap: the button stays", async () => {
    const t = watch();
    show(false);
    t.track.muted = true;
    t.opens = "muted";
    await wait(10_000);
    show(true);
    await wait(5_000);
    await t.w.tapped();
    expect(t.said.slice(-3)).toEqual(["15000 no tap", "15000 reopen", "15000 tap"]);
  });

  it("nobody can be told: it asks again until the server has heard", async () => {
    const t = watch();
    t.heard = false;
    sound = false;
    show(false);
    await wait(10_000);
    expect(t.said).toEqual(["0 out", "3500 hold", "6500 hold", "9500 hold"]);
    t.heard = true;
    await wait(10_000);
    expect(t.said).toHaveLength(5);
  });

  it("a call that cannot go on hold is not asked again until the microphone has been back", async () => {
    const t = watch();
    t.holds = false;
    sound = false;
    show(false);
    await wait(20_000);
    expect(t.said).toEqual(["0 out", "3500 hold"]);
    sound = true;
    await wait(1_000);
    sound = false;
    await wait(5_000);
    expect(t.said.filter((s) => s.endsWith("hold"))).toHaveLength(2);
  });

  it("the page was asleep: it reads again before it says anything", async () => {
    const t = watch();
    sound = false;
    show(false);
    await wait(1_000);
    // Frozen for a minute, then awake with the microphone back.
    vi.setSystemTime(Date.now() + 60_000);
    sound = true;
    await wait(2_000);
    expect(t.said).toEqual(["0 out"]);
  });

  it("a page being closed is not a page out of view", async () => {
    const t = watch();
    show(false);
    t.w.pageGone();
    show(false);
    await wait(10_000);
    expect(t.said).toEqual(["0 out", "0 in"]);
  });
});

describe("a computer", () => {
  it("behind another window or tab nothing changes, whatever the microphone gives", async () => {
    const t = watch({ handheld: false });
    sound = false;
    show(false);
    await wait(54_000);
    expect(t.said).toEqual([]);
  });

  it("a microphone that was pulled out and has another in its place is no hold", async () => {
    const t = watch({ handheld: false });
    t.track.readyState = "ended";
    await wait(10_000);
    expect(t.said).toEqual(["1500 reopen"]);
  });

  it("with none left it is a hold, until one is plugged in", async () => {
    const devices = new EventTarget();
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { mediaDevices: devices }));
    const t = watch({ handheld: false });
    t.opens = false;
    t.track.readyState = "ended";
    await wait(8_000);
    expect(t.said).toEqual(["1500 reopen", "3500 hold", "4500 reopen", "6500 tap"]);
    t.opens = true;
    devices.dispatchEvent(new Event("devicechange"));
    await wait(3_000);
    expect(t.said.slice(4)).toEqual(["9000 reopen", "9500 no tap", "9500 resume"]);
  });
});
