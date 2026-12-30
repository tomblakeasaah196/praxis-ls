/**
 * A fake RTCPeerConnection with the parts of the spec perfect negotiation
 * depends on (calls audit E1–E3): the signalling state machine, rollback,
 * `negotiationneeded` after addTrack and restartIce, implicit
 * setLocalDescription(), and addIceCandidate refusing a candidate before
 * there is a remote description. Its refusals are the real ones
 * (InvalidStateError), so code that only works when the browser forgives it
 * fails here too. A description says which connection made it (`o=`) and which
 * ICE credentials it carries, as the real ones do, and one made by ANOTHER
 * connection than the one this was set up with is refused.
 *
 * Its packets come while ICE says "connected", as they do on a good network;
 * `sound` says otherwise where a test is about exactly that difference.
 *
 * `linkPeers(a, b)` is the network: what one side signals, the other
 * receives, one macrotask later.
 */
type Desc = { type: "offer" | "answer" | "rollback"; sdp?: string };

let seq = 0;

function invalidState(message: string): Error {
  const err = new Error(message);
  err.name = "InvalidStateError";
  return err;
}

export class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  /** Set to false to model a browser without implicit setLocalDescription(). */
  static implicitSld = true;

  readonly id = ++seq;
  config: RTCConfiguration;
  configHistory: RTCConfiguration[] = [];
  signalingState: RTCSignalingState = "stable";
  iceConnectionState: RTCIceConnectionState = "new";
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  candidates: unknown[] = [];
  senders: Array<{ track: unknown; replaceTrack: (t: unknown) => Promise<void> }> = [];
  closed = false;
  /** Sound arriving or not, whatever ICE says. null = as ICE says. */
  sound: boolean | null = null;
  /** Every offer this side put on the wire, in order. */
  offers: string[] = [];
  onicecandidate: ((e: { candidate: unknown | null }) => void) | null = null;
  ontrack: ((e: { streams: MediaStream[] }) => void) | null = null;
  oniceconnectionstatechange: ((e: Event) => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  private needsNegotiation = false;
  private restartPending = false;
  private negotiationQueued = false;
  private counter = 0;
  private ice = 0;
  private answeredUfrag: string | null = null;
  private packets = 0;
  private countedAt = Date.now();

  constructor(config: RTCConfiguration = {}) {
    this.config = config;
    FakePeerConnection.instances.push(this);
  }

  getConfiguration() {
    return this.config;
  }
  setConfiguration(config: RTCConfiguration) {
    this.configHistory.push(config);
    this.config = config;
  }

  addTrack(track: unknown) {
    const sender = {
      track,
      replaceTrack: async (t: unknown) => {
        sender.track = t;
      },
    };
    this.senders.push(sender);
    // A track added before the remote offer is matched to the offer's m-line
    // when it arrives (JSEP 5.10), so only an unanswered side needs to offer.
    if (!this.remoteDescription) this.markNegotiationNeeded();
    return sender;
  }
  getSenders() {
    return this.senders;
  }
  getReceivers() {
    return [];
  }

  restartIce() {
    this.restartPending = true;
    this.markNegotiationNeeded();
  }

  async createOffer(options: { iceRestart?: boolean } = {}) {
    const restart = options.iceRestart || this.restartPending;
    if (restart || !this.ice) this.ice += 1;
    return { type: "offer" as const, sdp: this.describe("offer", restart ? "-ice-restart" : "") };
  }
  private describe(kind: string, note = "") {
    // @french:keep a session description, read by a machine
    return `${kind}-${this.id}-${++this.counter}${note}\r\no=- ${this.id} ${this.counter} IN IP4 0.0.0.0\r\na=ice-ufrag:${this.id}.${this.ice}\r\n`;
  }
  async createAnswer() {
    if (this.signalingState !== "have-remote-offer") throw invalidState("createAnswer outside have-remote-offer");
    // New credentials on their side need new ones on ours.
    const theirs = /a=ice-ufrag:(\S+)/.exec(this.remoteDescription?.sdp ?? "")?.[1] ?? null;
    if (!this.ice || theirs !== this.answeredUfrag) this.ice += 1;
    this.answeredUfrag = theirs;
    return { type: "answer" as const, sdp: this.describe("answer") };
  }

  async setLocalDescription(desc?: Desc) {
    await Promise.resolve();
    if (this.closed) throw invalidState("closed");
    if (!desc) {
      if (!FakePeerConnection.implicitSld) throw new TypeError("setLocalDescription needs a description");
      desc = this.signalingState === "have-remote-offer" ? await this.createAnswer() : await this.createOffer();
    }
    if (desc.type === "rollback") {
      if (this.signalingState !== "have-local-offer") throw invalidState("nothing to roll back");
      this.signalingState = "stable";
      this.localDescription = null;
      return;
    }
    if (desc.type === "offer") {
      if (this.signalingState !== "stable" && this.signalingState !== "have-local-offer") {
        throw invalidState(`offer in ${this.signalingState}`);
      }
      this.signalingState = "have-local-offer";
      this.localDescription = { type: "offer", sdp: desc.sdp! };
      this.offers.push(desc.sdp!);
      this.needsNegotiation = false;
      this.restartPending = false;
    } else {
      if (this.signalingState !== "have-remote-offer") throw invalidState(`answer in ${this.signalingState}`);
      this.signalingState = "stable";
      this.localDescription = { type: "answer", sdp: desc.sdp! };
      this.afterStable();
    }
    queueMicrotask(() => this.onicecandidate?.({ candidate: { candidate: `host-${this.id}` } }));
  }

  async setRemoteDescription(desc: { type: "offer" | "answer"; sdp: string }) {
    await Promise.resolve();
    if (this.closed) throw invalidState("closed");
    const maker = (sdp?: string) => /^o=\S+ (\S+)/m.exec(sdp ?? "")?.[1];
    const known = maker(this.remoteDescription?.sdp);
    // @french:keep the browser's own error, never shown
    if (known && maker(desc.sdp) && maker(desc.sdp) !== known) throw invalidState("a description from another connection");
    if (desc.type === "offer") {
      if (this.signalingState !== "stable" && this.signalingState !== "have-remote-offer") {
        throw invalidState(`remote offer in ${this.signalingState}`);
      }
      this.signalingState = "have-remote-offer";
      this.remoteDescription = { ...desc };
      this.needsNegotiation = false;
    } else {
      if (this.signalingState !== "have-local-offer") throw invalidState(`remote answer in ${this.signalingState}`);
      this.signalingState = "stable";
      this.remoteDescription = { ...desc };
      this.afterStable();
    }
  }

  async addIceCandidate(candidate?: unknown) {
    await Promise.resolve();
    if (!this.remoteDescription) throw invalidState("no remote description");
    this.candidates.push(candidate === undefined ? null : candidate);
  }

  getStats = async (): Promise<Map<string, unknown>> => {
    this.count();
    return new Map([["in", { type: "inbound-rtp", kind: "audio", packetsReceived: this.packets, packetsLost: 0 }]]);
  };
  /** Fifty packets a second for as long as sound arrives. */
  private count() {
    const now = Date.now();
    const arriving = this.sound ?? ["connected", "completed"].includes(this.iceConnectionState);
    if (arriving) this.packets += Math.floor((now - this.countedAt) / 20);
    this.countedAt = now;
  }
  setSound(on: boolean | null) {
    this.count();
    this.sound = on;
  }

  close() {
    this.closed = true;
    this.signalingState = "closed";
  }

  /** Drive ICE from a test. */
  setIceState(state: RTCIceConnectionState) {
    this.count();
    this.iceConnectionState = state;
    this.oniceconnectionstatechange?.({} as Event);
  }

  private markNegotiationNeeded() {
    this.needsNegotiation = true;
    this.queueNegotiation();
  }
  private afterStable() {
    if (this.needsNegotiation || this.restartPending) this.queueNegotiation();
  }
  private queueNegotiation() {
    if (this.negotiationQueued) return;
    this.negotiationQueued = true;
    setTimeout(() => {
      this.negotiationQueued = false;
      if (this.closed || this.signalingState !== "stable") return;
      if (this.needsNegotiation || this.restartPending) this.onnegotiationneeded?.();
    }, 0);
  }
}

/** Let every queued macrotask and microtask run (the fake's "network"). */
export async function settle(rounds = 20): Promise<void> {
  for (let i = 0; i < rounds; i += 1) await new Promise((r) => setTimeout(r, 0));
}
