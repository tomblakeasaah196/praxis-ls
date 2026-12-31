/**
 * The group call this page is on (guide §3.5 to §3.10, §7.6), against a server
 * that keeps one (test/fake-group-server.ts) and a stand-in for the room, which
 * has its own tests (room-engine.test.ts).
 *
 * A page that is refreshed here is really gone, as in call-return.test.ts.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api-client";
import { FakeGroupServer } from "@/test/fake-group-server";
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
    line: null as ReturnType<typeof makeSocket> | null,
    lineKey: "",
    onLock: [] as Array<() => void>,
    server: null as unknown as FakeGroupServer,
    rooms: [] as unknown[],
    notes: [] as string[],
    awake: [] as string[],
    ringback: [] as string[],
  };
});
/** The room as the store sees it. `W.rooms.at(-1)` is this page's. */
class StandInRoom {
  passes: RoomPass[] = [];
  gone = false;
  muted = false;
  heldBack = false;
  away: boolean[] = [];
  forgotten: string[] = [];
  /** The call server takes nobody, for now. */
  static down = false;
  mic = {
    noiseWanted: false, stream: null as MediaStream | null, track: null, deviceId: null,
    take: async (s: MediaStream) => { this.mic.stream = s; }, borrow: () => {}, setNoise: async () => {}, reopen: async () => true,
  };
  /** What is sent of a screen, and what was asked of theirs. */
  picture = {
    sent: [] as unknown[],
    show: async (track: unknown) => void this.picture.sent.push(track),
    hide: () => void this.picture.sent.push(null),
    look: () => {},
    showAnyway: () => {},
  };
  constructor(readonly me: string, readonly d: RoomEvents) { W.rooms.push(this); }
  get noiseWanted() { return this.mic.noiseWanted; }
  enter(pass: RoomPass) { void this.goIn(pass); }
  comeBack() { this.d.onRecovering(true); void this.goIn(null); }
  private async goIn(pass: RoomPass | null) {
    const until = Date.now() + 30_000;
    for (;;) {
      if (this.gone) return;
      try {
        pass ??= await this.d.pass();
        if (!pass) return this.leave();
        this.passes.push(pass);
        if (!StandInRoom.down) break;
      } catch { /* @silent:parse — asked again below, as the real one does. */ }
      pass = null;
      if (Date.now() >= until) { this.leave(); return this.d.onCut(null); }
      await new Promise((r) => setTimeout(r, 1_000));
    }
    if (this.gone) return;
    this.d.onRecovering(false);
    this.d.onIn();
  }
  setMuted(m: boolean) { if (!m && this.heldBack) return false; this.muted = m; return true; }
  setAway(a: boolean) { this.away.push(a); }
  forget(id: string) { this.forgotten.push(id); }
  leave() { this.gone = true; this.mic.stream?.getTracks().forEach((t) => t.stop()); }
  async levels() { return {}; }
  async resumeAudio() { return true; }
}
vi.mock("./room-engine", () => ({ RoomEngine: StandInRoomProxy, loadRoomLibrary: async () => ({}) }));
/** A class of this file cannot be named in a hoisted mock before it exists. */
const StandInRoomProxy = vi.hoisted(() => function (this: unknown, me: string, d: unknown) {
  return new (globalThis as unknown as { StandInRoom: new (me: string, d: unknown) => object }).StandInRoom(me, d);
});

vi.mock("@/lib/comms-socket", () => ({
  getCommsSocket: () => W.socket,
  commsSocketReady: async () => true,
  disconnectCommsSocket: () => {},
  onCommsSocketClosed: (fn: () => void) => void W.onLock.push(fn),
  openCallLine: (key: string) => { W.lineKey = key; return (W.line = W.makeSocket()); },
  closeCallLine: () => { W.line = null; },
  renewCommsSocket: () => {},
}));
/** Each page has modules of its own, and knows an ApiError by its own. */
const route = (names: string[]) => Object.fromEntries(names.map((n) => [n, async (...a: unknown[]) => {
  try {
    return W.server.answer(n, a);
  } catch (e) {
    // The refusals of the fake server, in the page's own words for one.
    const { ApiError: Its } = await import("@/lib/api-client");
    const { code, message, status, details } = e as ApiError;
    throw new Its(code, message, status, details as never);
  }
}]));
vi.mock("@/lib/smartcomm-api", async (real) => ({
  ...(await real<object>()), ...route(["getCall", "getCurrentCall", "getRingingCalls", "declineCall"]),
}));
vi.mock("@/lib/group-call-api", async (real) => ({
  ...(await real<object>()),
  ...route(["startGroupCall", "joinGroupCall", "endAndJoinGroupCall", "leaveGroupCall", "groupCallAlive", "addToGroupCall", "removeFromGroupCall", "muteOnGroupCall",
    "muteAllOnGroupCall", "lockGroupCall", "setGroupCallHost", "endGroupCall", "showGroupCall"]),
}));
vi.mock("./people-sound", () => ({ playPeopleNote: (what: string) => void W.notes.push(what) }));
vi.mock("./ringback", () => ({ syncRingback: (p: string) => { if (W.ringback.at(-1) !== p) W.ringback.push(p); } }));
vi.mock("./call-awake", async (real) => ({
  ...(await real<object>()), syncCallAwake: (p: string) => { if (W.awake.at(-1) !== p) W.awake.push(p); }, isHandheld: () => false, callAudioContext: () => null,
}));
const disk = new Map<string, unknown>();
vi.mock("./call-disk", async (real) => ({
  ...(await real<object>()),
  diskNote: (name: string) => ({
    read: async () => structuredClone(disk.get(name)) ?? null,
    write: async (what: unknown) => void disk.set(name, structuredClone(what)),
  }),
}));

