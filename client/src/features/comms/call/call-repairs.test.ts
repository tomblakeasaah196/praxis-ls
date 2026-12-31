/**
 * The call this device is on, the call the server says I am on, and how the
 * two are kept the same (owner, 29/12/2026; field note FN-5).
 *
 * Everything here was seen or measured on the code of that day: calls that went
 * on with no screen, calls the server kept after End Call, "Connecting" without
 * end, a ring lost to a refused microphone, a second caller nobody heard of.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { FakePeerConnection } from "@/test/fake-peer-connection";

const W = vi.hoisted(() => {
  const ME = "11111111-1111-1111-1111-111111111111";
  const THEM = "22222222-2222-2222-2222-222222222222";
  const ICE = { iceServers: [], turnConfigured: false };
  type Fn = (p: unknown) => void;
  const makeSocket = () => {
    const handlers: Record<string, Fn[]> = {};
    return {
      handlers,
      connected: true,
      sent: [] as Array<[string, unknown]>,
      on: (ev: string, fn: Fn) => void (handlers[ev] ||= []).push(fn),
      off: () => {},
      emit(ev: string, p: unknown) { this.sent.push([ev, p]); },
    };
  };
  const row = (over: Record<string, unknown> = {}) => ({
    call_id: "c1", group_id: "g1", caller_id: ME, callee_id: THEM, status: "RINGING",
    started_at: new Date().toISOString(), caller_name: "Me", callee_name: "Aïcha", ...over,
  });
  return {
    ME, THEM, ICE, row, makeSocket,
    socket: makeSocket(),
    ready: async () => true as boolean,
    /** A lock closes the page's own line; the call opens one of its own. */
    locked: () => {},
    line: null as ReturnType<typeof makeSocket> | null,
    lineKey: "",
    renewed: 0,
    /** How old the line had to be, each time it was asked for anew. */
    olderThan: [] as number[],
    api: {} as Record<string, (...a: unknown[]) => Promise<unknown>>,
    asked: [] as unknown[][],
    errors: [] as Array<{ name: string; message: string }>,
  };
});

vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => W.socket,
  disconnectCommsSocket: () => {},
  commsSocketReady: () => W.ready(),
  onCommsSocketClosed: (fn: () => void) => { W.locked = fn; },
  openCallLine: (key: string) => { W.lineKey = key; return (W.line = W.makeSocket()); },
  closeCallLine: () => { W.line = null; },
  renewCommsSocket: (olderThan = 0) => { W.renewed += 1; W.olderThan.push(olderThan); },
}));
vi.mock("@/lib/error-reporting", async (real) => ({
  ...(await real<typeof import("@/lib/error-reporting")>()),
  reportClientError: (e: { name: string; message: string }) => W.errors.push(e),
}));
vi.mock("@/lib/smartcomm-api", async (real) => {
  const names = ["dialCall", "acceptCall", "declineCall", "hangupCall", "reportCallFailure", "getCall", "getCallState",
    "reportCallAlive", "getCurrentCall", "getRingingCalls", "getCallTurn", "completeCallRecording"];
  return {
    ...(await real<typeof import("@/lib/smartcomm-api")>()),
    ...Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => (W.asked.push([n, ...a]), W.api[n](...a))])),
  };
});

const pcs = FakePeerConnection.instances;
const asked = (name: string) => W.asked.filter((c) => c[0] === name).map((c) => c.slice(1));
const fire = (ev: string, p: unknown = {}) => act(async () => {
  for (const fn of W.socket.handlers[ev] || []) fn(p);
  await vi.advanceTimersByTimeAsync(0);
});
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

async function start() {
  vi.resetModules();
  const mod = await import("./call-session");
  const { result } = renderHook(() => mod.useCall());
  await act(async () => {
    mod.wireCallSocket();
    await vi.advanceTimersByTimeAsync(0);
  });
  return { mod, now: () => result.current };
}
type Started = Awaited<ReturnType<typeof start>>;

