/**
 * 1:1 voice call engine — the P2P half. Media is peer-to-peer; this process
 * never sees audio. The engine opens the mic, drives one RTCPeerConnection,
 * reports connection or failure to the session, and runs the client's 29:00
 * warning and 30:00 hang-up (the server sweep is the authority).
 *
 * Who offers, in which round and in what order is call-negotiation.ts; whether
 * the other side's voice arrives is call-sound.ts. This decides when to repair:
 * at once when three seconds bring no sound, when the live connection is back
 * and when the other side asks, then again whenever an attempt has had its five
 * seconds, until there is sound or thirty seconds have passed (point 14).
 *
 * On hold (`setHeld`) it judges nothing and sends nothing: one of the two is
 * away, and the page of a phone that is away may be frozen (point 17).
 *
 * Signalling transport is not owned here: `onSignal`/`onIce` hand SDP and
 * candidates to the session, which routes them over the comms socket.
 */
import type { IceConfig } from "@/lib/smartcomm-api";
import { Negotiation, type NegotiatingConnection, type SessionDescription } from "./call-negotiation";
import { packetsReceived, SoundWatch, SOUND_CHECK_MS } from "./call-sound";

export type { SessionDescription } from "./call-negotiation";
export { GIVE_UP_MS, NO_SOUND_MS, SOUND_CHECK_MS } from "./call-sound";

export const RING_TIMEOUT_S = 60;
export const MAX_CALL_S = 1800;
export const MAX_CALL_WARN_S = MAX_CALL_S - 60;

/** The peer connection's configuration from the server's ICE config. The
 *  relay-only policy (audit C13) is passed through as given: when the tenant
 *  asked for it, a call that cannot relay does not fall back to exposing
 *  addresses. */
export function rtcConfiguration(ice: IceConfig): RTCConfiguration {
  return {
    iceServers: ice.iceServers as RTCIceServer[],
    iceTransportPolicy: ice.iceTransportPolicy === "relay" ? "relay" : "all",
  };
}
/** Sound has to come within this long of the ANSWER, on both sides, or the call
 *  has failed: slow yards and cold NATs are normal, a minute is not. Counted
 *  from the answer and not from the first description to arrive: on a dead live
 *  connection none ever does, and "Connecting" then had no end (FN-5). */
export const ICE_GRACE_MS = 30_000;

/**
 * While there is no sound, a new attempt this long after the last one was made or
 * answered, whichever side made it. Each has both sides collect their addresses
 * from the start, and on a slow line that alone takes seconds: with both trying
 * for themselves, neither ever got to the end of it (30/12/2026).
 */
export const REPAIR_EVERY_MS = 5_000;
/** Two attempts are at least this far apart: the second is delayed, not
 *  dropped, because it is asked for by something the first did not know. */
export const REPAIR_GAP_MS = 800;
/** An offer whose answer is still on its way gets at most this long before the
 *  other side's question makes a new one: the last answer may have been slow only
 *  because the line was away. */
export const ANSWER_WAIT_MS = 2_500;
/** An old tab says "I am listening" right after it has answered. Asked for
 *  within this long of an answer, a new offer would only start over. */
const JUST_ANSWERED_MS = 1_000;
/** The longest an attempt waits for a fresh relay credential: the network it
 *  comes over may be the one that is gone. */
const TURN_WAIT_MS = 1_500;

/** Refresh the TURN credential before an ICE restart when it expires within
 *  this long (GET /calls/:id/turn). */
export const TURN_REFRESH_MARGIN_MS = 5 * 60_000;

/**
 * How often a browser tells the server its media path is up (field note
 * FN-2). The server's key lives for PRESENCE.mediaBeatS = 75 s, so three
 * beats may be lost — a throttled background tab, a slow request, a retry —
 * before the call looks silent to the liveness sweep.
 */
export const MEDIA_BEAT_MS = 20_000;

/** How often the quality sampler reads getStats(). Two seconds is the web
 *  default for this (the WebRTC samples use 1–2 s), and the dot is a slow
 *  human signal — a faster poll buys nothing but CPU on a phone that is already
 *  encoding Opus. */
export const STATS_INTERVAL_MS = 2000;

/** The quality dot judges this much of the call: the last ten seconds. */
export const QUALITY_WINDOW_MS = 10_000;

/** Where the noise filter ended up. `unavailable` is a first-class outcome,
 *  not an error: the call is fine, the filter is not there, and §4.7 says the
 *  user is told. */
export type NoiseFilterStatus = "on" | "off" | "unavailable";
export type NoiseFilterReason =
  | "no_audio_context"
  | "no_audio_track"
  | "worklet_unsupported"
  | "wasm_load_failed"
  | "init_failed"
  /** The AudioContext would not start (no gesture, or the OS refused). */
  | "suspended"
  /** The filter sent silence while the microphone heard speech (audit E5). */
  | "silent_output";

export type Quality = "good" | "fair" | "poor";

export type QualitySample = {
  state: Quality;
  rttMs: number | null;
  jitterMs: number | null;
  lossPct: number | null;
};

/**
 * Good / fair / poor from one getStats() sample (guide §3.4, §4.4).
 *
 * The thresholds are the guide's: >600 ms RTT is "poor connection". Jitter and
 * loss join it because on a corridor 4G link the RTT can look acceptable while
 * the audio is arriving in bursts — the thing the user actually hears — and a
 * dot that only watched RTT would stay green through it.
 *
 * Any single bad dimension decides the verdict: the dot answers "is this call
 * comfortable", and the worst signal is the answer. The boundaries are fixed
 * numbers here rather than a rolling average of this device's history: the dot
 * is a statement about RIGHT NOW, and a slow-moving baseline would keep it
 * green through the ten seconds that matter.
 */
export function qualityFor(sample: {
  rttMs?: number | null;
  jitterMs?: number | null;
  lossPct?: number | null;
}): Quality {
  const rtt = sample.rttMs ?? null;
  const jitter = sample.jitterMs ?? null;
  const loss = sample.lossPct ?? null;
  if ((rtt !== null && rtt > 600) || (jitter !== null && jitter > 100) || (loss !== null && loss > 5)) {
    return "poor";
  }
  // `>=` on the fair boundary on purpose: 300 ms is already the point at which
  // two people start talking over each other, so it is the first half-second of
  // the dot's warning rather than the last millisecond of "good".
  if ((rtt !== null && rtt >= 300) || (jitter !== null && jitter > 50) || (loss !== null && loss > 2)) {
    return "fair";
  }
  return "good";
}