const locks = new Map<string, true>();
const mics: Array<{ readyState: string }> = [];
/** How often the device was asked for one. A copy is not asking. */
let opened = 0;
const microphone = (): unknown => {
  const t = { readyState: "live", enabled: true, stop() { this.readyState = "ended"; } };
  mics.push(t);
  return { getAudioTracks: () => [t], getTracks: () => [t], clone: microphone };
};
let micAllowed = true;
/** The device takes its time with it. */
let micWaits: Promise<void> | null = null;
let server: FakeGroupServer;
const pageListeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const tell = (ev: string, p: unknown) => { for (const fn of (W.line ?? W.socket).handlers[ev] || []) fn(p); };
/** The server does something, and this page hears it. */
const then = (what: () => void) => act(async () => { what(); await vi.advanceTimersByTimeAsync(0); });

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
  W.line = null;
  W.onLock.length = 0;
}
const room = () => W.rooms.at(-1) as StandInRoom;
const press = (what: () => unknown) => act(async () => { void what(); await vi.advanceTimersByTimeAsync(0); });

/** Amadou called; Berthe and I are on it. */
async function onTheCall(p: Page, people: Record<string, "JOINED" | "RINGING"> = { amadou: "JOINED", berthe: "JOINED" }) {
  server.has({ ...people, [W.ME]: "RINGING" });
  await then(() => server.rings());
  await press(p.mod.answerGroup);
  expect(p.now().phase).toBe("in_call");
}

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as unknown as { StandInRoom: unknown }).StandInRoom = StandInRoom;
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target) as typeof target.addEventListener;
    vi.spyOn(target, "addEventListener").mockImplementation(((type: string, fn: EventListener, o?: boolean) => {
      pageListeners.push([target, type, fn]);
      add(type, fn, o);
    }) as typeof target.addEventListener);
  }
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("praxis.user", JSON.stringify({ user_id: W.ME }));
  W.socket = W.makeSocket();
  W.line = null;
  W.lineKey = "";
  for (const list of [W.onLock, W.rooms, W.notes, W.awake, W.ringback, mics]) list.length = 0;
  StandInRoom.down = false;
  micAllowed = true;
  micWaits = null;
  opened = 0;
  disk.clear();
  locks.clear();
  W.server = server = new FakeGroupServer(W.ME, tell);
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (name: string, _o: unknown, run: () => Promise<void>) => {
        if (locks.has(name)) return Promise.reject(new DOMException("held", "AbortError"));
        locks.set(name, true);
        return Promise.resolve(run()).finally(() => locks.delete(name));
      },
      query: async () => ({ held: [...locks.keys()].map((name) => ({ name })) }),
    },
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        await micWaits;
        if (!micAllowed) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
        opened += 1;
        return microphone();
      },
    },
  });
});
afterEach(() => {
  refreshed();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("starting a call", () => {
  it("rings the others, sounds like a call that is placed, and starts its clock with the second person", async () => {
    const p = await page();
    await press(() => p.mod.startGroup("ops", ["amadou", "berthe"]));
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, elapsedS: null });
    expect(W.ringback.at(-1)).toBe("outgoing");
    await then(() => server.moves({ status: "IN_CALL", connected_at: new Date().toISOString() }, { amadou: "JOINED" }));
    expect(W.ringback.at(-1)).toBe("in_call");
    expect(p.now().notice).toBe("Amadou joined");
    expect(W.notes).toEqual(["came"]);
    await wait(3_000);
    expect(p.now().elapsedS).toBe(3);
  });

  it("is not on another device when the word of it comes before the answer", async () => {
    const p = await page();
    const answer = server.answer.bind(server);
    let between: unknown = null;
    server.answer = (name, args) => {
      const said = answer(name, args);
      if (name === "startGroupCall") {
        server.moves();
        between = p.mod.groupCallNow();
      }
      return said;
    };
    await press(() => p.mod.startGroup("ops", ["amadou"]));
    expect(between).toMatchObject({ phase: "starting", elsewhere: null });
    expect(p.now()).toMatchObject({ phase: "in_call", elsewhere: null });
  });

  it("tells nobody when the microphone is refused", async () => {
    const p = await page();
    micAllowed = false;
    await press(() => p.mod.startGroup("ops", ["amadou"]));
    expect(server.asked("startGroupCall")).toHaveLength(0);
    expect(p.now()).toMatchObject({ phase: "idle", refused: { groupId: "ops", text: expect.stringContaining("Microphone blocked") } });
  });

  it("offers the call that is already going on", async () => {
    const p = await page();
    server.refusals.startGroupCall = new ApiError("GROUP_CALL_RUNNING", "A call is already going on in this conversation. Join it.", 409, { call_id: "gc1" } as never);
    await press(() => p.mod.startGroup("ops", ["amadou"]));
    expect(p.now().refused).toMatchObject({ groupId: "ops", running: "gc1" });
    expect(mics.every((m) => m.readyState === "ended")).toBe(true);
  });

  it("leaves again when Leave was pressed while the server was answering", async () => {
    const p = await page();
    await act(async () => {
      const start = p.mod.startGroup("ops", ["amadou"]);
      await p.mod.leaveGroup();
      await start;
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(p.now().phase).toBe("idle");
    expect(W.rooms).toHaveLength(0);
    // It had not been asked for yet, or it was left: never a call with nobody on it.
    expect(server.asked("startGroupCall").length).toBe(server.asked("leaveGroupCall").length);
  });
});

describe("a ring", () => {
  it("is answered, and the page is on the call", async () => {
    const p = await page();
    server.has({ amadou: "JOINED", [W.ME]: "RINGING" });
    await then(() => server.rings());
    expect(p.now()).toMatchObject({ phase: "incoming", ringSecondsLeft: 60, ring: { from: { name: "Amadou" } } });
    await press(p.mod.answerGroup);
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, ring: null });
    expect(room().passes[0].pass).toBe("pass-1");
    expect(server.asked("groupCallAlive")[0].args).toEqual(["gc1", 1, "key-gc1"]);
  });

  it("says who else is on a call of two that grows, however this page learnt of it", async () => {
    const grown = () => server.has({ amadou: "WAITING", berthe: "WAITING", [W.ME]: "RINGING" }, { status: "RINGING", from_call_id: "c1", group_id: null, channel_name: null });
    const p = await page();
    grown();
    // The state comes before the ring.
    await then(() => tell("call:group_state", server.state()));
    await then(() => server.rings());
    expect(p.now()).toMatchObject({ phase: "incoming", ring: { people: 2, also: "Berthe" } });
    // One more is called to it: from three on it is a number.
    await then(() => server.moves({}, { chi: "RINGING" }));
    expect(p.now().ring).toMatchObject({ people: 3, also: null });
  });

  it("asks who is on it when the ring itself opened this page", async () => {
    server.has({ amadou: "WAITING", berthe: "WAITING", [W.ME]: "RINGING" }, { status: "RINGING", from_call_id: "c1", group_id: null, channel_name: null });
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "incoming", ring: { people: 2, also: "Berthe" } });
  });

  it("goes on with the reason when the microphone is refused, and can be answered again", async () => {
    const p = await page();
    server.has({ amadou: "JOINED", [W.ME]: "RINGING" });
    await then(() => server.rings());
    micAllowed = false;
    await press(p.mod.answerGroup);
    expect(p.now()).toMatchObject({ phase: "incoming", answerError: expect.stringContaining("Microphone blocked") });
    micAllowed = true;
    await press(p.mod.answerGroup);
    expect(p.now().phase).toBe("in_call");
  });

  it("stops when another device of mine answered, and says where the call is", async () => {
    const p = await page();
    server.has({ amadou: "JOINED", [W.ME]: "RINGING" });
    await then(() => server.rings());
    await then(() => server.moves({}, { [W.ME]: "JOINED" }));
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "answered_elsewhere", rang: true }, elsewhere: { callId: "gc1", name: "Operations" } });
  });

  it("is declined without a word to the others' call, and may ring again", async () => {
    const p = await page();
    server.has({ amadou: "JOINED", [W.ME]: "RINGING" });
    await then(() => server.rings());
    await press(() => p.mod.declineGroup());
    expect(p.now().phase).toBe("idle");
    expect(server.asked("declineCall")).toHaveLength(1);
    expect(server.call!.status).toBe("IN_CALL");
    await then(() => { server.moves({}, { [W.ME]: "RINGING" }); server.rings(); });
    expect(p.now().phase).toBe("incoming");
  });

  it("shows itself on a page that was opened while it rang", async () => {
    server.has({ amadou: "JOINED", [W.ME]: "RINGING" });
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "incoming", ringSecondsLeft: 50 });
  });

  it("never sticks", async () => {
    const p = await page();
    server.has({ amadou: "JOINED", [W.ME]: "RINGING" });
    await then(() => server.rings());
    await wait(80_000);
    expect(p.now().phase).toBe("idle");
  });
});

