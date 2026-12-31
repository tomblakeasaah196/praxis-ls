/**
 * Call recorder — one side of one call, as a series of complete audio files
 * (doc/SMART_COMMS_CALLS_AUDIT.md A3).
 *
 * A MediaRecorder started with a timeslice writes the container header into
 * its FIRST chunk only, so any later slice of that stream is undecodable on its
 * own. This recorder therefore starts a new MediaRecorder at every part
 * boundary (on the same track, before the old one stops, so no audio falls in
 * between): every part is a whole file with its own header, and each is
 * transcribed as soon as it is uploaded.
 *
 * WITHIN a part it does take slices, one every two seconds (owner, 29/12/2026,
 * point 16). They are never sent alone. They are kept as they come
 * (`onPiece`), so that a page that crashes or is refreshed loses two seconds
 * instead of up to two minutes: joined in their order they are the part, because
 * the recorder that wrote them was never stopped in between.
 *
 * WHEN each part began is kept with it, counted from the answer, and in a group
 * from the moment the second person came in. A hold or a return leaves time that
 * nobody recorded, and the voices of a call are only in step if that is counted.
 *
 * Nothing here touches the network. A closed part is handed to `onPart` (the
 * durable upload outbox, call-upload-outbox.ts), so hanging up never waits on
 * an upload and a part survives a closed tab.
 */

import type { CallSpeaker } from "@/lib/smartcomm-api";

/** A part's length: the 120 s the server expects, cut by the recorder itself. */
export const PART_TARGET_MS = 120_000;
/** How much of the part being recorded a crash may cost. */
export const PIECE_MS = 2_000;
/** Mono Opus at this rate is ~240 KB a minute; browsers default far higher. */
export const RECORDER_BITS_PER_SECOND = 32_000;
/** The server's per-part ceiling. A bigger part is a device fault, not audio. */
export const MAX_PART_BYTES = 12 * 1024 * 1024;
/**
 * How many times one recording may move to another microphone (`retarget`).
 * Each move closes a part early, and the server takes at most 60 parts a side:
 * a 30-minute call cuts 15 on the timer, so 40 moves cannot reach the ceiling.
 * Past it the recorder stays on the microphone it has.
 */
export const MAX_RETARGETS = 40;
/** The server's ceiling for one side, across every page and device of the call;
 *  in a group, for each time its person comes in. */
export const MAX_PARTS = 60;

export type RecorderPart = {
  /** 1-based, in the order they were begun. */
  index: number;
  blob: Blob;
  /** When it began, in ms from the answer. */
  startedMs: number;
  /** Measured from when the part started to when it was stopped. */
  durationMs: number;
  mimeType: string;
};

/** A slice of the part being recorded: worth something only with the others. */
export type RecorderPiece = Omit<RecorderPart, "durationMs"> & {
  /** Its place in the part, from 0. */
  n: number;
  /** How long the part was when this was written. */
  atMs: number;
};

export type RecorderDeps = {
  /** Keep a slice, in case this page does not live to close the part. */
  onPiece?: (piece: RecorderPiece) => void;
  /** How long ago the call was answered, in ms. */
  callMs?: () => number;
  /** Take a closed part (persist it, queue its upload). */
  onPart: (part: RecorderPart) => void | Promise<void>;
  /** A part that could not be kept (too large, or the device produced nothing usable). */
  onLost?: (index: number) => void;
  onRecorder?: (recorder: MediaRecorder | null) => void;
  now?: () => number;
  partMs?: number;
};

/** The container the browser will actually give us, in preference order. */
export function pickMimeType(): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  const MR = typeof MediaRecorder !== "undefined" ? MediaRecorder : null;
  if (!MR || typeof MR.isTypeSupported !== "function") return "";
  return candidates.find((t) => MR.isTypeSupported(t)) || "";
}

type Segment = {
  rec: MediaRecorder;
  index: number;
  chunks: Blob[];
  startedAt: number;
  startedMs: number;
  stopped: Promise<void>;
};

/**
 * The track the recorder records: a clone of the call's microphone, asked to
 * be mono. A clone so the recorder can stop its own track at the end without
 * touching the call's, and so the constraint never reaches the call's audio.
 */
async function recordingStream(stream: MediaStream): Promise<{ stream: MediaStream; own: MediaStreamTrack | null }> {
  const track = typeof stream.getAudioTracks === "function" ? stream.getAudioTracks()[0] : undefined;
  if (!track || typeof track.clone !== "function" || typeof MediaStream === "undefined") {
    return { stream, own: null };
  }
  const own = track.clone();
  if (own.readyState === "ended") {
    // A device that will not share its capture: record the call's own track.
    own.stop();
    return { stream, own: null };
  }
  try {
    await own.applyConstraints({ channelCount: 1 });
  } catch {
    /* @silent:teardown — a device that cannot be asked for mono records what it
       has; the bitrate cap still bounds the size. */
  }
  return { stream: new MediaStream([own]), own };
}

