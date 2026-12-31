/**
 * How the two ends of a call agree on a way between them, the first time and
 * every time the network changes (owner, 29/12/2026, point 14).
 *
 * Two simpler repairs passed a friendly test and failed a real one. What each
 * rule is for:
 *
 *   ONE SIDE OFFERS. The caller makes every offer; the other side asks for one
 *   (`call:ready`). Two offers that cross have to be sorted out by a third
 *   message, over the very network that is failing.
 *
 *   ROUNDS. Every offer has a number one higher than the last, and its answer
 *   repeats it. After a break the messages of several attempts arrive together,
 *   and an answer to the attempt before last sets up a way that leads nowhere.
 *   A message without a number is an old tab's and is taken as it is.
 *
 *   ONE AT A TIME. Descriptions, candidates and our own offers go through one
 *   line, in the order they came. Setting up a description takes several steps
 *   with waits between, and a second one started meanwhile lands in the middle.
 *
 *   WHOSE CONNECTION. A side that was refreshed is back with a NEW connection,
 *   and the old one here cannot talk to it. Every description says which
 *   connection made it (its `o=` line), so this side knows even if the message
 *   that said so was lost, and builds a new one of its own.
 */

export type SessionDescription = { type: "offer" | "answer"; sdp: string; round?: number };

/** The parts of an RTCPeerConnection that agreeing takes. */
export type NegotiatingConnection = {
  signalingState?: string;
  localDescription?: { type: string; sdp: string } | null;
  remoteDescription?: { type: string; sdp: string } | null;
  createOffer(options?: { iceRestart?: boolean }): Promise<{ sdp?: string }>;
  createAnswer(): Promise<{ sdp?: string }>;
  setLocalDescription(d: { type: "offer" | "answer" | "rollback"; sdp?: string }): Promise<void>;
  setRemoteDescription(d: { type: "offer" | "answer"; sdp: string }): Promise<void>;
  addIceCandidate(c?: unknown): Promise<void>;
};

type Host = {
  isCaller: boolean;
  /** The connection in use; null once the call is over. */
  pc: () => NegotiatingConnection | null;
  /** Put a new connection in its place. */
  renew: () => Promise<void>;
  send: (d: SessionDescription) => void;
};

/** Which connection made this description: unique to it, and the same in all it
 *  makes (RFC 8829, 5.2.1). Null for one that does not say. */
const makerOf = (sdp: string): string | null => /^o=\S+ (\S+)/m.exec(sdp)?.[1] ?? null;

export class Negotiation {
  /** The caller: the round of our newest offer. The callee: the newest seen. */
  private round = 0;
  /** The other side's connection that ours is set up with. */
  private partner: string | null = null;
  /** The newest connection of theirs that an offer came from. */
  private newestMaker: string | null = null;
  private held: Array<unknown | null> = [];
  private line: Promise<void> = Promise.resolve();
  /** What came before the connection was there. */
  private early: Array<() => Promise<void>> | null = [];
  private closed = false;
  /** Has the connection in use ever been given the other side's description? */
  settled = false;
  /** When it was last given one. */
  settledAt = 0;
  private offeredAt = 0;
  /** The caller, during the call: how long the last answer was on its way. */
  answerTook = 0;

  constructor(private readonly host: Host) {}

  /** The connection is there: what arrived meanwhile has its turn now. */
  open(): void {
    const early = this.early ?? [];
    this.early = null;
    for (const job of early) void this.next(job);
  }

  /** The caller: our newest offer has no answer yet. */
  get waiting(): boolean {
    return this.host.pc()?.signalingState === "have-local-offer";
  }

  close(): void {
    this.closed = true;
    this.early = null;
    this.held = [];
  }

  /** The connection was replaced: nothing is agreed on the new one. */
  private startAgain(): void {
    this.settled = false;
    this.partner = null;
    this.held = [];
  }

  /**
   * Everything waits its turn here. Nothing rejects: a step that cannot be
   * taken (the call ended, the browser refuses a description that is out of
   * date) leaves the next attempt to set it right.
   */
  private next(job: () => Promise<void>): Promise<void> {
    if (this.early) {
      this.early.push(job);
      return Promise.resolve();
    }
    this.line = this.line.then(async () => {
      if (this.closed) return;
      try {
        await job();
      } catch {
        /* @silent:parse — see above. While there is no sound the engine tries
           again every five seconds, and says so if it never comes. */
      }
    });
    return this.line;
  }

  /** Settles once everything asked so far has had its turn. */
  idle(): Promise<void> {
    return this.early ? Promise.resolve() : this.line;
  }

  /** The caller: a new offer, with new addresses. One of ours that nobody has
   *  answered is taken back first. */
  offer(): Promise<void> {
    return this.next(() => this.makeOffer());
  }

