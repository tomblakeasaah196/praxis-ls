/**
 * The ringback's own clock (CALL-04): one quiet tone every five seconds while
 * the call is `outgoing`, silenced at once on any other phase.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  syncRingback, stopRingback, isRingbackPlaying, ringbackWanted, setRingbackContextForTest,
  RINGBACK_HZ, RINGBACK_PERIOD_MS,
} from "./ringback";

type FakeOsc = { frequency: { value: number }; started: number; stopped: number[]; onended: null | (() => void) };

function fakeContext() {
  const oscs: FakeOsc[] = [];
  const param = () => ({
    setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), cancelScheduledValues: vi.fn(),
  });
  const ac = {
    state: "running",
    currentTime: 10,
    destination: {},
    resume: vi.fn(async () => {}),
    createOscillator() {
      const o: FakeOsc & Record<string, unknown> = {
        type: "sine", frequency: { value: 0 }, started: -1, stopped: [], onended: null,
        connect: vi.fn(),
        start(t: number) { o.started = t; },
        stop(t: number) { o.stopped.push(t); },
      };
      oscs.push(o);
      return o;
    },
    createGain() {
      return { gain: param(), connect: vi.fn() };
    },
  };
  return { ac: ac as unknown as AudioContext, oscs };
}

describe("ringback", () => {
  let fake: ReturnType<typeof fakeContext>;
  beforeEach(() => {
    vi.useFakeTimers();
    fake = fakeContext();
    setRingbackContextForTest(() => fake.ac);
  });
  afterEach(() => {
    setRingbackContextForTest(null);
    vi.useRealTimers();
  });

  it("is wanted only while the caller waits for an answer", () => {
    expect(ringbackWanted("outgoing")).toBe(true);
    for (const p of ["idle", "dialing", "incoming", "connecting", "in_call", "ended"] as const) {
      expect(ringbackWanted(p)).toBe(false);
    }
  });

  it("starts with a tone at once, then one every period, at the standard pitch", () => {
    syncRingback("outgoing");
    expect(isRingbackPlaying()).toBe(true);
    expect(fake.oscs).toHaveLength(1);
    expect(fake.oscs[0].frequency.value).toBe(RINGBACK_HZ);
    vi.advanceTimersByTime(RINGBACK_PERIOD_MS * 2);
    expect(fake.oscs).toHaveLength(3);
  });

  it("is idempotent: the same phase twice is one ringback", () => {
    syncRingback("outgoing");
    syncRingback("outgoing");
    vi.advanceTimersByTime(RINGBACK_PERIOD_MS);
    expect(fake.oscs).toHaveLength(2);
  });

  it("stops at once on answer, cutting a tone that is still sounding", () => {
    syncRingback("outgoing");
    syncRingback("connecting");
    expect(isRingbackPlaying()).toBe(false);
    // The sounding tone was told to stop now, not at the end of its 1.5 s.
    expect(fake.oscs[0].stopped).toContain(10);
    vi.advanceTimersByTime(RINGBACK_PERIOD_MS * 3);
    expect(fake.oscs).toHaveLength(1);
  });

  it("stops on decline, no answer or cancel (ended / idle)", () => {
    for (const p of ["ended", "idle"] as const) {
      syncRingback("outgoing");
      syncRingback(p);
      expect(isRingbackPlaying()).toBe(false);
    }
  });

  it("is silent, not broken, where there is no audio", () => {
    setRingbackContextForTest(() => null);
    expect(() => syncRingback("outgoing")).not.toThrow();
    stopRingback();
    expect(isRingbackPlaying()).toBe(false);
  });
});