describe("what the server says", () => {
  it("ignores an older state, whatever it says", async () => {
    const p = await page();
    await onTheCall(p);
    const old = server.state();
    await then(() => server.moves({ mics_locked: true }, { berthe: "LEFT" }));
    await then(() => tell("call:group_state", { ...old, rev: old.rev, mics_locked: false }));
    expect(p.now().call).toMatchObject({ mics_locked: true });
    expect(p.now().call!.people.find((x) => x.user_id === "berthe")!.state).toBe("LEFT");
    expect(p.now().notice).toBe("Berthe left");
    expect(room().forgotten).toEqual(["berthe"]);
    expect(W.notes).toEqual(["went"]);
  });

  it("reads the call again when a beat knows of something this page has not heard", async () => {
    const p = await page();
    await onTheCall(p);
    server.call!.rev += 3;
    server.call!.host_id = "berthe";
    await wait(20_000);
    expect(p.now().call!.host_id).toBe("berthe");
  });

  it("says who leads now, and what they did", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => { server.moves({ host_id: W.ME }); server.says("host", "amadou", W.ME); });
    expect(p.now()).toMatchObject({ notice: "You are the host now", call: { host_id: W.ME } });
    await wait(6_000);
    expect(p.now().notice).toBeNull();
  });

  it("is muted by the host, with their name, and opens it itself", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => { room().d.onMutedByHost(); server.says("muted", "amadou", W.ME); });
    expect(p.now()).toMatchObject({ muted: true, notice: "Amadou muted you" });
    await wait(1_500);
    expect(p.now().notice).toBe("Amadou muted you");
    await press(() => p.mod.setGroupMuted(false));
    expect(p.now().muted).toBe(false);
  });

  it("says it even when the server's word was lost", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => room().d.onMutedByHost());
    await wait(1_000);
    expect(p.now().notice).toBe("The host muted you");
  });

  it("holds the microphone while the host does", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => { room().heldBack = true; room().d.onHeldBack(true); });
    expect(p.now()).toMatchObject({ held: true, muted: true });
    await press(() => p.mod.setGroupMuted(false));
    expect(p.now()).toMatchObject({ muted: true, notice: "The host has locked the microphones." });
    await then(() => { room().heldBack = false; room().d.onHeldBack(false); });
    // Open again, and still muted until I say so.
    expect(p.now()).toMatchObject({ held: false, muted: true });
  });

  it("takes me out for good", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => { server.says("removed", "amadou", W.ME); server.moves({}, { [W.ME]: "REMOVED" }); });
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "removed" } });
    expect(room().gone).toBe(true);
    await wait(40_000);
    expect(W.rooms).toHaveLength(1);
    expect(server.asked("joinGroupCall")).toHaveLength(1);
    // Nothing is left of it for the next page.
    expect(localStorage.getItem("praxis.calls.here")).toBeNull();
  });

  it("ends for everybody, with the reason", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => server.ends("ended_by_host"));
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "ended_by_host" }, cut: null });
    await wait(4_000);
    expect(p.now().phase).toBe("idle");
  });

  it("offers to start it again when the call server ended it", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => server.ends("call_server", "FAILED"));
    expect(p.now().cut).toMatchObject({ groupId: "ops", text: "The group call was cut. Start it again.", action: "start" });
  });

  it("counts the last minutes by the server's clock", async () => {
    const p = await page();
    await onTheCall(p);
    server.call!.ends_at = new Date(Date.now() + 5 * 60_000 + 2_000).toISOString();
    await then(() => server.moves());
    expect(p.now().minutesLeft).toBeNull();
    await wait(3_000);
    expect(p.now().minutesLeft).toBe(5);
    await wait(4 * 60_000);
    expect(p.now().minutesLeft).toBe(1);
  });

  it("keeps the line of each conversation", async () => {
    const p = await page();
    const line = { call_id: "x", group_id: "g9", live: true, status: "IN_CALL", recording_enabled: false, started_at: "", people: 4, places_left: 4, names: ["A", "B"] };
    await then(() => tell("call:group_progress", line));
    expect(p.now().progress.g9).toMatchObject({ people: 4 });
    await then(() => tell("call:group_progress", { ...line, live: false }));
    expect(p.now().progress.g9).toBeNull();
    // The word that it is over may come first. That of an older call says nothing of this one.
    await then(() => tell("call:group_progress", line));
    await then(() => tell("call:group_ended", { call_id: "older", rev: 9, group_id: "g9", status: "ENDED", reason: "everyone_left" }));
    expect(p.now().progress.g9).toMatchObject({ people: 4 });
    await then(() => tell("call:group_ended", { call_id: line.call_id, rev: 9, group_id: "g9", status: "ENDED", reason: "everyone_left" }));
    expect(p.now().progress.g9).toBeNull();
  });
});

