/**
 * What this device records of a group call (chapter G4 of the group calls
 * guide): its own person's voice and nobody else's, each time they come in under
 * numbers of its own, silent whenever they are muted, and only while the call is
 * recorded, which whoever started it decides.
 *
 * The recorder itself has its own tests (call-recorder.test.ts), and so has the
 * queue its pieces go up through: here a stand-in says what it was asked.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { FakeGroupServer } from "@/test/fake-group-server";
import { FakePeerConnection } from "@/test/fake-peer-connection";
import type { RoomEvents, RoomPass } from "./room-engine";

const W = vi.hoisted(() => {
  type Fn = (p: unknown) => void;
  const makeSocket = () => {
    const handlers: Record<string, Fn[]> = {};
    return { handlers, connected: true, on: (ev: string, fn: Fn) => void (handlers[ev] ||= []).push(fn), off: () => {}, emit: () => {} };
  };
  return {
    ME: "11111111-1111-1111-1111-111111111111",
    makeSocket,
    socket: makeSocket(),
    server: null as unknown as FakeGroupServer,
    rooms: [] as unknown[],
    recorders: [] as unknown[],
    sounds: 0,
    direct: null as unknown,
  };
});

/** What the recorder was asked, and what it made. */
class StandInRecorder {
  muted: boolean | null = null;
  held = false;
  streams: unknown[] = [];
  over = false;
  part = 0;
  /** When the piece being made began. */
  at: number[] = [];
  constructor(readonly o: {
    callId: string; side: string; firstPart: number;
    deps: { callMs: () => number; onPiece: (p: object) => void; onPart: (p: object) => Promise<void>; onLost: () => void };
  }) { W.recorders.push(this); }
  async arm(stream: unknown) { this.streams.push(stream); this.begin(); }
  setMuted(m: boolean) { this.muted = m; }
  hold(on: boolean) { if (on !== this.held) { this.held = on; if (!on) this.begin(); } }
  async retarget(stream: unknown) { this.streams.push(stream); this.begin(); }
  private begin() {
    if (this.held) return;
    this.part = this.part ? this.part + 1 : this.o.firstPart;
    this.at.push(Math.round(this.o.deps.callMs()));
    this.o.deps.onPiece({ index: this.part, n: 0, blob: new Blob(["x"]), startedMs: this.at.at(-1), atMs: 2_000, mimeType: "audio/webm" });
  }
  async finish() {
    this.over = true;
    if (this.part) await this.o.deps.onPart({ index: this.part, blob: new Blob(["sound"]), startedMs: this.at.at(-1), durationMs: 5_000, mimeType: "audio/webm" });
    return { parts: this.part, lost: 0 };
  }
}
class StandInRoom {
  mic = {
    noiseWanted: false, stream: null as MediaStream | null, track: null, deviceId: null, borrow: () => {}, setNoise: async () => {}, reopen: async () => true,
    take: async (s: MediaStream) => { this.mic.stream = s; this.d.onStream(s); },
  };
  gone = false;
  constructor(readonly me: string, readonly d: RoomEvents) { W.rooms.push(this); }
  enter(pass: RoomPass) { void this.goIn(pass); }
  comeBack() { this.d.onRecovering(true); void this.goIn(null); }
  private async goIn(pass: RoomPass | null) {
    pass ??= await this.d.pass();
    if (!pass || this.gone) return;
    this.d.onRecovering(false);
    this.d.onIn();
  }
  setMuted() { return true; }
  setAway() {}
  forget() {}
  hush() {}
  voiceOf() { return null; }
  leave() { this.gone = true; }
  async levels() { return {}; }
  async setOutputDevice() { return true; }
}
const by = vi.hoisted(() => (name: string) => function (this: unknown, ...a: unknown[]) {
  return new (globalThis as unknown as Record<string, new (...a: unknown[]) => object>)[name](...a);
});
vi.mock("./room-engine", () => ({ RoomEngine: by("StandInRoom"), loadRoomLibrary: async () => ({}) }));
vi.mock("./call-recorder", () => ({ CallRecorder: by("StandInRecorder") }));
vi.mock("./recording-sound", () => ({ playRecordingStarted: () => { W.sounds += 1; } }));
vi.mock("./people-sound", () => ({ playPeopleNote: () => {} }));
vi.mock("./ringback", () => ({ syncRingback: () => {} }));
/** The watch on the microphone, which says when another app has taken it. */
const watch = vi.hoisted(() => ({ d: null as null | { hold: () => Promise<boolean>; resume: () => Promise<void> } }));
vi.mock("./call-mic-watch", () => ({
  MicWatch: class { constructor(d: never) { watch.d = d; } setAway() {} setHeld() {} stop() {} pageGone() {} async tapped() {} },
}));
vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => W.socket, commsSocketReady: async () => true, disconnectCommsSocket: () => {}, onCommsSocketClosed: () => {},
  openCallLine: () => W.makeSocket(), closeCallLine: () => {}, renewCommsSocket: () => {},
}));
const route = (names: string[]) => Object.fromEntries(names.map((n) => [n, async (...a: unknown[]) => {
  try {
    return W.server.answer(n, a);
  } catch (e) {
    const { ApiError: Its } = await import("@/lib/api-client");
    const { code, message, status } = e as ApiError;
    throw new Its(code, message, status);
  }
}]));
/** A call of two answers for itself: only what one that grows asks. */
const two = (names: string[]) => Object.fromEntries(names.map((n) => [n, async () => W.direct]));
vi.mock("@/lib/smartcomm-api", async (real) => ({
  ...(await real<object>()),
  ...route(["getCall", "getCurrentCall", "getRingingCalls", "declineCall", "uploadCallPart", "completeCallRecording", "setCallRecording"]),
  ...two(["dialCall", "reportCallAlive", "hangupCall", "reportCallView"]),
  getCallState: async (id: string, key: string) => (id === "c1" ? W.direct : W.server.answer("getCallState", [id, key])),
}));
vi.mock("@/lib/group-call-api", async (real) => ({
  ...(await real<object>()),
  ...route(["startGroupCall", "joinGroupCall", "endAndJoinGroupCall", "leaveGroupCall", "groupCallAlive", "addToGroupCall", "removeFromGroupCall", "lockGroupCall"]),
}));

