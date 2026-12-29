/**
 * Is the other side's voice arriving? (Owner, 29/12/2026, point 14e.)
 *
 * The browser's own word for the connection is late and can be wrong: it says
 * "connected" for seconds over a path that is gone, and "failed" about one that
 * an instant later works. What cannot be wrong is the count of packets that
 * arrived. A muted microphone still sends them (they hold silence), so a count
 * that stands still means the way between the two is broken.
 */

/** How often the count is read. */
export const SOUND_CHECK_MS = 500;
/** Nothing for this long and the call says Reconnecting. */
export const NO_SOUND_MS = 3_000;
/** Reconnecting for this long and the call is over: the network. */
export const GIVE_UP_MS = 30_000;
/** A reading this late means the page was not running: a phone asleep, a frozen
 *  tab. A hidden page's timers come once a second, which is not late. */
const ASLEEP_MS = 2_000;

/** `quiet`: nothing since the last reading, too early to say more. */
export type SoundVerdict = "sound" | "quiet" | "lost" | "over";

export class SoundWatch {
  private packets = 0;
  /** Since when there has been no sound, not counting the time asleep. */
  private quietSince: number;
  private readAt: number;

  /** `lost`: this side is only just back on a call and has no sound yet, so it
   *  starts out reconnecting. */
  constructor(now = Date.now(), lost = false) {
    this.readAt = now;
    this.quietSince = lost ? now - NO_SOUND_MS : now;
  }

  /** The other side's connection is a new one, and counts from zero again. */
  startAgain(): void {
    this.packets = 0;
  }

  /** A reading while the call is on hold: nobody is meant to be heard, so it
   *  judges nothing. Three seconds count again from here. */
  skip(packets: number | null, now = Date.now()): void {
    this.packets = Math.max(this.packets, packets ?? 0);
    this.quietSince = this.readAt = now;
  }

  /** One reading of the packets that arrived so far; null when there is none. */
  read(packets: number | null, now = Date.now()): SoundVerdict {
    const gap = now - this.readAt;
    this.readAt = now;
    if (packets !== null && packets > this.packets) {
      this.packets = packets;
      this.quietSince = now;
      return "sound";
    }
    // The page was asleep: nothing could be read, and nothing is known about
    // that time. The next readings decide.
    if (gap > ASLEEP_MS) this.quietSince += gap - SOUND_CHECK_MS;
    const quiet = now - this.quietSince;
    if (quiet >= NO_SOUND_MS + GIVE_UP_MS) return "over";
    return quiet >= NO_SOUND_MS ? "lost" : "quiet";
  }
}

/** The audio packets that arrived so far, from getStats(); null for none yet. */
export function packetsReceived(report: unknown): number | null {
  let out: number | null = null;
  (report as { forEach?: (cb: (v: unknown) => void) => void } | null)?.forEach?.((v) => {
    const e = v as Record<string, unknown>;
    if (e.type !== "inbound-rtp" || String(e.kind || "audio") !== "audio") return;
    const n = Number(e.packetsReceived);
    if (Number.isFinite(n)) out = (out ?? 0) + n;
  });
  return out;
}
