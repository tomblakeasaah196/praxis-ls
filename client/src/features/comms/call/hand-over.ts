/**
 * A call of two becomes a group while they talk (guide §3.7, §7.2).
 *
 * For a few seconds this device is on both: it sends its voice to the other
 * person directly AND into the room, and it hears them on both ways. Only one of
 * the two is let through at a time: the direct one, until their first sound has
 * arrived in the room.
 *
 * Both ways end in an ordinary player, and the switch turns one up and the other
 * down. So the sound stays where the person had it (the earpiece, a chosen
 * loudspeaker), which a mix made in an AudioContext would not. What the context
 * is used for is listening: it reads the room's player a hundred times a second,
 * and is heard by nobody.
 */
import { callAudioContext } from "./call-awake";
import type { CallEngine } from "./call-engine";
import type { RoomEngine } from "./room-engine";

const LOOK_MS = 10;
/** Anything above this is sound that arrived, and not a player that waits. */
const SOUND = 0.0001;
/** Somebody muted or quiet gives none: then the room is theirs after this. */
export const LONGEST_WAIT_MS = 3_000;
/** The room is turned up first: a word is heard twice for this long, never lost. */
export const BOTH_MS = 20;

type Ears = { track: MediaStreamTrack; since: number; heard: () => boolean; close: () => void };

export class HandOver {
  private timer: ReturnType<typeof setInterval> | null;
  private ears: Ears | null = null;
  /** They are heard from the room now. */
  switched = false;

  constructor(
    private readonly direct: CallEngine,
    private readonly room: Pick<RoomEngine, "hush" | "voiceOf">,
    /** The other person of the call of two. */
    private readonly them: string,
  ) {
    room.hush(them, true);
    this.timer = setInterval(() => this.look(), LOOK_MS);
  }

  private look(): void {
    const track = this.room.voiceOf(this.them);
    if (!track) return;
    if (this.ears?.track !== track) {
      this.ears?.close();
      this.ears = listenTo(track);
    }
    if (this.ears.heard() || Date.now() - this.ears.since >= LONGEST_WAIT_MS) this.switchNow();
  }

  switchNow(): void {
    if (this.switched) return;
    this.switched = true;
    this.rest();
    this.room.hush(this.them, false);
    setTimeout(() => {
      if (this.switched) this.hearDirect(false);
    }, BOTH_MS);
  }

  /** The group did not come about: the call of two is heard as before. */
  undo(): void {
    this.rest();
    this.switched = false;
    this.hearDirect(true);
  }

  private hearDirect(on: boolean): void {
    if (this.direct.audioElement) this.direct.audioElement.muted = !on;
  }
  private rest(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.ears?.close();
    this.ears = null;
  }
}

function listenTo(track: MediaStreamTrack): Ears {
  const since = Date.now();
  const deaf: Ears = { track, since, heard: () => false, close: () => {} };
  const context = callAudioContext();
  if (!context) return deaf;
  try {
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    return {
      track,
      since,
      heard: () => {
        analyser.getFloatTimeDomainData(samples);
        return samples.some((s) => Math.abs(s) > SOUND);
      },
      close: () => source.disconnect(),
    };
  } catch {
    /* @silent:teardown — it cannot be listened to: three seconds decide. */
    return deaf;
  }
}
