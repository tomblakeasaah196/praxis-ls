/**
 * The chords are the sound the owner chose by ear (29/12/2026, point 20), so
 * they are checked against his recipe written out in full, sample by sample.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildChords, chordsPlaying, setChordsContextForTest, syncChords, CHORDS_RATE as SR } from "./call-chords";

const CHORDS = [[60, 64, 67, 71, 76], [57, 60, 64, 67, 72], [53, 57, 60, 64, 69], [55, 59, 62, 64, 71]];
const hz = (n: number) => 440 * 2 ** ((n - 69) / 12);
const sin = (f: number, t: number, shift = 0) => Math.sin(2 * Math.PI * f * t + shift);

/** The recipe, as it was written, at one moment of the loop. */
function pad(at: number): number {
  let sum = 0;
  CHORDS.forEach((chord, c) => chord.forEach((note, i) => {
    // What runs past 20 s continues over the start.
    for (const t of [at - 5 * c, at - 5 * c + 20]) {
      if (t < 0 || t >= 7) continue;
      const volume = Math.min(1, t / 1.6) ** 2 * Math.min(1, (7 - t) / 2.4) ** 1.5 * (i === 0 ? 0.9 : 0.6);
      for (const [tune, shift] of [[1, 0], [1.0018, 1.1]]) {
        const f = hz(note) * tune;
        sum += volume * (sin(f, t, shift) + 0.28 * sin(2 * f, t, shift) + 0.08 * sin(3 * f, t, shift));
      }
    }
  }));
  return sum;
}
function bells(at: number): number {
  let sum = 0;
  CHORDS.forEach((chord, c) => [1, 3, 4, 5, 4, 3, 2, 3].forEach((which, b) => {
    for (const t of [at - 5 * c - 0.625 * b, at - 5 * c - 0.625 * b + 20]) {
      if (t < 0 || t >= 3.2) continue;
      const f = hz(chord[which - 1] + (which === 1 ? 12 : 0));
      sum += (sin(f, t) + 0.22 * Math.exp(-3 * t) * sin(2 * f, t) + 0.06 * Math.exp(-6 * t) * sin(3 * f, t))
        * 0.55 * Math.min(1, t / 0.012) * Math.exp(-1.9 * t);
    }
  }));
  return sum;
}
const db = (x: number) => 20 * Math.log10(x);
const correlation = (a: number[], b: number[]) => {
  const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0);
  return dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b));
};

let loop: Float32Array;
beforeAll(async () => {
  loop = await buildChords(async () => {});
});

describe("the sound", () => {
  it("is twenty seconds, peaks at -13 dB and averages about -25", () => {
    expect(loop).toHaveLength(20 * SR);
    let peak = 0;
    let power = 0;
    for (const s of loop) {
      peak = Math.max(peak, Math.abs(s));
      power += s * s;
    }
    expect(db(peak)).toBeCloseTo(-13, 3);
    expect(db(Math.sqrt(power / loop.length))).toBeGreaterThan(-26.5);
    expect(db(Math.sqrt(power / loop.length))).toBeLessThan(-23.5);
  });

  it("is the recipe: pad and bells in it, in their proportion, at every moment", () => {
    // Both peaks are needed for the proportion; they are read off the recipe.
    let padPeak = 0;
    let bellPeak = 0;
    for (let i = 0; i < loop.length; i += 3) {
      padPeak = Math.max(padPeak, Math.abs(pad(i / SR)));
      bellPeak = Math.max(bellPeak, Math.abs(bells(i / SR)));
    }
    const want: number[] = [];
    const got: number[] = [];
    for (let i = 7; i < loop.length; i += 331) {
      want.push((0.8 * pad(i / SR)) / padPeak + (0.45 * bells(i / SR)) / bellPeak);
      got.push(loop[i]);
    }
    expect(correlation(want, got)).toBeGreaterThan(0.99999);
  }, 30_000);

  it("has no seam: the last chord runs on over the start", () => {
    const steps = Array.from({ length: 2_000 }, (_, i) => Math.abs(loop[i + 1] - loop[i]));
    expect(Math.abs(loop[0] - loop[loop.length - 1])).toBeLessThan(Math.max(...steps) * 1.5);
    // Not a silence that swells: the chord before is still there.
    expect(Math.max(...loop.slice(0, 2_400).map(Math.abs))).toBeGreaterThan(0.02);
  });
});

describe("when it plays", () => {
  const context = () => {
    const param = () => ({ setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(), setTargetAtTime: vi.fn() });
    const source = { buffer: null as unknown, loop: false, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
    const gain = { gain: param(), connect: vi.fn() };
    return {
      source, gain,
      made: 0,
      state: "running", currentTime: 10, destination: {}, resume: async () => {},
      createBuffer: (_c: number, n: number, rate: number) => ({ rate, getChannelData: () => new Float32Array(n) }),
      createBufferSource() { this.made += 1; return source; },
      createGain: () => gain,
    };
  };
  afterEach(() => setChordsContextForTest(null));

  it("loops, comes in over a second, and stops when they are back", async () => {
    const ac = context();
    setChordsContextForTest(() => ac as unknown as AudioContext);
    syncChords(true);
    syncChords(true);
    await vi.waitFor(() => expect(chordsPlaying()).toBe(true), { timeout: 10_000 });
    expect(ac.made).toBe(1);
    expect(ac.source.loop).toBe(true);
    expect(ac.gain.gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, 11);
    syncChords(false);
    expect(chordsPlaying()).toBe(false);
    expect(ac.source.stop).toHaveBeenCalled();
  }, 15_000);

  it("they are back before it was ready: it never starts", async () => {
    const ac = context();
    setChordsContextForTest(() => ac as unknown as AudioContext);
    syncChords(true);
    syncChords(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(ac.source.start).not.toHaveBeenCalled();
  });
});
