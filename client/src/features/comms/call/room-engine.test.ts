/**
 * In the room of a group call, out of it, and back (guide §7.1, §7.6, §3.11),
 * against a call server that behaves as the real one did in the tests of
 * chapter 8 (test/fake-room.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DisconnectReason, fakeMic, FakeRooms, fakeStream, type FakeMic } from "@/test/fake-room";
import type { RoomFact } from "./group-view";

vi.mock("livekit-client", async () => (await import("@/test/fake-room")).fakeLibrary);
const mics: FakeMic[] = [];
let copies: "live" | "dead" = "live";
let micWorks = true;
const F = vi.hoisted(() => ({ filters: [] as Array<{ track: unknown; stopped: boolean }>, refuse: false }));
vi.mock("./noise-suppression", () => ({
  applyNoiseSuppression: async (stream: MediaStream) => {
    if (F.refuse) return { status: "unavailable", stream, reason: "init_failed", stop: () => {} };
    const { fakeMic: make, fakeStream: into } = await import("@/test/fake-room");
    const made = { track: make(), stopped: false };
    F.filters.push(made);
    return { status: "on", stream: into(made.track), reason: null, stop: () => { made.stopped = true; } };
  },
}));

import { LINE_DEAD_MS, NO_WORD_MS, RoomEngine, TAKE_OVER_MS, type RoomEvents } from "./room-engine";
import { VoiceBeside } from "./voice-beside";

const PASS = { url: "wss://calls.test", pass: "p1", relay: { turnConfigured: true, iceServers: [{ urls: ["turn:relay.test"], username: "u", credential: "c" }] } };
const wait = async (ms: number) => void (await vi.advanceTimersByTimeAsync(ms));

let rooms: FakeRooms;
let engine: RoomEngine;
let log: string[];
let facts: Record<string, RoomFact>;
let passes: number;
let events: RoomEvents;

function start(more: Partial<RoomEvents> = {}): RoomEngine {
  events = {
    pass: async () => { passes += 1; return { ...PASS, pass: `p${passes + 1}` }; },
    onIn: () => log.push("in"),
    onPeople: (f) => { facts = f; },
    onRecovering: (on) => log.push(on ? "recovering" : "back"),
    onOut: (why) => log.push(`out:${why}`),
    onCut: () => log.push("cut"),
    onAudioBlocked: (b) => { if (b) log.push("blocked"); },
    onQuality: () => {},
    onNoise: (status) => log.push(`noise:${status}`),
    onStream: () => {},
    onMutedByHost: () => log.push("muted by host"),
    onHeldBack: (held) => log.push(held ? "held" : "free"),
    picture: { onPicture: () => {}, onPace: () => {}, onTakenBack: () => {}, looking: () => false },
    ...more,
  };
  return new RoomEngine("me", events);
}
async function enter(muted = false) {
  const mic = fakeMic(copies);
  mics.push(mic);
  await engine.mic.take(fakeStream(mic));
  if (muted) engine.setMuted(true);
  engine.enter(PASS);
  await wait(0);
}
const sent = () => rooms.mine!.localParticipant.sent!;
/** Whether my voice gets to the others, and what they read beside my name. */
const heard = () => rooms.mine!.localParticipant.heard;
const readsMuted = () => rooms.mine!.localParticipant.taken!.muted;

beforeEach(() => {
  vi.useFakeTimers();
  rooms = new FakeRooms();
  mics.length = 0;
  F.filters.length = 0;
  F.refuse = false;
  copies = "live";
  micWorks = true;
  log = [];
  facts = {};
  passes = 0;
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async (c: { audio?: { deviceId?: { exact: string } } }) => {
        if (!micWorks) throw new DOMException("no", "NotAllowedError");
        const mic = fakeMic(copies, c.audio?.deviceId?.exact);
        mics.push(mic);
        return fakeStream(mic);
      },
    },
  });
  engine = start();
});
afterEach(() => {
  engine.leave();
  vi.useRealTimers();
});