/**
 * `playoutDelayHint` from the measured RTT (§4.4's "ICE & network recovery
 * polish").
 *
 * The jitter buffer trades latency for continuity: too small and a corridor
 * handover turns into chopped syllables, too large and the call feels like a
 * satellite link. The browser's default is tuned for the open internet, so this
 * sets it from what the link is actually doing — half the round trip (the
 * time we cannot avoid) plus a two-jitter allowance for the next packet, floored
 * so a perfect LAN link still buffers something, capped at half a second
 * because beyond that the conversation itself breaks down.
 *
 * Returns SECONDS, which is what the property takes. Null when there is nothing
 * to base it on — the caller then leaves the browser's default alone rather
 * than guessing.
 */
export function playoutDelayForSample(sample: {
  rttMs?: number | null;
  jitterMs?: number | null;
}): number | null {
  // `Number(null)` is 0 and `Number(undefined)` is NaN, and only one of those
  // is a measurement — so the absence check comes first. A dot that read a
  // missing RTT as 0 ms would set the smallest possible buffer on the worst
  // possible sample.
  if (sample.rttMs === null || sample.rttMs === undefined) return null;
  const rtt = Number(sample.rttMs);
  if (!Number.isFinite(rtt) || rtt < 0) return null;
  const jitter = Number.isFinite(Number(sample.jitterMs)) ? Number(sample.jitterMs) : 0;
  const seconds = rtt / 2 / 1000 + (2 * jitter) / 1000;
  return Math.min(0.5, Math.max(0.02, Number(seconds.toFixed(3))));
}

export type EnginePhase =
  | "idle"
  | "dialing" // caller: ring sent, waiting for the answer
  | "connecting" // offer/answer in flight either way
  | "in_call"
  | "ended";

export type EngineEvents = {
  /** A description ready to send to the other participant, with its round. */
  onSignal?: (sdp: string, kind: "offer" | "answer", round?: number) => void;
  /** The callee needs a new offer: only the caller makes them. */
  onAskOffer?: () => void;
  /** This side is back on the call with a new connection (point 15). */
  onRejoin?: () => void;
  /** Local ICE candidate ready to trickle. `null` = gathering finished. */
  onIce?: (candidate: unknown | null) => void;
  /** Media path is up. The session calls the server's accept from here. */
  onConnected?: () => void;
  /** ICE failed or the grace window closed with no connection. */
  onFailed?: (reason: string) => void;
  /** 29:00 — the UI shows the countdown; 30:00 is followed by hangup(). */
  onWarnMaxDuration?: () => void;
  onMaxDuration?: () => void;
  /** Once per second while in_call, for the UI clock. */
  onTick?: (elapsedSeconds: number) => void;
  /** The remote audio track arrived — attach it to an <audio> element. */
  onRemoteStream?: (stream: MediaStream) => void;
  /** Local mic state (permission denied, device lost, user muted). */
  onLocalMuted?: (muted: boolean) => void;
  /** A getStats() sample, every STATS_INTERVAL_MS while in_call (PR-3). */
  onQuality?: (sample: QualitySample) => void;
  /** The noise filter's outcome, once the worklet has loaded or failed (PR-3).
   *  Fires for BOTH, because the overlay's sentence depends on it. */
  onNoiseFilter?: (status: NoiseFilterStatus, reason: NoiseFilterReason | null) => void;
  /** The media path dropped and is being recovered (PR-3): the UI may say
   *  "reconnecting…" rather than pretending nothing happened. */
  onRecovering?: (recovering: boolean) => void;
  /** The browser refused to play the remote audio (autoplay rules, audit E4):
   *  the call screen offers "Tap to hear". False once it plays. */
  onAudioBlocked?: (blocked: boolean) => void;
};

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  video: false,
};

/** A call this device is coming back to: how long it has been going on. */
export type ResumedCall = { sinceMs: number };

/** This device's part in a hold. `waiting`: the other person is away, and the
 *  microphone here stays open and disabled, or the page may not play the chords.
 *  `away`: this person is, and nothing is sent until they are back. */
export type Held = "waiting" | "away";

/** What one call leaves to the next one on this device: a microphone that was
 *  asked for, and a player that is allowed to play (point 19). */
export type Handed = { mic: MediaStream; audio: HTMLAudioElement | null; micDevice: string | null; sinkId: string };

type PCT = NegotiatingConnection & {
  addTrack(track: MediaStreamTrack, stream: MediaStream): unknown;
  close(): void;
  onicecandidate: ((e: { candidate: unknown | null }) => void) | null;
  oniceconnectionstatechange: ((e: Event) => void) | null;
  ontrack: ((e: { streams: MediaStream[] }) => void) | null;
  iceConnectionState?: string;
  getConfiguration?: () => RTCConfiguration;
  setConfiguration?: (c: RTCConfiguration) => void;
  getStats?: () => Promise<unknown>;
  getSenders?: () => Array<{ track?: MediaStreamTrack | null; replaceTrack?: (t: MediaStreamTrack | null) => Promise<void> }>;
  getReceivers?: () => Array<{ playoutDelayHint?: number | null }>;
  [k: string]: unknown;
};

export class CallEngine {
  phase: EnginePhase = "idle";
  private pc: PCT | null = null;
  private localStream: MediaStream | null = null;
  private remoteStream: MediaStream | null = null;
  private events: EngineEvents;
  private isCaller: boolean;
  private connectedAt = 0;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private warnTimer: ReturnType<typeof setTimeout> | null = null;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private iceGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private failed = false;
  private warnSent = false;
  /** Injected for tests — the session can swap in a fake connection. */
  connectionFactory?: () => PCT;

  /* ── Agreeing on a way, and finding it again (point 14) ─────────────────── */
  private negotiation: Negotiation;
  private watch: SoundWatch | null = null;
  private soundTimer: ReturnType<typeof setInterval> | null = null;
  private repairEvery: ReturnType<typeof setInterval> | null = null;
  private repairSoon: ReturnType<typeof setTimeout> | null = null;
  private lastRepair = -Infinity;
  /** The attempt put off a moment is one the other side asked for. */
  private soonIsAsked = false;
  /** When sound was last read here. */
  private soundAt = -Infinity;
  private ice: IceConfig | null = null;
  /** A fresh ICE config for this call (GET /calls/:id/turn), set by the session. */
  refreshIce?: () => Promise<IceConfig>;

