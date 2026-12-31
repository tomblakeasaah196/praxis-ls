/**
 * Coming back after a lost network (owner, 29/12/2026, point 14).
 *
 * Two real engines on a network that behaves like one (test/fake-call-network):
 * an address that is gone is gone, a path needs both sides to agree on it anew,
 * and what is said to somebody who is away is lost. Today a callee who lost the
 * network for eight seconds and came back on another one lost the call; two
 * simpler repairs failed a realistic test, so every rule has its own test here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANSWER_WAIT_MS, CallEngine, GIVE_UP_MS, NO_SOUND_MS, REPAIR_EVERY_MS, REPAIR_GAP_MS, SOUND_CHECK_MS } from "./call-engine";
import { SoundWatch } from "./call-sound";
import { FakePeerConnection } from "@/test/fake-peer-connection";
import { FakeCallNetwork, fakeMicStream, type SideName } from "@/test/fake-call-network";

const ICE = { iceServers: [{ urls: ["stun:stun.example.com:3478"] }], turnConfigured: false };
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

let net: FakeCallNetwork;
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  net?.stop();
  vi.useRealTimers();
});

async function talking(): Promise<FakeCallNetwork> {
  net = new FakeCallNetwork();
  await net.connect();
  await run(2_000);
  expect(net.path()).toBe(true);
  expect([net.caller.connected, net.callee.connected]).toEqual([1, 1]);
  return net;
}

describe("the network goes and comes back on another address", () => {
  const WHO: Array<[string, SideName[]]> = [
    ["the caller", ["caller"]],
    ["the person who was called", ["callee"]],
    ["both", ["caller", "callee"]],
  ];
  const CASES = WHO.flatMap(([who, sides]) => [2, 8, 22].map((s) => [who, s, sides] as const));

  it.each(CASES)("%s, for %i seconds: sound within 2 s of the network returning", async (_who, seconds, sides) => {
    await talking();
    for (const s of sides) net.lose(s);
    await run(seconds * 1000);
    expect(net.path()).toBe(false);
    for (const s of sides) void net.restore(s);
    await run(2_000);
    expect(net.path()).toBe(true);
    await run(SOUND_CHECK_MS * 2);
    for (const s of [net.caller, net.callee]) {
      expect(s.failed).toEqual([]);
      // Whoever was told "Reconnecting" was told it is over.
      expect(s.recovering.at(-1)?.on ?? false).toBe(false);
    }
    // And it is quiet again: nobody goes on repairing a healthy call.
    const said = net.sent.length;
    await run(20_000);
    expect(net.sent.length).toBe(said);
  });

  it("both, one coming back ten seconds after the other", async () => {
    await talking();
    net.lose("caller");
    net.lose("callee");
    await run(4_000);
    void net.restore("caller");
    await run(10_000);
    expect(net.path()).toBe(false);
    void net.restore("callee");
    await run(2_000);
    expect(net.path()).toBe(true);
  });

  it.each(WHO)("%s, for good: the call ends after thirty seconds of Reconnecting, and says it was the network", async (_who, sides) => {
    await talking();
    for (const s of sides) net.lose(s);
    await run(NO_SOUND_MS + GIVE_UP_MS - 1_000);
    expect(net.caller.failed).toEqual([]);
    expect(net.callee.failed).toEqual([]);
    await run(2_000);
    expect(net.caller.failed).toEqual(["network"]);
    expect(net.callee.failed).toEqual(["network"]);
  });
});

describe("a. only the caller makes offers", () => {
  it("the callee whose sound is gone asks for one, and never sends one", async () => {
    await talking();
    net.lose("callee");
    await run(6_000);
    void net.restore("callee");
    await run(3_000);
    expect(net.offers("callee")).toEqual([]);
    expect(net.callee.pc.offers).toEqual([]);
    expect(net.sent.some((m) => m.from === "callee" && m.signal.what === "ready")).toBe(true);
    expect(net.path()).toBe(true);
  });

  it("an offer that crosses the callee's request is answered: nobody waits for anybody", async () => {
    await talking();
    net.callee.engine.liveConnectionBack();
    net.caller.engine.liveConnectionBack();
    await run(2_000);
    expect(net.caller.pc.signalingState).toBe("stable");
    expect(net.callee.pc.signalingState).toBe("stable");
    expect(net.path()).toBe(true);
  });

  it("an old tab still offers for itself, without a round: the caller answers it", async () => {
    const pc = new FakePeerConnection();
    const onSignal = vi.fn();
    const e = new CallEngine({ onSignal }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    await run(10);
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-old-tab" });
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-old-tab" });
    expect(pc.signalingState).toBe("stable");
    expect(onSignal).toHaveBeenLastCalledWith(pc.localDescription!.sdp, "answer", undefined);
    e.stop();
  });
});

describe("b. every offer has a round, and its answer repeats it", () => {
  async function callee() {
    const pc = new FakePeerConnection();
    const answers: Array<[string, number | undefined]> = [];
    const e = new CallEngine({ onSignal: (sdp, kind, round) => { if (kind === "answer") answers.push([sdp, round]); } }, false);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    return { e, pc, answers };
  }
  async function caller() {
    const pc = new FakePeerConnection();
    const offers: Array<{ sdp: string; round?: number }> = [];
    const e = new CallEngine({ onSignal: (sdp, kind, round) => { if (kind === "offer") offers.push({ sdp, round }); } }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    await run(10);
    return { e, pc, offers };
  }

  it("the rounds go up by one, and the answer carries the round it answers", async () => {
    await talking();
    net.lose("callee");
    await run(5_000);
    void net.restore("callee");
    await run(3_000);
    const rounds = net.offers().map((m) => (m.signal as { round?: number }).round);
    expect(rounds).toEqual(rounds.map((_, i) => i + 1));
    expect(rounds.length).toBeGreaterThan(1);
    const answered = net.sent.filter((m) => m.signal.what === "answer").map((m) => (m.signal as { round?: number }).round);
    expect(answered.at(-1)).toBe(rounds.at(-1));
  });

  it("a stale offer: one older than the newest seen is skipped, unanswered", async () => {
    const { e, pc, answers } = await callee();
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-5", round: 5 });
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-4", round: 4 });
    expect(pc.remoteDescription!.sdp).toBe("offer-5");
    expect(answers.map(([, round]) => round)).toEqual([5]);
    e.stop();
  });

  it("a stale answer: one to an older round is skipped, and the right one still counts", async () => {
    const { e, pc, offers } = await caller();
    e.liveConnectionBack();
    await run(10);
    expect(offers.map((o) => o.round)).toEqual([1, 2]);
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-to-1", round: 1 });
    expect(pc.signalingState).toBe("have-local-offer");
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-to-2", round: 2 });
    expect(pc.signalingState).toBe("stable");
    expect(pc.remoteDescription!.sdp).toBe("answer-to-2");
    // Twice is once.
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-to-2", round: 2 });
    expect(pc.signalingState).toBe("stable");
    e.stop();
  });

  it("no round is an old tab: accepted, and answered without one", async () => {
    const c = await callee();
    await c.e.applyRemoteDescription({ type: "offer", sdp: "offer-old", round: undefined });
    expect(c.pc.remoteDescription!.sdp).toBe("offer-old");
    expect(c.answers.map(([, round]) => round)).toEqual([undefined]);
    c.e.stop();
    const d = await caller();
    await d.e.applyRemoteDescription({ type: "answer", sdp: "answer-old" });
    expect(d.pc.signalingState).toBe("stable");
    d.e.stop();
  });

  it("the same offer again (its answer was lost) is answered again, not renegotiated", async () => {
    const { e, pc, answers } = await callee();
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-1", round: 1 });
    await e.applyRemoteDescription({ type: "offer", sdp: "offer-1", round: 1 });
    expect(answers).toHaveLength(2);
    expect(answers[0]).toEqual(answers[1]);
    expect(pc.signalingState).toBe("stable");
    e.stop();
  });
});

describe("c. descriptions one at a time, in the order they arrive", () => {
  it("a burst after a return: only the newest offer is applied, with its own candidates", async () => {
    const pc = new FakePeerConnection();
    const applied: string[] = [];
    let busy = 0;
    const real = pc.setRemoteDescription.bind(pc);
    pc.setRemoteDescription = async (d) => {
      busy += 1;
      expect(busy).toBe(1);
      applied.push(d.sdp);
      await new Promise((r) => setTimeout(r, 30));
      await real(d);
      busy -= 1;
    };
    const answers: Array<number | undefined> = [];
    const e = new CallEngine({ onSignal: (_s, kind, round) => { if (kind === "answer") answers.push(round); } }, false);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    void e.applyRemoteDescription({ type: "offer", sdp: "offer-1", round: 1 });
    await run(5); // the first is being applied when the rest come in
    for (const round of [2, 3, 4]) {
      void e.applyRemoteDescription({ type: "offer", sdp: `offer-${round}`, round });
      void e.addRemoteIceCandidate({ candidate: `c${round}` });
    }
    await run(500);
    expect(applied).toEqual(["offer-1", "offer-4"]);
    expect(answers).toEqual([1, 4]);
    // The newest offer's candidate came after the newest offer.
    expect(pc.candidates.at(-1)).toEqual({ candidate: "c4" });
    e.stop();
  });

  it("a candidate waits for the offer in front of it, even while that one is being applied", async () => {
    const pc = new FakePeerConnection();
    const order: string[] = [];
    const setRemote = pc.setRemoteDescription.bind(pc);
    pc.setRemoteDescription = async (d) => {
      await new Promise((r) => setTimeout(r, 50));
      await setRemote(d);
      order.push(d.sdp);
    };
    const add = pc.addIceCandidate.bind(pc);
    pc.addIceCandidate = async (c) => {
      order.push(String((c as { candidate?: string })?.candidate));
      await add(c);
    };
    const e = new CallEngine({ onSignal: () => {} }, false);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    await Promise.all([
      run(200),
      e.applyRemoteDescription({ type: "offer", sdp: "offer-1", round: 1 }),
      e.addRemoteIceCandidate({ candidate: "a" }),
      e.applyRemoteDescription({ type: "offer", sdp: "offer-2", round: 2 }),
      e.addRemoteIceCandidate({ candidate: "b" }),
    ]);
    // The first offer was out of date before its turn came, and "a" with it.
    expect(order).not.toContain("offer-1");
    expect(order.indexOf("offer-2")).toBeLessThan(order.indexOf("b"));
    expect(order.at(-1)).toBe("b");
    e.stop();
  });

  it("what arrives before the engine has started waits for it", async () => {
    const pc = new FakePeerConnection();
    const onSignal = vi.fn();
    const e = new CallEngine({ onSignal }, false);
    e.connectionFactory = () => pc as never;
    void e.applyRemoteDescription({ type: "offer", sdp: "offer-early", round: 1 });
    void e.addRemoteIceCandidate({ candidate: "early" });
    await e.start(ICE, fakeMicStream());
    await run(10);
    expect(pc.remoteDescription!.sdp).toBe("offer-early");
    expect(pc.candidates).toEqual([{ candidate: "early" }]);
    expect(onSignal).toHaveBeenCalledWith(expect.any(String), "answer", 1);
    e.stop();
  });
});

describe("e. judged by sound, not by what the connection says", () => {
  it("sound gone while the connection still says connected: Reconnecting after three seconds, not before", async () => {
    await talking();
    const p = net.callee;
    net.lose("caller");
    // The callee's browser has noticed nothing.
    expect(p.pc.iceConnectionState).toBe("connected");
    await run(NO_SOUND_MS - SOUND_CHECK_MS);
    expect(p.recovering).toEqual([]);
    await run(SOUND_CHECK_MS * 2);
    expect(p.recovering.map((r) => r.on)).toEqual([true]);
  });

  it("\"connected\" alone is not recovery, and \"failed\" is not the end", async () => {
    const pc = new FakePeerConnection();
    const said: boolean[] = [];
    const onFailed = vi.fn();
    const e = new CallEngine({ onSignal: () => {}, onRecovering: (on) => said.push(on), onFailed }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    await run(10);
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-1", round: 1 });
    pc.setIceState("connected");
    await run(1_000);
    pc.setSound(false);
    await run(4_000);
    expect(said).toEqual([true]);
    pc.setIceState("failed");
    await run(1_000);
    expect(onFailed).not.toHaveBeenCalled();
    pc.setIceState("connected");
    await run(2_000);
    expect(said).toEqual([true]);
    pc.setSound(true);
    await run(1_000);
    expect(said).toEqual([true, false]);
    e.stop();
  });

  it("before the first sound, a failed connection is tried again until the thirty seconds are over", async () => {
    const pc = new FakePeerConnection();
    const onFailed = vi.fn();
    const e = new CallEngine({ onSignal: () => {}, onFailed }, true);
    e.connectionFactory = () => pc as never;
    await e.start(ICE, fakeMicStream());
    await run(10);
    await e.applyRemoteDescription({ type: "answer", sdp: "answer-1", round: 1 });
    pc.setIceState("failed");
    await run(1_000);
    expect(onFailed).not.toHaveBeenCalled();
    expect(pc.offers).toHaveLength(2);
    expect(pc.offers[1]).toContain("ice-restart");
    await run(30_000);
    expect(onFailed).toHaveBeenCalledTimes(1);
    expect(onFailed).toHaveBeenCalledWith("ice_timeout");
    e.stop();
  });

  it("a page that slept reads again before it judges: time asleep is not time without sound", () => {
    const w = new SoundWatch(0);
    expect(w.read(50, 500)).toBe("sound");
    // Ten minutes asleep, and the sound is there when it wakes.
    expect(w.read(90, 600_500)).toBe("sound");
    // Ten minutes asleep, and nothing new: it looks again first.
    expect(w.read(90, 1_200_500)).toBe("quiet");
    expect(w.read(90, 1_201_000)).toBe("quiet");
    expect(w.read(110, 1_201_500)).toBe("sound");
    // Awake and silent for three seconds is lost; thirty more is over.
    let at = 1_201_500;
    const verdicts: string[] = [];
    while (at < 1_201_500 + NO_SOUND_MS + GIVE_UP_MS) verdicts.push(w.read(110, (at += SOUND_CHECK_MS)));
    expect(verdicts.indexOf("lost")).toBe(NO_SOUND_MS / SOUND_CHECK_MS - 1);
    expect(verdicts.indexOf("over")).toBe((NO_SOUND_MS + GIVE_UP_MS) / SOUND_CHECK_MS - 1);
  });

  it("asleep in the middle of Reconnecting: what is left of the thirty seconds is still there", () => {
    const w = new SoundWatch(0);
    w.read(50, 500);
    let at = 500;
    while (at < 10_000) w.read(50, (at += SOUND_CHECK_MS));
    expect(w.read(50, (at += 300_000))).toBe("lost");
    expect(w.read(50, (at += 500))).toBe("lost");
    expect(w.read(60, (at += 500))).toBe("sound");
  });

  it("no counters at all is no sound", () => {
    const w = new SoundWatch(0);
    let v = "";
    for (let at = 500; at <= NO_SOUND_MS; at += 500) v = w.read(null, at);
    expect(v).toBe("lost");
  });
});

describe("f. while reconnecting", () => {
  it("the caller repairs at once and then every five seconds: a new round, new credentials", async () => {
    await talking();
    net.lose("callee");
    await run(NO_SOUND_MS + 1_000);
    const from = net.caller.recovering[0].at;
    const mine = () => net.offers().filter((m) => m.at >= from);
    expect(mine()).toHaveLength(1);
    await run(REPAIR_EVERY_MS * 2);
    expect(mine()).toHaveLength(3);
    const gaps = mine().slice(1).map((m, i) => m.at - mine()[i].at);
    expect(gaps).toEqual([REPAIR_EVERY_MS, REPAIR_EVERY_MS]);
    for (const m of mine()) expect((m.signal as { sdp: string }).sdp).toContain("ice-restart");
    // The unanswered offer before each was rolled back: never two at once.
    expect(net.caller.pc.signalingState).toBe("have-local-offer");
  });

  it("an attempt less than 800 ms after the last one is delayed, not dropped", async () => {
    await talking();
    const before = net.offers().length;
    const at = Date.now();
    net.caller.engine.liveConnectionBack();
    await run(100);
    net.caller.engine.liveConnectionBack();
    net.caller.engine.liveConnectionBack();
    await run(50);
    expect(net.offers().length).toBe(before + 1);
    await run(REPAIR_GAP_MS);
    expect(net.offers().length).toBe(before + 2);
    expect(net.offers().at(-1)!.at - at).toBe(REPAIR_GAP_MS);
  });
});

/**
 * A real call, 30/12/2026: the live connection was back after two seconds, the
 * sound after fifteen to twenty. Both sides kept starting over, 800 ms apart, and
 * on a slow line nothing was ever collected to the end.
 */