let server: FakeGroupServer;
let micAllowed = true;
const locks = new Map<string, true>();
const pageListeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tell = (ev: string, p: unknown) => { for (const fn of W.socket.handlers[ev] || []) fn(p); };
const then = (what: () => unknown) => act(async () => { void what(); await vi.advanceTimersByTimeAsync(0); });
const room = () => W.rooms.at(-1) as StandInRoom;
const recorders = () => W.recorders as StandInRecorder[];
const last = () => recorders().at(-1)!;
/** What went up of my recording, as the server reads it. */
const sent = () => server.log.flatMap(({ name, args }) =>
  name === "uploadCallPart" ? [(({ side, part_index, part_count, started_ms }) => ({ side, part_index, part_count, started_ms }))(args[2] as Record<string, number>)]
    : name === "completeCallRecording" ? [args[1]] : []);

async function page() {
  vi.resetModules();
  const mod = await import("./group-session");
  const direct = await import("./call-session");
  const live = await import("@/lib/live-call");
  const { result } = renderHook(() => mod.useGroupCall());
  await act(async () => { direct.wireCallSocket(); await vi.advanceTimersByTimeAsync(20); });
  return { mod, direct, live, now: () => result.current };
}
type Page = Awaited<ReturnType<typeof page>>;
function refreshed(): void {
  window.dispatchEvent(new Event("pagehide"));
  const at = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(at);
  for (const [target, type, fn] of pageListeners.splice(0)) target.removeEventListener(type, fn);
  locks.clear();
  W.socket = W.makeSocket();
}
/** I started a call that is recorded, or not, and Amadou came. */
async function started(p: Page, recorded = true, comes = true) {
  await then(() => p.mod.startGroup("ops", ["amadou", "berthe"], recorded));
  if (comes) await then(() => server.moves({ status: "IN_CALL", connected_at: new Date().toISOString() }, { amadou: "JOINED" }));
}
/** Amadou called, Berthe is on it, and I answer. */
async function answered(p: Page, recorded = true) {
  server.has({ amadou: "JOINED", berthe: "JOINED", [W.ME]: "RINGING" }, {
    recording_enabled: recorded, connected_at: new Date(Date.now() - 60_000).toISOString(),
  });
  await then(() => server.rings());
  await then(p.mod.answerGroup);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(globalThis, { StandInRoom, StandInRecorder });
  vi.stubGlobal("RTCPeerConnection", FakePeerConnection);
  FakePeerConnection.instances.length = 0;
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
  W.rooms.length = W.recorders.length = W.sounds = 0;
  W.direct = null;
  W.server = server = new FakeGroupServer(W.ME, tell);
  server.records = true;
  micAllowed = true;
  locks.clear();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (name: string, _o: unknown, run: () => Promise<void>) => {
        if (locks.has(name)) return Promise.reject(new DOMException("held", "AbortError"));
        locks.set(name, true);
        return Promise.resolve((run ?? _o as () => Promise<void>)()).finally(() => locks.delete(name));
      },
      query: async () => ({ held: [...locks.keys()].map((name) => ({ name })) }),
    },
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        if (!micAllowed) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
        const t = { kind: "audio", readyState: "live", enabled: true, stop() { this.readyState = "ended"; }, clone() { return { ...this }; } };
        const streamOf = (track: typeof t): object => ({ getAudioTracks: () => [track], getTracks: () => [track], clone: () => streamOf({ ...track }) });
        return streamOf(t);
      },
    },
  });
});
afterEach(() => {
  refreshed();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("my own voice", () => {
  it("is recorded from the moment the second person comes, and declared when I leave", async () => {
    const p = await page();
    await started(p, true, false);
    await wait(5_000);
    expect(recorders()).toHaveLength(0);
    await then(() => server.moves({ status: "IN_CALL", connected_at: new Date().toISOString() }, { amadou: "JOINED" }));
    expect(recorders()).toHaveLength(1);
    expect(last().o).toMatchObject({ callId: "gc1", side: "p1", firstPart: 1 });
    expect(last().at).toEqual([0]);
    // Another one coming, or a beat, does not start a second one.
    await then(() => server.moves({}, { berthe: "JOINED" }));
    await wait(20_000);
    expect(recorders()).toHaveLength(1);
    await then(p.mod.leaveGroup);
    expect(last().over).toBe(true);
    expect(sent()).toEqual([
      { side: "p1", part_index: 1, part_count: 1, started_ms: 0 },
      { side: "p1", parts: 1, stay: 1 },
    ]);
    // With the call's own key, which a locked page has as well.
    expect(server.asked("completeCallRecording")[0].args[2]).toBe("key-gc1");
  });

  it("begins at its place in the call, by the server's clock", async () => {
    const p = await page();
    await answered(p);
    expect(last().o).toMatchObject({ side: "p3", firstPart: 1 });
    expect(last().at).toEqual([60_000]);
  });

  it("is laid by the quickest word of the server's clock: a slow one does not move it", async () => {
    const p = await page();
    await answered(p);
    // This word was on its way for four seconds.
    server.call!.rev += 1;
    const late = { ...server.state(), server_now: new Date(Date.now() - 4_000).toISOString() };
    await then(() => tell("call:group_state", late));
    await then(() => room().d.onStream({ getAudioTracks: () => [], getTracks: () => [] } as unknown as MediaStream));
    expect(last().at).toEqual([60_000, 60_000]);
  });

  it("is not recorded where the call is not, and nothing is declared", async () => {
    const p = await page();
    await answered(p, false);
    await wait(30_000);
    await then(p.mod.leaveGroup);
    expect(recorders()).toHaveLength(0);
    expect(sent()).toEqual([]);
  });

  it("I came and went before anything of it was recorded: nobody waits for it", async () => {
    const p = await page();
    await started(p, true, false);
    await then(p.mod.leaveGroup);
    expect(sent()).toEqual([{ side: "p1", parts: 0, stay: 1 }]);
  });

  it("is silent when I mute, when the host mutes me, and while the host holds the microphones", async () => {
    const p = await page();
    await answered(p);
    const heard: Array<boolean | null> = [];
    const look = () => heard.push(last().muted);
    look();
    await then(() => p.mod.setGroupMuted(true)); look();
    await then(() => p.mod.setGroupMuted(false)); look();
    await then(() => room().d.onMutedByHost()); look();
    await then(() => p.mod.setGroupMuted(false));
    await then(() => room().d.onHeldBack(true)); look();
    expect(heard).toEqual([false, true, false, true, true]);
    // Muted before the recording began: it begins silent.
    await then(p.mod.leaveGroup);
    await then(() => server.moves({}, { [W.ME]: "LEFT" }));
    await then(() => p.mod.startGroup("ops", ["amadou"], true));
    await then(() => p.mod.setGroupMuted(true));
    await then(() => server.moves({ status: "IN_CALL", connected_at: new Date().toISOString() }, { amadou: "JOINED" }));
    expect(recorders()).toHaveLength(2);
    expect(last().muted).toBe(true);
  });

  it("follows me to another microphone, once", async () => {
    const p = await page();
    await answered(p);
    const headset = { getAudioTracks: () => [], getTracks: () => [] } as unknown as MediaStream;
    await then(() => room().d.onStream(headset));
    await then(() => room().d.onStream(headset));
    expect(last().streams).toHaveLength(2);
    expect(last().streams[1]).toBe(headset);
  });

  it("stops while another app has the microphone, and says when it began again", async () => {
    const p = await page();
    await answered(p);
    await wait(10_000);
    await then(() => watch.d!.hold());
    expect(last().held).toBe(true);
    await wait(30_000);
    await then(() => watch.d!.resume());
    expect(last().at).toEqual([60_000, 100_000]);
  });
});

describe("each time I come in", () => {
  it("a refresh goes on under the next number of the same stay", async () => {
    const before = await page();
    await answered(before);
    await wait(10_000);
    refreshed();
    await page();
    expect(recorders()).toHaveLength(2);
    expect(last().o).toMatchObject({ side: "p3", firstPart: 2 });
    expect(last().at).toEqual([70_000]);
  });

  it("the server had taken me out meanwhile: that recording is declared, and the next has numbers of its own", async () => {
    const p = await page();
    await answered(p);
    server.down = true;
    await wait(60_000);
    server.down = false;
    await then(() => server.moves({}, { [W.ME]: "LEFT" }));
    await wait(1_000);
    expect(p.now().phase).toBe("in_call");
    expect(server.stay).toBe(2);
    expect(recorders().map((r) => [r.o.firstPart, r.over])).toEqual([[1, true], [1, false]]);
    await then(p.mod.leaveGroup);
    expect(sent()).toEqual([
      { side: "p3", part_index: 1, part_count: 1, started_ms: 60_000 },
      { side: "p3", parts: 1, stay: 1 },
      { side: "p3", part_index: 101, part_count: 1, started_ms: 120_000 },
      { side: "p3", parts: 1, stay: 2 },
    ]);
  });

  /** What I said of how much there is, for each time I came in. */
  const said = () => sent().filter((x) => "stay" in (x as object));

  it("a page that died, and its person looks again once the server has taken them out: the call goes on, and that recording is declared", async () => {
    const before = await page();
    await answered(before);
    refreshed();
    Object.assign(server.call!.people.find((x) => x.user_id === W.ME)!, { state: "LEFT" });
    const p = await page();
    // As the app does when it starts (comms-live.tsx).
    await then(async () => (await import("./call-recording")).resumeCallUploads());
    await wait(100);
    expect(said()).toEqual([{ side: "p3", parts: 1, stay: 1 }]);
    await then(() => p.mod.joinGroup("gc1"));
    expect(last().o).toMatchObject({ side: "p3", firstPart: 1 });
    await then(p.mod.leaveGroup);
    expect(said()).toEqual([{ side: "p3", parts: 1, stay: 1 }, { side: "p3", parts: 1, stay: 2 }]);
  });

  it("a page that was still on the call as far as anybody knew: declared as I join again", async () => {
    const before = await page();
    await answered(before);
    refreshed();
    micAllowed = false;
    const p = await page();
    expect(p.now().elsewhere?.callId).toBe("gc1");
    micAllowed = true;
    // Half a minute later it is another coming in.
    await then(() => p.mod.joinGroup("gc1"));
    expect(server.stay).toBe(2);
    expect(said()).toEqual([{ side: "p3", parts: 1, stay: 1 }]);
    // Not while another tab of this browser is still on it: that one says it itself.
    await then(p.mod.leaveGroup);
    await answered(p);
    refreshed();
    locks.set("praxis.call.gc1", true);
    const other = await page();
    await then(() => other.mod.joinGroup("gc1"));
    expect(said()).toHaveLength(2);
  });

  it("goes up before a sign-out is through", async () => {
    const p = await page();
    await answered(p);
    let done = false;
    await then(() => p.live.endCallHere().then(() => { done = true; }));
    await wait(100);
    expect(done).toBe(true);
    expect(sent().at(-1)).toEqual({ side: "p3", parts: 1, stay: 1 });
  });
});

describe("turned on during the call", () => {
  it("everybody on it hears two notes, reads it, and is recorded from there", async () => {
    const p = await page();
    await answered(p, false);
    await wait(30_000);
    await then(() => server.moves({ recording_enabled: true, recording_on_at: new Date().toISOString() }));
    expect(W.sounds).toBe(1);
    expect(p.now().recording.started).toBe(true);
    expect(last().at).toEqual([90_000]);
    // A state that left before it cannot turn it off again.
    await then(() => tell("call:group_state", { ...server.state(), rev: server.call!.rev + 1, recording_enabled: false, recording_on_at: null }));
    expect(p.now().call?.recording_enabled).toBe(true);
    await wait(5_000);
    expect(p.now().recording.started).toBe(false);
    expect(recorders()).toHaveLength(1);
  });

  it("is no news for whoever comes after it", async () => {
    const p = await page();
    server.has({ amadou: "JOINED", berthe: "JOINED", [W.ME]: "RINGING" }, { recording_enabled: true, recording_on_at: new Date().toISOString() });
    await then(() => server.rings());
    await then(p.mod.answerGroup);
    expect(W.sounds).toBe(0);
    expect(recorders()).toHaveLength(1);
  });

  it("while my page was away: said when it is back", async () => {
    const before = await page();
    await answered(before, false);
    refreshed();
    Object.assign(server.call!, { recording_enabled: true, recording_on_at: new Date().toISOString() });
    const p = await page();
    expect(W.sounds).toBe(1);
    expect(p.now().recording.started).toBe(true);
    expect(last().o.firstPart).toBe(1);
  });
});

describe("the choice of whoever started it", () => {
  it("starts it recorded or not, as ticked", async () => {
    const p = await page();
    await started(p, false);
    expect(server.asked("startGroupCall")[0].args[2]).toBe(false);
    expect(p.now()).toMatchObject({ call: { recording_enabled: false }, recording: { choice: true } });
    expect(recorders()).toHaveLength(0);
    // The button, during the call.
    await then(() => p.mod.chooseGroupRecording(true));
    expect(p.now()).toMatchObject({ call: { recording_enabled: true }, recording: { started: true, busy: false, problem: null } });
    expect(W.sounds).toBe(1);
    expect(recorders()).toHaveLength(1);
  });

  it("ticks and unticks until somebody has come; the last of two quick ones wins", async () => {
    const p = await page();
    await started(p, true, false);
    await then(() => { void p.mod.chooseGroupRecording(false); void p.mod.chooseGroupRecording(true); void p.mod.chooseGroupRecording(false); });
    expect(p.now()).toMatchObject({ call: { recording_enabled: false }, recording: { wish: null, busy: false } });
    expect(server.asked("setCallRecording").map((l) => l.args[1])).toEqual([false]);
    expect(W.sounds).toBe(0);
    await then(() => server.moves({ status: "IN_CALL", connected_at: new Date().toISOString() }, { amadou: "JOINED" }));
    expect(recorders()).toHaveLength(0);
  });

  it("somebody came in the moment of the untick: it goes back, with the reason", async () => {
    const p = await page();
    await started(p, true, false);
    // The server knows, and this page has not heard.
    Object.assign(server.call!, { status: "IN_CALL", connected_at: new Date().toISOString() });
    await then(() => p.mod.chooseGroupRecording(false));
    expect(p.now()).toMatchObject({ call: { recording_enabled: true }, recording: { wish: null, problem: "RECORDING_STAYS_ON" } });
  });

  it("is nobody else's", async () => {
    const p = await page();
    await answered(p, false);
    expect(p.now().recording.choice).toBe(false);
    await then(() => p.mod.chooseGroupRecording(true));
    expect(server.asked("setCallRecording")).toHaveLength(0);
  });

  it("is not offered where the company does not record", async () => {
    server.records = false;
    const p = await page();
    await started(p);
    expect(p.now()).toMatchObject({ call: { recording_enabled: false }, recording: { choice: false } });
  });
});

describe("End and Join", () => {
  /** The call at Customs, which is recorded and has been going on for a while. */
  const customs = (rows: Record<string, string>) => {
    const mine = server.call;
    server.has(rows as never, { call_id: "gc2", group_id: "customs", channel_name: "Customs", recording_enabled: true, connected_at: new Date(Date.now() - 60_000).toISOString() });
    server.left = mine;
  };

  it("the recording of the group I leave is ended and declared, and the next begins on a copy of the same microphone", async () => {
    const p = await page();
    await started(p);
    await wait(10_000);
    customs({ amadou: "JOINED", berthe: "JOINED", [W.ME]: "BUSY" });
    const [first] = recorders();
    const upTo = server.log.length;
    await then(() => p.mod.endAndJoin("gc2"));
    await wait(100);
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, call: { call_id: "gc2" } });
    expect(recorders()).toHaveLength(2);
    expect(first.over).toBe(true);
    // Nothing of the first is ended before the server has given me the place.
    const names = server.log.slice(upTo).map((x) => x.name);
    expect(names[0]).toBe("endAndJoinGroupCall");
    expect(server.asked("completeCallRecording").map(({ args }) => args.slice(0, 2))).toEqual([["gc1", { side: "p1", parts: 1, stay: 1 }]]);
    expect(last().o).toMatchObject({ callId: "gc2", side: "p3", firstPart: 1 });
    expect(last().streams).toHaveLength(1);
    expect(last().over).toBe(false);
    expect(last().at[0]).toBeGreaterThanOrEqual(60_000);
  });

  it("goes on recording the call I am on when the other has no place", async () => {
    const p = await page();
    await started(p);
    customs({ amadou: "JOINED", berthe: "JOINED" });
    server.call!.max_people = 2;
    await then(() => p.mod.endAndJoin("gc2"));
    await wait(1_000);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc1" }, refused: { callId: "gc2", text: "full" } });
    expect(recorders()).toHaveLength(1);
    expect(last()).toMatchObject({ over: false, muted: false });
    expect(server.asked("completeCallRecording")).toHaveLength(0);
  });

  it("from a call of two: that one is recorded to its end, and the group from there", async () => {
    const p = await page();
    W.direct = {
      call_id: "c1", group_id: "g1", caller_id: W.ME, callee_id: "amadou", status: "RINGING", started_at: new Date().toISOString(),
      ice: { iceServers: [], turnConfigured: false }, call_key: "key-c1", recording_enabled: true, recording_available: true,
    };
    await then(() => p.direct.dial("g1", "Amadou"));
    await then(() => tell("call:accepted", { call_id: "c1", recording_enabled: true }));
    await then(() => FakePeerConnection.instances.at(-1)!.setIceState("connected"));
    expect(recorders().map((r) => r.o.callId)).toEqual(["c1"]);
    await wait(10_000);
    customs({ berthe: "JOINED", chi: "JOINED" });
    await then(() => p.mod.endAndJoin("gc2"));
    await wait(100);
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, call: { call_id: "gc2" } });
    expect(recorders().map((r) => [r.o.callId, r.o.side, r.over])).toEqual([["c1", "caller", true], ["gc2", "p3", false]]);
    expect(server.asked("completeCallRecording").map(({ args }) => args.slice(0, 2))).toEqual([["c1", { side: "caller", parts: 1 }]]);
  });
});