describe("the host", () => {
  it("does each thing once, and shows what the server answered", async () => {
    const p = await page();
    await press(() => p.mod.startGroup("ops", ["amadou"]));
    await press(() => p.mod.lockMicrophones(true));
    expect(p.now()).toMatchObject({ busy: false, call: { mics_locked: true } });
    await press(() => p.mod.makeHost("amadou"));
    expect(p.now().call!.host_id).toBe("amadou");
  });

  it("does the next thing at once while the server is still at the last one, and the same thing once", async () => {
    const p = await page();
    await press(() => p.mod.startGroup("ops", ["amadou", "berthe"]));
    const answer = server.answer.bind(server);
    server.answer = (name, args) => (name === "removeFromGroupCall"
      ? new Promise((r) => setTimeout(() => r(answer(name, args)), 3_000)) : answer(name, args)) as never;
    await act(async () => {
      void p.mod.removeSomeone("berthe");
      void p.mod.removeSomeone("berthe");
      void p.mod.lockMicrophones(true);
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(p.now().call!.mics_locked).toBe(true);
    await act(async () => { void p.mod.endForEveryone(); await vi.advanceTimersByTimeAsync(50); });
    expect(server.asked("endGroupCall")).toHaveLength(1);
    expect(p.now().phase).toBe("ended");
    await wait(4_000);
    expect(server.asked("removeFromGroupCall")).toHaveLength(1);
  });

  it("reads a refusal where it was asked", async () => {
    const p = await page();
    await onTheCall(p);
    server.refusals.muteAllOnGroupCall = new ApiError("NOT_HOST", "Only the host can do this.", 409);
    await press(() => p.mod.muteEveryone());
    expect(p.now()).toMatchObject({ busy: false, problem: "Only the host can do this." });
  });

  it("ends it for everyone", async () => {
    const p = await page();
    await press(() => p.mod.startGroup("ops", ["amadou"]));
    await press(p.mod.endForEveryone);
    expect(p.now().phase).toBe("ended");
    expect(server.call!.status).toBe("ENDED");
    expect(server.asked("leaveGroupCall")).toHaveLength(0);
  });
});

describe("leaving", () => {
  it("is over here at once, and said until the server has heard it", async () => {
    const p = await page();
    await onTheCall(p);
    server.down = true;
    await press(p.mod.leaveGroup);
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "left" } });
    expect(mics.every((m) => m.readyState === "ended")).toBe(true);
    server.down = false;
    await wait(5_000);
    expect(server.asked("leaveGroupCall").at(-1)!.args).toEqual(["gc1", { stay: 1 }, "key-gc1"]);
    expect(server.call!.people.find((x) => x.user_id === W.ME)!.state).toBe("LEFT");
  });

  it("is what a sign-out does, and what a page that is closing says first", async () => {
    const p = await page();
    await onTheCall(p);
    expect(p.live.onCallHere()).toBe(true);
    await press(p.live.endCallHere);
    expect(p.live.onCallHere()).toBe(false);
    expect(p.now().phase).toBe("ended");
  });

  it("does not let a call of two begin beside it", async () => {
    const p = await page();
    await onTheCall(p);
    await press(() => p.direct.dial("g2", "Fatou"));
    expect(mics).toHaveLength(1);
  });
});