const apiError = async (status: number, code = "X") => {
  const { ApiError } = await import("@/lib/api-client");
  return new ApiError(code, "no", status);
};
const refuse = (status: number, code?: string) => async () => { throw await apiError(status, code); };

/** I dialled, they answered, and there is sound. */
async function onACall(s: Started) {
  await act(async () => { await s.mod.dial("g1", "Aïcha"); await vi.advanceTimersByTimeAsync(0); });
  await fire("call:accepted", { call_id: "c1" });
  await act(async () => { pcs[pcs.length - 1].setIceState("connected"); await vi.advanceTimersByTimeAsync(0); });
  expect(s.now().phase).toBe("in_call");
}
const ring = () => fire("call:ringing", { call_id: "c1", group_id: "g1", from: { user_id: W.THEM, name: "Aïcha" }, ring_timeout_s: 60 });

/** Each `start()` is a page of its own; the pages of earlier tests are gone. */
const pageListeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];

beforeEach(() => {
  vi.useFakeTimers();
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target) as typeof target.addEventListener;
    vi.spyOn(target, "addEventListener").mockImplementation(((type: string, fn: EventListener, o?: boolean) => {
      pageListeners.push([target, type, fn]);
      add(type, fn, o);
    }) as typeof target.addEventListener);
  }
  localStorage.clear();
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: W.ME }));
  W.socket = W.makeSocket();
  W.line = null;
  W.renewed = 0;
  W.olderThan.length = 0;
  W.ready = async () => true;
  W.asked.length = 0;
  W.errors.length = 0;
  pcs.length = 0;
  W.api = {
    dialCall: async () => W.row({ ice: W.ICE, call_key: "key-1" }),
    acceptCall: async () => W.row({ caller_id: W.THEM, callee_id: W.ME, status: "IN_CALL", ice: W.ICE, call_key: "key-1" }),
    declineCall: async () => W.row({ status: "DECLINED", end_reason: "declined" }),
    hangupCall: async () => W.row({ status: "ENDED", end_reason: "hangup" }),
    reportCallFailure: async () => W.row({ status: "FAILED", end_reason: "ice_failed" }),
    getCall: async () => W.row({ status: "IN_CALL" }),
    getCallState: async () => ({ call_id: "c1", status: "IN_CALL" }),
    reportCallAlive: async () => ({ recorded: true, status: "IN_CALL" }),
    getCurrentCall: async () => null,
    getRingingCalls: async () => [],
    getCallTurn: async () => W.ICE,
    completeCallRecording: async () => ({}),
  };
  vi.stubGlobal("RTCPeerConnection", FakePeerConnection);
  vi.stubGlobal("Audio", class { autoplay = false; srcObject: unknown = null; setAttribute() {} async play() {} pause() {} });
  Object.defineProperty(window.navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => {
        const track = { enabled: true, stop: vi.fn() };
        return { getAudioTracks: () => [track], getTracks: () => [track] };
      }),
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const [target, type, fn] of pageListeners.splice(0)) target.removeEventListener(type, fn);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/* ── 2 ─────────────────────────────────────────────────────────────────────── */

describe("the page rings after a lock and an unlock", () => {
  it("a new live connection gets the call listeners too, once each", async () => {
    const s = await start();
    W.socket = W.makeSocket();
    await act(async () => { s.mod.wireCallSocket(); s.mod.wireCallSocket(); await vi.advanceTimersByTimeAsync(0); });
    expect(W.socket.handlers["call:ringing"]).toHaveLength(1);
    await ring();
    expect(s.now().phase).toBe("incoming");
  });
});

/* ── 3 ─────────────────────────────────────────────────────────────────────── */