  /* ── Audio out (audit E4) ──────────────────────────────────────────────── */
  /** An <audio> element created and started inside the dial/answer gesture,
   *  so autoplay rules let it play the remote track later. */
  audioElement: HTMLAudioElement | null = null;

  /* ── Where the sound plays (audio-route.ts) ────────────────────────────── */
  /** The input device the microphone was last moved to; null = as opened. */
  private micDevice: string | null = null;
  /** The output device the audio element was sent to; "" = system default. */
  private sinkId = "";
  /** A microphone swap in flight. One at a time, and it owns the sender until
   *  it settles: the noise filter's own track swaps wait for it. */
  private micSwap: Promise<boolean> | null = null;

  /* ── Noise filter, quality sampler, recovery (PR-3) ────────────────────── */
  /** What the tenant default + the user's preference asked for. */
  noiseWanted = false;
  /** An AudioContext created and resumed inside a gesture, for the filter. */
  noiseContext: AudioContext | null = null;
  private noiseStatus: NoiseFilterStatus = "off";
  private noiseReason: NoiseFilterReason | null = null;
  private noiseStop: (() => void) | null = null;
  private originalTrack: MediaStreamTrack | null = null;
  /** What the other side is meant to hear: the microphone, or the filter's. */
  private outTrack: MediaStreamTrack | null = null;
  private muted = false;
  private held: Held | null = null;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private recovering = false;
  quality: QualitySample = { state: "good", rttMs: null, jitterMs: null, lossPct: null };
  private statsWindow = new StatsWindow();

  constructor(events: EngineEvents, isCaller: boolean, private readonly resumed?: ResumedCall) {
    this.events = events;
    this.isCaller = isCaller;
    this.negotiation = new Negotiation({
      isCaller,
      pc: () => this.pc,
      renew: () => this.renewConnection(),
      send: ({ type, sdp, round }) => this.events.onSignal?.(sdp, type, round),
    });
  }

  /** The local mic stream, so the recorder taps the track the call uses. */
  get stream(): MediaStream | null {
    return this.localStream;
  }

  /** What the other side is sent, after the filter. The group this call becomes
   *  sends the same until this one is over (hand-over.ts). */
  get outgoing(): MediaStreamTrack | null {
    return this.outTrack;
  }

  /** The person's own Mute, which a hold neither uses nor changes. */
  get localMuted(): boolean {
    return this.localStream?.getAudioTracks()[0] ? this.muted : true;
  }

  /** True once an answer to one of our offers has been applied. */
  get hasRemoteAnswer(): boolean {
    return this.isCaller && this.negotiation.settled;
  }

  /** Has this call ever had sound here? "Connection lost" and "could not
   *  connect" are told apart by it. A call come back to has. */
  get hadSound(): boolean {
    return this.connectedAt > 0 || !!this.resumed;
  }

  /**
   * The call has been answered: sound has ICE_GRACE_MS to come. Called by the
   * session at the answer, on both sides. Once: a description that arrives late
   * does not start the count again.
   */
  expectMedia(): void {
    if (this.hadSound || this.iceGraceTimer || this.held || this.phase === "ended") return;
    this.iceGraceTimer = setTimeout(() => this.fail("ice_timeout"), ICE_GRACE_MS);
  }

  /** The noise filter's current state, for the overlay. */
  get noiseFilter(): { status: NoiseFilterStatus; reason: NoiseFilterReason | null } {
    return { status: this.noiseStatus, reason: this.noiseReason };
  }

  /**
   * The call goes on hold, or comes off it (null). Off hold it looks for the
   * sound at once: the network may have changed meanwhile, and the other page
   * may have been frozen for longer than a way through it stays open.
   */
  setHeld(held: Held | null): void {
    if (this.held === held || this.isOver()) return;
    const before = this.held;
    this.held = held;
    this.applyMute();
    void this.send(this.outTrack).catch(() => {
      /* @silent:teardown — the connection is closing under us; the one that
         replaces it is given the track, or none, when it is made. */
    });
    if (held && !before) {
      this.stopRepeating();
      this.setRecovering(false);
      this.clearIceGrace();
    }
    if (held || !before || !this.pc) return;
    if (this.resumed && !this.connectedAt) return this.startReconnecting();
    this.expectMedia();
    this.repair();
  }

  /** Is the raw microphone heard? Neither when muted nor while waiting. */
  private applyMute(): void {
    const t = this.localStream?.getAudioTracks()[0];
    if (t) t.enabled = !this.muted && this.held !== "waiting";
  }

  /** The other side hears this track from now on, or nothing while this person
   *  is away. The sender is the one that says no, so a failure is the caller's. */
  private async send(track: MediaStreamTrack | null): Promise<void> {
    const sender = this.pc?.getSenders?.()?.[0];
    if (sender && typeof sender.replaceTrack === "function") {
      await sender.replaceTrack(this.held === "away" ? null : track);
    }
    this.outTrack = track;
  }

  /** Turn the filter on or off mid-call. Never rejects. */
  async setNoiseSuppression(enabled: boolean): Promise<NoiseFilterStatus> {
    this.noiseWanted = enabled;
    if (!enabled) {
      await this.detachNoise();
      this.noiseStatus = "off";
      this.noiseReason = null;
      this.events.onNoiseFilter?.("off", null);
      return "off";
    }
    return this.attachNoise();
  }

  setMuted(muted: boolean) {
    // Kept for the start as well: somebody who had muted comes back muted.
    this.muted = muted;
    this.applyMute();
    if (this.localStream?.getAudioTracks()[0]) this.events.onLocalMuted?.(muted);
  }

  /** The input device the microphone is open on, as far as it can be known:
   *  the one it was moved to, else what the track itself reports. */
  get micDeviceId(): string | null {
    if (this.micDevice) return this.micDevice;
    const t = this.localStream?.getAudioTracks()[0];
    const id = typeof t?.getSettings === "function" ? t.getSettings().deviceId : undefined;
    return typeof id === "string" && id ? id : null;
  }

  /** The output device the remote voice is sent to; "" is the system default. */
  get outputDeviceId(): string {
    return this.sinkId;
  }

