/**
 * Coming back to a call, a hold, and two calls (owner, 29/12/2026, points 15 to
 * 19): what this device does, against a server that keeps the calls
 * (test/fake-call-server.ts).
 *
 * A page that crashes here is really gone: its timers, its listeners, its line
 * and its locks. What the next page knows is what the browser kept.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { ApiError } from "@/lib/api-client";
import { FakePeerConnection } from "@/test/fake-peer-connection";
import { FakeCallServer } from "@/test/fake-call-server";

const W = vi.hoisted(() => {
  type Fn = (p: unknown) => void;
  const makeSocket = () => {
    const handlers: Record<string, Fn[]> = {};
    return {
      handlers,
      connected: true,
      sent: [] as Array<[string, Record<string, unknown>]>,
      on: (ev: string, fn: Fn) => void (handlers[ev] ||= []).push(fn),
      off: () => {},
      emit(ev: string, p: Record<string, unknown>) { this.sent.push([ev, p]); },
    };
  };
  return {
    ME: "11111111-1111-1111-1111-111111111111",
    makeSocket,
    socket: makeSocket(),
    line: null as ReturnType<typeof makeSocket> | null,
    lineKey: "",
    locked: () => {},
    server: null as unknown as { answer: (name: string, args: unknown[]) => unknown },
    chords: [] as boolean[],
    /** How often the two notes of a recording that starts were played. */
    notes: 0,
    handheld: false,
  };
});

vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => W.socket,
  disconnectCommsSocket: () => {},
  commsSocketReady: async () => W.socket.connected,
  onCommsSocketClosed: (fn: () => void) => { W.locked = fn; },
  openCallLine: (key: string) => { W.lineKey = key; return (W.line = W.makeSocket()); },
  closeCallLine: () => { W.line = null; },
  renewCommsSocket: () => {},
}));
vi.mock("@/lib/smartcomm-api", async (real) => {
  const names = ["dialCall", "acceptCall", "hangupCall", "reportCallFailure", "getCall", "getCallState", "reportCallAlive",
    "getCurrentCall", "getRingingCalls", "getCallTurn", "rejoinCall", "holdCall", "resumeCall", "switchCall",
    "reportCallView", "uploadCallPart", "completeCallRecording", "setCallRecording"];
  return {
    ...(await real<typeof import("@/lib/smartcomm-api")>()),
    ...Object.fromEntries(names.map((n) => [n, async (...a: unknown[]) => {
      try {
        return W.server.answer(n, a);
      } catch (e) {
        // Each page has modules of its own, and knows an ApiError by its own.
        const { ApiError: Its } = await import("@/lib/api-client");
        const { code, message, status } = e as ApiError;
        throw new Its(code, message, status);
      }
    }])),
  };
});
vi.mock("./recording-sound", () => ({ playRecordingStarted: () => { W.notes += 1; } }));
vi.mock("./call-chords", () => ({ syncChords: (on: boolean) => { if (W.chords.at(-1) !== on) W.chords.push(on); } }));
vi.mock("./call-awake", async (real) => ({
  ...(await real<typeof import("./call-awake")>()), syncCallAwake: () => {}, isHandheld: () => W.handheld, callAudioContext: () => null,
}));

/* ── The browser: what survives a page, and what does not ───────────────── */

/** The disk, as the upload queue uses it (jsdom has no IndexedDB). */
const disk = { items: new Map<string, unknown>(), pieces: new Map<string, unknown>(), notes: new Map<string, unknown>(), hangs: false };
const never = () => new Promise<never>(() => {});
vi.mock("./call-disk", async (real) => ({
  ...(await real<object>()),
  diskNote: (name: string) => ({
    read: async () => (disk.hangs ? never() : structuredClone(disk.notes.get(name)) ?? null),
    write: async (what: unknown) => void disk.notes.set(name, structuredClone(what)),
  }),
}));
vi.mock("./call-upload-outbox", async (real) => {
  const it = await real<typeof import("./call-upload-outbox")>();
  const keep = (what: Map<string, { id: string }>) => ({
    all: async () => (disk.hangs ? never() : [...what.values()]),
    put: async (x: { id: string }) => void what.set(x.id, x),
    remove: async (id: string) => void what.delete(id),
    removeAll: async (prefix: string) => { for (const id of [...what.keys()]) if (id.startsWith(prefix)) what.delete(id); },
  });
  return { ...it, indexedDbStore: () => keep(disk.items as never), indexedDbPieces: () => keep(disk.pieces as never) };
});

const locks = new Map<string, Array<() => void>>();
const fakeLocks = {
  request(name: string, a: unknown, b?: () => Promise<unknown>) {
    const run = (b ?? a) as () => Promise<unknown>;
    const { signal } = (b ? a : {}) as { signal?: AbortSignal };
    return new Promise((resolve, reject) => {
      const queue = locks.get(name) ?? [];
      const go = () => void Promise.resolve(run()).then(resolve, reject).finally(() => {
        queue.shift();
        if (queue.length) queue[0]();
        else locks.delete(name);
      });
      queue.push(go);
      locks.set(name, queue);
      if (queue.length === 1) go();
      signal?.addEventListener("abort", () => {
        const at = queue.indexOf(go);
        if (at > 0) {
          queue.splice(at, 1);
          reject(new DOMException("aborted", "AbortError"));
        }
      });
    });
  },
  query: async () => ({ held: [...locks.keys()].map((name) => ({ name })) }),
};

