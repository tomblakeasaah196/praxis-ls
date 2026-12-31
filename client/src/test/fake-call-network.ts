/**
 * Two call engines on two networks, for the rules of coming back (owner,
 * 29/12/2026, point 14).
 *
 * What the real thing does and a simpler fake forgives:
 *   - a side that changes network loses its OLD ADDRESS: a path agreed before
 *     the change carries nothing, however "connected" it still says it is;
 *   - a path exists only when both sides hold the SAME agreed pair of ICE
 *     credentials, each gathered at that side's present address;
 *   - gathering takes time (`gather`), and starts over with every new offer;
 *   - the live connection drops with the network and is back a moment after it,
 *     and what was sent to somebody who was away is gone.
 *
 * Drive it with fake timers: sound and signals move as the clock does.
 */
import { CallEngine, type EngineEvents } from "@/features/comms/call/call-engine";
import { FakePeerConnection } from "./fake-peer-connection";

export type SideName = "caller" | "callee";
export type Signal =
  | { what: "offer" | "answer"; sdp: string; round?: number }
  | { what: "candidate"; candidate: unknown }
  | { what: "ready" }
  | { what: "rejoin" };

/** The credentials a description carries, as the browser would read them. */
const ufragOf = (sdp?: string) => /a=ice-ufrag:(\S+)/.exec(sdp ?? "")?.[1] ?? null;

class NetworkedPeerConnection extends FakePeerConnection {
  /** The pair both descriptions last settled on, and where ours was gathered. */
  agreed: { local: string; remote: string; at: number; from: number } | null = null;
  received = 0;
  private gatheredAt = 0;
  private gatheredBy = 0;

  constructor(private readonly side: Side) {
    super();
  }
  override async setLocalDescription(desc?: { type: "offer" | "answer" | "rollback"; sdp?: string }) {
    const before = ufragOf(this.localDescription?.sdp);
    await super.setLocalDescription(desc);
    if (ufragOf(this.localDescription?.sdp) !== before) {
      this.gatheredAt = this.side.address;
      this.gatheredBy = Date.now() + this.side.net.gather;
    }
    this.settle();
  }
  override async setRemoteDescription(desc: { type: "offer" | "answer"; sdp: string }) {
    await super.setRemoteDescription(desc);
    this.settle();
  }
  private settle() {
    if (this.signalingState !== "stable") return;
    const local = ufragOf(this.localDescription?.sdp);
    const remote = ufragOf(this.remoteDescription?.sdp);
    if (local && remote) this.agreed = { local, remote, at: this.gatheredAt, from: this.gatheredBy };
  }
  override getStats = async () =>
    new Map<string, unknown>([["in", { type: "inbound-rtp", kind: "audio", packetsReceived: this.received, packetsLost: 0 }]]);
}

export class Side {
  up = true;
  live = true;
  /** Changes with every change of network. */
  address = 1;
  pcs: NetworkedPeerConnection[] = [];
  engine: CallEngine;
  log: string[] = [];
  heard: Signal[] = [];
  recovering: Array<{ at: number; on: boolean }> = [];
  failed: string[] = [];
  connected = 0;

  constructor(readonly name: SideName, readonly net: FakeCallNetwork, resumed = false) {
    this.engine = this.build(resumed);
  }
  get pc(): NetworkedPeerConnection {
    return this.pcs[this.pcs.length - 1];
  }
  /** A page that was closed: its engine and its connection are gone. */
  build(resumed: boolean): CallEngine {
    const events: EngineEvents = {
      onSignal: (sdp, kind, round) => this.net.send(this.name, { what: kind, sdp, ...(round === undefined ? {} : { round }) }),
      onIce: (candidate) => this.net.send(this.name, { what: "candidate", candidate }),
      onAskOffer: () => this.net.send(this.name, { what: "ready" }),
      onRejoin: () => this.net.send(this.name, { what: "rejoin" }),
      onRecovering: (on) => this.recovering.push({ at: Date.now(), on }),
      onConnected: () => { this.connected += 1; },
      onFailed: (why) => this.failed.push(why),
    };
    const e = new CallEngine(events, this.name === "caller", resumed ? { sinceMs: 60_000 } : undefined);
    e.connectionFactory = () => {
      const pc = new NetworkedPeerConnection(this);
      this.pcs.push(pc);
      return pc as never;
    };
    return e;
  }
}