describe("a call of mine that this device does not hold is said, with End Call", () => {
  it("my own dial is never taken for another device's, though its event comes before its answer", async () => {
    const s = await start();
    W.api.dialCall = async () => {
      await fire("call:ringing_sent", { call_id: "c1", to: { user_id: W.THEM, name: "Aïcha" } });
      return W.row({ ice: W.ICE, call_key: "key-1" });
    };
    await act(async () => { await s.mod.dial("g1", "Aïcha"); });
    expect(s.now().phase).toBe("outgoing");
    expect(s.now().elsewhere).toBeNull();
  });

  const there = () => W.row({ call_id: "c9", status: "IN_CALL", side: "caller", since: new Date().toISOString() });

  it.each([
    ["at the start", async () => { last = await start(); }, true],
    ["when the live connection is back", () => fire("connect"), false],
    ["on focus", async () => { await wait(3_000); window.dispatchEvent(new Event("focus")); await wait(0); }, false],
    ["on return to view", async () => { await wait(3_000); document.dispatchEvent(new Event("visibilitychange")); await wait(0); }, false],
  ])("found by asking the server %s, and gone when it is over", async (_when, moment, atStart) => {
    if (!atStart) last = await start();
    W.api.getCurrentCall = async () => there();
    await moment();
    expect(last!.now().elsewhere).toMatchObject({ callId: "c9", peerName: "Aïcha", status: "in_call" });
    W.api.getCurrentCall = async () => null;
    await fire("connect");
    expect(last!.now().elsewhere).toBeNull();
  });
  it("an answer that is not a call is no call: no line, and nobody is told they are on one", async () => {
    W.api.getCurrentCall = async () => [];
    const s = await start();
    await fire("connect");
    expect(s.now().elsewhere).toBeNull();
  });
  let last: Started | null = null;

  it("a dial refused because I am already on a call finds that call", async () => {
    const s = await start();
    W.api.dialCall = refuse(409, "CALLER_BUSY");
    W.api.getCurrentCall = async () => there();
    await act(async () => { await s.mod.dial("g1", "Bruno"); await vi.advanceTimersByTimeAsync(0); });
    expect(s.now().lastError).toBe("You are already on a call");
    expect(s.now().elsewhere?.callId).toBe("c9");
  });

  it("End Call on that line ends it, and goes on saying so until the server hears", async () => {
    const s = await start();
    W.api.getCurrentCall = async () => there();
    await fire("connect");
    W.api.hangupCall = refuse(0, "NETWORK_DOWN");
    await act(async () => { await s.mod.endElsewhere(); });
    expect(s.now().elsewhere).toBeNull();
    // The server still lists it: that is our word on its way, not a call to show.
    await fire("connect");
    expect(s.now().elsewhere).toBeNull();
    W.api.hangupCall = async () => W.row({ call_id: "c9", status: "ENDED" });
    await wait(5_000);
    const said = asked("hangupCall").length;
    expect(said).toBeGreaterThanOrEqual(2);
    await wait(60_000);
    expect(asked("hangupCall")).toHaveLength(said);
  });

  it("answered on another device: this one stops ringing and says where the call is", async () => {
    const s = await start();
    await ring();
    await fire("call:accepted", { call_id: "c1" });
    expect(s.now().phase).toBe("ended");
    expect(s.now().elsewhere).toMatchObject({ callId: "c1", peerName: "Aïcha", status: "in_call" });
    await fire("call:ended", { call_id: "c1", status: "ENDED" });
    expect(s.now().elsewhere).toBeNull();
  });
});

describe("a call that is over there is over here", () => {
  const over = async () => ({ call_id: "c1", status: "ENDED", end_reason: "hangup", duration_seconds: 42 });

  it("the end was missed while the live connection was away: asked when it is back", async () => {
    const s = await start();
    await onACall(s);
    W.api.getCallState = over;
    await fire("connect");
    expect(s.now()).toMatchObject({ phase: "ended", endedReason: "hangup" });
    expect(pcs[0].closed).toBe(true);
  });

  it("the twenty-second beat is told, and listens", async () => {
    const s = await start();
    await onACall(s);
    W.api.reportCallAlive = async () => ({ recorded: false, status: "ENDED" });
    W.api.getCallState = over;
    await wait(20_000);
    expect(s.now()).toMatchObject({ phase: "ended", endedReason: "hangup" });
    expect(s.now().call?.duration_seconds).toBe(42);
  });

  it("while the sound is away the call is asked after at once, not in twenty seconds", async () => {
    const s = await start();
    await onACall(s);
    W.api.getCallState = over;
    pcs[0].setSound(false);
    await wait(3_500);
    expect(s.now().phase).toBe("ended");
  });

  it("a server that does not answer decides nothing", async () => {
    const s = await start();
    await onACall(s);
    W.api.getCallState = refuse(0, "NETWORK_DOWN");
    W.api.reportCallAlive = refuse(502);
    W.api.getCurrentCall = refuse(0, "NETWORK_DOWN");
    await fire("connect");
    await wait(60_000);
    expect(s.now().phase).toBe("in_call");
  });
});