type Track = { enabled: boolean; muted: boolean; readyState: string; stop: () => void; clone: () => Track; id: number };
const mics: Track[] = [];
function track(id = mics.length + 1): Track {
  const t: Track = { id, enabled: true, muted: false, readyState: "live", stop: () => { t.readyState = "ended"; }, clone: () => track(id) };
  return t;
}
let micAllowed = true;
const open = () => mics.filter((t) => t.readyState === "live");

class FakeRecorder {
  static isTypeSupported = () => true;
  state = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(readonly stream: { getAudioTracks: () => Track[] }) {}
  start(slice: number) {
    this.state = "recording";
    this.timer = setInterval(() => this.ondataavailable?.({ data: new Blob(["ab"]) }), slice);
  }
  stop() {
    this.state = "inactive";
    clearInterval(this.timer);
    queueMicrotask(() => { this.ondataavailable?.({ data: new Blob(["z"]) }); this.onstop?.(); });
  }
}

const pcs = FakePeerConnection.instances;
const pageListeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tell = (ev: string, p: unknown) => {
  for (const fn of (W.line ?? W.socket).handlers[ev] || []) fn(p);
};
const fire = (ev: string, p: unknown) => act(async () => { tell(ev, p); await vi.advanceTimersByTimeAsync(0); });

let server: FakeCallServer;
async function page() {
  vi.resetModules();
  const mod = await import("./call-session");
  const { result } = renderHook(() => mod.useCall());
  await act(async () => { mod.wireCallSocket(); await vi.advanceTimersByTimeAsync(20); });
  return { mod, now: () => result.current };
}
type Page = Awaited<ReturnType<typeof page>>;

/** Refreshed, crashed or killed: nothing of it runs any more. */
function gone() {
  // Clearing the timers also puts this clock back to its start.
  const at = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(at);
  for (const [target, type, fn] of pageListeners.splice(0)) target.removeEventListener(type, fn);
  locks.clear();
  for (const pc of pcs) pc.close();
  for (const t of open()) t.stop();
  W.socket = W.makeSocket();
  W.line = null;
}
const sound = () => act(async () => { pcs[pcs.length - 1].setIceState("connected"); await vi.advanceTimersByTimeAsync(600); });

