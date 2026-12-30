/**
 * The stronger noise filter: which device gets it, and what a call does when it
 * turns out too slow or silent. How well it filters is measured outside (guide
 * of group calls, chapter G6); jsdom has no sound.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_SHARE, resetStrongFilter, strongFilter, strongFilterFailed, strongFilterTry, watchForLag, type MakeFilter,
} from "./noise-strong";
import { applyNoiseSuppression, type NoiseDeps } from "./noise-suppression";

const make: MakeFilter = async () => ({}) as never;

beforeEach(resetStrongFilter);

describe("which device gets the stronger filter", () => {
  it("one that is fast enough, tried once for the page", async () => {
    const measure = vi.fn(async () => 0.1);
    expect(await strongFilter({ load: async () => make, measure })).toBe(make);
    expect(await strongFilter({ load: async () => make, measure })).toBe(make);
    expect(measure).toHaveBeenCalledTimes(1);
    expect(strongFilterTry()).toEqual({ used: true, share: 0.1, reason: null });
  });

  it("a slow first try is made once more, and the second one counts", async () => {
    const measure = vi.fn().mockResolvedValueOnce(MAX_SHARE + 0.1).mockResolvedValueOnce(MAX_SHARE);
    expect(await strongFilter({ load: async () => make, measure })).toBe(make);
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it("a device that is too slow keeps today's filter, and says why", async () => {
    expect(await strongFilter({ load: async () => make, measure: async () => 0.5 })).toBeNull();
    expect(strongFilterTry()).toEqual({ used: false, share: 0.5, reason: "too_slow" });
  });

  it("no sound out of it is not a pass", async () => {
    expect(await strongFilter({ load: async () => make, measure: async () => null })).toBeNull();
    expect(strongFilterTry().reason).toBe("no_sound");
  });

  it("a download that failed is tried again at the next call", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValueOnce(make);
    expect(await strongFilter({ load, measure: async () => 0.1 })).toBeNull();
    expect(strongFilterTry().reason).toBe("Failed to fetch");
    expect(await strongFilter({ load, measure: async () => 0.1 })).toBe(make);
  });

  it("one that failed in a call is not offered again on this page", async () => {
    await strongFilter({ load: async () => make, measure: async () => 0.1 });
    strongFilterFailed("fell_behind");
    expect(await strongFilter({ load: async () => make, measure: async () => 0.1 })).toBeNull();
    expect(strongFilterTry()).toEqual({ used: false, share: 0.1, reason: "fell_behind" });
  });
});

describe("watchForLag", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** A sound clock that runs at `speed` of the wall's. */
  function clocks(speed: { now: number }, state = { running: true }) {
    let wall = 0;
    let audio = 0;
    const onLag = vi.fn();
    const stop = watchForLag({ audioTime: () => audio, wallTime: () => wall, running: () => state.running, onLag });
    const pass = (seconds: number) => {
      for (let i = 0; i < seconds; i += 1) {
        wall += 1_000;
        audio += speed.now;
        vi.advanceTimersByTime(1_000);
      }
    };
    return { onLag, stop, pass, jump: (ms: number) => { wall += ms; } };
  }

  it("a clock that keeps time is left alone", () => {
    const c = clocks({ now: 1 });
    c.pass(120);
    expect(c.onLag).not.toHaveBeenCalled();
  });

  it("a clock that runs late for two windows is said once", () => {
    const c = clocks({ now: 0.9 });
    c.pass(7);
    expect(c.onLag).not.toHaveBeenCalled();
    c.pass(60);
    expect(c.onLag).toHaveBeenCalledTimes(1);
  });

  it("one late window between good ones is a passing thing", () => {
    const speed = { now: 1 };
    const c = clocks(speed);
    c.pass(4);
    speed.now = 0.8;
    c.pass(4);
    speed.now = 1;
    c.pass(40);
    expect(c.onLag).not.toHaveBeenCalled();
  });

  it("a page that slept, or a context that is stopped, proves nothing", () => {
    const state = { running: true };
    const speed = { now: 1 };
    const c = clocks(speed, state);
    c.pass(3);
    c.jump(60_000);
    c.pass(8);
    state.running = false;
    speed.now = 0;
    c.pass(30);
    expect(c.onLag).not.toHaveBeenCalled();
  });

  it("stops when told", () => {
    const c = clocks({ now: 0.5 });
    c.stop();
    c.pass(30);
    expect(c.onLag).not.toHaveBeenCalled();
  });
});

/* ── In the call's graph ─────────────────────────────────────────────────── */

type FakeNode = { name: string; to: FakeNode[]; destroyed: boolean };