  /**
   * Move the call onto another microphone device, live (audio-route.ts: on
   * Android Chrome the output route follows the communication input in use,
   * so this is how Speaker and Earpiece are chosen).
   *
   * The new microphone is opened FIRST and swapped in with replaceTrack (no
   * renegotiation); only then is the old one released. So every failure, at
   * any step, leaves the call exactly as it was: same microphone, same route,
   * nothing to recover. Resolves false for those, and never rejects.
   *
   * What follows the swap:
   *   mute      the new track takes the state the old one has at the moment
   *             of the swap, so a muted call stays muted;
   *   filter    the noise filter's graph is built on one microphone and cannot
   *             be re-pointed, so it is torn down and rebuilt on the new one;
   *             the raw new microphone is sent in between, never silence;
   *   recorder  `stream` is a new object afterwards: the session hands it to
   *             the recorder, which starts its next part on it.
   *
   * `noiseContext` is an AudioContext made inside the tap, for the rebuilt
   * filter (audit E5). The engine owns it from here and closes it if unused.
   */
  async switchMicrophone(deviceId: string, opts: { noiseContext?: AudioContext | null } = {}): Promise<boolean> {
    if (!deviceId) return this.discardContext(opts.noiseContext);
    return this.swapMicrophone(deviceId, opts);
  }

  /**
   * Open the microphone again and put it in (point 18): the device took it away
   * and has not brought it back, which an iPhone does not always do. The same
   * device if it is still there, else the one the system gives.
   */
  async reopenMicrophone(): Promise<boolean> {
    return (this.micDevice !== null && (await this.swapMicrophone(this.micDevice))) || this.swapMicrophone(null);
  }

  /** An AudioContext nobody took over. Always false: "it did not happen". */
  private discardContext(context: AudioContext | null | undefined): false {
    if (context && context !== this.noiseContext && context.state !== "closed") {
      void context.close().catch(() => {
        /* @silent:teardown — a context that was never used. */
      });
    }
    return false;
  }

  private async swapMicrophone(deviceId: string | null, opts: { noiseContext?: AudioContext | null } = {}): Promise<boolean> {
    const spare = opts.noiseContext ?? null;
    const discard = () => this.discardContext(spare);
    const old = this.localStream;
    if (!old || this.isOver() || this.micSwap) return discard();
    if (typeof this.pc?.getSenders?.()?.[0]?.replaceTrack !== "function") return discard();

    const swap = (async (): Promise<boolean> => {
      let fresh: MediaStream | null = null;
      try {
        fresh = await openMic(deviceId ?? undefined);
        const track = fresh.getAudioTracks()[0];
        // The call ended, or was torn down, while the device was opening.
        if (!track || this.localStream !== old || this.isOver()) throw new Error("call moved on");
        track.enabled = !this.muted && this.held !== "waiting";
        await this.send(track);
        if (this.localStream !== old || this.isOver()) throw new Error("call moved on");
      } catch {
        /* @silent:teardown — the device would not open, the sender refused the
           track, or the call ended meanwhile. The old microphone was never
           released, so the call carries on as it was; the caller is told
           `false` and says so calmly. */
        fresh?.getTracks().forEach((t) => t.stop());
        return discard();
      }

      // The swap is done. The sender now carries the raw new microphone, so
      // the old filter graph (built on the old one) is dead weight: stop it.
      const refilter = this.noiseWanted && this.noiseStatus !== "unavailable";
      this.noiseStop?.();
      this.noiseStop = null;
      if (this.noiseStatus === "on") this.noiseStatus = "off";
      this.localStream = fresh;
      this.originalTrack = fresh.getAudioTracks()[0] || null;
      if (deviceId) this.micDevice = deviceId;
      // Muted, unmuted or put on hold during the swap.
      this.applyMute();
      old.getTracks().forEach((t) => t.stop());

      if (!refilter) {
        discard();
        return true;
      }
      // The old graph's context goes with it (an attach still loading on the
      // old microphone finds the stream changed and gives up). The rebuilt
      // graph gets the context made in this tap, or none, and then reports
      // "suspended" rather than sending silence (audit E5).
      const stale = this.noiseContext;
      if (stale && stale !== spare && stale.state !== "closed") {
        void stale.close().catch(() => {
          /* @silent:teardown — closing a context that is already closing. */
        });
      }
      this.noiseContext = spare;
      // Not awaited, like start(): the swap is finished and the recorder is
      // waiting for the new stream; the filter reports through onNoiseFilter.
      void this.attachNoise();
      return true;
    })();

    this.micSwap = swap;
    try {
      return await swap;
    } finally {
      if (this.micSwap === swap) this.micSwap = null;
    }
  }

  /**
   * Wait out a microphone swap before touching the sender. The filter puts
   * its own track on the sender (attach) and takes it off again (detach); if
   * either landed in the middle of a swap, the sender could be left carrying
   * a track the swap is about to stop, which is silence for the rest of the
   * call. A swap never rejects, so neither does this.
   */
  private async afterMicSwap(): Promise<void> {
    while (this.micSwap) await this.micSwap;
  }

  /** Read through a call: TypeScript keeps a narrowing of `phase` across an
   *  await that the world does not. */
  private isOver(): boolean {
    return this.phase === "ended";
  }

  /**
   * Send the remote voice to another output device (desktop: setSinkId).
   * False, and the sound stays where it was, when the browser has no such
   * control or refuses the device. Never rejects.
   */
  async setOutputDevice(deviceId: string): Promise<boolean> {
    const el = this.audioElement as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (!el || typeof el.setSinkId !== "function") return false;
    try {
      await el.setSinkId(deviceId);
      this.sinkId = deviceId;
      return true;
    } catch {
      /* @silent:parse — the device was unplugged or the browser refused it:
         the element keeps the output it had, which is the defined fallback. */
      return false;
    }
  }

  /**
   * Start the connection on an open mic. The session opens the mic before it
   * dials or accepts (audit E6) and passes it in; without one this opens it.
   * The caller makes the first offer; the callee waits for it. What arrived
   * before this was ready has been kept, in its order.
   *
   * Coming back to a call (`resumed`), it starts out reconnecting: the other
   * side is told, and has thirty seconds to be heard.
   */
  async start(ice: IceConfig, mic?: MediaStream): Promise<void> {
    this.ice = ice;
    this.localStream = mic ?? (await openMic());
    this.originalTrack = this.localStream.getAudioTracks()[0] || null;
    this.outTrack = this.originalTrack;
    this.applyMute();
    this.pc = this.connect(this.originalTrack);
    this.phase = this.isCaller ? "dialing" : "connecting";
    this.negotiation.open();
    if (this.resumed) {
      this.startClock();
      // On hold there is nothing to hear yet, and a way through is made ready.
      if (this.held) this.repair();
      else this.startReconnecting();
    } else if (this.isCaller) {
      void this.negotiation.offer();
      this.phase = "connecting";
    }

    // The filter is attached off the media path: the call starts on the raw
    // track and swaps the filtered one in with replaceTrack (no renegotiation).
    if (this.noiseWanted) void this.attachNoise();
  }