/** I dialled c1, they answered, and there is sound. */
async function talking(p: Page) {
  await act(async () => { await p.mod.dial("g-c1", "Aïcha"); await vi.advanceTimersByTimeAsync(0); });
  await act(async () => { server.accepted("c1"); await vi.advanceTimersByTimeAsync(0); });
  await sound();
  expect(p.now().phase).toBe("in_call");
}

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
  W.chords.length = 0;
  W.notes = 0;
  W.handheld = false;
  server = new FakeCallServer(W.ME, tell);
  W.server = server;
  pcs.length = 0;
  mics.length = 0;
  micAllowed = true;
  disk.items.clear();
  disk.pieces.clear();
  disk.notes.clear();
  disk.hangs = false;
  locks.clear();
  vi.stubGlobal("RTCPeerConnection", FakePeerConnection);
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  vi.stubGlobal("MediaStream", class { constructor(readonly tracks: Track[] = []) {} getAudioTracks() { return this.tracks; } getTracks() { return this.tracks; } });
  vi.stubGlobal("Audio", class { autoplay = false; srcObject: unknown = null; setAttribute() {} async play() {} pause() {} });
  Object.defineProperty(navigator, "locks", { configurable: true, value: fakeLocks });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => {
        if (!micAllowed) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
        const t = track();
        mics.push(t);
        return { getAudioTracks: () => [t], getTracks: () => [t] };
      }),
    },
  });
});
afterEach(() => {
  gone();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/* ── 15 ──────────────────────────────────────────────────────────────────── */

describe("the page was refreshed, or crashed, during a call", () => {
  it("comes back by itself: Reconnecting, its own first word, and then the sound", async () => {
    const before = await page();
    await talking(before);
    await wait(65_000);
    gone();
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: true, elapsedS: 65, call: { call_id: "c1" }, peerName: "Peer c1" });
    expect(open()).toHaveLength(1);
    expect(W.socket.sent.map(([ev]) => ev)).toContain("call:rejoin");
    await wait(0);
    await sound();
    await wait(3_000);
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: false });
    expect(p.now().elapsedS).toBeGreaterThanOrEqual(68);
    // Nobody hung up, and nothing about another device is said.
    expect(server.times("hangupCall")).toEqual([]);
    expect(p.now().elsewhere).toBeNull();
  });

  it("somebody who had muted comes back muted", async () => {
    const before = await page();
    await talking(before);
    act(() => before.mod.setMuted(true));
    gone();
    const p = await page();
    await wait(10);
    expect(p.now().muted).toBe(true);
    expect(open()[0].enabled).toBe(false);
  });

  it("the recording goes on with the next number, and what the page had not closed is sent", async () => {
    const before = await page();
    await talking(before);
    await wait(9_000);
    gone();
    await wait(4_000);
    const p = await page();
    await sound();
    await wait(6_000);
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(100); });
    const parts = server.parts.get("c1")!;
    expect(parts.map((x) => x.index)).toEqual([1, 2]);
    // Two seconds are what a crash may cost.
    expect(parts[0].duration_ms).toBeGreaterThanOrEqual(8_000);
    // And each says where in the call it belongs.
    expect(parts[1].started_ms! - parts[0].started_ms!).toBeGreaterThanOrEqual(13_000);
    expect(server.declared).toEqual([["c1", 2]]);
  });

  it("killed before the browser had written anything down: it comes back all the same, as muted as it was", async () => {
    const before = await page();
    await talking(before);
    await act(async () => { before.mod.setMuted(true); await vi.advanceTimersByTimeAsync(100); });
    gone();
    // What a page puts in localStorage reaches the disk five seconds later, or
    // more: a browser that was killed has none of it.
    localStorage.removeItem("praxis.calls.here");
    const p = await page();
    await sound();
    expect(p.now().phase).toBe("in_call");
    expect(p.now().muted).toBe(true);
    expect(open()[0].enabled).toBe(false);
  });

  it("a disk that never answers does not keep the call from coming back", async () => {
    const before = await page();
    await talking(before);
    await wait(9_000);
    gone();
    disk.hangs = true;
    const p = await page();
    await wait(2_500);
    await sound();
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: false });
    expect(server.times("rejoinCall")).toHaveLength(1);
  });

  it("the page takes the call while it is asking whether another one has it: its old pieces are not left for a minute", async () => {
    const before = await page();
    await talking(before);
    await wait(9_000);
    gone();
    // The browser answers a moment later, and by then this page has the call.
    vi.spyOn(fakeLocks, "query").mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { held: [...locks.keys()].map((name) => ({ name })) };
    });
    const answer = server.answer.bind(server);
    vi.spyOn(server, "answer").mockImplementation((async (name: string, a: unknown[]) => {
      if (name === "getCurrentCall") await new Promise((r) => setTimeout(r, 5));
      return answer(name, a);
    }) as typeof server.answer);
    await page();
    await sound();
    await wait(3_000);
    expect(server.parts.get("c1")?.map((x) => x.index)).toEqual([1]);
  });

  it("a browser that was killed forgot its last seconds: no part number is used twice", async () => {
    const before = await page();
    await talking(before);
    await wait(9_000);
    // What a page keeps of itself is written to the disk some seconds later.
    const kept = JSON.parse(localStorage.getItem("praxis.calls.here")!);
    kept.c1.part = 0;
    localStorage.setItem("praxis.calls.here", JSON.stringify(kept));
    gone();
    const p = await page();
    await sound();
    await wait(6_000);
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(100); });
    expect(server.parts.get("c1")!.map((x) => x.index)).toEqual([1, 2]);
    expect(server.declared).toEqual([["c1", 2]]);
  });

  it("only one tab of the browser: another one that is open says where the call is", async () => {
    const before = await page();
    await talking(before);
    gone();
    void fakeLocks.request("praxis.call.c1", () => new Promise(() => {}));
    const p = await page();
    expect(open()).toHaveLength(0);
    await wait(1_600);
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "c1", status: "in_call" } });
    expect(server.times("rejoinCall")).toEqual([]);
  });

  it("the network is what is missing: asked again for thirty seconds, and then it is over", async () => {
    const before = await page();
    await talking(before);
    gone();
    const p = await page();
    gone();
    server.down = false;
    const q = await page();
    expect(q.now().phase).toBe("in_call");
    expect(p).toBeTruthy();
    gone();

    const answer = server.rejoinCall.bind(server);
    server.rejoinCall = () => { throw new ApiError("NETWORK", "offline", 0); };
    const late = await page();
    await wait(9_000);
    expect(late.now()).toMatchObject({ phase: "in_call", recovering: true });
    expect(server.times("rejoinCall").length).toBeGreaterThanOrEqual(5);
    server.rejoinCall = answer;
    await wait(2_500);
    expect(pcs[pcs.length - 1].closed).toBe(false);
    gone();

    server.rejoinCall = () => { throw new ApiError("NETWORK", "offline", 0); };
    const never = await page();
    await wait(33_000);
    expect(never.now()).toMatchObject({ phase: "ended", endedReason: "disconnected" });
    expect(open()).toHaveLength(0);
  });

  it("the call ended meanwhile: the page says nothing about it, and its recording is complete", async () => {
    const before = await page();
    await talking(before);
    await wait(5_000);
    gone();
    server.end("c1", "disconnected", false);
    const p = await page();
    await wait(100);
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: null });
    expect(server.parts.get("c1")!.map((x) => x.index)).toEqual([1]);
    expect(server.declared).toEqual([["c1", 1]]);
    expect(localStorage.getItem("praxis.calls.here")).toBeNull();
  });

  it("the microphone is refused: the call goes on, and one tap takes it up", async () => {
    const before = await page();
    await talking(before);
    gone();
    micAllowed = false;
    const p = await page();
    await wait(10);
    expect(p.now().phase).toBe("idle");
    expect(p.now().elsewhere).toMatchObject({ callId: "c1", status: "in_call", problem: expect.stringMatching(/Microphone blocked/) });
    expect(server.times("hangupCall")).toEqual([]);
    micAllowed = true;
    await act(async () => { await p.mod.continueHere(); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ phase: "in_call", elsewhere: null });
    expect(server.times("rejoinCall")).toHaveLength(1);
  });

  it("while the phone is still ringing there: it goes on ringing, and the answer finds this page", async () => {
    const before = await page();
    await act(async () => { await before.mod.dial("g-c1", "Aïcha"); });
    gone();
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "outgoing", ringSecondsLeft: 40, peerName: "Peer c1" });
    expect(open()).toHaveLength(1);
    await act(async () => { server.accepted("c1"); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: true });
    // The microphone that was opened for the ringing, not a second one.
    expect(mics).toHaveLength(2);
    await sound();
    await wait(600);
    expect(p.now().recovering).toBe(false);
  });

  it("End Call while it is still coming back ends it", async () => {
    const before = await page();
    await talking(before);
    gone();
    server.rejoinCall = () => { throw new ApiError("NETWORK", "offline", 0); };
    const p = await page();
    await act(async () => { await p.mod.hangup(); });
    expect(p.now().phase).toBe("ended");
    await wait(5_000);
    expect(open()).toHaveLength(0);
    expect(server.row("c1").status).toBe("ENDED");
  });
});