describe("the return", () => {
  it("is on the call again after a refresh, in its own place and still muted", async () => {
    const before = await page();
    await onTheCall(before);
    await press(() => before.mod.setGroupMuted(true));
    refreshed();
    expect(server.asked("leaveGroupCall").at(-1)!.args).toEqual(["gc1", { stay: 1, closing: true }, "key-gc1"]);
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, muted: true, elsewhere: null });
    expect(server.asked("joinGroupCall").at(-1)!.args).toEqual(["gc1", 1, "key-gc1"]);
    expect(server.stay).toBe(1);
    expect(room().muted).toBe(true);
  });

  it("takes Mute and Unmute while it is still on its way back, and goes in like that", async () => {
    const before = await page();
    await onTheCall(before);
    for (const muted of [true, false]) {
      refreshed();
      // The device takes its time with the microphone; the key is there already.
      let give = () => {};
      micWaits = new Promise((ok) => { give = ok; });
      const p = await page();
      expect(p.now()).toMatchObject({ phase: "joining", muted: !muted });
      await press(() => p.mod.setGroupMuted(muted));
      expect(p.now().muted).toBe(muted);
      await press(give);
      expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, muted });
      expect(room().muted).toBe(muted);
    }
  });

  it("goes into a call that rings muted, when Mute was pressed on the way in", async () => {
    let give = () => {};
    micWaits = new Promise((ok) => { give = ok; });
    const p = await page();
    server.has({ amadou: "JOINED", berthe: "JOINED", [W.ME]: "RINGING" });
    await then(() => server.rings());
    await press(p.mod.answerGroup);
    expect(p.now()).toMatchObject({ phase: "joining", muted: false });
    await press(() => p.mod.setGroupMuted(true));
    await press(give);
    expect(p.now()).toMatchObject({ phase: "in_call", muted: true });
    expect(room().muted).toBe(true);
  });

  it("comes back in one tab only: the other says where the call is", async () => {
    const before = await page();
    await onTheCall(before);
    refreshed();
    locks.set("praxis.call.gc1", true);
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "gc1" } });
  });

  it("says where the call is when the microphone is refused after a refresh", async () => {
    const before = await page();
    await onTheCall(before);
    refreshed();
    micAllowed = false;
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "gc1", problem: expect.stringContaining("Microphone blocked") } });
    micAllowed = true;
    await press(() => p.mod.joinGroup("gc1"));
    expect(p.now()).toMatchObject({ phase: "in_call", elsewhere: null });
  });

  it("lets go when I go on with it on another device", async () => {
    const p = await page();
    await onTheCall(p);
    server.stay += 1;
    await then(() => room().d.onOut("elsewhere"));
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "gc1", people: 3 } });
    expect(server.asked("leaveGroupCall")).toHaveLength(0);
    // Continue Here.
    await press(() => p.mod.joinGroup("gc1"));
    expect(p.now()).toMatchObject({ phase: "in_call", elsewhere: null });
  });

  it("notices it at the next beat, too", async () => {
    const p = await page();
    await onTheCall(p);
    server.stay += 1;
    await wait(20_000);
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "gc1" } });
  });

  it("goes when I left on another device, and comes back when only the clock took me out", async () => {
    const p = await page();
    await onTheCall(p);
    // The network was away for a minute: found silent, and taken out.
    server.down = true;
    await wait(60_000);
    server.down = false;
    await then(() => server.moves({}, { [W.ME]: "LEFT" }));
    await wait(1_000);
    expect(p.now().phase).toBe("in_call");
    expect(server.call!.people.find((x) => x.user_id === W.ME)!.state).toBe("JOINED");
    await wait(20_000);
    await then(() => server.moves({}, { [W.ME]: "LEFT" }));
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "left" } });
  });

  it("keeps trying while the call server is away, and offers Join Again after thirty seconds", async () => {
    const p = await page();
    await onTheCall(p);
    StandInRoom.down = true;
    await then(() => { room().d.onRecovering(true); room().comeBack(); });
    await wait(10_000);
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: true });
    await wait(25_000);
    expect(p.now()).toMatchObject({ phase: "idle", cut: { callId: "gc1", text: "You lost the connection to the group call", action: "join" } });
    expect(server.call!.people.find((x) => x.user_id === W.ME)!.state).toBe("LEFT");
    StandInRoom.down = false;
    await press(() => p.mod.joinGroup("gc1"));
    expect(p.now()).toMatchObject({ phase: "in_call", cut: null });
  });

  it("offers a new call instead, once the others gave up as well", async () => {
    const p = await page();
    await onTheCall(p);
    StandInRoom.down = true;
    await then(() => { room().d.onRecovering(true); room().comeBack(); });
    await wait(35_000);
    expect(p.now().cut).toMatchObject({ action: "join" });
    await then(() => server.ends("everyone_left"));
    expect(p.now()).toMatchObject({ phase: "idle", cut: { groupId: "ops", text: "The group call was cut. Start it again.", action: "start" } });
  });

  it("offers a new call when the old one ended meanwhile", async () => {
    const p = await page();
    await onTheCall(p);
    StandInRoom.down = true;
    await then(() => room().comeBack());
    await wait(29_000);
    server.call!.status = "FAILED";
    server.call!.end_reason = "call_server";
    await wait(5_000);
    expect(p.now().cut).toMatchObject({ groupId: "ops", action: "start" });
  });

  it("does not come back into a call it was taken out of meanwhile, nor a full one", async () => {
    const p = await page();
    await onTheCall(p);
    server.call!.people.find((x) => x.user_id === W.ME)!.state = "REMOVED";
    await then(() => room().comeBack());
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "removed" } });

    await wait(5_000);
    server.has({ amadou: "JOINED", berthe: "JOINED" }, { max_people: 2 });
    await press(() => p.mod.joinGroup("gc1"));
    expect(p.now()).toMatchObject({ phase: "idle", refused: { callId: "gc1", text: "full" }, full: "gc1" });
    const told = (people: number, places_left: number) => tell("call:group_progress", { call_id: "gc1", group_id: "ops", live: true, status: "IN_CALL", people, places_left, names: ["Amadou"] });
    // Somebody else is being called instead of the one who left: still no place.
    await then(() => told(1, 0));
    expect(p.now()).toMatchObject({ full: "gc1", refused: { text: "full" } });
    // There is one: the button is back, and what was said is gone.
    await then(() => told(1, 1));
    expect(p.now()).toMatchObject({ full: null, refused: null });
  });

  it("asks what happened when the room is gone, and comes back if the call is not over", async () => {
    const p = await page();
    await onTheCall(p);
    await then(() => room().d.onOut("closed"));
    await wait(1_000);
    expect(p.now()).toMatchObject({ phase: "in_call", recovering: false });
    expect(room().passes).toHaveLength(2);
    server.call!.status = "ENDED";
    server.call!.end_reason = "ended_by_host";
    await then(() => room().d.onOut("closed"));
    expect(p.now()).toMatchObject({ phase: "ended", ended: { reason: "ended_by_host" } });
  });
});