describe("End Call reaches the server in the end", () => {
  it("a hang-up that failed is said again, and the next call is not refused for it", async () => {
    const s = await start();
    await onACall(s);
    W.api.hangupCall = refuse(0, "NETWORK_DOWN");
    await act(async () => { await s.mod.hangup(); });
    expect(s.now().phase).toBe("ended");
    W.api.hangupCall = async () => W.row({ status: "ENDED" });
    W.asked.length = 0;
    await act(async () => { await s.mod.dial("g2", "Bruno"); });
    expect(W.asked.map((c) => c[0]).filter((n) => n === "hangupCall" || n === "dialCall")).toEqual(["hangupCall", "dialCall"]);
    expect(asked("hangupCall")[0]).toEqual(["c1", "key-1"]);
  });
});

/* ── 6 ─────────────────────────────────────────────────────────────────────── */

describe("Connecting has an end", () => {
  it("the caller: answered, and nothing ever arrives", async () => {
    const s = await start();
    await act(async () => { await s.mod.dial("g1", "Aïcha"); });
    await fire("call:accepted", { call_id: "c1" });
    expect(s.now().phase).toBe("connecting");
    await wait(29_000);
    expect(s.now().phase).toBe("connecting");
    await wait(1_500);
    expect(s.now()).toMatchObject({ phase: "ended", endedReason: "ice_failed" });
    expect(asked("reportCallFailure")[0]).toEqual(["c1", { reason: "ice_timeout", stage: "connect" }, "key-1"]);
  });

  it("the person who answered: the same", async () => {
    const s = await start();
    await ring();
    await act(async () => { await s.mod.answer(); });
    expect(s.now().phase).toBe("connecting");
    await wait(30_500);
    expect(s.now()).toMatchObject({ phase: "ended", endedReason: "ice_failed" });
    expect(asked("reportCallFailure")).toHaveLength(1);
  });

  it("answered while the caller's live connection was away: it learns so when it is back", async () => {
    const s = await start();
    await act(async () => { await s.mod.dial("g1", "Aïcha"); });
    W.api.getCurrentCall = async () => W.row({ status: "IN_CALL", side: "caller" });
    await fire("connect");
    expect(s.now().phase).toBe("connecting");
    await wait(30_500);
    expect(s.now().phase).toBe("ended");
  });

  it("no live connection: a dial rings nobody and says Praxis is not connected", async () => {
    const s = await start();
    W.ready = async () => false;
    await act(async () => { await s.mod.dial("g1", "Aïcha"); });
    expect(asked("dialCall")).toHaveLength(0);
    expect(s.now()).toMatchObject({ phase: "idle", lastError: "Praxis is not connected. Check your connection and try again." });
  });

  it("no live connection: an answer accepts nothing, and the phone goes on ringing with the reason", async () => {
    const s = await start();
    await ring();
    W.ready = async () => false;
    await act(async () => { await s.mod.answer(); });
    expect(asked("acceptCall")).toHaveLength(0);
    expect(s.now()).toMatchObject({ phase: "incoming", answerError: "Praxis is not connected. Check your connection and try again." });
  });
});

/* ── 7 ─────────────────────────────────────────────────────────────────────── */