describe("the call moves between my devices", () => {
  it("Continue Here takes it up on this one, with part numbers of its own", async () => {
    server.add("c1", "callee", { status: "IN_CALL", connected_at: new Date(Date.now() - 200_000).toISOString() });
    server.parts.set("c1", [{ index: 1 }, { index: 2 }]);
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "c1", peerName: "Peer c1", status: "in_call", side: "callee" } });
    await act(async () => { await p.mod.continueHere(); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ phase: "in_call", elapsedS: 200, elsewhere: null });
    await sound();
    await wait(4_000);
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(100); });
    // Two numbers are left for what the other device is still sending.
    expect(server.parts.get("c1")!.map((x) => x.index)).toEqual([1, 2, 5]);
  });

  it("the first device lets go without ending anything, and says where the call is", async () => {
    const p = await page();
    await talking(p);
    await wait(5_000);
    await fire("call:moved", { call_id: "c1", device: "my-phone" });
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "c1", status: "in_call" } });
    expect(open()).toHaveLength(0);
    expect(pcs[0].closed).toBe(true);
    await wait(100);
    // Its last part goes up; that there are no more is the other device's word.
    expect(server.parts.get("c1")).toHaveLength(1);
    expect(server.declared).toEqual([]);
    expect(server.times("hangupCall")).toEqual([]);
    expect(localStorage.getItem("praxis.calls.here")).toBeNull();
  });

  it("the server's word about this very page is not somebody else's", async () => {
    const p = await page();
    await talking(p);
    const { THIS_PAGE } = await import("./call-memory");
    await fire("call:moved", { call_id: "c1", device: THIS_PAGE });
    expect(p.now().phase).toBe("in_call");
  });
});

/* ── 17 and 18 ───────────────────────────────────────────────────────────── */