describe("beside another call", () => {
  /** On gc1, while gc2 calls me: the server holds gc2, and knows gc1 as the one I am on. */
  async function calledAway(p: Awaited<ReturnType<typeof page>>, more: Partial<typeof server.call> = {}, first?: () => Promise<unknown>) {
    await onTheCall(p);
    await first?.();
    const other = { ...structuredClone(server.state()), call_id: "gc2", group_id: "customs", channel_name: "Customs", rev: 1, ...more };
    other.people.find((x) => x.user_id === W.ME)!.state = "BUSY";
    server.left = server.call;
    server.call = other;
    await then(() => tell("call:group_state", server.state()));
    return other;
  }
  /** What this page is while the server answers, before anything it says of it. */
  function whileAsked(p: Awaited<ReturnType<typeof page>>, what: (name: string, args: unknown[]) => unknown = () => undefined) {
    const seen: Array<ReturnType<typeof p.now>> = [];
    const answer = server.answer.bind(server);
    server.answer = (name, args) => {
      if (name === "endAndJoinGroupCall") seen.push(p.mod.groupCallNow());
      return what(name, args) ?? answer(name, args);
    };
    return seen;
  }
  const live = () => mics.filter((m) => m.readyState === "live").length;

  it("tells of a group that calls while I am on one, and ends mine to go there, in one request", async () => {
    const p = await page();
    await calledAway(p);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc1" }, invite: { callId: "gc2", from: "Amadou", chat: "Customs", full: null } });
    const before = room();
    const seen = whileAsked(p);
    await press(() => p.mod.endAndJoin("gc2"));
    // Until the answer nothing was let go of.
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ phase: "in_call", call: { call_id: "gc1" }, target: "gc2" });
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, call: { call_id: "gc2" }, target: null, invite: null, elsewhere: null, refused: null });
    expect(before.gone).toBe(true);
    expect(room().passes).toHaveLength(1);
    // The server ended the other one by itself, and the microphone was not opened again.
    expect(server.asked("leaveGroupCall")).toHaveLength(0);
    expect(opened).toBe(1);
    expect(live()).toBe(1);
  });

  it("the screen I show ends with the call I leave, and goes on when the other has no place", async () => {
    const taken = { what: "page", track: { id: "screen" }, stopped: false, stop: () => { taken.stopped = true; }, onEnded: () => {} };
    const p = await page();
    vi.spyOn(await import("./screen-capture"), "takeScreen").mockResolvedValue(taken as never);
    const other = await calledAway(p, { presenter_id: null, max_people: 2 }, () => press(() => p.mod.groupShow.show("page")));
    await press(() => p.mod.endAndJoin("gc2"));
    expect(p.now().call?.call_id).toBe("gc1");
    expect([taken.stopped, p.mod.groupShow.now().mine]).toEqual([false, "page"]);
    other.max_people = 8;
    await press(() => p.mod.endAndJoin("gc2"));
    expect(p.now().call?.call_id).toBe("gc2");
    expect(taken.stopped).toBe(true);
    expect(p.mod.groupShow.now()).toMatchObject({ mine: null, lost: false });
    expect(room().picture.sent).toEqual([]);
  });

  it("stays on the call I am on when the other has no place, and says so once", async () => {
    const p = await page();
    const other = await calledAway(p, { max_people: 2 });
    expect(p.now().invite).toMatchObject({ callId: "gc2", full: 2 });
    // Its own line says that it is full, and nothing else does.
    await press(() => p.mod.endAndJoin("gc2"));
    const unchanged = { phase: "in_call", call: { call_id: "gc1" }, target: null, full: "gc2" };
    expect(p.now()).toMatchObject({ ...unchanged, refused: null, invite: { full: 2 } });
    // The last place went while it was asked: the line that called me learns it.
    other.max_people = 3;
    await then(() => tell("call:group_state", { ...structuredClone(other), rev: 2 }));
    expect(p.now().invite).toMatchObject({ full: null });
    Object.assign(other, { max_people: 2, rev: 3 });
    await press(() => p.mod.endAndJoin("gc2"));
    expect(p.now()).toMatchObject({ ...unchanged, refused: null, invite: { full: 2 } });
    // From the line in its conversation, with no such line here: said there.
    p.mod.dismissInvite();
    server.left!.rev += 1;
    other.people = other.people.filter((x) => x.user_id !== W.ME);
    await press(() => p.mod.endAndJoin("gc2", "customs"));
    expect(p.now()).toMatchObject({ ...unchanged, refused: { callId: "gc2", groupId: "customs", text: "full" } });
    expect(room()).toMatchObject({ gone: false });
    expect(W.rooms).toHaveLength(1);
    expect(live()).toBe(1);
  });

  it("stays on it when Praxis cannot be asked, or will not have me there", async () => {
    const p = await page();
    const other = await calledAway(p);
    server.down = true;
    await press(() => p.mod.endAndJoin("gc2"));
    expect(server.asked("endAndJoinGroupCall")).toHaveLength(2);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc1" }, target: null, refused: { callId: "gc2" } });
    server.down = false;
    let gateway = true;
    whileAsked(p, (name) => {
      if (gateway && name === "endAndJoinGroupCall") throw new ApiError("ERROR", "Bad Gateway", 502);
      return undefined;
    });
    await press(() => p.mod.endAndJoin("gc2"));
    expect(p.now().refused).toMatchObject({ callId: "gc2", text: "Praxis is not connected. Check your connection and try again." });
    gateway = false;
    other.people.find((x) => x.user_id === W.ME)!.state = "REMOVED";
    await press(() => p.mod.endAndJoin("gc2"));
    // An answer that was meant is not asked for again.
    expect(server.asked("endAndJoinGroupCall")).toHaveLength(3);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc1" }, target: null, refused: { callId: "gc2", text: "removed" } });
    expect(room().gone).toBe(false);
    expect(live()).toBe(1);
  });

  it("asks again when only the answer was lost, and is on the other call", async () => {
    const p = await page();
    await calledAway(p);
    let lost = false;
    const answer = server.answer.bind(server);
    whileAsked(p, (name, args) => {
      if (name !== "endAndJoinGroupCall" || lost) return undefined;
      lost = true;
      answer(name, args);
      throw new ApiError("NETWORK", "offline", 0);
    });
    await press(() => p.mod.endAndJoin("gc2"));
    expect(p.now()).toMatchObject({ phase: "in_call", arrived: true, call: { call_id: "gc2" }, elsewhere: null, cut: null });
    expect(server.asked("groupCallAlive").at(-1)!.args).toEqual(["gc2", server.stay, "key-gc2"]);
    expect(live()).toBe(1);
  });

  it("asks nothing without a microphone: a call is not given up for one nobody would hear me on", async () => {
    const p = await page();
    await calledAway(p);
    // Taken by something else, and it does not open again.
    mics[0].readyState = "ended";
    micAllowed = false;
    await press(() => p.mod.endAndJoin("gc2"));
    expect(server.asked("endAndJoinGroupCall")).toHaveLength(0);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc1" }, target: null, refused: { text: expect.stringContaining("Microphone blocked") } });
    // Given back: a new one is opened.
    micAllowed = true;
    await press(() => p.mod.endAndJoin("gc2"));
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc2" } });
    expect(opened).toBe(2);
  });

  it("is one tap, however often it is pressed, and Leave on the way does not lose the way", async () => {
    const p = await page();
    await calledAway(p);
    await act(async () => {
      const go = p.mod.endAndJoin("gc2");
      void p.mod.endAndJoin("gc2");
      void p.mod.leaveGroup();
      expect(p.mod.groupCallNow()).toMatchObject({ phase: "ended", target: "gc2" });
      await go;
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(server.asked("endAndJoinGroupCall")).toHaveLength(1);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc2" } });
    await wait(5_000);
    expect(p.now()).toMatchObject({ phase: "in_call", call: { call_id: "gc2" } });
  });

  it("is quiet again when that group gave up", async () => {
    const p = await page();
    await onTheCall(p);
    const other = { ...structuredClone(server.state()), call_id: "gc2", rev: 1 };
    other.people.find((x) => x.user_id === W.ME)!.state = "BUSY";
    await then(() => tell("call:group_state", other));
    other.people.find((x) => x.user_id === W.ME)!.state = "MISSED";
    await then(() => tell("call:group_state", { ...other, rev: 2 }));
    expect(p.now().invite).toBeNull();
  });
});