  /** A new connection, sending this track. */
  private connect(track: MediaStreamTrack | null): PCT {
    const pc = this.makeConnection(this.ice!);
    pc.onicecandidate = (e) => {
      if (this.pc === pc) this.events.onIce?.(e.candidate || null);
    };
    pc.ontrack = (e) => {
      if (this.pc !== pc) return;
      // An empty streams array (a mid-call renegotiation) keeps the stream.
      if (e.streams.length > 0) this.remoteStream = e.streams[0];
      if (!this.remoteStream) return;
      this.attachRemoteAudio(this.remoteStream);
      this.events.onRemoteStream?.(this.remoteStream);
    };
    pc.oniceconnectionstatechange = () => {
      if (this.pc === pc) this.iceStateChanged();
    };
    if (track) {
      const sender = pc.addTrack(track, this.localStream!) as ReturnType<NonNullable<PCT["getSenders"]>>[number] | undefined;
      if (this.held === "away") void sender?.replaceTrack?.(null);
    }
    return pc;
  }

  /** A call come back to: no sound yet, and thirty seconds to find it. */
  private startReconnecting(): void {
    this.watchSound(true);
    this.setRecovering(true);
    this.repairLoop();
  }

  /**
   * The other side has a new connection, and this one cannot talk to it: a new
   * one here too. The microphone, mute, the noise filter, the recording and the
   * call's clock go on as they were; nobody has to do anything.
   */
  private async renewConnection(): Promise<void> {
    // A microphone being changed puts its new track on the old connection.
    await this.afterMicSwap();
    const old = this.pc;
    if (!old || this.isOver()) return;
    this.pc = this.connect(this.outTrack);
    try {
      old.close();
    } catch {
      // @silent:teardown — a connection already closed closes nothing.
    }
    this.watch?.startAgain();
    this.statsWindow = new StatsWindow();
  }

  /** A description from the other side. Never rejects (call-negotiation.ts). */
  applyRemoteDescription(desc: SessionDescription): Promise<void> {
    // The other side has answered, or this one is about to.
    void this.negotiation.receive(desc).then(() => {
      if (this.negotiation.settled) this.expectMedia();
    });
    return this.negotiation.idle();
  }

  /** One of the other side's addresses; `null` is the last of them (audit E2). */
  addRemoteIceCandidate(candidate: unknown | null): Promise<void> {
    return this.negotiation.candidate(candidate);
  }

  /** The callee is listening: the caller's offer may have gone out while their
   *  app was closed (E3). Nothing to ask for once one has arrived. */
  async askForOffer(): Promise<void> {
    await this.negotiation.idle();
    if (!this.isCaller && !this.isOver() && !this.negotiation.settled) this.events.onAskOffer?.();
  }

  /**
   * The other side asks for an offer (`call:ready`). Before the first answer it
   * gets the present one again; after it, their sound is gone and they need a
   * new one.
   */
  peerReady(): void {
    if (!this.isCaller || !this.pc || this.isOver()) return;
    if (!this.negotiation.settled) {
      void this.negotiation.offerAgain();
      return;
    }
    if (!this.connectedAt && Date.now() - this.negotiation.settledAt < JUST_ANSWERED_MS) return;
    this.repair(true);
  }

  /** The other side is back with a new connection (`call:rejoin`, point 15). */
  peerRejoined(): void {
    if (!this.pc || this.isOver()) return;
    void this.negotiation.partnerIsNew();
    if (this.isCaller) this.repair();
  }

  /** The live connection dropped and is back: what was said meanwhile is lost,
   *  and the network may be another one. No harm to a call that is well. */
  liveConnectionBack(): void {
    if (this.pc && !this.isOver()) this.repair();
  }

  /** Play the remote audio after "Tap to hear" (a fresh gesture). */
  async resumeAudio(): Promise<boolean> {
    const el = this.audioElement;
    if (!el) return false;
    try {
      await el.play();
      this.events.onAudioBlocked?.(false);
      return true;
    } catch {
      /* @silent:teardown — still refused; the "Tap to hear" control stays up. */
      this.events.onAudioBlocked?.(true);
      return false;
    }
  }

  /** Let go of this call and leave its microphone running for the next one. */
  handOver(): Handed | null {
    const { localStream: mic, audioElement: audio, micDevice, sinkId } = this;
    if (!mic || this.isOver()) return null;
    this.localStream = null;
    this.audioElement = null;
    if (audio) audio.srcObject = null;
    this.stop();
    return { mic, audio, micDevice, sinkId };
  }

  /** What the call before this one left; its microphone goes to `start`. */
  takeOver({ audio, micDevice, sinkId }: Handed): void {
    this.audioElement = audio;
    this.micDevice = micDevice;
    this.sinkId = sinkId;
  }

  /** Tear everything down. Idempotent. */
  stop() {
    if (this.phase === "ended") return;
    this.phase = "ended";
    this.clearTimers();
    this.clearStats();
    this.stopRepairing();
    if (this.soundTimer) clearInterval(this.soundTimer);
    this.soundTimer = null;
    this.clearIceGrace();
    this.negotiation.close();
    this.noiseStop?.();
    this.noiseStop = null;
    try {
      this.pc?.close();
    } catch {
      // @silent:teardown — a connection already closed closes nothing.
    }
    this.pc = null;
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    if (this.audioElement) {
      try {
        this.audioElement.pause();
      } catch {
        // @silent:teardown — a detached element may refuse pause; it is being dropped.
      }
      this.audioElement.srcObject = null;
      this.audioElement = null;
    }
    if (this.noiseContext && this.noiseContext.state !== "closed") {
      void this.noiseContext.close().catch(() => {
        /* @silent:teardown — closing a context that is already closing. */
      });
    }
    this.noiseContext = null;
    this.remoteStream = null;
  }

  private makeConnection(ice: IceConfig): PCT {
    if (this.connectionFactory) return this.connectionFactory();
    return new RTCPeerConnection(rtcConfiguration(ice)) as unknown as PCT;
  }

