/**
 * This device's microphone in a group call: open, muted, filtered, moved to
 * another device. The room (room-engine.ts) sends a copy of what comes out.
 *
 * `out` is the track to send: the raw microphone or the yard filter's. When it
 * becomes another one, `send` puts it in the room, and only then is the old one
 * released: a failure at any step leaves the call as it was.
 *
 * LENT: while a call of two becomes a group, its engine still owns the
 * microphone and the filter, and lends the group its sound. Two filters on one
 * microphone would cost a small computer its calm, so this one waits for its turn.
 */
import { openMic, type NoiseFilterReason, type NoiseFilterStatus } from "./call-engine";

type Deps = {
  /** Something else is to be sent from now on. Rejects when the room refuses it. */
  send: (track: MediaStreamTrack) => Promise<void>;
  /** This is the raw microphone from now on: a recorder follows it. */
  onStream: (stream: MediaStream) => void;
  onNoise: (status: NoiseFilterStatus, reason: NoiseFilterReason | null) => void;
};

export class RoomMic {
  private raw: MediaStream | null = null;
  private lent: MediaStreamTrack | null = null;
  private filtered: { track: MediaStreamTrack; stop: () => void } | null = null;
  private device: string | null = null;
  private swapping: Promise<boolean> | null = null;
  private over = false;
  private isMuted = false;
  private context: AudioContext | null = null;
  noiseWanted = false;
  noise: { status: NoiseFilterStatus; reason: NoiseFilterReason | null } = { status: "off", reason: null };

  constructor(private readonly d: Deps) {}

  /** What the recorder and the watch on the microphone read: the raw one. */
  get stream(): MediaStream | null {
    return this.raw;
  }
  get track(): MediaStreamTrack | null {
    return this.raw?.getAudioTracks()[0] ?? null;
  }
  get out(): MediaStreamTrack | null {
    return this.lent ?? this.filtered?.track ?? this.track;
  }
  get deviceId(): string | null {
    if (this.device) return this.device;
    const id = this.track?.getSettings?.().deviceId;
    return typeof id === "string" && id ? id : null;
  }

  /** The microphone this call has from now on. The filter follows when wanted. */
  async take(stream: MediaStream, { device = null, context = null }: { device?: string | null; context?: AudioContext | null } = {}): Promise<void> {
    if (this.over) return stream.getTracks().forEach((t) => t.stop());
    this.raw = stream;
    this.device = device;
    this.context = context;
    this.applyMute();
    this.d.onStream(stream);
    if (this.lent) {
      this.lent = null;
      await this.d.send(this.track!).catch(notSent);
    }
    if (this.noiseWanted) void this.filter();
  }

  /** The sound of a call that is still going on beside this one. */
  borrow(track: MediaStreamTrack): void {
    this.lent = track;
  }

  /** The raw microphone gives nothing, so nothing that reads it does: the
   *  filter, the room, a recorder. */
  setMuted(muted: boolean): void {
    this.isMuted = muted;
    this.applyMute();
  }
  private applyMute(): void {
    if (this.track) this.track.enabled = !this.isMuted;
  }

  async setNoise(on: boolean, context: AudioContext | null = null): Promise<void> {
    this.noiseWanted = on;
    if (context) this.context = context;
    if (on) return this.filter();
    this.unfilter();
    this.say("off", null);
    if (this.track && !this.lent) await this.d.send(this.track).catch(notSent);
  }

  /**
   * Open a microphone and put it in: the one chosen, or the same one again after
   * the device took it away. False, and nothing has changed, when that failed.
   */
  async swap(deviceId: string | null, context: AudioContext | null = null): Promise<boolean> {
    const old = this.raw;
    if (!old || this.over || this.swapping) {
      close(context);
      return false;
    }
    this.swapping = this.swapNow(old, deviceId, context);
    try {
      return await this.swapping;
    } finally {
      this.swapping = null;
    }
  }
  /** The same device if it is still there, else the one the system gives. */
  async reopen(): Promise<boolean> {
    return (this.device !== null && (await this.swap(this.device))) || this.swap(null);
  }

  private async swapNow(old: MediaStream, deviceId: string | null, context: AudioContext | null): Promise<boolean> {
    let fresh: MediaStream | null = null;
    try {
      fresh = await openMic(deviceId ?? undefined);
      const track = fresh.getAudioTracks()[0];
      if (!track || this.over || this.raw !== old) throw new Error("call moved on");
      track.enabled = !this.isMuted;
      await this.d.send(track);
      if (this.over || this.raw !== old) throw new Error("call moved on");
    } catch {
      /* @silent:teardown — the device would not open, the room refused the
         track, or the call ended meanwhile. The old microphone was never
         released; the caller is told `false` and says so calmly. */
      fresh?.getTracks().forEach((t) => t.stop());
      close(context);
      return false;
    }
    const refilter = this.noiseWanted && this.noise.status !== "unavailable";
    this.unfilter();
    this.raw = fresh;
    if (deviceId) this.device = deviceId;
    // Muted or unmuted during the swap.
    this.applyMute();
    this.d.onStream(fresh);
    old.getTracks().forEach((t) => t.stop());
    if (this.context !== context) close(this.context);
    this.context = context;
    if (refilter) void this.filter();
    else close(context);
    return true;
  }

  /** Build the filter on this microphone and send what comes out of it. */
  private async filter(): Promise<void> {
    const stream = this.raw;
    if (!stream || this.filtered || this.lent) return;
    const { applyNoiseSuppression } = await import("./noise-suppression");
    const mine = () => !this.over && this.raw === stream && this.noiseWanted && !this.filtered;
    if (!mine()) return;
    const context = this.context;
    const made = await applyNoiseSuppression(stream, context ? { createContext: () => context } : {}, {
      onSilent: () => void this.silent(),
    });
    // A swap that began meanwhile owns the room's track until it has settled.
    while (this.swapping) await this.swapping;
    const track = made.stream.getAudioTracks()[0];
    if (!mine()) return made.stop();
    if (made.status !== "on" || !track) {
      made.stop();
      return this.say("unavailable", made.reason);
    }
    try {
      await this.d.send(track);
    } catch {
      /* @silent:teardown — the room would not have it: the raw one goes on. */
      made.stop();
      return this.say("unavailable", "init_failed");
    }
    if (!mine()) return made.stop();
    this.filtered = { track, stop: made.stop };
    this.say("on", null);
  }
  private unfilter(): void {
    this.filtered?.stop();
    this.filtered = null;
  }
  /** The filter sent silence over speech: back to the raw microphone. */
  private async silent(): Promise<void> {
    if (!this.filtered || !this.track) return;
    await this.d.send(this.track).catch(notSent);
    this.unfilter();
    this.say("unavailable", "silent_output");
  }
  private say(status: NoiseFilterStatus, reason: NoiseFilterReason | null): void {
    if (this.over) return;
    this.noise = { status, reason };
    this.d.onNoise(status, reason);
  }

  stop(): void {
    this.over = true;
    this.unfilter();
    this.lent = null;
    this.raw?.getTracks().forEach((t) => t.stop());
    this.raw = null;
    close(this.context);
    this.context = null;
  }
}

/* @silent:teardown — there is no room to put it in at this moment; the one that
   is entered next is given what is to be sent then. */
const notSent = () => {};

function close(context: AudioContext | null): void {
  if (context && context.state !== "closed") {
    void context.close().catch(() => {
      /* @silent:teardown — closing a context that is already closing. */
    });
  }
}