describe("on another device of mine", () => {
  it("is left from here, and a tab that never had it only says where it is", async () => {
    server.has({ amadou: "JOINED", [W.ME]: "JOINED" });
    server.stay = 1;
    const p = await page();
    expect(p.now()).toMatchObject({ phase: "idle", elsewhere: { callId: "gc1", name: "Operations", people: 2 } });
    await press(p.mod.leaveElsewhere);
    expect(server.asked("leaveGroupCall").at(-1)!.args[1]).toEqual({ stay: null });
    expect(server.call!.people.find((x) => x.user_id === W.ME)!.state).toBe("LEFT");
    expect(p.now().elsewhere).toBeNull();
  });
});

describe("while Praxis is locked", () => {
  it("goes on over a line of its own, and keeps the names it knew", async () => {
    const p = await page();
    await onTheCall(p);
    const { tokenStore } = await import("@/lib/token-store");
    vi.spyOn(tokenStore, "isLocked").mockReturnValue(true);
    await act(async () => { W.onLock.forEach((fn) => fn()); });
    expect(W.lineKey).toBe("key-gc1");
    const nameless = server.state();
    nameless.rev += 1;
    nameless.channel_name = null;
    for (const x of nameless.people) { delete x.name; delete x.avatar_ref; }
    await then(() => tell("call:group_state", nameless));
    expect(p.now().call).toMatchObject({ channel_name: "Operations", rev: nameless.rev });
    expect(p.now().call!.people[0].name).toBe("Amadou");
    // What happens on it is said without a name.
    nameless.rev += 1;
    nameless.people.find((x) => x.user_id === "berthe")!.state = "LEFT";
    await then(() => { tell("call:group_state", nameless); server.says("muted", "amadou", W.ME); room().d.onMutedByHost(); });
    expect(p.now().notice).toBeNull();
    await wait(1_000);
    expect(p.now().notice).toBe("The host muted you");
    await press(p.mod.leaveGroup);
    expect(W.line).toBeNull();
  });
});