  private attachRemoteAudio(stream: MediaStream) {
    const el = this.audioElement ?? (typeof Audio !== "undefined" ? new Audio() : null);
    if (!el) return;
    this.audioElement = el;
    el.autoplay = true;
    el.srcObject = stream;
    let playing: Promise<void> | undefined;
    try {
      playing = el.play();
    } catch {
      playing = Promise.reject(new Error("play refused"));
    }
    void Promise.resolve(playing)
      .then(() => this.events.onAudioBlocked?.(false))
      .catch(() => {
        /* @silent:teardown — autoplay refused: reported, and the call screen
           offers "Tap to hear" (audit E4). */
        if (this.audioElement === el) this.events.onAudioBlocked?.(true);
      });
  }

  /**
   * The browser's word counts for one thing: the first connection. Whether
   * there is sound after that is read from the sound (call-sound.ts). "Failed"
   * before the first connection is tried again, for as long as the answered
   * call has to get its sound.
   */
  private iceStateChanged() {
    const state = String(this.pc?.iceConnectionState || "");
    if (state === "connected" || state === "completed") {
      if (!this.resumed) this.connected();
    } else if (state === "failed" && !this.connectedAt && !this.resumed) {
      this.repair();
    }
  }

  /** Sound, for the first time here. The call's clock starts once. */
  private connected() {
    if (this.connectedAt || this.isOver()) return;
    this.connectedAt = Date.now();
    this.phase = "in_call";
    this.clearIceGrace();
    this.events.onConnected?.();
    if (!this.resumed) this.startClock();
    this.startStats();
    if (!this.watch) this.watchSound(false);
  }

  private watchSound(lost: boolean) {
    const watch = new SoundWatch(Date.now(), lost);
    this.watch = watch;
    if (this.soundTimer) clearInterval(this.soundTimer);
    let reading = false;
    this.soundTimer = setInterval(() => {
      if (reading) return;
      reading = true;
      const pc = this.pc;
      void this.packets().then((n) => {
        reading = false;
        // A count of a connection that was replaced meanwhile says nothing.
        if (this.isOver() || this.pc !== pc || this.watch !== watch) return;
        if (this.held) return watch.skip(n);
        const verdict = watch.read(n);
        if (verdict === "sound") {
          this.soundAt = Date.now();
          this.connected();
          this.setRecovering(false);
          // Only the repeating stops. An attempt that was put off a moment is
          // still made: it may be the OTHER side that hears nothing.
          this.stopRepeating();
        } else if (verdict === "lost" && !this.recovering) {
          this.setRecovering(true);
          this.repairLoop();
        } else if (verdict === "over") {
          this.fail("network");
        }
      });
    }, SOUND_CHECK_MS);
  }

  private async packets(): Promise<number | null> {
    try {
      return packetsReceived(await this.pc?.getStats?.());
    } catch {
      /* @silent:parse — no reading is no sound; the next one is half a second away. */
      return null;
    }
  }

  private setRecovering(on: boolean) {
    if (this.recovering === on) return;
    this.recovering = on;
    this.events.onRecovering?.(on);
  }

  /** Until there is sound, one attempt after the other. */
  private repairLoop() {
    if (this.held) return;
    this.tryAgain();
    this.repairEvery ??= setInterval(() => this.tryAgain(), SOUND_CHECK_MS);
  }

  /** Still no sound, and nothing new: the attempt under way is left its time.
   *  One that has brought sound since is over. */
  private tryAgain() {
    const last = Math.max(this.lastRepair, this.negotiation.settledAt);
    if (last <= this.soundAt || Date.now() - last >= REPAIR_EVERY_MS) this.repair();
  }

  private stopRepeating() {
    if (this.repairEvery) clearInterval(this.repairEvery);
    this.repairEvery = null;
  }

  private stopRepairing() {
    this.stopRepeating();
    if (this.repairSoon) clearTimeout(this.repairSoon);
    this.repairSoon = null;
  }

  /**
   * One attempt: the caller offers a new way, the callee asks for one.
   *
   * `asked`: by the other side. When that crosses our newest offer it may have
   * been said before the offer arrived, so the answer gets as long as the last
   * one took, and half as long again; once it is here, they have what they asked
   * for.
   */
  private repair(asked = false) {
    if (this.repairSoon) {
      if (asked || !this.soonIsAsked) return;
      // Something new does not wait for that answer.
      clearTimeout(this.repairSoon);
      this.repairSoon = null;
    }
    const answer = asked && this.negotiation.waiting ? Math.min(ANSWER_WAIT_MS, 1.5 * this.negotiation.answerTook) : 0;
    const gap = Math.max(REPAIR_GAP_MS, answer);
    const wait = this.lastRepair + gap - Date.now();
    if (wait > 0) {
      const at = Date.now();
      this.soonIsAsked = asked;
      this.repairSoon = setTimeout(() => {
        this.repairSoon = null;
        if (!asked || this.negotiation.settledAt < at) this.repair();
      }, wait);
      return;
    }
    this.lastRepair = Date.now();
    void this.refreshIceIfStale().then(() => {
      if (this.isOver()) return;
      const back = this.resumed && !this.negotiation.settled;
      if (back) this.events.onRejoin?.();
      if (this.isCaller) void this.negotiation.offer();
      else if (!back) this.events.onAskOffer?.();
    });
  }

