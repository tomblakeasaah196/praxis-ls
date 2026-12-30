/**
 * Has the device taken the microphone away, and is it back? (Owner, 29/12/2026,
 * point 18.)
 *
 * A phone call, a WhatsApp call, another app or a dark screen stops the
 * microphone of a web page. The call goes on hold then, and comes off it by
 * itself. THE SIGN IS ALWAYS "THE MICROPHONE STOPPED", never "the page is
 * hidden": a computer keeps it running behind another window, and nothing
 * changes there.
 *
 * What says so, and on which device:
 *   the track     fires `mute` or `ended` (an iPhone; a headset pulled out)
 *   audioSession  says "interrupted" (Safari)
 *   exact silence on a phone or tablet whose page is out of view. Android says
 *                 nothing at all: it hands over zeros. In view, exact silence
 *                 alone is nothing: a headset's mute button looks the same.
 *
 * It reads a clone of the RAW microphone, which stays on while the person has
 * pressed Mute: their own Mute is never a hold.
 *
 * It asks again until the server has heard, because the network may be what is
 * missing. When the page leaves the screen the server is told at once and not
 * after three seconds: the phone may freeze the page right after.
 */

/** How often it looks. */
export const MIC_CHECK_MS = 500;
/** Taken for this long, and the call goes on hold. */
export const MIC_TAKEN_MS = 3_000;
/** Back in view for this long without a microphone, and it is opened again. */
export const MIC_REOPEN_MS = 1_000;
/** What the server has not answered is asked again after this. */
const ASK_AGAIN_MS = 3_000;
/** A look this late means the page was asleep. */
const ASLEEP_MS = 2_000;

/** `open`: it works as far as can be told; no sound was measured. */
export type MicReading = "taken" | "silent" | "sound" | "open";

type Deps = {
  /** The call's raw microphone, not the filter's output. */
  track: () => MediaStreamTrack | null;
  /** A phone or a tablet: the main pointer is a finger. */
  handheld: boolean;
  /** The call's running AudioContext (call-awake.ts), to measure sound with. */
  context: () => AudioContext | null;
  /** Tell the server. False when it said no and there is no use asking again. */
  hold: () => Promise<boolean>;
  resume: () => Promise<void>;
  /** The page left the screen (`mic`: and its microphone works), or is back. */
  view: (view: { out: boolean; mic?: boolean }) => void;
  /** Open the microphone again and put it in the call. */
  reopen: () => Promise<boolean>;
  /** Only a tap will bring it back: offer one. */
  needsTap: (on: boolean) => void;
};