describe("a screen that is shown", () => {
  /** What the browser would give: a picture of this page. */
  const chooses = async () => {
    const taken = { what: "page", track: { id: "screen" }, stopped: false, stop: () => { taken.stopped = true; }, onEnded: () => {} };
    vi.spyOn(await import("./screen-capture"), "takeScreen").mockResolvedValue(taken as never);
    return taken;
  };
  const shows = async (p: Page) => {
    const taken = await chooses();
    await press(() => p.mod.groupShow.show("page"));
    expect(p.mod.groupShow.now().mine).toBe("page");
    return taken;
  };
  const presenter = () => server.call!.presenter_id;

  it("is mine once Praxis says so, and goes into the room of the call", async () => {
    const p = await page();
    await onTheCall(p);
    const taken = await shows(p);
    expect(server.asked("showGroupCall")[0].args).toEqual(["gc1", { on: true, stay: 1 }, null]);
    expect(presenter()).toBe(W.ME);
    expect(room().picture.sent).toEqual([taken.track]);
    await press(() => p.mod.groupShow.stop());
    expect(presenter()).toBeNull();
    expect(taken.stopped).toBe(true);
  });

  it("the host ends that of somebody else, by name", async () => {
    const p = await page();
    await onTheCall(p, { amadou: "JOINED", berthe: "JOINED" });
    await then(() => server.moves({ host_id: W.ME, presenter_id: "berthe" }));
    await press(p.mod.stopTheirScreen);
    expect(server.asked("showGroupCall").at(-1)!.args).toEqual(["gc1", { on: false, user_id: "berthe" }]);
    expect(p.now().notice).toBe("Berthe stopped sharing");
  });

  it("the host ended mine: it is said who, and it is not called lost", async () => {
    const p = await page();
    await onTheCall(p);
    const taken = await shows(p);
    await then(() => { server.moves({ presenter_id: null }); server.says("show_stopped", "amadou", W.ME); });
    expect(taken.stopped).toBe(true);
    expect(p.now().notice).toBe("Amadou stopped your screen");
    expect(p.mod.groupShow.now().lost).toBe(false);
  });

  it("goes on over a line that was cut: Praxis is told that this page still shows", async () => {
    const p = await page();
    await onTheCall(p);
    await shows(p);
    await act(async () => { room().comeBack(); await vi.advanceTimersByTimeAsync(0); });
    expect(server.asked("joinGroupCall").at(-1)!.args).toEqual(["gc1", 1, "key-gc1", true]);
    expect(p.mod.groupShow.now()).toMatchObject({ mine: "page", lost: false });
    // Whoever shows nothing says nothing of it.
    await press(() => p.mod.groupShow.stop());
    await act(async () => { room().comeBack(); await vi.advanceTimersByTimeAsync(0); });
    expect(server.asked("joinGroupCall").at(-1)!.args).toHaveLength(3);
  });

  it("is gone with a refresh, and it is said", async () => {
    const before = await page();
    await onTheCall(before);
    await shows(before);
    refreshed();
    server.call!.presenter_id = W.ME;
    const p = await page();
    expect(p.now().phase).toBe("in_call");
    expect(p.mod.groupShow.now()).toMatchObject({ mine: null, lost: true });
  });

  it("this page is not shown while Praxis is locked", async () => {
    const p = await page();
    await onTheCall(p);
    const taken = await shows(p);
    const { tokenStore } = await import("@/lib/token-store");
    vi.spyOn(tokenStore, "isLocked").mockReturnValue(true);
    await act(async () => { W.onLock.forEach((fn) => fn()); await vi.advanceTimersByTimeAsync(0); });
    expect(taken.stopped).toBe(true);
    expect(server.asked("showGroupCall").at(-1)!.args).toEqual(["gc1", { on: false, stay: 1 }, "key-gc1"]);
  });

  it("ends with the call", async () => {
    const p = await page();
    await onTheCall(p);
    const taken = await shows(p);
    await press(p.mod.leaveGroup);
    expect(taken.stopped).toBe(true);
    expect(p.mod.groupShow.now().mine).toBeNull();
  });
});