describe("f2. an attempt is left its time", () => {
  /** Half a second to the other side and back, and four to collect addresses. */
  async function talkingSlowly() {
    await talking();
    net.delay = 250;
    net.gather = 4_000;
    net.liveAfter = 1_500;
  }
  const offersSince = (at: number) => net.offers().filter((m) => m.at >= at).map((m) => m.at - at);

  it.each(["caller", "callee"] as const)("a slow line, the %s gone for four seconds: the way is found with the first attempts", async (who) => {
    await talkingSlowly();
    net.lose(who);
    await run(4_000);
    const back = Date.now();
    void net.restore(who);
    await run(8_000);
    expect(net.path()).toBe(true);
    await run(10_000);
    expect(offersSince(back).length).toBeLessThanOrEqual(2);
    for (const s of [net.caller, net.callee]) {
      expect(s.failed).toEqual([]);
      expect(s.recovering.at(-1)).toMatchObject({ on: false });
    }
  });

  it("answered, and it leads nowhere: the next one five seconds after the answer, not sooner and not later", async () => {
    await talkingSlowly();
    net.gather = 60_000;
    const at = Date.now();
    // The way is gone and both can still talk to Praxis: both notice, and both try.
    net.caller.address += 1;
    await run(18_000);
    // Out and back is half a second.
    const [first, second, third] = offersSince(at);
    expect(first).toBeLessThanOrEqual(NO_SOUND_MS + SOUND_CHECK_MS);
    for (const gap of [second - first, third - second]) {
      expect(gap).toBeGreaterThanOrEqual(REPAIR_EVERY_MS + 500);
      expect(gap).toBeLessThanOrEqual(REPAIR_EVERY_MS + 500 + 2 * SOUND_CHECK_MS);
    }
    expect(offersSince(at)).toHaveLength(3);
  });

  it("asked for while the offer was on its way: they have it, and no other is made", async () => {
    await talkingSlowly();
    net.gather = 0;
    // So that the caller knows how long an answer takes here.
    net.caller.engine.liveConnectionBack();
    await run(3_000);
    net.delay = 450;
    net.caller.engine.liveConnectionBack();
    await run(3_000);
    const at = Date.now();
    net.caller.engine.liveConnectionBack();
    await run(100);
    net.callee.engine.liveConnectionBack();
    await run(4_000);
    expect(offersSince(at)).toEqual([0]);
    expect(net.path()).toBe(true);
  });

  it("asked for because the offer never arrived: another one, as soon as an answer would have been here", async () => {
    await talkingSlowly();
    net.gather = 0;
    net.caller.engine.liveConnectionBack();
    await run(3_000);
    net.callee.live = false;
    const at = Date.now();
    net.caller.engine.liveConnectionBack();
    await run(300);
    net.callee.live = true;
    net.callee.engine.liveConnectionBack();
    await run(3_000);
    expect(offersSince(at)).toEqual([0, REPAIR_GAP_MS]);
    expect(net.path()).toBe(true);
  });

  it("an answer the outage held up does not count as a slow line: the next offer is not kept waiting for it", async () => {
    await talkingSlowly();
    net.gather = 0;
    // One answer that took almost three seconds, as when the line falters under it.
    net.delay = 1_400;
    net.caller.engine.liveConnectionBack();
    await run(6_000);
    net.delay = 100;
    net.callee.live = false;
    const at = Date.now();
    net.caller.engine.liveConnectionBack();
    await run(200);
    net.callee.live = true;
    net.callee.engine.liveConnectionBack();
    await run(6_000);
    expect(offersSince(at)[1]).toBeLessThanOrEqual(ANSWER_WAIT_MS);
    expect(net.path()).toBe(true);
  });

  it("something new does not wait for the answer to something old", async () => {
    await talkingSlowly();
    net.delay = 1_000;
    net.gather = 0;
    net.caller.engine.liveConnectionBack();
    await run(6_000);
    const at = Date.now();
    net.callee.engine.liveConnectionBack();
    await run(950);
    net.caller.engine.liveConnectionBack();
    // Their question arrives, and would wait for the answer; then my line is back.
    await run(150);
    net.caller.engine.liveConnectionBack();
    await run(4_000);
    expect(offersSince(at).slice(0, 2)).toEqual([950, 950 + REPAIR_GAP_MS]);
  });
});