  private async makeOffer(): Promise<void> {
    const pc = this.host.pc();
    if (!pc) return;
    if (pc.signalingState === "have-local-offer") await pc.setLocalDescription({ type: "rollback" });
    if (pc.signalingState !== "stable") return;
    this.round += 1;
    const round = this.round;
    const { sdp } = await pc.createOffer(round > 1 ? { iceRestart: true } : {});
    if (!sdp) return;
    await pc.setLocalDescription({ type: "offer", sdp });
    this.offeredAt = Date.now();
    if (this.host.pc() === pc) this.host.send({ type: "offer", sdp, round });
  }

  /** The caller: the present offer once more, for somebody who was not there to
   *  hear it. With the addresses found since. */
  offerAgain(): Promise<void> {
    return this.next(async () => {
      const local = this.host.pc()?.localDescription;
      if (this.host.pc()?.signalingState !== "have-local-offer") return;
      if (local?.type === "offer" && local.sdp) this.host.send({ type: "offer", sdp: local.sdp, round: this.round });
    });
  }

  /** The other side is back with a new connection, and says so. */
  partnerIsNew(): Promise<void> {
    // Nothing agreed on this one yet: it is as good as new.
    return this.next(() => (this.settled ? this.renew() : Promise.resolve()));
  }

  private async renew(): Promise<void> {
    this.startAgain();
    await this.host.renew();
  }

  /** A description from the other side. */
  receive(d: SessionDescription): Promise<void> {
    if (d.type === "answer") return this.next(() => this.takeAnswer(d));
    // Noted as it ARRIVES, not when its turn comes: of a whole burst only the
    // newest offer is worth setting up.
    const maker = makerOf(d.sdp);
    if (!this.host.isCaller) {
      if (maker && this.newestMaker && maker !== this.newestMaker) this.round = 0;
      if (maker) this.newestMaker = maker;
      if (d.round !== undefined) this.round = Math.max(this.round, d.round);
    }
    return this.next(() => this.takeOffer(d, maker));
  }

  private async takeAnswer({ sdp, round }: SessionDescription): Promise<void> {
    const pc = this.host.pc();
    if (!pc || (round !== undefined && round !== this.round)) return;
    if (pc.signalingState !== "have-local-offer") return;
    const maker = makerOf(sdp);
    if (this.partner && maker && maker !== this.partner) {
      // Our old connection's offer, answered by a new one of theirs.
      await this.renew();
      return this.makeOffer();
    }
    // The very first waits for somebody to pick up.
    if (this.settled) this.answerTook = Date.now() - this.offeredAt;
    await pc.setRemoteDescription({ type: "answer", sdp });
    await this.agreed(maker);
  }

  private async takeOffer({ sdp, round }: SessionDescription, maker: string | null): Promise<void> {
    let pc = this.host.pc();
    if (!pc) return;
    if (this.host.isCaller) {
      // Only an old tab offers to a caller. It gives way when the two cross.
      if (round !== undefined || pc.signalingState !== "stable") return;
    } else {
      if (maker && maker !== this.newestMaker) return;
      if (round !== undefined && round < this.round) return;
    }
    if (this.partner && maker && maker !== this.partner) {
      await this.renew();
      pc = this.host.pc();
      if (!pc) return;
    }
    // The same offer again: our answer to it was lost.
    const mine = pc.localDescription;
    if (pc.signalingState === "stable" && pc.remoteDescription?.sdp === sdp && mine?.type === "answer") {
      this.host.send({ type: "answer", sdp: mine.sdp, round });
      return;
    }
    await pc.setRemoteDescription({ type: "offer", sdp });
    const answer = await pc.createAnswer();
    if (!answer.sdp) return;
    await pc.setLocalDescription({ type: "answer", sdp: answer.sdp });
    if (this.host.pc() === pc) this.host.send({ type: "answer", sdp: answer.sdp, round });
    await this.agreed(maker);
  }

  private async agreed(maker: string | null): Promise<void> {
    this.settled = true;
    this.settledAt = Date.now();
    this.partner = maker ?? this.partner;
    const held = this.held;
    this.held = [];
    for (const c of held) await this.add(c);
  }

  /** One of the other side's addresses; null says there are no more. */
  candidate(c: unknown | null): Promise<void> {
    return this.next(async () => {
      if (!this.settled) this.held.push(c);
      else await this.add(c);
    });
  }

  private async add(c: unknown | null): Promise<void> {
    const pc = this.host.pc();
    try {
      await (c === null ? pc?.addIceCandidate() : pc?.addIceCandidate(c));
    } catch {
      /* @silent:parse — an address that belongs to an offer which was skipped,
         or to a way that was given up. It changes nothing. */
    }
  }
}