describe("going in", () => {
  it("never lets the library ask anybody for this person's address", async () => {
    await enter();
    expect(rooms.last.connectedWith).toMatchObject({ url: "wss://calls.test", pass: "p1", opts: { rtcConfig: { iceServers: [] } } });
    expect(rooms.last.options).toMatchObject({ disconnectOnPageLeave: false, adaptiveStream: true, dynacast: true });
    expect(log).toEqual(["back", "in"].slice(1));
  });

  it("sends a copy of the microphone, in the way that was tested", async () => {
    await enter();
    const { track, opts } = rooms.last.localParticipant.published[0];
    expect(track.mediaStreamTrack.id).not.toBe(mics[0].id);
    expect(opts).toMatchObject({ source: "microphone", dtx: true, red: true, audioPreset: { maxBitrate: 32_000 } });
  });

  it("goes through our relay alone when no sound gets straight through", async () => {
    rooms.blocked = true;
    await enter();
    expect(rooms.all).toHaveLength(2);
    expect(rooms.last.connectedWith!.opts.rtcConfig).toEqual({ iceServers: PASS.relay.iceServers, iceTransportPolicy: "relay" });
    expect(log).toEqual(["in"]);
    // Next time that is the first way it tries.
    rooms.last.drop();
    await wait(0);
    expect(rooms.last.connectedWith!.opts.rtcConfig!.iceTransportPolicy).toBe("relay");
    expect(rooms.all).toHaveLength(3);
  });

  it("does not try the relay when the call server itself does not answer", async () => {
    rooms.down = true;
    await enter();
    expect(rooms.all).toHaveLength(1);
    await wait(500);
    expect(rooms.last.connectedWith!.pass).toBe("p2");
    rooms.down = false;
    await wait(1_000);
    expect(log).toEqual(["in"]);
  });

  it("comes in muted when the person had muted while it was being entered", async () => {
    let let_in = () => {};
    rooms.answering = () => new Promise((done) => { let_in = done; });
    await enter();
    engine.setMuted(true);
    let_in();
    await wait(0);
    expect(sent().isMuted).toBe(true);
    expect(sent().mediaStreamTrack.enabled).toBe(false);
  });

  it("leaves nothing behind when the person leaves before it is in", async () => {
    let let_in = () => {};
    rooms.answering = () => new Promise((done) => { let_in = done; });
    await enter();
    engine.leave();
    let_in();
    await wait(5_000);
    expect(rooms.mine).toBeUndefined();
    expect(mics.every((m) => m.readyState === "ended")).toBe(true);
    expect(log).toEqual([]);
  });

  it("goes in without a voice while the host holds the microphones", async () => {
    rooms.rights = { canPublish: false, canPublishSources: [] };
    await enter();
    expect(log).toEqual(["held", "in"]);
    expect(rooms.last.localParticipant.published).toHaveLength(0);
    expect(engine.setMuted(false)).toBe(false);
  });
});