describe("g. the live connection comes back during a call", () => {
  it("the caller repairs at once, the callee asks for one, and a healthy call takes no harm", async () => {
    await talking();
    const offers = net.offers().length;
    net.caller.engine.liveConnectionBack();
    await run(10);
    expect(net.offers().length).toBe(offers + 1);
    await run(3_000);
    net.callee.engine.liveConnectionBack();
    await run(3_000);
    expect(net.offers().length).toBe(offers + 2);
    expect(net.path()).toBe(true);
    for (const s of [net.caller, net.callee]) {
      expect(s.failed).toEqual([]);
      expect(s.recovering).toEqual([]);
      expect(s.connected).toBe(1);
    }
  });

  it("before the answer: the ring goes on, and the next offer is the one that counts", async () => {
    net = new FakeCallNetwork();
    await net.caller.engine.start(ICE, fakeMicStream());
    await run(1_000);
    net.lose("caller");
    await run(1_000);
    void net.restore("caller");
    await run(1_000);
    expect(net.offers().map((m) => (m.signal as { round?: number }).round)).toEqual([1, 2]);
    await net.callee.engine.start(ICE, fakeMicStream());
    net.callee.engine.askForOffer();
    await run(1_000);
    expect(net.path()).toBe(true);
  });
});

describe("one side is back with a new engine (point 15)", () => {
  it.each<[string, SideName]>([["the caller", "caller"], ["the person who was called", "callee"]])(
    "%s refreshed: the other side builds a new connection by itself, on the same microphone, and there is sound",
    async (_who, name) => {
      await talking();
      const other = net.other(name);
      const mic = other.engine.stream;
      const before = other.pcs.length;
      await run(500);
      net[name].pc.close();
      net[name].live = false;
      await run(1_500);
      net[name].live = true;
      await net.reopen(name);
      await run(1_000);
      expect(net.path()).toBe(true);
      expect(other.pcs.length).toBe(before + 1);
      expect(other.pcs[0].closed).toBe(true);
      expect(other.engine.stream).toBe(mic);
      expect(other.pc.senders[0].track).toBe(mic!.getAudioTracks()[0]);
      // The call goes on: it did not start a second time for the other side,
      // and once for the page that is back.
      expect(other.connected).toBe(1);
      expect(net[name].connected).toBe(2);
      expect(other.failed).toEqual([]);
    },
  );

  it.each<[string, SideName]>([["the caller", "caller"], ["the person who was called", "callee"]])(
    "%s refreshed while the other had no network: they still find each other when it returns",
    async (_who, name) => {
      await talking();
      const other = net.other(name).name;
      net.lose(other);
      await net.reopen(name); // says "I am back" to nobody
      await run(7_000);
      void net.restore(other);
      await run(2_000);
      expect(net.path()).toBe(true);
      await run(10_000);
      expect(net.path()).toBe(true);
    },
  );

  it("both refreshed at once", async () => {
    await talking();
    await net.reopen("caller");
    await net.reopen("callee");
    await run(2_000);
    expect(net.path()).toBe(true);
  });

  it("nobody comes back: the other side gives up after thirty seconds of Reconnecting", async () => {
    await talking();
    net.callee.pc.close();
    net.callee.live = false;
    await run(NO_SOUND_MS + GIVE_UP_MS + 1_000);
    expect(net.caller.failed).toEqual(["network"]);
  });

  it("the one who came back and finds no sound gives up after thirty seconds too", async () => {
    await talking();
    net.lose("callee");
    await net.reopen("caller");
    expect(net.caller.recovering.map((r) => r.on)).toEqual([true]);
    await run(GIVE_UP_MS + 1_000);
    expect(net.caller.failed).toEqual(["network"]);
  });
});
