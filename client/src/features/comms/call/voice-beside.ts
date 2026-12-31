/**
 * The voice of a call of two beside the picture that is shared in it (guide,
 * chapter G5). It has a connection of its own, which knows nothing of the picture,
 * and on a weak line the two are in each other's way. How much of that is the
 * picture's doing is what is asked here, and picture-pace.ts acts on it.
 *
 * WHAT THE LINE DOES BY ITSELF IS NOT HELD AGAINST THE PICTURE. On a line that
 * loses one packet in twenty this voice is a little broken with or without it, and
 * the picture would stand still for the whole call and help nobody. So the voice is
 * compared with itself: as it was before the first picture and, when the picture
 * has stood still for a minute, as it is then.
 *
 * A VOICE THAT COMES LATE COUNTS AS WELL. The browser would rather wait for a sound
 * than make it up: on 300 kbit/s nothing was broken any more, and every answer came
 * a second late (31/12/2026). A new page of the picture always holds the voice up
 * for a few seconds, and that alone is no reason.
 *
 * Pure: it is given what the browser counted, and the time.
 */
import type { Pace } from "./group-show-stage";
import { BROKEN, OVER_MS, type Heard } from "./picture-pace";

/** So much later than without the picture, and people talk into each other. On 500
 *  kbit/s a small picture costs less than this, and on 300 kbit/s more. */
export const LATE_S = 0.5;
/** While the picture stands still: the voice is back when it is this near to its own
 *  pace. The browser takes up to a minute for that, and a page that comes sooner
 *  breaks it again. */
export const BACK_S = 0.1;
/** What a new page holds up is over by then. */
export const SETTLED_MS = 10_000;
/** Without the picture for this long, what is heard is the line's own. */
export const OWN_MS = 60_000;
/** Heard for five seconds: before that, a voice that has just come in stumbles. */
const ENOUGH = 240_000;
/** Not asked for this long: this is another picture. */
const ANOTHER_MS = 5_000;

/** With how long its sounds waited in the browser, all of them together. */
export type HeardBeside = Heard & { waited: number; sounds: number };
const waitOf = (from: HeardBeside, to: HeardBeside) => (to.sounds > from.sounds ? (to.waited - from.waited) / (to.sounds - from.sounds) : 0);
const NOTHING: HeardBeside = { made: 0, all: 0, waited: 0, sounds: 0 };

/** One for each call: what is known of its line holds for the next picture too. */
export class VoiceBeside {
  private own: { broken: number; wait: number } | null = null;
  private past: (HeardBeside & { at: number })[] = [];
  private pace: Pace | null = null;
  private since = 0;

  /** The part of the voice that is broken by the picture. One that comes late is
   *  taken for a broken one. `broken`: what the last seconds were like. */
  harmed(now: HeardBeside, broken: number | null, pace: Pace, at: number): number | null {
    const last = this.past[this.past.length - 1];
    // Another track counts from the beginning.
    if (last && (now.all < last.all || at - last.at > ANOTHER_MS)) this.past = [];
    if (pace !== this.pace || !this.past.length) this.since = at;
    this.pace = pace;
    this.past = [...this.past.filter((x) => at - x.at <= OVER_MS), { ...now, at }];
    this.own ??= { broken: now.all >= ENOUGH ? now.made / now.all : 0, wait: waitOf(NOTHING, now) };
    if (broken === null) return null;
    const wait = waitOf(this.past[0], now);
    const still = pace === "paused";
    if (still && at - this.since >= OWN_MS) this.own = { broken, wait };
    const { own } = this;
    if (broken > Math.max(2 * own.broken, own.broken + BROKEN)) return broken;
    const late = still ? wait > own.wait + BACK_S : wait > own.wait + LATE_S && at - this.since >= SETTLED_MS;
    return late ? 2 * BROKEN : 0;
  }
}
