/**
 * Call engine (PR-1) — the P2P half, against a fake RTCPeerConnection.
 *
 * The fake implements exactly the surface the engine drives: SDP in/out,
 * candidate in/out, and the iceConnectionState transitions. Everything the
 * engine OWNS (phase, the clocks, the mic lifecycle) is asserted here, because
 * a call that cannot hang up at 30:00 is a call that ends mid-sentence.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  CallEngine, openMic, MAX_CALL_S, MAX_CALL_WARN_S, GIVE_UP_MS, NO_SOUND_MS,
  qualityFor, playoutDelayForSample, readStats, rtcConfiguration, primeRemoteAudio,
  ICE_GRACE_MS, QUALITY_WINDOW_MS, StatsWindow, STATS_INTERVAL_MS, type QualitySample,
} from "./call-engine";
import { FakePeerConnection, settle } from "@/test/fake-peer-connection";

/**
 * The worklet, faked (PR-3). `applyNoiseSuppression` is the ONLY thing between
 * the engine and a real audio graph, so the toggle tests replace it instead of
 * pretending jsdom has WebAudio. Everything downstream — the replaceTrack swap,
 * the status the overlay renders, the teardown — is the engine's own code.
 */
const W = vi.hoisted(() => ({
  apply: (async (stream: unknown) => ({ status: "unavailable", stream, reason: "no_audio_context", stop: () => {} })) as (
    stream: unknown,
  ) => Promise<unknown>,
  onSilent: null as null | (() => void),
  /** The context the engine handed the filter, per call. */
  contexts: [] as unknown[],
}));
vi.mock("./noise-suppression", () => ({
  applyNoiseSuppression: (stream: unknown, deps: { createContext?: () => unknown } | undefined, opts?: { onSilent?: () => void }) => {
    W.onSilent = opts?.onSilent ?? null;
    W.contexts.push(deps?.createContext ? deps.createContext() : null);
    return W.apply(stream);
  },
}));

/** A connection with only the parts the noise-filter tests touch. */
function makeFakePC() {
  return new FakePeerConnection();
}

const fakeTrack = { enabled: true, stop: vi.fn() };
const fakeStream = {
  getAudioTracks: () => [fakeTrack],
  getTracks: () => [fakeTrack],
} as unknown as MediaStream;

function fakeMic() {
  vi.stubGlobal(
    "navigator",
    { mediaDevices: { getUserMedia: vi.fn(async () => fakeStream) } },
  );
}

const ICE = { iceServers: [{ urls: ["stun:stun.example.com:3478"] }], turnConfigured: false };

type Wire = { sdp: string; kind: "offer" | "answer" };

/**
 * Two engines on fake connections, joined by a fake signalling channel that
 * delivers each message one macrotask later — the caller impolite, the
 * callee polite.
 */
function pair() {
  const toCallee: Array<Wire | { candidate: unknown }> = [];
  const toCaller: Array<Wire | { candidate: unknown }> = [];
  const events = { callerConnected: vi.fn(), calleeConnected: vi.fn() };
  const caller = new CallEngine(
    {
      onSignal: (sdp, kind) => deliver(callee, { sdp, kind }, toCallee),
      onIce: (candidate) => deliver(callee, { candidate }, toCallee),
      onConnected: events.callerConnected,
    },
    true,
  );
  const callee = new CallEngine(
    {
      onSignal: (sdp, kind) => deliver(caller, { sdp, kind }, toCaller),
      onIce: (candidate) => deliver(caller, { candidate }, toCaller),
      onConnected: events.calleeConnected,
    },
    false,
  );
  let paused = false;
  const held: Array<() => void> = [];
  function deliver(to: CallEngine, msg: Wire | { candidate: unknown }, log: unknown[]) {
    log.push(msg);
    const run = () => {
      if ("candidate" in msg) void to.addRemoteIceCandidate(msg.candidate);
      else {
        void to.applyRemoteDescription({ type: msg.kind, sdp: msg.sdp }).catch(() => {
          /* @silent:parse — a stale answer the test means to be refused. */
        });
      }
    };
    if (paused) held.push(run);
    else setTimeout(run, 0);
  }
  const pcs = { caller: new FakePeerConnection(), callee: new FakePeerConnection() };
  caller.connectionFactory = () => pcs.caller as never;
  callee.connectionFactory = () => pcs.callee as never;
  return {
    caller,
    callee,
    pcs,
    toCallee,
    toCaller,
    events,
    /** Hold messages (a slow network) until release(). */
    pause: () => {
      paused = true;
    },
    release: () => {
      paused = false;
      for (const run of held.splice(0)) setTimeout(run, 0);
    },
  };
}

const offersIn = (log: Array<Wire | { candidate: unknown }>) =>
  log.filter((m): m is Wire => "kind" in m && m.kind === "offer").map((m) => m.sdp);