describe("the microphone", () => {
  it("is silent in every copy when it is muted", async () => {
    await enter();
    engine.setMuted(true);
    expect(mics[0].enabled).toBe(false);
    expect(sent().mediaStreamTrack.enabled).toBe(false);
    engine.setMuted(false);
    expect(mics[0].enabled).toBe(true);
    expect(sent().mediaStreamTrack.enabled).toBe(true);
  });

  it("is heard from a copy of one that was muted on the call before", async () => {
    const copy = fakeMic(copies);
    copy.enabled = false;
    await engine.mic.take(fakeStream(copy));
    engine.enter(PASS);
    await wait(0);
    expect(copy.enabled).toBe(true);
    expect(sent().mediaStreamTrack.enabled).toBe(true);
  });

  it("is muted here too when the host mutes it, and only its person opens it", async () => {
    await enter();
    await rooms.last.muteMe();
    expect(log).toEqual(["in", "muted by host"]);
    expect(mics[0].enabled).toBe(false);
    expect(engine.setMuted(false)).toBe(true);
    await wait(0);
    expect(heard()).toBe(true);
  });

  it("does not take a microphone that ended for something the host did", async () => {
    await enter();
    sent().mediaStreamTrack.stop();
    await rooms.last.muteMe();
    expect(log).toEqual(["in"]);
    // It was plugged in again: the same person is heard again without a tap.
    await engine.mic.reopen();
    expect(sent().isMuted).toBe(false);
    expect(sent().mediaStreamTrack.readyState).toBe("live");
  });

  it("is given to the room again after a lock, muted", async () => {
    await enter();
    rooms.last.rights(false);
    await wait(0);
    expect(mics[0].enabled).toBe(false);
    rooms.last.rights(true);
    await wait(0);
    expect(log).toEqual(["in", "held", "free"]);
    expect(sent().isMuted).toBe(true);
    expect(sent().mediaStreamTrack.readyState).toBe("live");
    engine.setMuted(false);
    await wait(0);
    expect(heard()).toBe(true);
  });

  it("changes the device without a break, and keeps the old one when that fails", async () => {
    await enter();
    const before = sent().mediaStreamTrack;
    expect(await engine.switchMicrophone("headset")).toBe(true);
    expect(sent().mediaStreamTrack).not.toBe(before);
    expect([before.readyState, mics[0].readyState, mics[1].readyState]).toEqual(["ended", "ended", "live"]);
    expect(engine.micDeviceId).toBe("headset");
    micWorks = false;
    expect(await engine.switchMicrophone("gone")).toBe(false);
    expect(mics[1].readyState).toBe("live");
    expect(engine.micDeviceId).toBe("headset");
  });

  it("says which microphone it is whenever it is another one, and never the filtered one", async () => {
    const said: MediaStream[] = [];
    engine = start({ onStream: (stream) => said.push(stream) });
    await enter();
    expect(said).toEqual([engine.mic.stream]);
    await engine.mic.setNoise(true);
    expect(said).toHaveLength(1);
    await engine.switchMicrophone("headset");
    expect(said).toHaveLength(2);
    expect(said[1].getAudioTracks()[0]).toBe(mics[1]);
    micWorks = false;
    await engine.switchMicrophone("gone");
    expect(said).toHaveLength(2);
  });

  it("sends what the filter gives, and the raw one again without it", async () => {
    await enter();
    const raw = sent().mediaStreamTrack;
    await engine.mic.setNoise(true);
    expect(log).toContain("noise:on");
    expect(sent().mediaStreamTrack).not.toBe(raw);
    expect(raw.readyState).toBe("ended");
    await engine.mic.setNoise(false);
    expect(F.filters[0].stopped).toBe(true);
    expect(mics[0].readyState).toBe("live");
  });

  it("waits with the filter until the room has the track", async () => {
    let done = () => {};
    rooms.publishing = () => new Promise((ok) => { done = ok; });
    engine.mic.noiseWanted = true;
    await enter();
    await wait(50);
    expect(log).toEqual([]);
    done();
    await wait(0);
    expect(log).toContain("noise:on");
    expect(log).not.toContain("noise:unavailable");
  });

  it("does with a device whose copies are dead: the original, and a new one after a return", async () => {
    copies = "dead";
    await enter();
    expect(sent().mediaStreamTrack.id).toBe(mics[0].id);
    rooms.last.drop();
    await wait(0);
    expect(mics).toHaveLength(2);
    expect(sent().mediaStreamTrack.id).toBe(mics[1].id);
    expect(sent().mediaStreamTrack.readyState).toBe("live");
  });
});

/* The call server drops the sound of a track it thinks is muted, and the library
 * throws away what is said of one that is still on its way: a button that says
 * the microphone is open, and nobody who hears it. */