type AudioSessionLike = { state?: string };
const audioSession = (): AudioSessionLike | undefined =>
  (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;

/* @silent:teardown — a context that may not start yet: the track's own word is
   what is left, and the next look asks again. */
const notYet = () => {};

/** Measures one track: did it give anything but zeros since the last look? */
class Meter {
  private readonly source: MediaStreamAudioSourceNode;
  private readonly analyser: AnalyserNode;
  private readonly samples: Float32Array<ArrayBuffer>;
  private readonly clone: MediaStreamTrack;
  private readAt = -1;

  constructor(private readonly context: AudioContext, readonly of: MediaStreamTrack) {
    this.clone = of.clone();
    this.clone.enabled = true;
    this.source = context.createMediaStreamSource(new MediaStream([this.clone]));
    this.analyser = context.createAnalyser();
    // More than half a second of sound: nothing falls between two looks.
    this.analyser.fftSize = 32_768;
    this.samples = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
  }
  /** Null when the context stands still, so that nothing was measured. */
  heard(): boolean | null {
    const now = this.context.currentTime;
    if (this.context.state !== "running" || now === this.readAt) return null;
    this.readAt = now;
    this.analyser.getFloatTimeDomainData(this.samples);
    return this.samples.some((s) => s !== 0);
  }
  close(): void {
    this.source.disconnect();
    this.clone.stop();
  }
}

export class MicWatch {
  private meter: Meter | null = null;
  private timer: ReturnType<typeof setInterval>;
  private lookedAt = Date.now();
  /** Since when it has been gone; since when it is wanted back in view. */
  private goneSince: number | null = null;
  private viewSince = Date.now();
  private away = false;
  /** The server will not put this call on hold. Until the microphone is back. */
  private refused = false;
  private askedAt = -Infinity;
  private asking = false;
  /** Opened again since the page came into view, and what is left is a tap. */
  private reopened = false;
  private tap = false;
  private saidOut = false;
  private saidMic = false;
  private over = false;

  constructor(private readonly d: Deps) {
    this.timer = setInterval(() => this.look(), MIC_CHECK_MS);
    if (d.handheld) document.addEventListener("visibilitychange", this.seen);
    navigator.mediaDevices?.addEventListener?.("devicechange", this.plugged);
    if (this.hidden) this.seen();
  }

  private get hidden(): boolean {
    return this.d.handheld && document.visibilityState === "hidden";
  }

  /** The server's word: is this person away from the call? */
  setAway(away: boolean): void {
    if (this.away === away) return;
    this.away = away;
    this.askedAt = -Infinity;
    this.goneSince = null;
    this.reopened = false;
    this.viewSince = Date.now();
    if (!away) this.wantTap(false);
  }

  /** The button that is there when the phone insists on a tap. Inside the tap. */
  async tapped(): Promise<void> {
    this.wantTap(false);
    const open = await this.d.reopen();
    if (this.over || !this.away) return;
    // They say they are back. A microphone that is still being used by another
    // app says otherwise.
    if (open && this.read() !== "taken") await this.d.resume();
    else this.wantTap(true);
  }

  /** This page is being closed or loaded again, which is not the same as being
   *  out of view: a new one comes back to the call, or nobody does, and a hold
   *  would keep the other person waiting for nothing. */
  pageGone(): void {
    if (this.saidOut) this.d.view({ out: false });
    this.stop();
  }

  stop(): void {
    this.over = true;
    clearInterval(this.timer);
    document.removeEventListener("visibilitychange", this.seen);
    navigator.mediaDevices?.removeEventListener?.("devicechange", this.plugged);
    this.meter?.close();
    this.meter = null;
  }

  /** Another microphone may be there now: worth one more look. */
  private readonly plugged = (): void => {
    this.reopened = false;
    this.viewSince = Date.now();
  };

  private readonly seen = (): void => {
    if (this.over) return;
    const { hidden } = this;
    this.viewSince = Date.now();
    this.goneSince = null;
    this.saidMic = false;
    this.reopened = false;
    this.lookedAt = Date.now();
    // Away already: the server has nothing to learn from it.
    if (!this.away || !hidden) {
      this.saidOut = hidden;
      this.d.view({ out: hidden });
    }
    // Measured from here on, by a context that is running now.
    if (hidden) this.read();
  };

  /** What the microphone gives. Measured only where it decides something. */
  private read(): MicReading {
    const track = this.d.track();
    const context = this.d.context();
    if (!track || track.readyState === "ended" || track.muted) return "taken";
    if (audioSession()?.state === "interrupted" || (context?.state as string) === "interrupted") return "taken";
    if (!this.d.handheld || (!this.away && !this.hidden)) {
      this.meter?.close();
      this.meter = null;
      return "open";
    }
    if (this.meter?.of !== track) {
      this.meter?.close();
      this.meter = null;
      if (!context) return "open";
      try {
        this.meter = new Meter(context, track);
      } catch {
        /* @silent:teardown — no measuring here: what the track says is left. */
      }
    }
    const heard = this.meter?.heard() ?? null;
    if (heard === null) {
      if (context?.state === "suspended") void context.resume().catch(notYet);
      return "open";
    }
    return heard ? "sound" : "silent";
  }

  private look(): void {
    const now = Date.now();
    const slept = now - this.lookedAt > ASLEEP_MS;
    this.lookedAt = now;
    // Nothing is known about the time the page was asleep: read again first.
    if (slept) {
      this.goneSince = null;
      this.viewSince = Math.max(this.viewSince, now);
    }
    const mic = this.read();
    if (this.away) this.waitForIt(mic, now);
    else this.watchIt(mic, now);
  }

  private watchIt(mic: MicReading, now: number): void {
    const gone = mic === "taken" || (mic === "silent" && this.hidden);
    if (!gone) {
      this.goneSince = null;
      this.refused = false;
      // Out of view and still heard: not a hold, and the server should know.
      if (mic === "sound" && this.hidden && !this.saidMic && now - this.viewSince >= MIC_TAKEN_MS) {
        this.saidMic = true;
        this.d.view({ out: true, mic: true });
      }
      return;
    }
    this.goneSince ??= now;
    const goneFor = now - this.goneSince;
    // In view, a lost microphone is looked for at once: one that was pulled out
    // and has another in its place is no hold.
    if (!this.hidden && goneFor >= MIC_REOPEN_MS && !this.reopened) void this.reopen();
    if (goneFor >= MIC_TAKEN_MS && !this.refused) {
      void this.ask(now, async () => {
        this.refused = !(await this.d.hold());
      });
    }
  }

  private waitForIt(mic: MicReading, now: number): void {
    // Silence is not sound: a phone gives zeros for as long as it keeps it.
    const back = mic === "sound" || (mic === "open" && !this.hidden);
    if (back) {
      this.wantTap(false);
      void this.ask(now, () => this.d.resume());
    } else if (!this.hidden && now - this.viewSince >= MIC_REOPEN_MS) {
      if (!this.reopened) void this.reopen();
      else if (now - this.viewSince >= MIC_REOPEN_MS * 2 && !this.asking) this.wantTap(true);
    }
  }

  private async reopen(): Promise<void> {
    this.reopened = true;
    this.viewSince = Date.now();
    await this.ask(Date.now(), async () => void (await this.d.reopen()), true);
    this.viewSince = Date.now();
  }

  /** One question at a time, and the same one not more often than it helps. */
  private async ask(now: number, what: () => Promise<void>, always = false): Promise<void> {
    if (this.asking || (!always && now - this.askedAt < ASK_AGAIN_MS)) return;
    this.asking = true;
    if (!always) this.askedAt = now;
    try {
      await what();
    } finally {
      this.asking = false;
    }
  }

  private wantTap(on: boolean): void {
    if (this.tap === on || this.over) return;
    this.tap = on;
    this.d.needsTap(on);
  }
}