describe("on hold", () => {
  it("they are away: chords here, nothing sent, nothing recorded, no Reconnecting", async () => {
    const p = await page();
    await talking(p);
    await wait(5_000);
    await act(async () => { server.theyAre("c1", true); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now().hold).toMatchObject({ me: false, them: true });
    expect(W.chords.at(-1)).toBe(true);
    // The microphone stays open and disabled: closed, the page may not play.
    expect(open()).toHaveLength(1);
    expect(open()[0].enabled).toBe(false);
    pcs[0].setSound(false);
    await wait(120_000);
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: false });
    expect(server.times("reportCallAlive").length).toBeGreaterThanOrEqual(5);
    expect(server.parts.get("c1")).toHaveLength(1);

    await act(async () => { server.theyAre("c1", false); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now().hold).toBeNull();
    expect(W.chords.at(-1)).toBe(false);
    expect(open()[0].enabled).toBe(true);
    pcs[0].setSound(true);
    await wait(4_000);
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(100); });
    const [one, two] = server.parts.get("c1")!;
    expect([one.index, two.index]).toEqual([1, 2]);
    expect(two.started_ms! - one.started_ms!).toBeGreaterThanOrEqual(125_000);
  });

  it("this device lost its microphone: the server is told, and nothing goes out until it is back", async () => {
    const p = await page();
    await talking(p);
    open()[0].muted = true;
    navigator.mediaDevices.getUserMedia = vi.fn(async () => { throw Object.assign(new Error("busy"), { name: "NotReadableError" }); });
    await wait(3_600);
    expect(server.times("holdCall")).toEqual([["c1", "me", "key-c1"]]);
    expect(p.now().hold).toMatchObject({ me: true, them: false });
    expect(pcs[0].senders[0].track).toBeNull();
    expect(W.chords.at(-1) ?? false).toBe(false);
    mics[0].muted = false;
    await wait(600);
    expect(p.now().hold).toBeNull();
    expect(pcs[0].senders[0].track).toBe(mics[0]);
  });

  it("an older word never undoes a newer one", async () => {
    const p = await page();
    await talking(p);
    const old = server.hold(server.row("c1"));
    await wait(100);
    await act(async () => { server.theyAre("c1", true); });
    await fire("call:hold", old);
    expect(p.now().hold?.them).toBe(true);
  });

  it("the event was missed: the beat says it, both ways", async () => {
    const p = await page();
    await talking(p);
    server.theyAre("c1", true, false);
    await wait(20_000);
    expect(p.now().hold?.them).toBe(true);
    server.theyAre("c1", false, false);
    await wait(20_000);
    expect(p.now().hold).toBeNull();
  });

  it("their phone froze the page: they are busy, and nobody reads Reconnecting", async () => {
    const p = await page();
    await talking(p);
    await fire("call:view", { call_id: "c1", user_id: "them-c1", out: true, mic: false });
    pcs[0].setSound(false);
    const seen: boolean[] = [];
    for (let i = 0; i < 10; i += 1) {
      await wait(500);
      seen.push(p.now().recovering);
    }
    expect(seen).not.toContain(true);
    expect(server.times("holdCall")).toEqual([["c1", "them", "key-c1"]]);
    expect(p.now().hold?.them).toBe(true);
  });

  it("their page is in view and their network is gone: that is Reconnecting", async () => {
    const p = await page();
    await talking(p);
    await fire("call:view", { call_id: "c1", user_id: "them-c1", out: true, mic: true });
    pcs[0].setSound(false);
    await wait(3_600);
    expect(p.now().recovering).toBe(true);
    expect(server.times("holdCall")).toEqual([]);
  });

  it("the five minutes are over: the call ends with its own reason", async () => {
    const p = await page();
    await talking(p);
    await act(async () => { server.theyAre("c1", true); });
    await act(async () => { server.end("c1", "hold_timeout"); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ phase: "ended", endedReason: "hold_timeout", hold: null });
    expect(W.chords.at(-1)).toBe(false);
  });

  it("refreshed during a hold, the page comes back to a call on hold", async () => {
    const before = await page();
    await talking(before);
    server.theyAre("c1", true);
    await wait(40_000);
    gone();
    const p = await page();
    await wait(50_000);
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: false });
    expect(p.now().hold?.them).toBe(true);
    expect(W.chords.at(-1)).toBe(true);
    await act(async () => { server.theyAre("c1", false); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now().recovering).toBe(true);
    await sound();
    await wait(600);
    expect(p.now()).toMatchObject({ hold: null, recovering: false });
  });
});

/* ── 19 ──────────────────────────────────────────────────────────────────── */