describe("muted or opened while the microphone is on its way into the room", () => {
  /** From here on the room takes a second to take a microphone. */
  function slow() {
    rooms.publishing = () => new Promise((ok) => { setTimeout(ok, 1_000); });
  }
  const press = async (muted: boolean) => {
    expect(engine.setMuted(muted)).toBe(true);
    await wait(0);
  };

  it("is heard when it is opened right after the host has unlocked", async () => {
    await enter();
    rooms.last.rights(false);
    await wait(0);
    slow();
    rooms.last.rights(true);
    await wait(200);
    expect(log.at(-1)).toBe("free");
    await press(false);
    await wait(1_000);
    expect(heard()).toBe(true);
    expect(readsMuted()).toBe(false);
  });

  it("is silent from the press on, and read as muted once it is there", async () => {
    slow();
    await enter();
    await wait(200);
    const copy = rooms.last.localParticipant.given!.mediaStreamTrack;
    expect(copy.enabled).toBe(true);
    engine.setMuted(true);
    // At once, not a moment later.
    expect(copy.enabled).toBe(false);
    await wait(1_000);
    expect(sent().mediaStreamTrack.enabled).toBe(false);
    expect(readsMuted()).toBe(true);
  });

  it("is heard when the call is entered muted and opened at once", async () => {
    slow();
    await enter(true);
    await wait(200);
    await press(false);
    await wait(1_000);
    expect(log).toEqual(["in"]);
    expect(heard()).toBe(true);
  });

  it("is heard when it is opened while the page comes back into the room", async () => {
    await enter(true);
    slow();
    engine.comeBack();
    await wait(200);
    await press(false);
    await wait(1_000);
    expect(rooms.all).toHaveLength(2);
    expect(heard()).toBe(true);
  });

  it("is as it was pressed last, however often", async () => {
    slow();
    await enter(true);
    for (const muted of [false, true, false, true, false]) await press(muted);
    await wait(1_000);
    expect([heard(), readsMuted()]).toEqual([true, false]);
    // And twice in one breath, once it is there.
    engine.setMuted(true);
    engine.setMuted(false);
    engine.setMuted(true);
    await wait(0);
    expect([sent().mediaStreamTrack.enabled, readsMuted()]).toEqual([false, true]);
  });

  it("is heard when it is opened while the library makes the room anew by itself", async () => {
    await enter(true);
    slow();
    void rooms.last.makesAnew();
    await wait(200);
    await press(false);
    await wait(1_000);
    expect(rooms.all).toHaveLength(1);
    expect(heard()).toBe(true);
  });

  it("is silent at once, and read as muted, when that happens the other way round", async () => {
    await enter();
    slow();
    void rooms.last.makesAnew();
    await wait(200);
    const copy = rooms.last.localParticipant.given!.mediaStreamTrack;
    engine.setMuted(true);
    expect(copy.enabled).toBe(false);
    await wait(1_000);
    expect(readsMuted()).toBe(true);
    expect(sent().mediaStreamTrack.enabled).toBe(false);
  });

  it("stays silent when the device is changed while the line is made anew", async () => {
    await enter();
    // Only the line for the words is gone: the sound still travels.
    rooms.last.state = "signalReconnecting";
    rooms.last.say("SignalReconnecting");
    engine.setMuted(true);
    expect(await engine.switchMicrophone("headset")).toBe(true);
    expect(sent().mediaStreamTrack.enabled).toBe(false);
    rooms.last.state = "connected";
    rooms.last.say("Reconnected");
    await wait(0);
    expect(readsMuted()).toBe(true);
  });
});

