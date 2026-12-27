/**
 * Who is speaking (owner, 26/12/2026): the loudness becomes four steps, goes up
 * at once and down gently, is read only while a call screen shows it, and is
 * gone the moment the call is not live.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const S = vi.hoisted(() => ({ read: vi.fn(async () => ({ me: 0, peer: 0 })) }));
vi.mock("./call-session", () => ({ readCallVoice: () => S.read() }));

import { settle, SILENT, useCallVoices, voiceStep } from "./call-voice";
import { readVoiceLevels } from "./call-engine";

describe("the steps", () => {
  it("a quiet room is still, and speech has three sizes", () => {
    expect([0, 0.005, 0.02, 0.06, 0.4].map(voiceStep)).toEqual([0, 0, 1, 2, 3]);
  });

  it("rises at once and falls one step at a time", () => {
    expect(settle(0, 3)).toBe(3);
    expect(settle(3, 0)).toBe(2);
    expect(settle(1, 0)).toBe(0);
    expect(settle(0, 0)).toBe(0);
  });
});

describe("reading both sides from one getStats report", () => {
  const report = (rows: Record<string, unknown>[]) => new Map(rows.map((r, i) => [String(i), r]));

  it("my microphone is the media source, theirs is what arrives", () => {
    expect(readVoiceLevels(report([
      { type: "media-source", kind: "audio", audioLevel: 0.2 },
      { type: "inbound-rtp", kind: "audio", audioLevel: 0.05 },
      { type: "outbound-rtp", kind: "audio", audioLevel: 0.9 },
      { type: "inbound-rtp", kind: "video", audioLevel: 0.9 },
    ]))).toEqual({ me: 0.2, peer: 0.05 });
  });

  it("a browser that reports neither, or nothing, is silence rather than an error", () => {
    expect(readVoiceLevels(report([{ type: "inbound-rtp", kind: "audio" }]))).toEqual({ me: 0, peer: 0 });
    expect(readVoiceLevels(undefined)).toEqual({ me: 0, peer: 0 });
  });
});

describe("useCallVoices", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    S.read.mockReset();
    S.read.mockResolvedValue({ me: 0, peer: 0.2 });
  });
  afterEach(() => vi.useRealTimers());

  it("asks nothing until a call is up on a screen that shows it", async () => {
    const { result } = renderHook(() => useCallVoices(false));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(S.read).not.toHaveBeenCalled();
    expect(result.current).toBe(SILENT);
  });

  it("follows the voice, settles when it stops, and is still once the call ends", async () => {
    const { result, rerender } = renderHook(({ live }) => useCallVoices(live), { initialProps: { live: true } });
    await act(async () => { await vi.advanceTimersByTimeAsync(210); });
    expect(result.current).toEqual({ me: 0, peer: 3 });
    S.read.mockResolvedValue({ me: 0, peer: 0 });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(result.current.peer).toBe(2);
    rerender({ live: false });
    expect(result.current).toBe(SILENT);
    const asked = S.read.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(S.read.mock.calls.length).toBe(asked);
  });
});