describe("a refused microphone does not lose the call", () => {
  const refuseMicOnce = () => (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>)
    .mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "NotAllowedError" }));

  it("the ring stays with the reason, and Answer can be pressed again", async () => {
    const s = await start();
    await ring();
    refuseMicOnce();
    await act(async () => { await s.mod.answer(); });
    expect(s.now().phase).toBe("incoming");
    expect(s.now().answerError).toMatch(/Microphone blocked/);
    await act(async () => { await s.mod.answer(); });
    expect(asked("acceptCall")).toHaveLength(1);
    expect(s.now()).toMatchObject({ phase: "connecting", answerError: null });
  });

  it("the ring still ends when the ring ends", async () => {
    const s = await start();
    await ring();
    refuseMicOnce();
    await act(async () => { await s.mod.answer(); });
    await fire("call:no_answer", { call_id: "c1", status: "NO_ANSWER", reason: "no_answer" });
    expect(s.now()).toMatchObject({ phase: "ended", endedReason: "no_answer" });
  });

  it("the caller gave up while the browser was asking for the microphone: nothing is answered", async () => {
    const s = await start();
    await ring();
    let allow: (v: unknown) => void = () => {};
    const track = { enabled: true, stop: vi.fn() };
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((r) => { allow = r; }));
    let done: Promise<void> = Promise.resolve();
    await act(async () => { done = s.mod.answer(); });
    await fire("call:cancelled", { call_id: "c1", status: "CANCELLED", reason: "cancelled" });
    await act(async () => { allow({ getAudioTracks: () => [track], getTracks: () => [track] }); await done; });
    expect(asked("acceptCall")).toHaveLength(0);
    expect(track.stop).toHaveBeenCalled();
    expect(s.now().phase).toBe("ended");
  });
});

/* ── 8 ─────────────────────────────────────────────────────────────────────── */

describe("somebody calls while I am on a call", () => {
  const busy = (from: string, name: string) => fire("call:busy", { call_id: "c2", group_id: "g2", status: "BUSY", reason: "busy", from: { user_id: from, name } });

  it("a quiet line with their name, until my call ends", async () => {
    const s = await start();
    await onACall(s);
    await busy(W.THEM, "Bruno");
    expect(s.now()).toMatchObject({ phase: "in_call", calledMeanwhile: { callId: "c2", groupId: "g2", name: "Bruno" } });
    await fire("call:ended", { call_id: "c1", status: "ENDED", reason: "hangup" });
    await act(async () => { await s.mod.dial("g1", "Aïcha"); });
    expect(s.now().calledMeanwhile).toBeNull();
  });

  it("not for the person who made that call, nor for a device that is on none", async () => {
    const s = await start();
    await busy(W.THEM, "Bruno");
    expect(s.now().calledMeanwhile).toBeNull();
    await onACall(s);
    await busy(W.ME, "Me");
    expect(s.now().calledMeanwhile).toBeNull();
  });
});

/* ── 9 ─────────────────────────────────────────────────────────────────────── */

describe("a call that took place is lost, not failed", () => {
  it("reported by its own name and stage, and never as 'could not connect'", async () => {
    const s = await start();
    await onACall(s);
    W.api.reportCallFailure = refuse(0, "NETWORK_DOWN");
    pcs[0].setSound(false);
    await wait(34_000);
    expect(s.now()).toMatchObject({ phase: "ended", endedReason: "disconnected" });
    expect(asked("reportCallFailure")[0][1]).toEqual({ reason: "network", stage: "media" });
    expect(W.errors.map((e) => e.name)).toEqual(["CallConnectionLost"]);
    expect(W.errors[0].message).not.toMatch(/never connected/);
  });

  it("a call whose sound never came keeps the old name", async () => {
    const s = await start();
    await act(async () => { await s.mod.dial("g1", "Aïcha"); });
    await fire("call:accepted", { call_id: "c1" });
    await wait(30_500);
    expect(W.errors.map((e) => e.name)).toEqual(["CallMediaFailed"]);
  });
});

/* ── 12 ────────────────────────────────────────────────────────────────────── */