describe("CallEngine", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    FakePeerConnection.implicitSld = true;
  });

  it("the caller's offer goes out from negotiationneeded, then candidates trickle", async () => {
    const pc = new FakePeerConnection();
    const signals: string[] = [];
    const ice: unknown[] = [];
    const e = new CallEngine(
      { onSignal: (sdp, kind) => signals.push(`${kind}:${sdp}`), onIce: (c) => ice.push(c) },
      true,
    );
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);
    await settle();

    expect(e.phase).toBe("connecting");
    expect(pc.signalingState).toBe("have-local-offer");
    expect(signals).toEqual([`offer:${pc.offers[0]}`]);
    expect(ice).toContainEqual({ candidate: `host-${pc.id}` });
    e.stop();
    expect(pc.closed).toBe(true);
    expect(fakeTrack.stop).toHaveBeenCalled();
  });

  it("the callee never opens the negotiation: it waits for the caller's offer", async () => {
    const pc = new FakePeerConnection();
    const onSignal = vi.fn();
    const e = new CallEngine({ onSignal }, false);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);
    await settle();
    expect(pc.offers).toEqual([]);
    expect(onSignal).not.toHaveBeenCalled();
    e.stop();
  });

  it("the mic the session opened is the one used — no second getUserMedia (E6)", async () => {
    fakeMic();
    const e = new CallEngine({}, true);
    e.connectionFactory = () => new FakePeerConnection() as never;
    await e.start(ICE, fakeStream);
    expect((navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>)).not.toHaveBeenCalled();
    expect(e.stream).toBe(fakeStream);
    e.stop();
  });

  it("a pair connects: one offer, one answer, both sides stable", async () => {
    const p = pair();
    await p.caller.start(ICE, fakeStream);
    await p.callee.start(ICE, fakeStream);
    await settle();

    expect(offersIn(p.toCallee)).toHaveLength(1);
    expect(offersIn(p.toCaller)).toHaveLength(0);
    expect(p.pcs.caller.signalingState).toBe("stable");
    expect(p.pcs.callee.signalingState).toBe("stable");
    expect(p.caller.hasRemoteAnswer).toBe(true);

    p.pcs.caller.setIceState("connected");
    p.pcs.callee.setIceState("connected");
    expect(p.caller.phase).toBe("in_call");
    expect(p.events.callerConnected).toHaveBeenCalledTimes(1);
    // "completed" after "connected" is the same connection: the clock is one.
    p.pcs.caller.setIceState("completed");
    expect(p.events.callerConnected).toHaveBeenCalledTimes(1);
    p.caller.stop();
    p.callee.stop();
  });

  it("works on an engine without implicit setLocalDescription()", async () => {
    FakePeerConnection.implicitSld = false;
    const p = pair();
    await p.caller.start(ICE, fakeStream);
    await p.callee.start(ICE, fakeStream);
    await settle();
    expect(p.pcs.caller.signalingState).toBe("stable");
    expect(p.pcs.callee.signalingState).toBe("stable");
    p.caller.stop();
    p.callee.stop();
  });

  it("both networks change at once: the caller offers, the callee asks, one negotiation wins (E1)", async () => {
    const p = pair();
    await p.caller.start(ICE, fakeStream);
    await p.callee.start(ICE, fakeStream);
    await settle();
    p.pause();
    p.caller.liveConnectionBack();
    p.callee.liveConnectionBack();
    await settle();
    expect(p.pcs.caller.signalingState).toBe("have-local-offer");
    expect(p.pcs.callee.signalingState).toBe("stable");
    const callerRestart = p.pcs.caller.offers.at(-1)!;
    p.release();
    await settle(40);

    expect(p.pcs.caller.signalingState).toBe("stable");
    expect(p.pcs.callee.signalingState).toBe("stable");
    expect(callerRestart).toContain("ice-restart");
    expect(p.pcs.callee.remoteDescription!.sdp).toBe(callerRestart);
    expect(offersIn(p.toCaller)).toEqual([]);
    p.caller.stop();
    p.callee.stop();
  });

  it("buffers remote candidates until the remote description, then applies them in order, end-of-candidates too (E2)", async () => {
    const pc = new FakePeerConnection();
    const e = new CallEngine({ onSignal: () => {} }, false);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);

    // The caller trickled while the phone was still ringing.
    await e.addRemoteIceCandidate({ candidate: "c1" });
    await e.addRemoteIceCandidate({ candidate: "c2" });
    await e.addRemoteIceCandidate(null);
    expect(pc.candidates).toEqual([]);

    await e.applyRemoteDescription({ type: "offer", sdp: "offer-remote-1" });
    expect(pc.candidates).toEqual([{ candidate: "c1" }, { candidate: "c2" }, null]);

    // After that, straight through.
    await e.addRemoteIceCandidate({ candidate: "c3" });
    expect(pc.candidates.at(-1)).toEqual({ candidate: "c3" });
    e.stop();
  });

  it("the same offer twice is answered again, not renegotiated (E3)", async () => {
    const pc = new FakePeerConnection();
    const answers: string[] = [];
    const e = new CallEngine({ onSignal: (sdp, kind) => kind === "answer" && answers.push(sdp) }, false);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-remote-1" });
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-remote-1" });
    expect(answers).toHaveLength(2);
    expect(answers[0]).toBe(answers[1]);
    expect(pc.signalingState).toBe("stable");
    e.stop();
  });

  it("peerReady re-sends the caller's offer only while it has no answer (E3)", async () => {
    const p = pair();
    const resent: string[] = [];
    await p.caller.start(ICE, fakeStream);
    p.pause(); // the callee's app was closed when the offer went out
    await settle();
    const first = p.pcs.caller.offers[0];

    const e = p.caller as unknown as { events: { onSignal: (s: string, k: string) => void } };
    const original = e.events.onSignal;
    e.events.onSignal = (sdp, kind) => {
      resent.push(`${kind}:${sdp}`);
      original(sdp, kind);
    };
    p.caller.peerReady();
    await settle();
    expect(resent).toEqual([`offer:${first}`]);

    await p.callee.start(ICE, fakeStream);
    p.release();
    await settle(40);
    expect(p.pcs.caller.signalingState).toBe("stable");
    // Answered a moment ago: "I am listening" is an old tab's, and too late.
    p.caller.peerReady();
    await settle();
    expect(resent).toHaveLength(1);
    p.caller.stop();
    p.callee.stop();
  });

  it("a stale answer is ignored without failing the call", async () => {
    const p = pair();
    await p.caller.start(ICE, fakeStream);
    await p.callee.start(ICE, fakeStream);
    await settle();
    const agreed = p.pcs.caller.remoteDescription!.sdp;
    await p.caller.applyRemoteDescription({ type: "answer", sdp: "answer-late" });
    expect(p.pcs.caller.signalingState).toBe("stable");
    expect(p.pcs.caller.remoteDescription!.sdp).toBe(agreed);
    p.caller.stop();
    p.callee.stop();
  });

  it("sound gone mid-call: an offer with new addresses, and it says it is recovering (E1)", async () => {
    vi.useFakeTimers();
    const recovering: boolean[] = [];
    const pc = new FakePeerConnection();
    const e = new CallEngine({ onSignal: () => {}, onRecovering: (on) => recovering.push(on) }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);
    await vi.advanceTimersByTimeAsync(0);
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-1", round: 1 });
    pc.setIceState("connected");
    await vi.advanceTimersByTimeAsync(1_000);
    pc.setIceState("disconnected");
    // The browser's word alone changes nothing: three seconds without sound do.
    await vi.advanceTimersByTimeAsync(NO_SOUND_MS - 500);
    expect(recovering).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(recovering).toEqual([true]);
    expect(pc.offers.at(-1)).toContain("ice-restart");
    pc.setIceState("connected");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(recovering).toEqual([true, false]);
    e.stop();
  });

  it("a repair refreshes TURN credentials when they are close to expiry, and only then", async () => {
    vi.useFakeTimers();
    const soon = { ...ICE, turnConfigured: true, expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const fresh = {
      iceServers: [{ urls: ["turn:turn.example.com:3478?transport=udp"], username: "new", credential: "x" }],
      turnConfigured: true,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    };
    const p = pair();
    const refresh = vi.fn(async () => fresh);
    p.caller.refreshIce = refresh;
    await p.caller.start(soon, fakeStream);
    await p.callee.start(ICE, fakeStream);
    await vi.advanceTimersByTimeAsync(0);
    p.caller.liveConnectionBack();
    await vi.advanceTimersByTimeAsync(10);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(p.pcs.caller.configHistory.at(-1)!.iceServers).toEqual(fresh.iceServers);
    expect(p.pcs.caller.offers.at(-1)).toContain("ice-restart");

    // The fresh credential is far from expiry: the next repair does not ask.
    await vi.advanceTimersByTimeAsync(1_000);
    p.caller.liveConnectionBack();
    await vi.advanceTimersByTimeAsync(10);
    expect(refresh).toHaveBeenCalledTimes(1);
    p.caller.stop();
    p.callee.stop();
  });

  it("a credential that does not come does not hold the repair up", async () => {
    vi.useFakeTimers();
    const soon = { ...ICE, turnConfigured: true, expiresAt: new Date(Date.now() + 60_000).toISOString() };
    const pc = new FakePeerConnection();
    const e = new CallEngine({ onSignal: () => {} }, true);
    e.connectionFactory = () => pc as never;
    e.refreshIce = () => new Promise(() => {}); // the network that is gone
    await e.start(soon, fakeStream);
    await vi.advanceTimersByTimeAsync(0);
    e.liveConnectionBack();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(pc.offers).toHaveLength(2);
    e.stop();
  });

  it("sound that does not come back ends it after thirty seconds of trying: the network", async () => {
    vi.useFakeTimers();
    const onFailed = vi.fn();
    const pc = new FakePeerConnection();
    const e = new CallEngine({ onFailed, onSignal: () => {} }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);
    pc.setIceState("connected");
    await vi.advanceTimersByTimeAsync(1_000);
    pc.setIceState("disconnected");
    await vi.advanceTimersByTimeAsync(NO_SOUND_MS + GIVE_UP_MS - 1_000);
    expect(onFailed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith("network");
    e.stop();
  });


  it("the 30-minute clock warns at 29:00 and hangs up at 30:00", async () => {
    vi.useFakeTimers();
    const pc = new FakePeerConnection();
    const onWarn = vi.fn();
    const onMax = vi.fn();
    const onTick = vi.fn();
    const e = new CallEngine({ onWarnMaxDuration: onWarn, onMaxDuration: onMax, onTick }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeStream);
    pc.setIceState("connected");

    vi.advanceTimersByTime(MAX_CALL_WARN_S * 1000);
    expect(onWarn).toHaveBeenCalledTimes(1);
    expect(onMax).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60 * 1000);
    expect(onMax).toHaveBeenCalledTimes(1);
    expect(onTick).toHaveBeenCalledTimes(MAX_CALL_S);
    expect(e.phase).toBe("ended");
  });

  it("mute flips the local track, not the call", () => {
    const e = new CallEngine({}, true);
    (e as unknown as { localStream: MediaStream }).localStream = fakeStream;
    e.setMuted(true);
    expect(fakeTrack.enabled).toBe(false);
    e.setMuted(false);
    expect(fakeTrack.enabled).toBe(true);
  });

  it("openMic names the failure when the platform has no media", async () => {
    vi.stubGlobal("navigator", {});
    await expect(openMic()).rejects.toThrow("no-media-device");
  });

  it("a candidate before the engine started is ignored, not fatal", async () => {
    const pc = new FakePeerConnection();
    const e = new CallEngine({}, true);
    e.connectionFactory = () => pc as never;
    await e.addRemoteIceCandidate({ candidate: "early" });
    expect(pc.candidates).toEqual([]);
    e.stop();
  });
});