  private async refreshIceIfStale(): Promise<void> {
    const expiresAt = this.ice?.expiresAt ? Date.parse(this.ice.expiresAt) : NaN;
    if (!this.refreshIce || !Number.isFinite(expiresAt)) return;
    if (expiresAt - Date.now() > TURN_REFRESH_MARGIN_MS) return;
    try {
      const fresh = await Promise.race([
        this.refreshIce(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), TURN_WAIT_MS)),
      ]);
      const pc = this.pc;
      if (!fresh || !pc || this.phase === "ended") return;
      this.ice = fresh;
      pc.setConfiguration?.({ ...(pc.getConfiguration?.() ?? {}), ...rtcConfiguration(fresh) });
    } catch {
      /* @silent:parse — the refresh failed (rate limit, network); the restart
         still runs on the credential we have. */
    }
  }

  /**
   * Who is speaking, for the movement around their photo. From getStats()
   * rather than an analyser: a second AudioContext on a live call can move a
   * phone's sound from the earpiece to the speaker. Never throws.
   */
  async voiceLevels(): Promise<VoiceLevels> {
    try {
      const levels = readVoiceLevels(await this.pc?.getStats?.());
      return this.localMuted ? { ...levels, me: 0 } : levels;
    } catch {
      /* @silent:parse — no reading means no movement. */
      return { me: 0, peer: 0 };
    }
  }

  /** What the connection says of itself, for a screen that is shared beside it
   *  (pair-show.ts): it gives way to the voice that is heard here. */
  async report(): Promise<unknown> {
    try {
      return await this.pc?.getStats?.();
    } catch {
      /* @silent:parse — no reading: the next one is half a second away. */
      return null;
    }
  }

  /** The quality sampler: jitter, RTT and loss from getStats(). Never throws. */
  private startStats() {
    if (this.statsTimer || !this.pc?.getStats) return;
    const tick = async () => {
      try {
        const report = await this.pc!.getStats!();
        const sample = this.statsWindow.read(report);
        this.quality = sample;
        this.events.onQuality?.(sample);
        const hint = playoutDelayForSample(sample);
        if (hint !== null) {
          for (const receiver of this.pc?.getReceivers?.() || []) {
            try {
              receiver.playoutDelayHint = hint;
            } catch {
              /* @silent:parse — a non-standard property the browser refuses;
                 its own buffer stays. */
            }
          }
        }
      } catch {
        /* @silent:parse — a failed stats read changes nothing visible; the
           next tick tries again. */
      }
    };
    this.statsTimer = setInterval(() => void tick(), STATS_INTERVAL_MS);
  }

  private clearStats() {
    if (this.statsTimer) clearInterval(this.statsTimer);
    this.statsTimer = null;
  }

  /**
   * Build the filtered graph and swap the outgoing track onto it with
   * replaceTrack (no renegotiation). The recorder keeps tapping the raw
   * stream. If the filter turns out to send silence, fall back (audit E5).
   */
  private async attachNoise(): Promise<NoiseFilterStatus> {
    const stream = this.localStream;
    if (!stream) return "off";
    if (this.noiseStatus === "on") return "on";
    const { applyNoiseSuppression } = await import("./noise-suppression");
    // stop() can run during either await (dial → immediate hang-up).
    if (this.localStream !== stream) return "off";
    const context = this.noiseContext;
    const result = await applyNoiseSuppression(stream, context ? { createContext: () => context } : {}, {
      onSilent: () => void this.silentFilter(),
    });
    if (this.localStream !== stream) {
      result.stop();
      return "off";
    }
    if (result.status !== "on") {
      this.noiseStatus = "unavailable";
      this.noiseReason = result.reason;
      this.events.onNoiseFilter?.("unavailable", result.reason);
      return "unavailable";
    }
    // A microphone swap that started while the graph was building owns the
    // sender; once it settles this graph is on the old microphone: drop it.
    await this.afterMicSwap();
    if (this.localStream !== stream) {
      result.stop();
      return "off";
    }
    this.noiseStop = result.stop;
    const filteredTrack = result.stream.getAudioTracks()[0];
    if (filteredTrack) {
      try {
        await this.send(filteredTrack);
      } catch {
        // Keep the raw track rather than a track nothing is sending.
        result.stop();
        this.noiseStop = null;
        this.noiseStatus = "unavailable";
        this.noiseReason = "init_failed";
        this.events.onNoiseFilter?.("unavailable", "init_failed");
        return "unavailable";
      }
    }
    this.noiseStatus = "on";
    this.noiseReason = null;
    this.events.onNoiseFilter?.("on", null);
    return "on";
  }

  /** The filter sent silence over speech: back to the raw microphone. */
  private async silentFilter(): Promise<void> {
    if (this.noiseStatus !== "on") return;
    await this.detachNoise();
    this.noiseStatus = "unavailable";
    this.noiseReason = "silent_output";
    this.events.onNoiseFilter?.("unavailable", "silent_output");
  }

  /** Back to the raw mic (the overlay switch, a silent filter, teardown). */
  private async detachNoise(): Promise<void> {
    // After a swap in flight, so the raw track put back is the current one.
    await this.afterMicSwap();
    this.noiseStop?.();
    this.noiseStop = null;
    if (this.originalTrack) {
      try {
        await this.send(this.originalTrack);
      } catch {
        /* @silent:teardown — the connection or sender is going away. */
      }
    }
  }

  private fail(reason: string) {
    if (this.failed) return;
    this.failed = true;
    this.events.onFailed?.(reason);
  }

  private clearIceGrace() {
    if (this.iceGraceTimer) clearTimeout(this.iceGraceTimer);
    this.iceGraceTimer = null;
  }

  private startClock() {
    this.clearTimers();
    let elapsed = Math.floor((this.resumed?.sinceMs ?? 0) / 1000);
    this.tickTimer = setInterval(() => {
      elapsed += 1;
      this.events.onTick?.(elapsed);
      if (!this.warnSent && elapsed >= MAX_CALL_WARN_S) {
        this.warnSent = true;
        this.events.onWarnMaxDuration?.();
      }
      if (elapsed >= MAX_CALL_S) {
        this.events.onMaxDuration?.();
        this.stop();
      }
    }, 1000);
  }

  private clearTimers() {
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.warnTimer) clearTimeout(this.warnTimer);
    if (this.endTimer) clearTimeout(this.endTimer);
    this.tickTimer = this.warnTimer = this.endTimer = null;
  }
}

/**
 * An <audio> element for the remote voice, created and started inside the
 * dial/answer click (audit E4). Autoplay rules (iOS above all) let an element
 * play later only if the person started it; there is nothing to play yet, so
 * it plays an empty stream. Null where there is no Audio (tests, SSR).
 */
export function primeRemoteAudio(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  try {
    const el = new Audio();
    el.autoplay = true;
    el.setAttribute("playsinline", "");
    if (typeof MediaStream !== "undefined") el.srcObject = new MediaStream();
    const started = el.play();
    if (started && typeof started.catch === "function") {
      started.catch(() => {
        /* @silent:teardown — nothing to play yet; the element is primed either way. */
      });
    }
    return el;
  } catch {
    /* @silent:teardown — no audio element here; the engine makes its own. */
    return null;
  }
}

/**
 * The noise filter's AudioContext, created at 48 kHz (RNNoise's rate) and
 * resumed inside the gesture (audit E5). A context made later, after an
 * await, starts suspended on most browsers and sends silence.
 */