describe("a call of two that grows", () => {
  it("is recorded as the call of two until it ends, and from that moment as the group, on the same microphone", async () => {
    const p = await page();
    W.direct = {
      call_id: "c1", group_id: "g1", caller_id: W.ME, callee_id: "amadou", status: "RINGING", started_at: new Date().toISOString(),
      ice: { iceServers: [], turnConfigured: false }, call_key: "key-c1", recording_enabled: true, recording_available: true,
    };
    await then(() => p.direct.dial("g1", "Amadou"));
    await then(() => tell("call:accepted", { call_id: "c1", recording_enabled: true }));
    await then(() => FakePeerConnection.instances.at(-1)!.setIceState("connected"));
    expect(recorders().map((r) => [r.o.callId, r.o.side])).toEqual([["c1", "caller"]]);
    await wait(10_000);

    // Berthe was added, and has answered.
    server.has({ [W.ME]: "WAITING", amadou: "WAITING", berthe: "JOINED" }, {
      from_call_id: "c1", group_id: null, channel_name: null, recording_enabled: true,
    });
    await then(() => server.moves());
    await wait(500);
    expect(p.now().arrived).toBe(true);
    // Both ways are open: the call of two is the one that is heard and recorded.
    expect(recorders()).toHaveLength(1);

    await then(() => tell("call:ended", { call_id: "c1", status: "ENDED", end_reason: "became_group" }));
    const [first, second] = recorders();
    expect(recorders()).toHaveLength(2);
    expect(first.over).toBe(true);
    expect(second.o).toMatchObject({ callId: "gc1", side: "p1", firstPart: 1 });
    expect(second.streams[0]).toBe(first.streams[0]);
    expect(second.at).toEqual([500]);
    // The microphone becomes the group's a moment later: nothing changes for it.
    await wait(3_000);
    expect(second.streams).toHaveLength(1);
    expect(second.over).toBe(false);
    expect(sent()).toEqual([
      { side: "caller", part_index: 1, part_count: 1, started_ms: 0 },
      { side: "caller", parts: 1 },
    ]);
  });
});