/* ── Audit E4: remote audio that autoplay rules may block ───────────────── */

describe("remote audio (E4)", () => {
  function fakeAudio(play: () => Promise<void>) {
    return {
      autoplay: false,
      srcObject: null as unknown,
      play: vi.fn(play),
      pause: vi.fn(),
      setAttribute: vi.fn(),
    } as unknown as HTMLAudioElement & { play: ReturnType<typeof vi.fn> };
  }

  async function engineWithTrack(el: HTMLAudioElement) {
    const blocked: boolean[] = [];
    const pc = new FakePeerConnection();
    const e = new CallEngine({ onAudioBlocked: (b) => blocked.push(b) }, true);
    e.connectionFactory = () => pc as never;
    e.audioElement = el;
    await e.start(ICE, fakeStream);
    const remote = { id: "remote" } as unknown as MediaStream;
    pc.ontrack?.({ streams: [remote] });
    await settle();
    return { e, blocked, remote };
  }

  it("plays the remote track through the element primed in the gesture", async () => {
    const el = fakeAudio(async () => {});
    const { e, blocked, remote } = await engineWithTrack(el);
    expect(el.srcObject).toBe(remote);
    expect(el.play).toHaveBeenCalled();
    expect(blocked).toEqual([false]);
    e.stop();
  });

  it("a refused play() is reported, and resumeAudio() in a new tap clears it", async () => {
    let allow = false;
    const el = fakeAudio(async () => {
      if (!allow) throw new DOMException("not allowed", "NotAllowedError");
    });
    const { e, blocked } = await engineWithTrack(el);
    expect(blocked).toEqual([true]);
    allow = true;
    expect(await e.resumeAudio()).toBe(true);
    expect(blocked).toEqual([true, false]);
    e.stop();
  });

  it("primeRemoteAudio starts an element inside the gesture", () => {
    const played = vi.fn(async () => {});
    vi.stubGlobal("MediaStream", class {});
    vi.stubGlobal("Audio", class {
      autoplay = false;
      srcObject: unknown = null;
      setAttribute = vi.fn();
      play = played;
    });
    const el = primeRemoteAudio();
    expect(el).not.toBeNull();
    expect(el!.autoplay).toBe(true);
    expect(played).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

/**
 * PR-3's additions: the quality dot's verdict, the playout buffer it implies,
 * and the stats reader those two sit on.
 *
 * The report is a browser-shaped object, so the reader is written defensively
 * and tested that way: a missing `nominated` flag, a first sample with no
 * packets yet, a video entry that must not be counted as audio.
 */
describe("qualityFor", () => {
  it("grades on the worst signal, because that is the one the person hears", () => {
    expect(qualityFor({ rttMs: 80, jitterMs: 5, lossPct: 0 })).toBe("good");
    expect(qualityFor({ rttMs: 400, jitterMs: 5, lossPct: 0 })).toBe("fair");
    expect(qualityFor({ rttMs: 80, jitterMs: 120, lossPct: 0 })).toBe("poor");
    expect(qualityFor({ rttMs: 80, jitterMs: 5, lossPct: 6 })).toBe("poor");
    expect(qualityFor({ rttMs: null, jitterMs: null, lossPct: null })).toBe("good");
  });
});

describe("playoutDelayForSample", () => {
  it("is half the RTT plus two jitters, in seconds", () => {
    // 400 ms RTT and 20 ms jitter → 0.2 + 0.04 = 0.24 s.
    expect(playoutDelayForSample({ rttMs: 400, jitterMs: 20 })).toBeCloseTo(0.24, 3);
  });

  it("never goes below the floor or above the cap", () => {
    expect(playoutDelayForSample({ rttMs: 5, jitterMs: 0 })).toBe(0.02);
    expect(playoutDelayForSample({ rttMs: 4000, jitterMs: 90 })).toBe(0.5);
  });

  it("leaves the browser's default alone when there is nothing to go on", () => {
    expect(playoutDelayForSample({ rttMs: null })).toBeNull();
    expect(playoutDelayForSample({ rttMs: Number.NaN })).toBeNull();
  });
});

describe("readStats", () => {
  const report = (entries: unknown[]) => ({
    forEach: (cb: (v: unknown) => void) => entries.forEach(cb),
  });

  it("reads an audio inbound stream and a nominated candidate pair", () => {
    const sample = readStats(
      report([
        { type: "candidate-pair", nominated: true, state: "succeeded", currentRoundTripTime: 0.12 },
        { type: "inbound-rtp", kind: "audio", jitter: 0.02, packetsLost: 3, packetsReceived: 297 },
        { type: "inbound-rtp", kind: "video", jitter: 0.9, packetsLost: 90, packetsReceived: 10 },
      ]),
    );
    expect(sample.rttMs).toBe(120);
    expect(sample.jitterMs).toBe(20);
    expect(sample.lossPct).toBe(1);
    expect(sample.state).toBe("good");
  });

  it("falls back to an un-nominated pair when the browser does not flag one", () => {
    const sample = readStats(
      report([{ type: "candidate-pair", state: "in-progress", currentRoundTripTime: 0.3 }]),
    );
    expect(sample.rttMs).toBe(300);
    expect(sample.state).toBe("fair");
  });

  it("a first sample with no packets yet reports no loss rather than 0/0", () => {
    const sample = readStats(report([{ type: "inbound-rtp", kind: "audio", packetsLost: 0, packetsReceived: 0 }]));
    expect(sample.lossPct).toBeNull();
  });

  it("an empty or nonsense report is not a crash", () => {
    for (const r of [report([]), null, undefined, {}, []]) {
      expect(() => readStats(r)).not.toThrow();
    }
    expect(readStats(null).state).toBe("good");
  });
});

/*
 * The dot answered with the average of the whole call (owner, 29/12/2026): the
 * browser's packet counters only ever grow, so a very bad minute after ten good
 * ones was still "fair".
 */
describe("the quality dot is about the last ten seconds", () => {
  const counters = (packetsLost: number, packetsReceived: number, over: object = {}) =>
    [{ type: "inbound-rtp", kind: "audio", jitter: 0.01, packetsLost, packetsReceived, ...over }];
  /** Ten good minutes at 50 packets a second, read every two seconds. */
  function afterTenGoodMinutes() {
    const w = new StatsWindow();
    let at = 0;
    let received = 0;
    for (; at < 600_000; at += STATS_INTERVAL_MS) {
      received += 100;
      w.read(counters(0, received), at);
    }
    return { w, at, received };
  }

  it("a very bad stretch after ten good minutes is poor, and it is good again ten seconds after it ends", () => {
    const { w, ...from } = afterTenGoodMinutes();
    let { at, received } = from;
    let lost = 0;
    let last: QualitySample | null = null;
    for (let i = 0; i < 5; i += 1, at += STATS_INTERVAL_MS) {
      lost += 40;
      received += 60;
      last = w.read(counters(lost, received), at);
    }
    expect(last).toMatchObject({ state: "poor", lossPct: 40 });
    for (let i = 0; i < 6; i += 1, at += STATS_INTERVAL_MS) {
      received += 100;
      last = w.read(counters(lost, received), at);
    }
    expect(last).toMatchObject({ state: "good", lossPct: 0 });
  });

  it("nothing arriving at all for ten seconds is poor, not a clean sheet", () => {
    const { w, received, ...from } = afterTenGoodMinutes();
    let { at } = from;
    let last: QualitySample | null = null;
    for (let i = 0; i < 6; i += 1, at += STATS_INTERVAL_MS) last = w.read(counters(0, received), at);
    expect(last).toMatchObject({ state: "poor", lossPct: 100 });
  });

  it("counters that start again (a new stream) are not a negative loss", () => {
    const { w, at } = afterTenGoodMinutes();
    expect(w.read(counters(1, 99), at)).toMatchObject({ lossPct: 1, state: "good" });
    expect(w.read(counters(1, 199), at + STATS_INTERVAL_MS)).toMatchObject({ lossPct: 0 });
  });

  it("the engine's own sampler reads through that window", async () => {
    vi.useFakeTimers();
    fakeMic();
    const samples: QualitySample[] = [];
    const engine = new CallEngine({ onQuality: (q) => samples.push(q) }, true);
    const pc = new FakePeerConnection();
    let received = 60_000;
    let lost = 0;
    (pc as unknown as { getStats: () => Promise<unknown> }).getStats = async () => counters(lost, received);
    engine.connectionFactory = () => pc as never;
    await engine.start(ICE);
    pc.setIceState("connected");
    for (let i = 0; i < 6; i += 1) {
      await vi.advanceTimersByTimeAsync(STATS_INTERVAL_MS);
      lost += 40;
      received += 60;
    }
    expect(QUALITY_WINDOW_MS).toBe(10_000);
    expect(samples.at(-1)).toMatchObject({ state: "poor", lossPct: 40 });
    engine.stop();
    vi.useRealTimers();
  });
});

/*
 * "Connecting" could last for ever (owner, 29/12/2026): the setup limit started
 * only when a description from the other side had arrived. After a dial on a
 * dead live connection none ever does.
 */
describe("an answered call has thirty seconds to get sound", () => {
  afterEach(() => vi.useRealTimers());
  async function answered(isCaller: boolean) {
    vi.useFakeTimers();
    fakeMic();
    const onFailed = vi.fn();
    const engine = new CallEngine({ onFailed }, isCaller);
    const pc = new FakePeerConnection();
    engine.connectionFactory = () => pc as never;
    await engine.start(ICE);
    return { engine, pc, onFailed };
  }

  it.each([["the caller", true], ["the person who answered", false]])("%s: nothing at all arrives", async (_who, isCaller) => {
    const { engine, onFailed } = await answered(isCaller);
    await vi.advanceTimersByTimeAsync(120_000);
    // Still ringing, as far as the engine knows: no limit runs.
    expect(onFailed).not.toHaveBeenCalled();
    engine.expectMedia();
    await vi.advanceTimersByTimeAsync(ICE_GRACE_MS - 1);
    expect(onFailed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(engine.hadSound).toBe(false);
    engine.stop();
  });

  it("a description that arrives late does not start the thirty seconds again", async () => {
    const { engine, onFailed } = await answered(false);
    engine.expectMedia();
    await vi.advanceTimersByTimeAsync(ICE_GRACE_MS - 5_000);
    await engine.applyRemoteDescription({ type: "offer", sdp: "late" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(onFailed).toHaveBeenCalledTimes(1);
    engine.stop();
  });

  it("sound in time lifts it, and asking again later does nothing", async () => {
    const { engine, pc, onFailed } = await answered(true);
    engine.expectMedia();
    pc.setIceState("connected");
    engine.expectMedia();
    expect(engine.hadSound).toBe(true);
    await vi.advanceTimersByTimeAsync(ICE_GRACE_MS * 2);
    expect(onFailed).not.toHaveBeenCalled();
    engine.stop();
  });
});

/* ── PR-3: the noise filter on the OUTBOUND track (§4.4) ─────────────────── */

describe("the noise filter (PR-3)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** An engine mid-call, with a sender whose replaceTrack we can watch. */
  async function withFilter(result: unknown, replaceTrack = vi.fn(async () => {})) {
    const pc = makeFakePC();
    const sender = { track: fakeTrack as unknown, replaceTrack };
    (pc as unknown as { getSenders: () => unknown[] }).getSenders = () => [sender];
    const signals: string[] = [];
    const statuses: string[] = [];
    const reasons: Array<string | null> = [];
    const e = new CallEngine(
      {
        onSignal: (sdp, kind) => signals.push(`${kind}:${sdp}`),
        onNoiseFilter: (status, reason) => {
          statuses.push(status);
          reasons.push(reason);
        },
      },
      true,
    );
    e.connectionFactory = (() => pc) as never;
    fakeMic();
    W.apply = async () => result;
    e.noiseWanted = true;
    await e.start(ICE);
    // attachNoise is deliberately NOT awaited by start() (the call must not
    // wait for a wasm fetch before it rings), so let its chain settle here.
    await settle();
    return { e, pc, sender, replaceTrack, signals, statuses, reasons };
  }

  it("swaps the outbound track in place — no new SDP, so no renegotiation", async () => {
    const filtered = { enabled: true, stop: vi.fn() };
    const filteredStream = {
      getAudioTracks: () => [filtered],
      getTracks: () => [filtered],
    } as unknown as MediaStream;
    const stopFilter = vi.fn();
    const { e, replaceTrack, signals, statuses } = await withFilter({
      status: "on",
      stream: filteredStream,
      reason: null,
      stop: stopFilter,
    });

    expect(replaceTrack).toHaveBeenCalledTimes(1);
    expect(replaceTrack).toHaveBeenCalledWith(filtered);
    expect(e.noiseFilter).toEqual({ status: "on", reason: null });
    expect(statuses).toEqual(["on"]);
    // The whole point of replaceTrack: one offer, minted before the filter
    // existed. A second one would be a renegotiation mid-sentence.
    expect(signals.filter((s) => s.startsWith("offer:"))).toHaveLength(1);

    // And the switch back is the raw mic on the same sender, filter torn down.
    await e.setNoiseSuppression(false);
    expect(replaceTrack).toHaveBeenLastCalledWith(fakeTrack);
    expect(stopFilter).toHaveBeenCalled();
    expect(e.noiseFilter).toEqual({ status: "off", reason: null });
    e.stop();
  });

  it("a browser that cannot run the worklet says unavailable — the call keeps the raw track", async () => {
    const raw = { getAudioTracks: () => [fakeTrack], getTracks: () => [fakeTrack] } as unknown as MediaStream;
    const { e, replaceTrack, statuses, reasons } = await withFilter({
      status: "unavailable",
      stream: raw,
      reason: "worklet_unsupported",
      stop: () => {},
    });

    expect(e.noiseFilter).toEqual({ status: "unavailable", reason: "worklet_unsupported" });
    // Nothing was swapped: the unfiltered mic is what the peer is receiving.
    expect(replaceTrack).not.toHaveBeenCalled();
    expect(statuses).toEqual(["unavailable"]);
    expect(reasons).toEqual(["worklet_unsupported"]);
    e.stop();
  });

  it("a filter that sends silence over speech falls back to the raw track (E5)", async () => {
    const filtered = { enabled: true, stop: vi.fn() };
    const filteredStream = {
      getAudioTracks: () => [filtered],
      getTracks: () => [filtered],
    } as unknown as MediaStream;
    const stopFilter = vi.fn();
    const { e, replaceTrack, statuses, reasons } = await withFilter({
      status: "on", stream: filteredStream, reason: null, stop: stopFilter,
    });
    expect(W.onSilent).toBeTypeOf("function");
    W.onSilent!();
    await settle();
    expect(replaceTrack).toHaveBeenLastCalledWith(fakeTrack);
    expect(stopFilter).toHaveBeenCalled();
    expect(e.noiseFilter).toEqual({ status: "unavailable", reason: "silent_output" });
    expect(statuses).toEqual(["on", "unavailable"]);
    expect(reasons.at(-1)).toBe("silent_output");
    e.stop();
  });

  it("the call's teardown closes the filter's audio context with it", async () => {
    const filtered = { enabled: true, stop: vi.fn() };
    const filteredStream = {
      getAudioTracks: () => [filtered],
      getTracks: () => [filtered],
    } as unknown as MediaStream;
    const stopFilter = vi.fn();
    const { e } = await withFilter({ status: "on", stream: filteredStream, reason: null, stop: stopFilter });
    e.stop();
    // The mic indicator on a phone follows the AudioContext: leaving one open
    // after the call is a battery and privacy cost (§4.8).
    expect(stopFilter).toHaveBeenCalledTimes(1);
  });
});

/* ── Where the sound plays: another microphone, another output device ───── */

describe("moving the call to another microphone (the phone's Speaker / Earpiece)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    W.contexts.length = 0;
  });

  /** A microphone as the browser hands it over: one track that names its device. */
  function mic(deviceId: string) {
    const track = { enabled: true, stop: vi.fn(), getSettings: () => ({ deviceId }) };
    const stream = { getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream;
    return { track, stream };
  }

  /** An AudioContext, as far as the engine touches one. */
  function fakeContext() {
    const ctx: { state: string; close: ReturnType<typeof vi.fn> } = { state: "running", close: vi.fn() };
    ctx.close.mockImplementation(async () => {
      ctx.state = "closed";
    });
    return ctx as unknown as AudioContext & { close: ReturnType<typeof vi.fn> };
  }

  /** A call in progress on `first`, whose next getUserMedia yields `next`. */
  async function inCall(opts: { noise?: boolean; open?: (c: MediaStreamConstraints) => Promise<MediaStream> } = {}) {
    const first = mic("default");
    const next = mic("ear");
    const pc = new FakePeerConnection();
    const signals: string[] = [];
    const statuses: string[] = [];
    const muted: boolean[] = [];
    const e = new CallEngine(
      {
        onSignal: (sdp, kind) => signals.push(`${kind}:${sdp}`),
        onNoiseFilter: (status) => statuses.push(status),
        onLocalMuted: (m) => muted.push(m),
      },
      true,
    );
    e.connectionFactory = () => pc as never;
    e.noiseWanted = opts.noise === true;
    const getUserMedia = vi.fn(opts.open ?? (async () => next.stream));
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    await e.start(ICE, first.stream);
    await settle();
    pc.setIceState("connected");
    const sender = pc.senders[0];
    const replaceTrack = vi.spyOn(sender, "replaceTrack");
    return { e, pc, first, next, sender, replaceTrack, getUserMedia, signals, statuses, muted };
  }

  it("opens exactly that device, with the call's own audio constraints, and swaps it in place", async () => {
    const { e, first, next, sender, replaceTrack, getUserMedia, signals } = await inCall();
    const offers = signals.filter((s) => s.startsWith("offer:")).length;

    expect(await e.switchMicrophone("ear")).toBe(true);

    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: { exact: "ear" } },
      video: false,
    });
    expect(replaceTrack).toHaveBeenCalledTimes(1);
    expect(replaceTrack).toHaveBeenCalledWith(next.track);
    expect(sender.track).toBe(next.track);
    // replaceTrack, not a new negotiation: no SDP left this side.
    expect(signals.filter((s) => s.startsWith("offer:"))).toHaveLength(offers);
    // The old microphone is released only now, and the engine's stream is the
    // new one (which is what the recorder is handed).
    expect(first.track.stop).toHaveBeenCalledTimes(1);
    expect(next.track.stop).not.toHaveBeenCalled();
    expect(e.stream).toBe(next.stream);
    expect(e.micDeviceId).toBe("ear");
    expect(e.phase).toBe("in_call");
    e.stop();
    expect(next.track.stop).toHaveBeenCalledTimes(1);
  });

  it("a muted call stays muted on the new microphone, and unmuting works on it", async () => {
    const { e, first, next } = await inCall();
    e.setMuted(true);
    expect(first.track.enabled).toBe(false);

    expect(await e.switchMicrophone("ear")).toBe(true);
    expect(next.track.enabled).toBe(false);
    expect(e.localMuted).toBe(true);

    e.setMuted(false);
    expect(next.track.enabled).toBe(true);
    expect(e.localMuted).toBe(false);
    e.stop();
  });

  it("an unmuted call stays unmuted", async () => {
    const { e, next } = await inCall();
    expect(await e.switchMicrophone("ear")).toBe(true);
    expect(next.track.enabled).toBe(true);
    expect(e.localMuted).toBe(false);
    e.stop();
  });

  it("muting while the device is still opening is not lost", async () => {
    let open!: (s: MediaStream) => void;
    const { e, next } = await inCall({ open: () => new Promise<MediaStream>((r) => { open = r; }) });
    const moving = e.switchMicrophone("ear");
    e.setMuted(true);
    open(next.stream);
    expect(await moving).toBe(true);
    expect(next.track.enabled).toBe(false);
    e.stop();
  });

  it("muting while the sender is taking the track is not lost either", async () => {
    const { e, next, sender } = await inCall();
    let release!: () => void;
    sender.replaceTrack = (async (t: unknown) => {
      await new Promise<void>((r) => { release = r; });
      sender.track = t;
    }) as never;
    const moving = e.switchMicrophone("ear");
    await settle(3);
    e.setMuted(true);
    release();
    expect(await moving).toBe(true);
    expect(next.track.enabled).toBe(false);
    e.stop();
  });

  it("a device that will not open changes nothing: same microphone, same call", async () => {
    const { e, first, sender, replaceTrack } = await inCall({
      open: async () => {
        throw new DOMException("in use", "NotReadableError");
      },
    });
    expect(await e.switchMicrophone("ear")).toBe(false);
    expect(replaceTrack).not.toHaveBeenCalled();
    expect(sender.track).toBe(first.track);
    expect(first.track.stop).not.toHaveBeenCalled();
    expect(e.stream).toBe(first.stream);
    expect(e.micDeviceId).toBe("default");
    expect(e.phase).toBe("in_call");
    // And the call is still fully usable: mute still reaches the live track.
    e.setMuted(true);
    expect(first.track.enabled).toBe(false);
    e.stop();
  });

  it("a sender that refuses the track keeps the old one, and the new device is let go", async () => {
    const { e, first, next, sender } = await inCall();
    sender.replaceTrack = (async () => {
      throw new Error("InvalidModificationError");
    }) as never;
    expect(await e.switchMicrophone("ear")).toBe(false);
    expect(sender.track).toBe(first.track);
    expect(next.track.stop).toHaveBeenCalledTimes(1);
    expect(first.track.stop).not.toHaveBeenCalled();
    expect(e.stream).toBe(first.stream);
    e.stop();
  });

  it("a call that ends while the device is opening lets the new device go", async () => {
    let open!: (s: MediaStream) => void;
    const { e, next, replaceTrack } = await inCall({ open: () => new Promise<MediaStream>((r) => { open = r; }) });
    const moving = e.switchMicrophone("ear");
    e.stop();
    open(next.stream);
    expect(await moving).toBe(false);
    expect(replaceTrack).not.toHaveBeenCalled();
    expect(next.track.stop).toHaveBeenCalledTimes(1);
  });

  it("one swap at a time: a second tap during the first does nothing", async () => {
    let open!: (s: MediaStream) => void;
    const { e, next, getUserMedia } = await inCall({ open: () => new Promise<MediaStream>((r) => { open = r; }) });
    const moving = e.switchMicrophone("ear");
    expect(await e.switchMicrophone("spk")).toBe(false);
    open(next.stream);
    expect(await moving).toBe(true);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    e.stop();
  });

  it("before the call has a connection, or with no device named, it does nothing", async () => {
    const e = new CallEngine({}, true);
    expect(await e.switchMicrophone("ear")).toBe(false);
    const { e: live, getUserMedia } = await inCall();
    expect(await live.switchMicrophone("")).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
    live.stop();
  });

  describe("with the noise filter on", () => {
    /** Each build of the filter: its own output track and its own stop(). */
    function filterBuilds() {
      const builds: Array<{ source: unknown; track: { enabled: boolean; stop: ReturnType<typeof vi.fn> }; stop: ReturnType<typeof vi.fn> }> = [];
      W.apply = async (source: unknown) => {
        const track = { enabled: true, stop: vi.fn() };
        const stop = vi.fn();
        builds.push({ source, track, stop });
        return { status: "on", stream: { getAudioTracks: () => [track], getTracks: () => [track] }, reason: null, stop };
      };
      return builds;
    }

    it("the filter is rebuilt on the new microphone, and the raw new microphone is sent meanwhile", async () => {
      const builds = filterBuilds();
      const { e, first, next, sender, replaceTrack, statuses } = await inCall({ noise: true });
      await settle();
      expect(builds).toHaveLength(1);
      expect(builds[0].source).toBe(first.stream);
      expect(sender.track).toBe(builds[0].track);
      replaceTrack.mockClear();

      const ctx = fakeContext();
      expect(await e.switchMicrophone("ear", { noiseContext: ctx })).toBe(true);
      // First the raw new microphone (never silence, never the dead graph)...
      expect(replaceTrack.mock.calls[0][0]).toBe(next.track);
      expect(builds[0].stop).toHaveBeenCalledTimes(1);
      await settle();
      // ...then the filter again, built on the NEW stream, in the tap's context.
      expect(builds).toHaveLength(2);
      expect(builds[1].source).toBe(next.stream);
      expect(W.contexts.at(-1)).toBe(ctx);
      expect(sender.track).toBe(builds[1].track);
      expect(e.noiseFilter).toEqual({ status: "on", reason: null });
      expect(statuses).toEqual(["on", "on"]);
      expect(ctx.close).not.toHaveBeenCalled();

      // Turning the filter off afterwards goes back to the NEW raw microphone.
      await e.setNoiseSuppression(false);
      expect(sender.track).toBe(next.track);
      expect(builds[1].stop).toHaveBeenCalledTimes(1);
      e.stop();
    });

    it("mute survives the swap through the filter: the new microphone feeds it disabled", async () => {
      filterBuilds();
      const { e, next } = await inCall({ noise: true });
      await settle();
      e.setMuted(true);
      expect(await e.switchMicrophone("ear", { noiseContext: fakeContext() })).toBe(true);
      await settle();
      // The graph's source is the microphone track: disabled, it emits silence.
      expect(next.track.enabled).toBe(false);
      expect(e.localMuted).toBe(true);
      e.stop();
    });

    it("a filter that cannot be rebuilt says unavailable, and the raw microphone carries the call", async () => {
      const builds = filterBuilds();
      const { e, next, sender, statuses } = await inCall({ noise: true });
      await settle();
      W.apply = async (source: unknown) => ({ status: "unavailable", stream: source, reason: "suspended", stop: () => {} });
      expect(await e.switchMicrophone("ear")).toBe(true);
      await settle();
      expect(builds[0].stop).toHaveBeenCalledTimes(1);
      expect(sender.track).toBe(next.track);
      expect(e.noiseFilter).toEqual({ status: "unavailable", reason: "suspended" });
      expect(statuses).toEqual(["on", "unavailable"]);
      e.stop();
    });

    it("turning the filter off in the middle of a swap puts back the NEW microphone, not the one being released", async () => {
      const builds = filterBuilds();
      const { e, first, next, sender } = await inCall({ noise: true });
      await settle();
      expect(sender.track).toBe(builds[0].track);
      // The sender is slow to take the swap's track: the window the tap lands in.
      let release!: () => void;
      let slow = true;
      sender.replaceTrack = (async (t: unknown) => {
        sender.track = t;
        if (slow) {
          slow = false;
          await new Promise<void>((r) => { release = r; });
        }
      }) as never;

      const moving = e.switchMicrophone("ear");
      await settle(3);
      expect(sender.track).toBe(next.track);
      const off = e.setNoiseSuppression(false);
      await settle(3);
      release();
      expect(await moving).toBe(true);
      expect(await off).toBe("off");

      // The old raw track is stopped by now: had the filter's detach put it
      // back on the sender, the rest of the call would have been silence.
      expect(first.track.stop).toHaveBeenCalled();
      expect(sender.track).toBe(next.track);
      expect(builds[0].stop).toHaveBeenCalled();
      expect(builds).toHaveLength(1);
      expect(e.noiseFilter).toEqual({ status: "off", reason: null });
      e.stop();
    });

    it("a filter that finishes loading in the middle of a swap is dropped and rebuilt on the new microphone", async () => {
      const builds = filterBuilds();
      const instant = W.apply;
      let release!: () => void;
      let held = false;
      // The first build (on the old microphone) is slow: a wasm still loading.
      W.apply = async (source: unknown) => {
        const built = await instant(source);
        if (!held) {
          held = true;
          await new Promise<void>((r) => { release = r; });
        }
        return built;
      };
      let open!: (s: MediaStream) => void;
      const { e, first, next, sender, statuses } = await inCall({
        noise: true,
        open: () => new Promise<MediaStream>((r) => { open = r; }),
      });
      await settle();
      expect(sender.track).toBe(first.track);

      const moving = e.switchMicrophone("ear");
      release();
      await settle();
      // Built, but it may not touch the sender while the swap is in flight.
      expect(sender.track).toBe(first.track);
      open(next.stream);
      expect(await moving).toBe(true);
      await settle();

      expect(builds.map((b) => b.source)).toEqual([first.stream, next.stream]);
      expect(builds[0].stop).toHaveBeenCalledTimes(1);
      expect(sender.track).toBe(builds[1].track);
      expect(e.noiseFilter).toEqual({ status: "on", reason: null });
      expect(statuses).toEqual(["on"]);
      e.stop();
    });

    it("a failed swap leaves the running filter alone, and closes the spare context", async () => {
      const builds = filterBuilds();
      const { e, sender } = await inCall({
        noise: true,
        open: async () => {
          throw new DOMException("in use", "NotReadableError");
        },
      });
      await settle();
      const ctx = fakeContext();
      expect(await e.switchMicrophone("ear", { noiseContext: ctx })).toBe(false);
      expect(builds[0].stop).not.toHaveBeenCalled();
      expect(sender.track).toBe(builds[0].track);
      expect(e.noiseFilter).toEqual({ status: "on", reason: null });
      expect(ctx.close).toHaveBeenCalledTimes(1);
      e.stop();
    });
  });

  it("with the filter off, a context handed over is closed rather than leaked", async () => {
    const { e } = await inCall();
    const ctx = fakeContext();
    expect(await e.switchMicrophone("ear", { noiseContext: ctx })).toBe(true);
    expect(ctx.close).toHaveBeenCalledTimes(1);
    expect(W.contexts).toHaveLength(0);
    e.stop();
  });

  it("a filter that was already unavailable is not retried on every swap", async () => {
    W.apply = async (source: unknown) => ({ status: "unavailable", stream: source, reason: "worklet_unsupported", stop: () => {} });
    const { e, statuses } = await inCall({ noise: true });
    await settle();
    expect(statuses).toEqual(["unavailable"]);
    expect(await e.switchMicrophone("ear")).toBe(true);
    await settle();
    expect(statuses).toEqual(["unavailable"]);
    e.stop();
  });
});

describe("sending the voice to another output device (the desktop chooser)", () => {
  function engineWith(setSinkId?: (id: string) => Promise<void>) {
    const e = new CallEngine({}, true);
    e.audioElement = { pause: vi.fn(), srcObject: null, ...(setSinkId ? { setSinkId } : {}) } as unknown as HTMLAudioElement;
    return e;
  }

  it("applies the device to the call's audio element", async () => {
    const setSinkId = vi.fn(async () => {});
    const e = engineWith(setSinkId);
    expect(e.outputDeviceId).toBe("");
    expect(await e.setOutputDevice("out2")).toBe(true);
    expect(setSinkId).toHaveBeenCalledWith("out2");
    expect(e.outputDeviceId).toBe("out2");
    // Back to the system default is the empty id.
    expect(await e.setOutputDevice("")).toBe(true);
    expect(e.outputDeviceId).toBe("");
  });

  it("a refused device keeps the output it had", async () => {
    let refuse = false;
    const e = engineWith(async () => {
      if (refuse) throw new DOMException("gone", "NotFoundError");
    });
    await e.setOutputDevice("out1");
    refuse = true;
    expect(await e.setOutputDevice("out2")).toBe(false);
    expect(e.outputDeviceId).toBe("out1");
  });

  it("a browser without setSinkId, or a call with no element yet, is a quiet no", async () => {
    expect(await engineWith().setOutputDevice("out2")).toBe(false);
    expect(await new CallEngine({}, true).setOutputDevice("out2")).toBe(false);
  });
});

describe("rtcConfiguration (audit C13)", () => {
  it("passes the tenant's relay-only policy to the peer connection", () => {
    expect(rtcConfiguration({ ...ICE, iceTransportPolicy: "relay" }).iceTransportPolicy).toBe("relay");
  });
  it("defaults to every candidate when the server says nothing", () => {
    expect(rtcConfiguration(ICE)).toEqual({ iceServers: ICE.iceServers, iceTransportPolicy: "all" });
  });
});
