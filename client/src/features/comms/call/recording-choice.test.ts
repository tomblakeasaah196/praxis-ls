/**
 * The caller decides if a call is recorded (G0 of the group calls guide; owner,
 * 29/12/2026), on this device: the tick while it rings, the button during the
 * call, what the other person's screen is told, and what the recorder does.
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
      handlers, connected: true,
      on: (ev: string, fn: Fn) => void (handlers[ev] ||= []).push(fn),
      off: () => {}, emit: () => {},
    };
  };
  const row = (over: Record<string, unknown> = {}) => ({
    call_id: "c1", group_id: "g1", caller_id: ME, callee_id: THEM, status: "RINGING",
    started_at: new Date().toISOString(), caller_name: "Me", callee_name: "Aïcha", ...over,
  });
  return {
    ME, THEM, ICE, row, makeSocket, socket: makeSocket(),
    api: {} as Record<string, (...a: unknown[]) => Promise<unknown>>,
    asked: [] as unknown[][],
    armed: [] as Array<{ callId: string; side: string }>,
    sounds: 0,
  };
});

vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => W.socket, disconnectCommsSocket: () => {}, commsSocketReady: async () => true,
  onCommsSocketClosed: () => {}, openCallLine: () => W.socket, closeCallLine: () => {}, renewCommsSocket: () => {},
}));
vi.mock("@/lib/smartcomm-api", async (real) => {
  const names = ["dialCall", "acceptCall", "declineCall", "hangupCall", "reportCallFailure", "getCall", "getCallState",
    "reportCallAlive", "rejoinCall", "holdCall", "resumeCall", "switchCall", "reportCallView", "getCurrentCall", "getRingingCalls", "getCallTurn", "completeCallRecording", "setCallRecording"];
  return {
    ...(await real<typeof import("@/lib/smartcomm-api")>()),
    ...Object.fromEntries(names.map((n) => [n, (...a: unknown[]) => (W.asked.push([n, ...a]), W.api[n](...a))])),
  };
});
// The recorder itself has its own tests; here, whether and for whom one starts.
vi.mock("./call-recorder", () => ({
  CallRecorder: class {
    constructor(o: { callId: string; side: string }) { W.armed.push({ callId: o.callId, side: o.side }); }
    setMuted() {}
    hold() {}
    async arm() {}
    async retarget() {}
    async finish() { return { parts: 1, lost: 0 }; }
  },
}));
vi.mock("./recording-sound", () => ({ playRecordingStarted: () => { W.sounds += 1; } }));

const pcs = FakePeerConnection.instances;
const asked = (name: string) => W.asked.filter((c) => c[0] === name).map((c) => c.slice(1));
const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const fire = (ev: string, p: unknown = {}) => act(async () => {
  for (const fn of W.socket.handlers[ev] || []) fn(p);
  await vi.advanceTimersByTimeAsync(0);
});
const told = (on: boolean, at: string | null = null) => fire("call:recording", { call_id: "c1", on, at, by: { user_id: W.ME } });
const AT = "2026-12-30T10:04:10.000Z";

async function start() {
  vi.resetModules();
  const mod = await import("./call-session");
  const { result } = renderHook(() => mod.useCall());
  await act(async () => { mod.wireCallSocket(); await vi.advanceTimersByTimeAsync(0); });
  return { mod, now: () => result.current };
}
type Started = Awaited<ReturnType<typeof start>>;
const refuse = (code: string, message: string, status = 409) => async () => {
  const { ApiError } = await import("@/lib/api-client");
  throw new ApiError(code, message, status);
};
const dial = (s: Started) => act(async () => { await s.mod.dial("g1", "Aïcha"); await vi.advanceTimersByTimeAsync(0); });
const sound = () => act(async () => { pcs[pcs.length - 1].setIceState("connected"); await vi.advanceTimersByTimeAsync(0); });
const choose = (s: Started, on: boolean) => act(async () => { await s.mod.chooseRecording(on); await vi.advanceTimersByTimeAsync(0); });

/** I dialled; the company records, and so does this call unless told otherwise. */
const dialled = (recorded = true, available = true) => async () =>
  W.row({ ice: W.ICE, call_key: "k", recording_enabled: recorded, recording_available: available });