/** A graph that remembers its wires. `gives[name]` is the level a node puts out. */
function fakeGraph(gives: Record<string, number>) {
  const all: FakeNode[] = [];
  const node = (name: string, extra: object = {}): never => {
    const n = {
      name, to: [] as FakeNode[], destroyed: false,
      connect(other: FakeNode) { n.to.push(other); return other; },
      disconnect(other?: FakeNode) {
        if (other && !n.to.includes(other)) throw new Error("not connected");
        n.to = other ? n.to.filter((x) => x !== other) : [];
      },
      destroy() { n.destroyed = true; },
      ...extra,
    };
    all.push(n);
    return n as never;
  };
  const ctx = {
    state: "running", sampleRate: 48_000, currentTime: 0,
    audioWorklet: { addModule: async () => {} },
    close: vi.fn(async () => {}),
    createMediaStreamSource: () => node("mic"),
    createMediaStreamDestination: () => node("sink", { stream: { getAudioTracks: () => [{ kind: "audio" }] } }),
    createGain: () => {
      const g = { value: 1, setValueAtTime(v: number) { g.value = v; }, linearRampToValueAtTime(v: number) { g.value = v; } };
      return node("gain", { gain: g });
    },
    createAnalyser: () => {
      const a = node("analyser", {
        fftSize: 8,
        getFloatTimeDomainData(buf: Float32Array) {
          const from = all.find((n) => n.to.includes(a as never));
          buf.fill(from ? (gives[from.name] ?? 0) : 0);
        },
      }) as unknown as FakeNode;
      return a as never;
    },
  };
  /** The filters whose sound reaches the call. */
  const heard = () => all
    .filter((n) => n.name === "rnnoise" || n.name === "strong")
    .filter((n) => n.to.some((g) => g.name === "gain" && (g as never as { gain: { value: number } }).gain.value > 0 && g.to.some((s) => s.name === "sink")))
    .filter((n) => all.find((m) => m.name === "mic")!.to.includes(n))
    .map((n) => n.name);
  return { ctx: ctx as unknown as AudioContext, node, heard, all };
}

const mic = { getAudioTracks: () => [{ kind: "audio" }], getTracks: () => [] } as unknown as MediaStream;

function run(gives: Record<string, number>, over: Partial<NoiseDeps> = {}) {
  const g = fakeGraph(gives);
  const onSilent = vi.fn();
  const result = applyNoiseSuppression(mic, {
    createContext: () => g.ctx,
    loadUrls: async () => ({ workletUrl: "w", wasmUrl: "a", wasmSimdUrl: "b" }),
    loadLib: async () => ({
      loadRnnoise: async () => new ArrayBuffer(1),
      RnnoiseWorkletNode: class { constructor() { return g.node("rnnoise"); } } as never,
    }),
    loadStrong: async () => async () => g.node("strong"),
    ...over,
  }, { onSilent });
  return { ...g, onSilent, result };
}

describe("the move from one filter to the other, in the call", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

  it("today's filter is on at once, and the stronger one takes its place", async () => {
    const c = run({ mic: 0.2, rnnoise: 0.1, strong: 0.1 });
    const res = await c.result;
    expect(res.status).toBe("on");
    expect(c.heard()).toEqual(["rnnoise"]);
    await pass(1_000);
    expect(c.heard()).toEqual(["strong"]);
    expect(c.all.filter((n) => n.name === "rnnoise").every((n) => n.destroyed)).toBe(true);
    res.stop();
    expect(c.all.filter((n) => n.name === "strong").every((n) => n.destroyed)).toBe(true);
    expect(c.ctx.close).toHaveBeenCalled();
  });

  it("a device that keeps today's filter keeps it", async () => {
    const c = run({ mic: 0.2, rnnoise: 0.1 }, { loadStrong: async () => null });
    await c.result;
    await pass(10_000);
    expect(c.heard()).toEqual(["rnnoise"]);
    expect(c.onSilent).not.toHaveBeenCalled();
  });

  it("a stronger filter that never gives sound is dropped, and the call never hears it", async () => {
    const c = run({ mic: 0.2, rnnoise: 0.1, strong: 0 });
    await c.result;
    await pass(10_000);
    expect(c.heard()).toEqual(["rnnoise"]);
    expect(c.all.filter((n) => n.name === "strong").every((n) => n.destroyed)).toBe(true);
  });

  it("a muted microphone waits: nothing changes until there is sound", async () => {
    const gives: Record<string, number> = { mic: 0, rnnoise: 0, strong: 0 };
    const c = run(gives);
    await c.result;
    await pass(30_000);
    expect(c.heard()).toEqual(["rnnoise"]);
    Object.assign(gives, { mic: 0.2, rnnoise: 0.1, strong: 0.1 });
    await pass(1_000);
    expect(c.heard()).toEqual(["strong"]);
  });

  it("the stronger filter goes silent over speech: today's filter comes back, the call keeps a filter", async () => {
    const gives: Record<string, number> = { mic: 0, rnnoise: 0.1, strong: 0.1 };
    const c = run(gives);
    await c.result;
    gives.mic = 0.005; // sound, not yet speech: the watch has not been satisfied
    await pass(1_000);
    expect(c.heard()).toEqual(["strong"]);
    Object.assign(gives, { mic: 0.2, strong: 0 });
    await pass(4_000);
    expect(c.heard()).toEqual(["rnnoise"]);
    expect(strongFilterTry().reason).toBe("silent_output");
    expect(c.onSilent).not.toHaveBeenCalled();
  });

  it("the sound thread falls behind: today's filter comes back", async () => {
    const c = run({ mic: 0.2, rnnoise: 0.1, strong: 0.1 });
    await c.result;
    await pass(1_000);
    expect(c.heard()).toEqual(["strong"]);
    await pass(12_000); // currentTime stands still in this graph
    expect(c.heard()).toEqual(["rnnoise"]);
    expect(strongFilterTry().reason).toBe("fell_behind");
  });

  it("the call ends while the stronger filter is on its way: nothing is left behind", async () => {
    let give: (m: MakeFilter) => void = () => {};
    const c = run({ mic: 0.2, rnnoise: 0.1, strong: 0.1 }, { loadStrong: () => new Promise((r) => { give = r; }) });
    const res = await c.result;
    res.stop();
    give(async () => c.node("strong"));
    await pass(5_000);
    expect(c.heard()).toEqual([]);
    expect(c.all.filter((n) => n.name === "strong").every((n) => n.destroyed)).toBe(true);
  });
});