describe("the others", () => {
  it("reads who is in, muted, away and how their line is", async () => {
    rooms.comes("ama");
    await enter();
    rooms.comes("berthe", { muted: true });
    rooms.says("ama", { quality: "poor", away: false });
    expect(facts).toEqual({
      ama: { muted: false, quality: "poor", lost: false, away: false },
      berthe: { muted: true, quality: null, lost: false, away: false },
    });
    rooms.mutes("berthe", false);
    rooms.says("berthe", { quality: "good", away: true });
    expect(facts.berthe).toEqual({ muted: false, quality: "good", lost: false, away: true });
  });

  it("believes only our own words", async () => {
    rooms.comes("ama");
    await enter();
    for (const word of ["{", "null", { quality: "great", away: false }, { quality: "good" }, { quality: "good", away: "yes" }]) rooms.says("ama", word);
    rooms.says("ama", { quality: "poor", away: true }, "somebody.else");
    expect(facts.ama).toMatchObject({ quality: null, away: false });
  });

  it("says within two seconds that somebody's sound has stopped, and that it is back", async () => {
    rooms.comes("ama");
    rooms.comes("berthe");
    await enter();
    await wait(3_000);
    rooms.silences("ama", true);
    await wait(2_000);
    expect([facts.ama.lost, facts.berthe.lost]).toEqual([true, false]);
    rooms.silences("ama", false);
    await wait(500);
    expect(facts.ama.lost).toBe(false);
  });

  it("does not take somebody muted for somebody lost, until their words stop", async () => {
    rooms.comes("ama", { muted: true });
    rooms.comes("berthe");
    await enter();
    for (let s = 0; s < 6; s += 2) {
      await wait(2_000);
      rooms.says("ama", { quality: "good", away: false });
    }
    expect(facts.ama.lost).toBe(false);
    await wait(NO_WORD_MS + 500);
    expect(facts.ama.lost).toBe(true);
  });

  it("tells them about my line every two seconds, and at once that I am away", async () => {
    await enter();
    const { words } = rooms.last.localParticipant;
    expect(words).toHaveLength(1);
    await wait(6_000);
    // Alone in the room or not: whoever comes in must hear it.
    expect(words.length).toBeGreaterThanOrEqual(3);
    engine.setAway(true);
    expect(words.at(-1)).toEqual({ quality: "good", away: true });
  });

  it("keeps a player silent while they are still heard elsewhere", async () => {
    engine.hush("ama", true);
    rooms.comes("ama");
    rooms.comes("berthe");
    await enter();
    const player = (id: string) => rooms.last.remoteParticipants.get(id)!.mic!.track.player;
    expect([player("ama").muted, player("berthe").muted]).toEqual([true, false]);
    // A tap turns every player up, and not this one.
    await engine.resumeAudio();
    expect([player("ama").muted, player("berthe").muted]).toEqual([true, false]);
    engine.hush("ama", false);
    expect(player("ama").muted).toBe(false);
  });

  it("moves every voice to the chosen device, also those that come later", async () => {
    rooms.comes("ama");
    await enter();
    expect(await engine.setOutputDevice("speakers")).toBe(true);
    rooms.comes("berthe");
    const sinks = [...rooms.last.remoteParticipants.values()].map((p) => p.mic!.track.player.sink);
    expect(sinks).toEqual(["speakers", "speakers"]);
  });
});