describe("the call's own key", () => {
  it("is what the call is ended, kept alive and asked after with", async () => {
    const s = await start();
    await onACall(s);
    pcs[0].setSound(false);
    await wait(3_500);
    await act(async () => { await s.mod.hangup(); });
    expect(asked("reportCallAlive")[0]).toEqual(["c1", "key-1"]);
    expect(asked("getCallState")[0]).toEqual(["c1", "key-1"]);
    expect(asked("hangupCall")[0]).toEqual(["c1", "key-1"]);
    expect(asked("completeCallRecording").every((a) => a[2] === "key-1")).toBe(true);
  });

  it("refused, the call is over: the page stops showing it", async () => {
    const s = await start();
    await onACall(s);
    W.api.reportCallAlive = refuse(401, "CALL_KEY_REFUSED");
    W.api.getCallState = refuse(401, "CALL_KEY_REFUSED");
    await wait(20_000);
    expect(s.now().phase).toBe("ended");
  });
});

/* ── 12, the sign-out half, and 5 ──────────────────────────────────────────── */

describe("a sign-out waits for the call's last word", () => {
  const settle = async (s: Started) => {
    let done = false;
    void s.mod.endCallAndSettle().then(() => { done = true; });
    await wait(0);
    return () => done;
  };

  it("hung up, and settled once the recording has gone up", async () => {
    const s = await start();
    await onACall(s);
    let up: (v: unknown) => void = () => {};
    W.api.completeCallRecording = () => new Promise((r) => { up = r; });
    const done = await settle(s);
    expect(s.now().phase).toBe("ended");
    expect(asked("hangupCall")).toEqual([["c1", "key-1"]]);
    await wait(1_000);
    expect(done()).toBe(false);
    up({});
    await wait(0);
    expect(done()).toBe(true);
  });

  it("nobody waits for ever: twelve seconds, whatever the network does", async () => {
    const s = await start();
    await onACall(s);
    W.api.completeCallRecording = () => new Promise(() => {});
    const done = await settle(s);
    await wait(11_900);
    expect(done()).toBe(false);
    await wait(200);
    expect(done()).toBe(true);
  });

  it("a reload that waited for the call lets its last piece be saved first", async () => {
    const s = await start();
    const { activity } = await import("@/lib/activity");
    await onACall(s);
    const reload = vi.fn();
    activity.afterCall(reload);
    // The microphone's recorder hands its last piece over a moment after it is
    // told to stop: until then it exists nowhere but in this page.
    void s.mod.hangup();
    expect(s.now().phase).not.toBe("idle");
    expect(reload).not.toHaveBeenCalled();
    await wait(1_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("no call, no wait, and nothing is said to the server", async () => {
    const s = await start();
    expect((await settle(s))()).toBe(true);
    expect(asked("hangupCall")).toHaveLength(0);
  });
});

describe("the screen of a phone is held for as long as the call", () => {
  it("from the dial to the end, by the call itself and not by a screen", async () => {
    let held = 0;
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("coarse"), addEventListener() {}, removeEventListener() {} }));
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request: async () => { held += 1; return { release: async () => { held -= 1; } }; } },
    });
    const s = await start();
    expect(held).toBe(0);
    await onACall(s);
    expect(held).toBe(1);
    await act(async () => { await s.mod.hangup(); });
    expect(held).toBe(0);
    Object.defineProperty(navigator, "wakeLock", { configurable: true, value: undefined });
  });
});

/* ── The engine and the phase never part ───────────────────────────────────── */

describe("a device with an engine is in a phase that shows a call", () => {
  const LIVE = ["outgoing", "connecting", "in_call"];
  const open = () => pcs.filter((p) => !p.closed).length;
  it.each([
    ["End Call", async (s: Started) => void (await act(async () => { await s.mod.hangup(); }))],
    ["the other side ends it", async () => fire("call:ended", { call_id: "c1", status: "ENDED" })],
    ["the network is lost for good", async () => { pcs[0].setSound(false); await wait(34_000); }],
    ["the server refuses the key", async () => { W.api.reportCallAlive = refuse(401); W.api.getCallState = refuse(401); await wait(20_000); }],
  ])("ended by: %s", async (_how, end) => {
    const s = await start();
    expect(open()).toBe(0);
    await onACall(s);
    expect(LIVE).toContain(s.now().phase);
    expect(open()).toBe(1);
    await end(s);
    await wait(0);
    expect(LIVE).not.toContain(s.now().phase);
    expect(open()).toBe(0);
  });
});