export function primeNoiseContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  let ctx: AudioContext;
  try {
    ctx = new Ctor({ sampleRate: 48_000 });
  } catch {
    try {
      ctx = new Ctor();
    } catch {
      /* @silent:teardown — no context: the filter reports "unavailable". */
      return null;
    }
  }
  void ctx.resume().catch(() => {
    /* @silent:teardown — the filter checks the state and reports "suspended". */
  });
  return ctx;
}

/**
 * Read one RTCStatsReport into the three numbers the dot and the buffer want.
 *
 * Written defensively because the report is a browser-shaped object whose
 * members vary by version: `candidate-pair` carries the RTT in SECONDS,
 * `inbound-rtp` the jitter in seconds and the packet counters as integers, and
 * any of them may be absent on the first samples of a call. A missing number
 * stays null — the dot then falls back on the ones it has rather than reading a
 * zero, which would render a dead link as perfect.
 */
export function readStats(report: unknown): QualitySample {
  const entries: Array<Record<string, unknown>> = [];
  const anyReport = report as { forEach?: (cb: (v: unknown) => void) => void } | null;
  if (anyReport && typeof anyReport.forEach === "function") {
    anyReport.forEach((v) => entries.push(v as Record<string, unknown>));
  } else if (Array.isArray(report)) {
    entries.push(...(report as Array<Record<string, unknown>>));
  }

  let rttMs: number | null = null;
  let jitterMs: number | null = null;
  let lossPct: number | null = null;

  for (const e of entries) {
    const type = String(e.type || "");
    if (type === "candidate-pair") {
      const candidateRtt = Number(e.currentRoundTripTime);
      // Prefer the nominated/succeeded pair; fall back to any pair that
      // reports one, since some browsers do not set `nominated`.
      const usable = e.nominated === true || e.state === "succeeded" || rttMs === null;
      if (usable && Number.isFinite(candidateRtt) && candidateRtt > 0) {
        rttMs = Math.round(candidateRtt * 1000);
      }
    } else if (type === "inbound-rtp" && String(e.kind || "audio") === "audio") {
      const jitter = Number(e.jitter);
      if (Number.isFinite(jitter)) jitterMs = Math.round(jitter * 1000);
      const lost = Number(e.packetsLost);
      const received = Number(e.packetsReceived);
      if (Number.isFinite(lost) && Number.isFinite(received) && lost + received > 0) {
        lossPct = Number(((Math.max(0, lost) / (lost + received)) * 100).toFixed(2));
      }
    }
  }

  return { state: qualityFor({ rttMs, jitterMs, lossPct }), rttMs, jitterMs, lossPct };
}

/** The audio packets that arrived and the ones that did not, since the call
 *  began: the browser's own counters. Null before there is a stream. */
function packetTotals(report: unknown): { lost: number; received: number } | null {
  let out: { lost: number; received: number } | null = null;
  const add = (v: unknown) => {
    const e = v as Record<string, unknown>;
    if (String(e.type || "") !== "inbound-rtp" || String(e.kind || "audio") !== "audio") return;
    const lost = Number(e.packetsLost);
    const received = Number(e.packetsReceived);
    if (Number.isFinite(lost) && Number.isFinite(received)) out = { lost, received };
  };
  (report as { forEach?: (cb: (v: unknown) => void) => void } | null)?.forEach?.(add);
  return out;
}

/**
 * readStats() over the last QUALITY_WINDOW_MS (owner, 29/12/2026).
 *
 * The packet counters only ever grow, so read on their own they answer for the
 * whole call: a very bad minute after ten good ones still came out "fair". The
 * loss here is what the counters gained since the reading ten seconds ago. The
 * round trip and the jitter are the browser's current values already.
 */
export class StatsWindow {
  private seen: Array<{ at: number; lost: number; received: number }> = [];

  read(report: unknown, now = Date.now()): QualitySample {
    const sample = readStats(report);
    const totals = packetTotals(report);
    if (!totals) return sample;
    const last = this.seen[this.seen.length - 1];
    // Counters that went back are a new stream's: what came before is not its.
    if (last && totals.received < last.received) this.seen = [];
    // The newest reading that is a whole window old is where the count starts.
    while (this.seen.length > 1 && this.seen[1].at <= now - QUALITY_WINDOW_MS) this.seen.shift();
    const from = this.seen[0];
    this.seen.push({ at: now, ...totals });
    if (!from) return sample;
    const lost = Math.max(0, totals.lost - from.lost);
    const expected = lost + (totals.received - from.received);
    let lossPct: number | null = null;
    if (expected > 0) lossPct = Number(((lost / expected) * 100).toFixed(2));
    // A whole window with nothing in it is not a clean sheet: nothing arrives.
    else if (now - from.at >= QUALITY_WINDOW_MS) lossPct = 100;
    return { ...sample, lossPct, state: qualityFor({ ...sample, lossPct }) };
  }
}

/** How loud each side is right now, 0 to 1, as the browser measures it. */
export type VoiceLevels = { me: number; peer: number };

/**
 * Both sides' loudness from one getStats() report: `media-source` is this
 * microphone, `inbound-rtp` is what arrives. A browser that reports neither
 * gives two zeros, and the call screen is simply still.
 */
export function readVoiceLevels(report: unknown): VoiceLevels {
  const out: VoiceLevels = { me: 0, peer: 0 };
  const any = report as { forEach?: (cb: (v: unknown) => void) => void } | null;
  any?.forEach?.((v) => {
    const e = v as Record<string, unknown>;
    if (String(e.kind || "audio") !== "audio") return;
    const level = Number(e.audioLevel);
    if (!Number.isFinite(level)) return;
    if (e.type === "media-source") out.me = Math.max(out.me, level);
    else if (e.type === "inbound-rtp") out.peer = Math.max(out.peer, level);
  });
  return out;
}

/** The mic, once. The constraints are the baseline (guide §4.3): a call on
 *  an open floor without echoCancellation is feedback, and feedback is how
 *  "better than WhatsApp" dies in the first five minutes of a trial.
 *  `deviceId` asks for exactly that input device, with the same baseline
 *  (switchMicrophone); it rejects rather than fall back to another device. */
export async function openMic(deviceId?: string): Promise<MediaStream> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("no-media-device");
  }
  if (!deviceId) return navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
  return navigator.mediaDevices.getUserMedia({
    audio: { ...(MIC_CONSTRAINTS.audio as MediaTrackConstraints), deviceId: { exact: deviceId } },
    video: false,
  });
}