const TRACK = () => ({ enabled: true, stop: () => {} });
export function fakeMicStream(): MediaStream {
  const t = TRACK();
  return { getAudioTracks: () => [t], getTracks: () => [t] } as unknown as MediaStream;
}
const ICE = { iceServers: [{ urls: ["stun:stun.example.com:3478"] }], turnConfigured: false };

export class FakeCallNetwork {
  caller: Side;
  callee: Side;
  /** One way, in ms. */
  delay = 40;
  /** How long a side takes to collect its addresses, in ms. */
  gather = 0;
  /** How long after the network the live connection is back. */
  liveAfter = 300;
  /** Everything put on the wire, delivered or not. */
  sent: Array<{ from: SideName; signal: Signal; at: number; lost: boolean }> = [];
  private clock: ReturnType<typeof setInterval>;

  constructor() {
    this.caller = new Side("caller", this);
    this.callee = new Side("callee", this);
    this.clock = setInterval(() => this.sound(), 20);
  }
  other(name: SideName): Side {
    return name === "caller" ? this.callee : this.caller;
  }
  send(from: SideName, signal: Signal) {
    const me = this[from];
    const them = this.other(from);
    const lost = !me.live;
    this.sent.push({ from, signal, at: Date.now(), lost });
    if (lost) return;
    setTimeout(() => {
      if (them.live) this.deliver(them, signal);
    }, this.delay);
  }
  deliver(to: Side, signal: Signal) {
    to.heard.push(signal);
    if (signal.what === "candidate") void to.engine.addRemoteIceCandidate(signal.candidate);
    else if (signal.what === "ready") to.engine.peerReady();
    else if (signal.what === "rejoin") to.engine.peerRejoined();
    else void to.engine.applyRemoteDescription({ type: signal.what, sdp: signal.sdp, round: signal.round });
  }
  /** Is there a path between them, as things are now? */
  path(): boolean {
    const a = this.caller.pc?.agreed;
    const b = this.callee.pc?.agreed;
    if (!a || !b || this.caller.pc.closed || this.callee.pc.closed) return false;
    return this.caller.up && this.callee.up && a.local === b.remote && a.remote === b.local
      && a.at === this.caller.address && b.at === this.callee.address
      && Date.now() >= Math.max(a.from, b.from);
  }
  private sound() {
    if (!this.path()) return this.notice();
    this.silentSince = null;
    for (const s of [this.caller, this.callee]) {
      if (s.pc.iceConnectionState !== "connected") s.pc.setIceState("connected");
      s.pc.received += 1;
    }
  }
  /** What the browser itself says of a path that is gone, and when: five seconds
   *  to "disconnected", twenty-five to "failed", as Chrome does. */
  private notice() {
    this.silentSince ??= Date.now();
    const quiet = Date.now() - this.silentSince;
    for (const s of [this.caller, this.callee]) {
      const pc = s.pc;
      if (!pc?.agreed || pc.closed) continue;
      if (quiet >= 25_000 && pc.iceConnectionState === "disconnected") pc.setIceState("failed");
      else if (quiet >= 5_000 && pc.iceConnectionState === "connected") pc.setIceState("disconnected");
    }
  }
  private silentSince: number | null = null;
  /** The network of one side goes: its address with it. */
  lose(name: SideName) {
    const s = this[name];
    s.up = false;
    s.live = false;
    s.address += 1;
  }
  /** It is back, on another address; the live connection a moment later. */
  async restore(name: SideName) {
    const s = this[name];
    s.up = true;
    await new Promise((r) => setTimeout(r, this.liveAfter));
    s.live = true;
    s.engine.liveConnectionBack();
  }
  /** Dialled, answered, and talking. */
  async connect() {
    await this.caller.engine.start(ICE, fakeMicStream());
    await this.callee.engine.start(ICE, fakeMicStream());
  }
  /** A page that was closed is back on the call with a new engine. */
  async reopen(name: SideName) {
    const s = this[name];
    s.pc.close();
    s.engine = s.build(true);
    await s.engine.start(ICE, fakeMicStream());
  }
  offers(from: SideName = "caller") {
    return this.sent.filter((m) => m.from === from && m.signal.what === "offer");
  }
  stop() {
    clearInterval(this.clock);
    this.caller.engine.stop();
    this.callee.engine.stop();
  }
}