/**
 * Lifecycle: `arm(stream)` when media is up → a part closes every
 * PART_TARGET_MS, and at every hold → `finish()` on hang-up closes the last one.
 * Every method is safe to call twice and after `finish()`.
 */
export class CallRecorder {
  readonly callId: string;
  readonly side: CallSpeaker;
  readonly language: "en" | "fr";
  private deps: RecorderDeps;
  private stream: MediaStream | null = null;
  private ownTrack: MediaStreamTrack | null = null;
  private mimeType = "";
  private current: Segment | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Closes run one after another, so part numbers follow recording order. */
  private closing: Promise<void> = Promise.resolve();
  /** The highest number begun, by this recorder or by an earlier page. */
  private parts: number;
  private lost = 0;
  private armed = false;
  private stopped = false;
  private retargets = 0;
  private muted = false;
  private held = false;

  constructor(opts: {
    callId: string;
    side: CallSpeaker;
    language: "en" | "fr";
    deps: RecorderDeps;
    /** The first number that is free: not 1 when this call was recorded before
     *  the page was refreshed, or on another device. */
    firstPart?: number;
  }) {
    this.parts = (opts.firstPart ?? 1) - 1;
    this.callId = opts.callId;
    this.side = opts.side;
    this.language = opts.language;
    this.deps = opts.deps;
  }

  private now(): number {
    return this.deps.now ? this.deps.now() : Date.now();
  }

