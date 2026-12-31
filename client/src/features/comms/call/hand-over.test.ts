/**
 * From the call of two into the room (guide §3.7 step 5, §7.2), and the small
 * things a group brings with it: the note for whoever comes or goes, the word
 * "leave" that is said until it is heard, and how long a call is remembered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CallEngine } from "./call-engine";

const W = vi.hoisted(() => ({ loud: false, context: true, notes: [] as number[], left: [] as unknown[][], down: false }));
vi.mock("./call-awake", async (real) => ({
  ...(await real<object>()),
  callAudioContext: () => (W.context ? {
    currentTime: 0,
    destination: {},
    createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
    createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: (a: Float32Array) => a.fill(W.loud ? 0.2 : 0) }),
    createOscillator: () => ({ frequency: { set value(hz: number) { W.notes.push(hz); } }, connect: () => {}, start: () => {}, stop: () => {} }),
    createGain: () => ({ gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: () => {} }),
  } : null),
}));
vi.mock("@/lib/group-call-api", () => ({
  leaveGroupCall: async (...a: unknown[]) => {
    W.left.push(a);
    if (W.down) throw Object.assign(new Error("offline"), { status: 0 });
    return { call_id: a[0], status: "IN_CALL", my_state: "LEFT" };
  },
}));

import { BOTH_MS, HandOver, LONGEST_WAIT_MS } from "./hand-over";
import { ONE_NOTE_IN_MS, playPeopleNote, resetPeopleNoteForTest } from "./people-sound";

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: "me" }));
  Object.assign(W, { loud: false, context: true, down: false });
  W.notes.length = 0;
  W.left.length = 0;
  vi.stubGlobal("MediaStream", class { constructor(readonly tracks: unknown[]) {} });
  resetPeopleNoteForTest();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the hand-over", () => {
  function two() {
    const audioElement = { muted: false };
    const hushed: boolean[] = [];
    let track: object | null = null;
    const over = new HandOver(
      { audioElement } as unknown as CallEngine,
      { hush: (id: string, on: boolean) => { expect(id).toBe("berthe"); hushed.push(on); }, voiceOf: () => track as MediaStreamTrack | null },
      "berthe",
    );
    return { over, audioElement, hushed, arrives: () => { track = {}; } };
  }

  it("hears them directly until their sound really arrives from the room, then from there, and never from neither", () => {
    const t = two();
    vi.advanceTimersByTime(20_000);
    // They are not in the room yet: nothing changes, however long it takes.
    expect(t.hushed).toEqual([true]);
    expect(t.audioElement.muted).toBe(false);
    t.arrives();
    vi.advanceTimersByTime(500);
    expect(t.over.switched).toBe(false);
    W.loud = true;
    vi.advanceTimersByTime(10);
    expect(t.hushed).toEqual([true, false]);
    expect(t.audioElement.muted).toBe(false);
    vi.advanceTimersByTime(BOTH_MS);
    expect(t.audioElement.muted).toBe(true);
  });

  it.each([["is quiet", true], ["cannot be listened to", false]])("does not wait for ever for somebody who %s", (_n, context) => {
    W.context = context;
    const t = two();
    t.arrives();
    vi.advanceTimersByTime(LONGEST_WAIT_MS - 100);
    expect(t.over.switched).toBe(false);
    vi.advanceTimersByTime(200);
    expect(t.over.switched).toBe(true);
  });

  it("gives the direct call its sound back when the group did not come about", () => {
    const t = two();
    t.arrives();
    W.loud = true;
    vi.advanceTimersByTime(100);
    expect(t.audioElement.muted).toBe(true);
    t.over.undo();
    expect(t.audioElement.muted).toBe(false);
    vi.advanceTimersByTime(10_000);
    expect(t.audioElement.muted).toBe(false);
  });
});

describe("the note when somebody comes or goes", () => {
  it("is one in three seconds, up or down", () => {
    expect(playPeopleNote("came")).toBe(true);
    expect(W.notes[1]).toBeGreaterThan(W.notes[0]);
    vi.advanceTimersByTime(ONE_NOTE_IN_MS - 1);
    expect(playPeopleNote("went")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(playPeopleNote("went")).toBe(true);
    expect(W.notes[3]).toBeLessThan(W.notes[2]);
  });
});

describe("leaving, and being remembered", () => {
  it("says the leave of this one coming in until it is heard, for as long as a group can last", async () => {
    const { endOnServer, isEnding } = await import("./call-end-outbox");
    W.down = true;
    expect(await endOnServer({ callId: "g1", what: "leave", stay: 3, key: "k" })).toBeNull();
    await vi.advanceTimersByTimeAsync(45 * 60_000);
    expect(isEnding("g1")).toBe(true);
    W.down = false;
    await vi.advanceTimersByTimeAsync(31_000);
    expect(isEnding("g1")).toBe(false);
    expect(W.left.every((a) => JSON.stringify(a) === JSON.stringify(["g1", { stay: 3 }, "k"]))).toBe(true);
  });

  it("remembers a group for longer than a call of two", async () => {
    const { recallCall, rememberCall } = await import("./call-memory");
    const kept = { key: "k", peerName: null, part: 0, muted: false, userId: "me" };
    rememberCall({ ...kept, callId: "g1", side: "p4", stay: 2 });
    rememberCall({ ...kept, callId: "c1", side: "caller" });
    vi.advanceTimersByTime(50 * 60_000);
    expect(recallCall("g1", "me")).toMatchObject({ side: "p4", stay: 2 });
    expect(recallCall("c1", "me")).toBeNull();
    vi.advanceTimersByTime(6 * 60_000);
    expect(recallCall("g1", "me")).toBeNull();
  });
});