describe("a cut, and the return", () => {
  it("leaves a short cut to the library", async () => {
    await enter();
    rooms.last.say("SignalReconnecting");
    await wait(TAKE_OVER_MS - 100);
    rooms.last.say("Reconnected");
    await wait(TAKE_OVER_MS);
    expect(rooms.all).toHaveLength(1);
    expect(log).toEqual(["in", "recovering", "back"]);
  });

  it("takes over after three seconds, with a new pass and muted as before", async () => {
    await enter();
    engine.setMuted(true);
    rooms.last.say("Reconnecting");
    await wait(TAKE_OVER_MS);
    expect(rooms.all).toHaveLength(2);
    expect(rooms.last.connectedWith!.pass).toBe("p2");
    expect(rooms.all[0].state).toBe("disconnected");
    expect(sent().isMuted).toBe(true);
    expect(mics[0].readyState).toBe("live");
    expect(log).toEqual(["in", "recovering", "back", "in"]);
  });

  it("comes back when the library gave up without a reason, or left by itself", async () => {
    await enter();
    rooms.last.drop(undefined);
    await wait(0);
    rooms.last.drop(DisconnectReason.CLIENT_INITIATED);
    await wait(0);
    expect(log.filter((l) => l === "in")).toHaveLength(3);
  });

  it.each([
    [DisconnectReason.DUPLICATE_IDENTITY, "elsewhere"],
    [DisconnectReason.PARTICIPANT_REMOVED, "removed"],
    [DisconnectReason.ROOM_DELETED, "closed"],
  ])("does not fight a decision (%s: %s)", async (reason, why) => {
    await enter();
    rooms.last.drop(reason);
    await wait(5_000);
    expect(log).toEqual(["in", `out:${why}`]);
    expect(rooms.all).toHaveLength(1);
  });

  it("tries for thirty seconds while the call server is away, then says so", async () => {
    await enter();
    rooms.down = true;
    rooms.last.drop(DisconnectReason.SERVER_SHUTDOWN);
    await wait(8_000);
    expect(log).toEqual(["in", "recovering"]);
    await wait(23_000);
    expect(log).toEqual(["in", "recovering", "cut"]);
    expect(mics[0].readyState).toBe("ended");
    const tries = rooms.all.length;
    await wait(10_000);
    expect(rooms.all).toHaveLength(tries);
  });

  it("is back two seconds after the call server is", async () => {
    await enter();
    rooms.down = true;
    rooms.last.drop(DisconnectReason.SERVER_SHUTDOWN);
    await wait(8_000);
    rooms.down = false;
    await wait(2_000);
    expect(log).toEqual(["in", "recovering", "back", "in"]);
  });

  it("does not count the time a phone kept the page asleep", async () => {
    await enter();
    rooms.down = true;
    rooms.last.drop(DisconnectReason.CLIENT_INITIATED);
    await wait(1_000);
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await wait(20_000);
    expect(log).toEqual(["in", "recovering"]);
    rooms.down = false;
    await wait(2_000);
    expect(log.at(-1)).toBe("in");
  });

  it("stops when Praxis lets nobody back in", async () => {
    engine.leave();
    engine = start({ pass: async () => null });
    await enter();
    rooms.last.drop();
    await wait(5_000);
    expect(log).toEqual(["in", "recovering"]);
    expect(rooms.all).toHaveLength(1);
  });

  it("knows its own line from somebody else's: everything stands still", async () => {
    rooms.comes("ama");
    rooms.comes("berthe");
    await enter();
    await wait(3_000);
    rooms.lineCut = true;
    await wait(2_000);
    expect(log.at(-1)).toBe("recovering");
    // Nobody else is said to be gone for it.
    expect([facts.ama.lost, facts.berthe.lost]).toEqual([false, false]);
    rooms.lineCut = false;
    await wait(1_000);
    expect(log.at(-1)).toBe("back");
    expect(rooms.all).toHaveLength(1);
  });

  it("makes a new way when its own line stays dead and the library sees nothing", async () => {
    rooms.comes("ama");
    await enter();
    rooms.lineCut = true;
    await wait(LINE_DEAD_MS + 1_000);
    expect(rooms.all.length).toBeGreaterThan(1);
  });

  it("shows who has not come back yet as reconnecting", async () => {
    rooms.comes("ama");
    rooms.comes("berthe");
    await enter();
    rooms.people.delete("ama");
    rooms.last.drop();
    await wait(3_000);
    expect([facts.ama.lost, facts.berthe.lost]).toEqual([true, false]);
    rooms.comes("ama");
    await wait(600);
    expect(facts.ama.lost).toBe(false);
    engine.forget("ama");
    expect(facts.ama).toBeUndefined();
  });
});

describe("a screen in a call of two: a picture, and no voice in the room", () => {
  const held = () => { rooms.rights = { canPublish: false, canPublishSources: [] }; };
  const beside = () => ({ from: "ama", report: null, muted: false, voice: new VoiceBeside() });

  it("goes in without ever asking for a microphone, and knows that the other one is there", async () => {
    held();
    let mic = 0;
    navigator.mediaDevices.getUserMedia = async () => { mic += 1; throw new Error("not asked for"); };
    engine.leave();
    engine = start({ heardBeside: async () => beside() });
    engine.enter(PASS);
    await wait(0);
    rooms.comes("ama", { mic: false });
    await wait(1_000);
    expect(mic).toBe(0);
    expect(facts.ama).toMatchObject({ lost: false });
    expect(rooms.last.localParticipant.published).toHaveLength(0);
    // She says a word every two seconds, as every page in a room does.
    for (let s = 0; s < 20; s += 2) {
      rooms.says("ama", { quality: "good", away: false });
      await wait(2_000);
    }
    expect(facts.ama.lost).toBe(false);
    await wait(NO_WORD_MS + 1_000);
    expect(facts.ama.lost).toBe(true);
  });

  it("the picture gives way to the voice that is heard on the call's own line", async () => {
    held();
    engine.leave();
    engine = start({ heardBeside: async () => beside() });
    const heardOf: unknown[] = [];
    engine.picture.hear = (theirs, who, _now, voice) => void heardOf.push([[...theirs.keys()], who("ama"), voice instanceof VoiceBeside]);
    engine.enter(PASS);
    await wait(0);
    rooms.comes("ama", { mic: false });
    await wait(1_000);
    expect(heardOf.at(-1)).toEqual([["ama"], { muted: false, quality: null }, true]);
  });
});