  /**
   * Mute, for the recording (owner, 29/12/2026). The call's Mute disables its
   * own track; this recorder records a clone, which went on hearing the room.
   * The clone is disabled with it, so the recording holds silence for that time
   * and its length stays in step with the call.
   */
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.followMute();
  }

  private followMute(): void {
    if (this.ownTrack) this.ownTrack.enabled = !this.muted;
  }

  /** Parts that could not be kept. */
  get lostParts(): number {
    return this.lost;
  }

  get isRecording(): boolean {
    return !!this.current && this.current.rec.state === "recording";
  }

  /** The highest part begun so far: after `finish()`, the side's declared count. */
  get partCount(): number {
    return this.parts;
  }

  /**
   * Start recording the local side. Rejects when the browser has no
   * MediaRecorder; the call is unaffected and the side declares zero parts.
   */
  async arm(stream: MediaStream): Promise<void> {
    if (this.armed || this.stopped) return;
    if (typeof MediaRecorder === "undefined") throw new Error("no-media-recorder");
    this.armed = true;
    const source = await recordingStream(stream);
    this.stream = source.stream;
    this.ownTrack = source.own;
    this.followMute();
    if (this.stopped) {
      this.ownTrack?.stop();
      return;
    }
    this.mimeType = pickMimeType();
    if (this.held) return;
    this.current = this.startSegment();
    this.schedule();
  }

  private startSegment(): Segment {
    const rec = new MediaRecorder(this.stream as MediaStream, {
      ...(this.mimeType ? { mimeType: this.mimeType } : {}),
      audioBitsPerSecond: RECORDER_BITS_PER_SECOND,
    });
    const index = this.parts + 1;
    const startedAt = this.now();
    const startedMs = Math.max(0, Math.round(this.deps.callMs?.() ?? 0));
    const chunks: Blob[] = [];
    rec.ondataavailable = (e: BlobEvent) => {
      if (!e.data || !e.data.size) return;
      chunks.push(e.data);
      this.deps.onPiece?.({
        index, n: chunks.length - 1, blob: e.data, startedMs, atMs: this.now() - startedAt,
        mimeType: e.data.type || this.mimeType || "audio/webm",
      });
    };
    const stopped = new Promise<void>((resolve) => {
      rec.onstop = () => resolve();
      rec.onerror = () => resolve();
    });
    rec.start(PIECE_MS);
    this.parts = index;
    this.deps.onRecorder?.(rec);
    return { rec, index, chunks, startedAt, startedMs, stopped };
  }

  private schedule(): void {
    this.timer = setTimeout(() => this.rotate(), this.deps.partMs ?? PART_TARGET_MS);
  }

  /**
   * The call moved to another microphone (call-engine.ts switchMicrophone):
   * record the new one from here on.
   *
   * A MediaRecorder cannot follow that move. It records the tracks its stream
   * had when it started, and the clone it holds is of the OLD microphone,
   * which would go on capturing the old input device for the rest of the
   * call. So the move is a part boundary, the same shape as the timed one:
   * a new recorder starts on a clone of the new microphone before the old one
   * stops, and the part that closes is a complete file like every other. The
   * 120 s timer restarts from the move.
   *
   * Fail safe: where the new microphone cannot be recorded (or the move
   * budget is spent) this resolves false and the recorder carries on with the
   * clone it has. Never rejects.
   */
  async retarget(stream: MediaStream): Promise<boolean> {
    if (!this.armed || this.stopped || (!this.current && !this.held)) return false;
    if (this.retargets >= MAX_RETARGETS || this.parts >= MAX_PARTS) return false;
    const source = await recordingStream(stream);
    if (!this.stopped && this.held && !this.current) {
      // On hold nothing is being recorded: the next part is on the new one.
      this.ownTrack?.stop();
      this.stream = source.stream;
      this.ownTrack = source.own;
      this.followMute();
      return true;
    }
    if (this.stopped || !this.current) {
      source.own?.stop();
      return false;
    }
    const old = this.current;
    const oldTrack = this.ownTrack;
    const oldStream = this.stream;
    this.stream = source.stream;
    // Before the new recorder starts: not a word of a muted room in it.
    if (source.own) source.own.enabled = !this.muted;
    let next: Segment;
    try {
      next = this.startSegment();
    } catch {
      /* @silent:teardown — the new microphone will not record: the recorder
         that is running keeps going on the clone it has. */
      this.stream = oldStream;
      source.own?.stop();
      return false;
    }
    this.retargets += 1;
    this.ownTrack = source.own;
    this.followMute();
    this.current = next;
    if (this.timer) clearTimeout(this.timer);
    this.schedule();
    this.close(old);
    // The old clone is released once its recorder has delivered its part.
    void old.stopped.then(() => oldTrack?.stop());
    return true;
  }

  /**
   * On hold nothing is recorded, on either side (owner, 29/12/2026, point 17).
   * The part closes, and the first one after the hold says when it began.
   */
  hold(on: boolean): void {
    if (this.stopped || on === this.held) return;
    this.held = on;
    if (!this.armed) return;
    if (on) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      const old = this.current;
      this.current = null;
      if (old) this.close(old);
      return;
    }
    if (this.current || !this.stream) return;
    try {
      if (this.parts >= MAX_PARTS) throw new Error("no part numbers left");
      this.current = this.startSegment();
      this.schedule();
    } catch {
      // This side is not recorded from here on: it is said, never thrown.
      this.lost += 1;
      this.deps.onLost?.(this.parts + 1);
    }
  }

  /** A part boundary: the next recorder is running before this one stops. */
  private rotate(): void {
    if (this.stopped || !this.current) return;
    // No numbers left: this part goes on, which loses nothing.
    if (this.parts >= MAX_PARTS) return;
    const old = this.current;
    try {
      this.current = this.startSegment();
    } catch {
      /* @silent:teardown — the track ended (device unplugged); the part that
         is closing below is the last one this recorder can make. */
      this.current = null;
    }
    if (this.current) this.schedule();
    this.close(old);
  }

  private close(seg: Segment): void {
    const stoppedAt = this.now();
    try {
      if (seg.rec.state !== "inactive") seg.rec.stop();
    } catch {
      /* @silent:teardown — a recorder the browser already stopped has
         delivered its data; the wait below resolves on its own event. */
    }
    this.closing = this.closing.then(async () => {
      await seg.stopped;
      const blob = new Blob(seg.chunks, { type: seg.chunks[0]?.type || this.mimeType || "audio/webm" });
      const { index } = seg;
      if (!blob.size) {
        // Nothing was in it. As the last one, its number is not declared.
        if (index === this.parts) this.parts -= 1;
        return;
      }
      if (blob.size > MAX_PART_BYTES) {
        this.lost += 1;
        this.deps.onLost?.(index);
        return;
      }
      try {
        await this.deps.onPart({
          index,
          blob,
          startedMs: seg.startedMs,
          durationMs: Math.max(0, stoppedAt - seg.startedAt),
          mimeType: blob.type,
        });
      } catch {
        // Counted, never thrown: one part that could not be queued must not
        // stop the parts after it.
        this.lost += 1;
        this.deps.onLost?.(index);
      }
    });
  }

  /**
   * Stop recording and close the last part. Resolves once every part has been
   * handed over; the caller never has to wait for this before hanging up.
   */
  async finish(): Promise<{ parts: number; lost: number }> {
    if (!this.stopped) {
      this.stopped = true;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      const seg = this.current;
      this.current = null;
      if (seg) this.close(seg);
      this.deps.onRecorder?.(null);
    }
    await this.closing;
    this.ownTrack?.stop();
    return { parts: this.parts, lost: this.lost };
  }
}