async function callerInCall(s: Started, recorded: boolean) {
  W.api.dialCall = dialled(recorded);
  await dial(s);
  await fire("call:accepted", { call_id: "c1", recording_enabled: recorded });
  await sound();
  expect(s.now().phase).toBe("in_call");
}
const ring = (recorded: boolean) => fire("call:ringing", {
  call_id: "c1", group_id: "g1", from: { user_id: W.THEM, name: "Aïcha" }, ring_timeout_s: 60, recording_enabled: recorded,
});
const accepted = (recorded: boolean) => async () => W.row({
  caller_id: W.THEM, callee_id: W.ME, status: "IN_CALL", ice: W.ICE, call_key: "k", recording_enabled: recorded,
});
async function calleeInCall(s: Started, recorded: boolean) {
  await ring(recorded);
  W.api.acceptCall = accepted(recorded);
  await act(async () => { await s.mod.answer(); await vi.advanceTimersByTimeAsync(0); });
  await sound();
  expect(s.now().phase).toBe("in_call");
}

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
  W.asked.length = 0;
  W.armed.length = 0;
  W.sounds = 0;
  pcs.length = 0;
  const inCall = (recorded = false) => ({ call_id: "c1", status: "IN_CALL", recording_enabled: recorded });
  W.api = {
    dialCall: dialled(),
    acceptCall: accepted(true),
    declineCall: async () => W.row({ status: "DECLINED" }),
    hangupCall: async () => W.row({ status: "ENDED", end_reason: "hangup" }),
    reportCallFailure: async () => W.row({ status: "FAILED" }),
    getCall: async () => W.row(),
    getCallState: async () => inCall(),
    reportCallAlive: async () => ({ recorded: true, status: "IN_CALL" }),
    getCurrentCall: async () => null,
    getRingingCalls: async () => [],
    getCallTurn: async () => W.ICE,
    completeCallRecording: async () => ({}),
    setCallRecording: async (_id, on) => ({ call_id: "c1", recording_enabled: on, recording_on_at: null }),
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

describe("the caller, while it rings", () => {
  it("has the choice, ticked", async () => {
    const s = await start();
    await dial(s);
    expect(s.now()).toMatchObject({ phase: "outgoing", recordingEnabled: true, recordingChoice: true });
  });

  it("has no choice where the company does not record", async () => {
    const s = await start();
    W.api.dialCall = dialled(false, false);
    await dial(s);
    expect(s.now()).toMatchObject({ recordingEnabled: false, recordingChoice: false });
    await choose(s, true);
    expect(asked("setCallRecording")).toEqual([]);
  });

  it("unticks and ticks again: the tick moves at once, and the server is told each time", async () => {
    const s = await start();
    await dial(s);
    let answer: (v: unknown) => void = () => {};
    W.api.setCallRecording = () => new Promise((r) => { answer = r; });
    let pending: Promise<void> = Promise.resolve();
    act(() => { pending = s.mod.chooseRecording(false); });
    expect(s.now().recordingEnabled).toBe(false);
    await act(async () => { answer({ recording_enabled: false, recording_on_at: null }); await pending; });
    W.api.setCallRecording = async (_id, on) => ({ recording_enabled: on, recording_on_at: null });
    await choose(s, true);
    expect(s.now().recordingEnabled).toBe(true);
    expect(asked("setCallRecording")).toEqual([["c1", false], ["c1", true]]);
    // No sound and no "started": nobody is on the call yet.
    expect(W.sounds).toBe(0);
    expect(s.now().recordingStarted).toBe(false);
  });

  it("two quick changes: the last one wins, and the echo of the first does not undo it", async () => {
    const s = await start();
    await dial(s);
    const answers: Array<(v: unknown) => void> = [];
    W.api.setCallRecording = () => new Promise((r) => { answers.push(r); });
    act(() => { void s.mod.chooseRecording(false); });
    act(() => { void s.mod.chooseRecording(true); });
    expect(s.now().recordingEnabled).toBe(true);
    await told(false);
    expect(s.now().recordingEnabled).toBe(true);
    await act(async () => { answers[0]({ recording_enabled: false }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.now().recordingEnabled).toBe(true);
    await act(async () => { answers[1]({ recording_enabled: true }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingBusy: false });
    expect(asked("setCallRecording")).toEqual([["c1", false], ["c1", true]]);
  });

  it("answered in the instant of the untick: the tick goes back, with the reason", async () => {
    const s = await start();
    await dial(s);
    W.api.setCallRecording = refuse("RECORDING_STAYS_ON", "Recording cannot be stopped during a call.");
    W.api.getCallState = async () => ({ call_id: "c1", status: "IN_CALL", recording_enabled: true });
    await choose(s, false);
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingProblem: "Recording cannot be stopped during a call." });
  });

  it("the answer the network lost is asked for: what the call really is decides what is shown", async () => {
    const s = await start();
    await dial(s);
    W.api.setCallRecording = refuse("NETWORK", "offline", 0);
    W.api.getCallState = async () => ({ call_id: "c1", status: "RINGING", recording_enabled: false });
    await choose(s, false);
    expect(asked("getCallState")).toHaveLength(1);
    expect(s.now().recordingEnabled).toBe(false);
  });
});

describe("the recorder follows the choice", () => {
  it.each([["the caller", callerInCall, "caller"], ["the person called", calleeInCall, "callee"]] as const)(
    "%s: records a call that is recorded, and nothing of one that is not", async (_who, enter, side) => {
      const on = await start();
      await enter(on, true);
      expect(W.armed).toEqual([{ callId: "c1", side }]);
      W.armed.length = 0;
      const off = await start();
      await enter(off, false);
      await act(async () => { await off.mod.hangup(); await vi.advanceTimersByTimeAsync(0); });
      expect(W.armed).toEqual([]);
      // It never recorded, so it declares nothing either.
      expect(asked("completeCallRecording")).toEqual([]);
    });
});

describe("the person called", () => {
  it("reads the change while it rings, whether the event or the ringing read brings it", async () => {
    const s = await start();
    await ring(true);
    expect(s.now()).toMatchObject({ phase: "incoming", recordingEnabled: true, recordingChoice: false });
    await told(false);
    expect(s.now().recordingEnabled).toBe(false);
    W.api.getRingingCalls = async () => [{ ...W.row({ caller_id: W.THEM, callee_id: W.ME }), ring_seconds_left: 40, recording_enabled: true, noise_suppression: false }];
    await act(async () => { await s.mod.reconcileRinging(true); });
    expect(s.now()).toMatchObject({ phase: "incoming", recordingEnabled: true });
    expect(W.sounds).toBe(0);
  });

  it("the answer says what the call is, whatever this screen last read", async () => {
    const s = await start();
    await ring(true);
    W.api.acceptCall = accepted(false);
    await act(async () => { await s.mod.answer(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(s.now().recordingEnabled).toBe(false);
    expect(W.armed).toEqual([]);
  });

  it("cannot choose: nothing is asked of the server", async () => {
    const s = await start();
    await calleeInCall(s, false);
    await choose(s, true);
    expect(asked("setCallRecording")).toEqual([]);
  });
});

describe("turned on during the call", () => {
  it("the caller: nothing moves until the server has said it, then the recorder starts, once, with the sound", async () => {
    const s = await start();
    await callerInCall(s, false);
    let answer: (v: unknown) => void = () => {};
    W.api.setCallRecording = () => new Promise((r) => { answer = r; });
    act(() => { void s.mod.chooseRecording(true); });
    expect(s.now()).toMatchObject({ recordingEnabled: false, recordingBusy: true });
    expect(W.armed).toEqual([]);
    await told(true, AT);
    await act(async () => { answer({ recording_enabled: true, recording_on_at: AT }); await vi.advanceTimersByTimeAsync(0); });
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingStarted: true, recordingBusy: false });
    expect(W.armed).toEqual([{ callId: "c1", side: "caller" }]);
    expect(W.sounds).toBe(1);
    await wait(s.mod.RECORDING_STARTED_MS);
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingStarted: false });
  });

  it("the person called: hears the sound, reads that it started, and records from there", async () => {
    const s = await start();
    await calleeInCall(s, false);
    expect(W.armed).toEqual([]);
    await told(true, AT);
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingStarted: true });
    expect(W.armed).toEqual([{ callId: "c1", side: "callee" }]);
    expect(W.sounds).toBe(1);
    // Heard twice, it starts once.
    await told(true, AT);
    expect(W.armed).toHaveLength(1);
    expect(W.sounds).toBe(1);
  });

  it("a page that missed it (locked, or offline) learns it from its next beat", async () => {
    const s = await start();
    await calleeInCall(s, false);
    // Locked: nobody is signed in on this page any more, and the call goes on.
    localStorage.removeItem("praxis.user");
    W.api.reportCallAlive = async () => ({ recorded: true, status: "IN_CALL", recording_enabled: true, recording_on_at: AT });
    await wait(20_000);
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingStarted: true });
    expect(W.armed).toEqual([{ callId: "c1", side: "callee" }]);
    expect(W.sounds).toBe(1);
  });

  it("a beat that left before the change cannot turn it off again", async () => {
    const s = await start();
    await calleeInCall(s, false);
    await told(true, AT);
    W.api.reportCallAlive = async () => ({ recorded: true, status: "IN_CALL", recording_enabled: false, recording_on_at: null });
    await wait(20_000);
    expect(s.now().recordingEnabled).toBe(true);
  });

  it("the other person's page is too old: the sentence is shown, nothing is recorded, and it can be tried again", async () => {
    const s = await start();
    await callerInCall(s, false);
    const words = "Aïcha has an old version open, so this call cannot be recorded. After the call, ask them to press Reload.";
    W.api.setCallRecording = refuse("OTHER_APP_OLD", words);
    await choose(s, true);
    expect(s.now()).toMatchObject({ recordingEnabled: false, recordingProblem: words, recordingBusy: false });
    expect(W.armed).toEqual([]);
    expect(W.sounds).toBe(0);
    W.api.setCallRecording = async () => ({ recording_enabled: true, recording_on_at: AT });
    await choose(s, true);
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingProblem: null });
  });

  it("one that finds the media not up yet records as soon as it is", async () => {
    const s = await start();
    await ring(false);
    W.api.acceptCall = accepted(false);
    await act(async () => { await s.mod.answer(); await vi.advanceTimersByTimeAsync(0); });
    expect(s.now().phase).toBe("connecting");
    await told(true, AT);
    expect(W.armed).toEqual([]);
    expect(W.sounds).toBe(1);
    await sound();
    expect(W.armed).toEqual([{ callId: "c1", side: "callee" }]);
  });

  it("one that comes before the answer to Answer: that answer is the older word, and does not undo it", async () => {
    const s = await start();
    await ring(false);
    W.api.acceptCall = async () => {
      for (const fn of W.socket.handlers["call:recording"]) fn({ call_id: "c1", on: true, at: AT, by: { user_id: W.THEM } });
      return accepted(false)();
    };
    await act(async () => { await s.mod.answer(); await vi.advanceTimersByTimeAsync(0); });
    expect(s.now()).toMatchObject({ recordingEnabled: true, recordingStarted: true });
    await sound();
    expect(W.armed).toEqual([{ callId: "c1", side: "callee" }]);
    expect(W.sounds).toBe(1);
  });

  it("an event for another call changes nothing here", async () => {
    const s = await start();
    await calleeInCall(s, false);
    await fire("call:recording", { call_id: "another", on: true, at: AT });
    await flush();
    expect(s.now().recordingEnabled).toBe(false);
  });
});

describe("what the page tells the server about itself", () => {
  it("how new it is, with the dial, the answer, a return and every beat", async () => {
    const sent: Array<{ url: string; body: unknown }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body?: string }) => {
      sent.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : undefined });
      return new Response(JSON.stringify({ data: {} }), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const api = await vi.importActual<typeof import("@/lib/smartcomm-api")>("@/lib/smartcomm-api");
    await api.dialCall("g1");
    await api.acceptCall("c1");
    await api.reportCallAlive("c1");
    await api.reportCallAlive("c1", "key");
    expect(sent.map((r) => r.body)).toEqual([{ group_id: "g1", app: api.CALL_APP }, { app: api.CALL_APP }, { app: api.CALL_APP }, { app: api.CALL_APP }]);
    await api.rejoinCall("c1", "page-2");
    expect(sent[4].body).toEqual({ device: "page-2", app: api.CALL_APP });
    await api.setCallRecording("c1", true);
    expect(sent[5]).toMatchObject({ url: expect.stringContaining("/smartcomm/calls/c1/record"), body: { on: true } });
  });
});