describe("a second caller", () => {
  const answerSecond = async (p: Page) => {
    await act(async () => { server.calls("c2", "Moussa"); });
    await act(async () => { await p.mod.holdAndAnswer(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
  };

  it("I call somebody who is on a call: I read it, and then it rings", async () => {
    server.dialCall = () => ({ ...server.add("c1", "caller", { waiting: true }), ice: { iceServers: [] }, call_key: "k" }) as never;
    const p = await page();
    await act(async () => { await p.mod.dial("g-c1", "Aïcha"); });
    expect(p.now()).toMatchObject({ phase: "outgoing", peerBusy: true });
    await fire("call:rings", { call_id: "c1" });
    expect(p.now()).toMatchObject({ phase: "outgoing", peerBusy: false });
  });

  it("waits: a line with their name, and the missed call if nothing is done", async () => {
    const p = await page();
    await talking(p);
    await act(async () => { server.calls("c2", "Moussa"); });
    expect(p.now()).toMatchObject({ phase: "in_call", waitingCaller: { callId: "c2", name: "Moussa" }, call: { call_id: "c1" } });
    await fire("call:busy", { call_id: "c2", group_id: "g-c2", from: { user_id: "them-c2", name: "Moussa" } });
    expect(p.now()).toMatchObject({ waitingCaller: null, calledMeanwhile: { callId: "c2", name: "Moussa" } });
  });

  it("on a device that is not on the call there is no line", async () => {
    const p = await page();
    await act(async () => { server.calls("c2", "Moussa"); });
    expect(p.now().waitingCaller).toBeNull();
  });

  it("Hold and Answer: the first is on hold, the second has the same microphone", async () => {
    const p = await page();
    await talking(p);
    await answerSecond(p);
    expect(p.now()).toMatchObject({
      phase: "in_call", call: { call_id: "c2" }, peerName: "Moussa", waitingCaller: null, parked: { callId: "c1", name: "Aïcha" },
    });
    expect(mics).toHaveLength(1);
    expect(open()).toHaveLength(1);
    expect(pcs[0].closed).toBe(true);
    expect(server.row("c1").caller_away_since).toBeTruthy();
    // On hold, not over.
    expect(server.declared).toEqual([]);
  });

  it("the switch goes to the other and back, and each keeps its own Mute and numbers", async () => {
    const p = await page();
    await talking(p);
    act(() => p.mod.setMuted(true));
    await wait(4_000);
    await answerSecond(p);
    expect(p.now().muted).toBe(false);
    await wait(4_000);
    await act(async () => { await p.mod.switchCalls(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c1" }, muted: true, parked: { callId: "c2" }, switching: false });
    expect(server.row("c1").caller_away_since).toBeNull();
    expect(server.row("c2").callee_away_since).toBeTruthy();
    await wait(4_000);
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(400); });
    expect(server.parts.get("c1")!.map((x) => x.index)).toEqual([1, 2]);
    expect(server.declared).toEqual([["c1", 2]]);
  });

  it("one ends, by either of us, and I am back on the other", async () => {
    const p = await page();
    await talking(p);
    await answerSecond(p);
    await act(async () => { server.end("c2", "hangup"); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c1" }, parked: null, otherEnded: { reason: "hangup", name: "Moussa" } });
    expect(server.row("c1").caller_away_since).toBeNull();
    expect(mics).toHaveLength(1);
    await sound();
    expect(p.now().recovering).toBe(false);
    act(() => p.mod.clearOtherEnded());

    await answerSecond2(p);
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(400); });
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c1" }, parked: null });
    expect(server.row("c3").status).toBe("ENDED");
  });
  const answerSecond2 = async (p: Page) => {
    await act(async () => { server.calls("c3", "Fanta"); });
    await act(async () => { await p.mod.holdAndAnswer(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now().call?.call_id).toBe("c3");
  };

  it("the one on hold ends: I stay where I am, its recording is complete, and it is said", async () => {
    const p = await page();
    await talking(p);
    await wait(4_000);
    await answerSecond(p);
    await act(async () => { server.end("c1", "hold_timeout"); await vi.advanceTimersByTimeAsync(100); });
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c2" }, parked: null, otherEnded: { reason: "hold_timeout" } });
    expect(server.declared).toEqual([["c1", 1]]);
  });

  it("refused: the first call goes on, and the reason is said", async () => {
    const p = await page();
    await talking(p);
    await act(async () => { server.calls("c2", "Moussa"); });
    server.refuse.set("acceptCall", new ApiError("CALL_CANNOT_HOLD", "This call cannot go on hold", 409));
    await act(async () => { await p.mod.holdAndAnswer(); });
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c1" }, switching: false, notice: "This call cannot go on hold" });
    expect(pcs[0].closed).toBe(false);
  });

  it("refreshed with two: back on the one I talked on, with the other on hold", async () => {
    const before = await page();
    await talking(before);
    await answerSecond(before);
    gone();
    const p = await page();
    await sound();
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c2" }, parked: { callId: "c1", name: "Peer c1" } });
    await act(async () => { await p.mod.switchCalls(); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ call: { call_id: "c1" }, parked: { callId: "c2" } });
  });

  it("signing out ends both", async () => {
    const p = await page();
    await talking(p);
    await answerSecond(p);
    await act(async () => { void p.mod.endCallAndSettle(); await vi.advanceTimersByTimeAsync(200); });
    expect([server.row("c1").status, server.row("c2").status]).toEqual(["ENDED", "ENDED"]);
    expect(p.now().phase).toBe("ended");
    expect(open()).toHaveLength(0);
  });

  it("locked, and one ends: the other is taken up by its own key", async () => {
    const p = await page();
    await talking(p);
    await answerSecond(p);
    const { tokenStore } = await import("@/lib/token-store");
    vi.spyOn(tokenStore, "isLocked").mockReturnValue(true);
    act(() => W.locked());
    expect(W.lineKey).toBe("key-c2");
    await act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(400); });
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "c1" } });
    expect(W.lineKey).toBe("key-c1");
    expect(server.times("resumeCall").at(-1)).toEqual(["c1", "key-c1"]);
  });
});

/* ── The caller decides if a call is recorded (G0) ───────────────────────── */

describe("the caller's recording choice goes with the call", () => {
  const choose = (p: Page, on: boolean) => act(async () => { await p.mod.chooseRecording(on); await vi.advanceTimersByTimeAsync(0); });
  const dialled = async (p: Page) => act(async () => { await p.mod.dial("g-c1", "Aïcha"); await vi.advanceTimersByTimeAsync(0); });
  const answered = () => act(async () => { server.accepted("c1"); await vi.advanceTimersByTimeAsync(0); });
  const over = (p: Page) => act(async () => { await p.mod.hangup(); await vi.advanceTimersByTimeAsync(100); });
  /** On a call I did not record. */
  const unrecorded = async (p: Page) => {
    await dialled(p);
    await choose(p, false);
    await answered();
    await sound();
  };

  it("refreshed while it rings: still not ticked, and still mine to tick", async () => {
    const before = await page();
    await dialled(before);
    await choose(before, false);
    gone();
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "outgoing", recordingEnabled: false, recordingChoice: true });
    await choose(p, true);
    expect(server.row("c1").recording_enabled).toBe(true);
    expect(p.now()).toMatchObject({ recordingEnabled: true, recordingStarted: false });
    expect(W.notes).toBe(0);
  });

  it("refreshed during a call that is not recorded: nothing goes up, and the button is there", async () => {
    const before = await page();
    await unrecorded(before);
    await wait(5_000);
    gone();
    const p = await page();
    await sound();
    await wait(5_000);
    expect(p.now()).toMatchObject({ phase: "in_call", recordingEnabled: false, recordingChoice: true });
    await choose(p, true);
    expect(p.now()).toMatchObject({ recordingEnabled: true, recordingStarted: true });
    expect(W.notes).toBe(1);
    await wait(5_000);
    await over(p);
    const parts = server.parts.get("c1")!;
    expect(parts).toHaveLength(1);
    // It lies where it was turned on, not at the start of the call.
    expect(parts[0].started_ms).toBeGreaterThanOrEqual(10_000);
    expect(server.declared).toEqual([["c1", parts[0].index]]);
  });

  it("the network is gone when the page comes back: the choice is there meanwhile, not only once it is reached", async () => {
    const before = await page();
    await unrecorded(before);
    gone();
    server.rejoinCall = () => { throw new ApiError("NETWORK", "offline", 0); };
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: true, recordingEnabled: false, recordingChoice: true });
  });

  it("refreshed after it was turned on: it goes on being recorded, and nothing starts a second time", async () => {
    const before = await page();
    await unrecorded(before);
    await choose(before, true);
    await wait(5_000);
    gone();
    W.notes = 0;
    const p = await page();
    await sound();
    await wait(5_000);
    expect(p.now()).toMatchObject({ recordingEnabled: true, recordingStarted: false });
    expect(W.notes).toBe(0);
    await over(p);
    expect(server.parts.get("c1")!.map((x) => x.index)).toEqual([1, 2]);
  });

  it("Continue Here on a call that is recorded: said, without the notes of a start", async () => {
    server.add("c1", "callee", { status: "IN_CALL", connected_at: new Date(Date.now() - 200_000).toISOString(), recording_on_at: new Date(Date.now() - 90_000).toISOString() });
    const p = await page();
    await act(async () => { await p.mod.continueHere(); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ phase: "in_call", recordingEnabled: true, recordingStarted: false, recordingChoice: false });
    expect(W.notes).toBe(0);
  });

  it("turned on while the call is on hold: nothing is recorded until the hold is over", async () => {
    const p = await page();
    await unrecorded(p);
    await act(async () => { server.theyAre("c1", true); await vi.advanceTimersByTimeAsync(0); });
    await choose(p, true);
    await wait(30_000);
    expect(server.parts.get("c1")).toBeUndefined();
    await act(async () => { server.theyAre("c1", false); await vi.advanceTimersByTimeAsync(0); });
    await wait(5_000);
    await over(p);
    const [one] = server.parts.get("c1")!;
    expect(one.started_ms).toBeGreaterThanOrEqual(30_000);
    expect(one.duration_ms).toBeLessThan(10_000);
  });

  /** On c1, which somebody else dialled and does not record. */
  const calledBy = async (p: Page) => {
    server.add("c1", "callee", { status: "IN_CALL", connected_at: new Date().toISOString(), recording_enabled: false });
    await act(async () => { await p.mod.askCurrent(true); });
    await act(async () => { await p.mod.continueHere(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
  };

  it("turned on while my page is being refreshed: I hear it and read it when I am back, and my side is recorded from there", async () => {
    const before = await page();
    await calledBy(before);
    await wait(5_000);
    gone();
    await wait(2_000);
    server.recorded("c1", true, false);
    await wait(1_000);
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "in_call", recordingEnabled: true, recordingStarted: true, recordingChoice: false });
    expect(W.notes).toBe(1);
    await sound();
    await wait(6_000);
    expect(p.now()).toMatchObject({ recordingEnabled: true, recordingStarted: false });
    await over(p);
    const parts = server.parts.get("c1")!;
    expect(parts).toHaveLength(1);
    expect(parts[0].started_ms).toBeGreaterThanOrEqual(8_000);
    expect(server.declared).toEqual([["c1", parts[0].index]]);
  });

  it("turned on in the moment the server answers my new page: the answer is the older word", async () => {
    const before = await page();
    await calledBy(before);
    gone();
    const answer = server.rejoinCall.bind(server);
    server.rejoinCall = (...a) => {
      const older = answer(...a);
      server.recorded("c1", true);
      return older;
    };
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "in_call", recordingEnabled: true });
    await sound();
    await wait(6_000);
    expect(p.now().recordingEnabled).toBe(true);
    expect(W.notes).toBe(1);
    await over(p);
    expect(server.parts.get("c1")).toHaveLength(1);
  });

  it("turned on while my own microphone is away: I read it at once, and my side starts when it is back", async () => {
    const p = await page();
    await calledBy(p);
    open()[0].muted = true;
    navigator.mediaDevices.getUserMedia = vi.fn(async () => { throw Object.assign(new Error("busy"), { name: "NotReadableError" }); });
    await wait(3_600);
    expect(p.now().hold).toMatchObject({ me: true });
    await act(async () => { server.recorded("c1", true); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ recordingEnabled: true, recordingStarted: true });
    await wait(20_000);
    expect(server.parts.get("c1")).toBeUndefined();
    mics[0].muted = false;
    await wait(600);
    expect(p.now().hold).toBeNull();
    await wait(5_000);
    await over(p);
    const [one] = server.parts.get("c1")!;
    expect(one.started_ms).toBeGreaterThanOrEqual(23_000);
    expect(one.duration_ms).toBeLessThan(10_000);
  });

  /** I answered c1, which was not recorded, and am on c2 now. */
  const awayFrom = async (p: Page) => {
    await calledBy(p);
    await act(async () => { server.calls("c2", "Moussa"); });
    await act(async () => { await p.mod.holdAndAnswer(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now()).toMatchObject({ call: { call_id: "c2" }, parked: { callId: "c1" }, recordingEnabled: true });
  };

  it("turned on while I am on my other call: this one is not touched, and I hear it when I come back", async () => {
    const p = await page();
    await awayFrom(p);
    await act(async () => { server.recorded("c1", true); await vi.advanceTimersByTimeAsync(0); });
    expect(p.now()).toMatchObject({ call: { call_id: "c2" }, recordingStarted: false });
    expect(W.notes).toBe(0);
    await act(async () => { await p.mod.switchCalls(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now()).toMatchObject({ call: { call_id: "c1" }, recordingEnabled: true, recordingStarted: true });
    expect(W.notes).toBe(1);
    await wait(5_000);
    await over(p);
    await wait(100);
    expect(server.parts.get("c1")).toHaveLength(1);
  });

  it("turned on while I am on my other call, and my page is refreshed before I come back: said when I do", async () => {
    const before = await page();
    await awayFrom(before);
    await act(async () => { server.recorded("c1", true); await vi.advanceTimersByTimeAsync(0); });
    gone();
    const p = await page();
    await sound();
    expect(p.now()).toMatchObject({ call: { call_id: "c2" }, parked: { callId: "c1" }, recordingStarted: false });
    expect(W.notes).toBe(0);
    await act(async () => { await p.mod.switchCalls(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now()).toMatchObject({ call: { call_id: "c1" }, recordingEnabled: true, recordingStarted: true });
    expect(W.notes).toBe(1);
  });

  it("turned on and ended while I was away: my side says that it has nothing to send", async () => {
    const p = await page();
    await awayFrom(p);
    await act(async () => { server.recorded("c1", true); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { server.end("c1", "hangup"); await vi.advanceTimersByTimeAsync(100); });
    expect(server.declared).toEqual([["c1", 0]]);
  });

  it("the choice is of the call I dialled, and comes back with it", async () => {
    const p = await page();
    await talking(p);
    expect(p.now().recordingChoice).toBe(true);
    await act(async () => { server.calls("c2", "Moussa"); });
    await act(async () => { await p.mod.holdAndAnswer(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now()).toMatchObject({ call: { call_id: "c2" }, recordingChoice: false });
    await act(async () => { await p.mod.switchCalls(); await vi.advanceTimersByTimeAsync(0); });
    await sound();
    expect(p.now()).toMatchObject({ call: { call_id: "c1" }, recordingChoice: true });
  });

  it("somebody waits for me: whether their call is recorded is known before the answer, and follows them", async () => {
    const p = await page();
    await talking(p);
    await act(async () => { server.calls("c2", "Moussa", false); });
    expect(p.now().waitingCaller).toMatchObject({ callId: "c2", recorded: false });
    await act(async () => { server.recorded("c2", true); });
    expect(p.now().waitingCaller).toMatchObject({ callId: "c2", recorded: true });
    // The call I am on is another one.
    expect(p.now()).toMatchObject({ recordingStarted: false });
    expect(W.notes).toBe(0);
    await act(async () => { server.recorded("c2", false, false); await p.mod.askCurrent(true); });
    expect(p.now().waitingCaller).toMatchObject({ recorded: false });
  });
});