/* ── 14 ────────────────────────────────────────────────────────────────────── */

describe("the live connection during a call", () => {
  const said = (sent: Array<[string, unknown]> = W.socket.sent) => sent.map(([event]) => event);
  const rounds = () => W.socket.sent.filter(([e]) => e === "call:offer").map(([, p]) => (p as { round: number }).round);

  it("nothing of a call is sent, or kept to be sent, while it is down (14d)", async () => {
    const s = await start();
    await onACall(s);
    W.socket.connected = false;
    W.socket.sent.length = 0;
    pcs[0].setSound(false);
    await wait(12_000); // three attempts, a mute, their addresses
    await act(async () => { s.mod.setMuted(true); });
    pcs[0].onicecandidate?.({ candidate: { candidate: "x" } });
    expect(s.now().recovering).toBe(true);
    expect(said()).toEqual([]);
  });

  it("back: the caller makes a new offer at once, and says where its microphone stands (14g)", async () => {
    const s = await start();
    await onACall(s);
    W.socket.connected = false;
    await wait(2_000);
    W.socket.sent.length = 0;
    W.socket.connected = true;
    await fire("connect");
    expect(rounds()).toEqual([2]);
    expect(said()).toContain("call:mute");
    expect(s.now().phase).toBe("in_call");
  });

  it("back, on the side that was called: it asks for an offer (14a, 14g)", async () => {
    const s = await start();
    W.api.acceptCall = async () => W.row({ caller_id: W.THEM, callee_id: W.ME, status: "IN_CALL", ice: W.ICE, call_key: "key-1" });
    await ring();
    await fire("call:offer", { call_id: "c1", sdp: "offer-1", round: 1 });
    await act(async () => { await s.mod.answer(); await vi.advanceTimersByTimeAsync(0); });
    expect(said()).toContain("call:answer");
    // It had the offer already: nothing to ask for.
    expect(said()).not.toContain("call:ready");
    W.socket.sent.length = 0;
    await fire("connect");
    expect(said()).toContain("call:ready");
    expect(said()).not.toContain("call:offer");
  });

  it("of the offers that came while it rang, the newest is answered, with its own addresses", async () => {
    const s = await start();
    W.api.acceptCall = async () => W.row({ caller_id: W.THEM, callee_id: W.ME, status: "IN_CALL", ice: W.ICE, call_key: "key-1" });
    await ring();
    for (const round of [1, 2]) {
      await fire("call:offer", { call_id: "c1", sdp: `offer-${round}`, round });
      await fire("call:ice", { call_id: "c1", candidate: { candidate: `c${round}` } });
    }
    await act(async () => { await s.mod.answer(); await vi.advanceTimersByTimeAsync(0); });
    expect(pcs[0].remoteDescription!.sdp).toBe("offer-2");
    expect(pcs[0].candidates).toEqual([{ candidate: "c2" }]);
    expect(W.socket.sent.find(([e]) => e === "call:answer")![1]).toMatchObject({ callId: "c1", round: 2 });
  });

  it("no sound and not a word from the other side: a line that only looks alive is opened again, once", async () => {
    const s = await start();
    await onACall(s);
    pcs[0].setSound(false);
    await wait(4_000);
    expect(W.renewed).toBe(0);
    await wait(20_000);
    expect(W.renewed).toBe(1);
  });

  it("no sound and the line is down: an attempt that nobody answers is given up for a new one, every 5 s", async () => {
    const s = await start();
    await onACall(s);
    pcs[0].setSound(false);
    W.socket.connected = false;
    await wait(4_000);
    expect(s.now().recovering).toBe(true);
    W.renewed = 0;
    await wait(16_000);
    expect(W.renewed).toBeGreaterThanOrEqual(3);
    // Up again: it is left alone.
    W.socket.connected = true;
    await fire("call:ready", { call_id: "c1" });
    W.renewed = 0;
    await wait(6_000);
    expect(W.renewed).toBe(0);
  });

  it("no sound and the line is still opening: a slow one is left to finish, one that hangs is not", async () => {
    const s = await start();
    await onACall(s);
    // How long the server takes for an ordinary question; null, it never answers.
    let takes: number | null = null;
    W.api.getCallState = () => new Promise((done) => {
      if (takes !== null) setTimeout(() => done({ call_id: "c1", status: "IN_CALL" }), takes);
    });
    pcs[0].setSound(false);
    W.socket.connected = false;
    await wait(4_000);
    const named = async (answers: number | null) => {
      takes = answers;
      W.olderThan.length = 0;
      await wait(10_000);
      return [...new Set(W.olderThan)].sort((a, b) => a - b);
    };
    // Nothing gets through: nobody can tell, so it has all the time it may need.
    expect(await named(null)).toEqual([12_000]);
    // 500 ms each way: a question takes a second, the line six.
    expect(await named(1_000)).toEqual([10_000, 12_000]);
    // A quick network, and the line is still not up: it hangs.
    expect(await named(50)).toEqual([2_400, 12_000]);
  });

  it("no sound and not a word: a line that came up since is not taken for a dead one", async () => {
    const s = await start();
    await onACall(s);
    pcs[0].setSound(false);
    await wait(4_000);
    expect(s.now().recovering).toBe(true);
    await wait(6_000);
    expect(W.olderThan).toEqual([6_000]);
  });

  it("no sound, and the other side is heard: the line is well and is left alone", async () => {
    const s = await start();
    await onACall(s);
    pcs[0].setSound(false);
    await wait(5_000);
    await fire("call:ready", { call_id: "c1" });
    await wait(20_000);
    expect(W.renewed).toBe(0);
  });

  it("locked: the call's key opens a line for its signals, and the unlock closes it (14h)", async () => {
    const s = await start();
    await onACall(s);
    W.socket.connected = false;
    await act(async () => { W.locked(); });
    expect(W.lineKey).toBe("key-1");
    const line = W.line!;
    W.socket.sent.length = 0;
    // The network changes behind the lock.
    const hear = (ev: string, p: unknown = {}) => act(async () => {
      for (const fn of line.handlers[ev] || []) fn(p);
      await vi.advanceTimersByTimeAsync(0);
    });
    await hear("connect");
    expect(said(line.sent)).toContain("call:offer");
    expect(said()).toEqual([]);
    const offer = line.sent.filter(([e]) => e === "call:offer").at(-1)![1] as { round: number };
    await hear("call:answer", { call_id: "c1", sdp: "answer-2", round: offer.round });
    expect(pcs[0].remoteDescription!.sdp).toBe("answer-2");
    // Nothing of the page's own is heard on it.
    expect(line.handlers["call:ringing"]).toBeUndefined();
    expect(line.handlers["comms:message"]).toBeUndefined();

    await wait(1_000);
    W.socket.connected = true;
    await fire("connect");
    expect(W.line).toBeNull();
    expect(said()).toContain("call:offer");
    expect(s.now().phase).toBe("in_call");
  });

  it("locked, and the other side hangs up: it is heard there and then, and the line is closed", async () => {
    const s = await start();
    await onACall(s);
    await act(async () => { W.locked(); });
    const line = W.line!;
    await act(async () => { for (const fn of line.handlers["call:ended"]) fn({ call_id: "c1", status: "ENDED", reason: "hangup" }); });
    expect(s.now().phase).toBe("ended");
    expect(W.line).toBeNull();
  });

  it("a lock without a call opens nothing", async () => {
    await start();
    await act(async () => { W.locked(); });
    expect(W.line).toBeNull();
  });
});
