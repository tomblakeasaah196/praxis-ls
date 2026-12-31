/**
 * The voices come first (guide §7.5): how much of a picture a line may carry.
 *
 * What is measured is what this person hears: how much of a voice had to be made
 * up because its sound did not come in time. More than 3 % is heard as a broken
 * voice. When that goes on, the picture gives way: from the sharp one to a small
 * one, once a second, and if it still goes on, altogether. A new page comes all at
 * once and may hold a voice up for a moment: that alone changes nothing.
 *
 * It comes back in the same steps, each after a time without trouble. Whoever has
 * just begun to look gets the small one first, which is there sooner, and the
 * sharp one when that went well and the line has shown that it is fast enough: on
 * 500 kbit/s every sharp page would cost half a second of a voice. What was tried
 * and broke the voices is tried again later each time, so a line that cannot carry
 * both does not go to and fro.
 *
 * Pure: it is given numbers and times, and answers.
 */
import type { Pace } from "./group-show-stage";

/** The part of a voice that was made up: from here on it is heard. */
export const BROKEN = 0.03;
/** From here on the sharp picture is not given another moment. */
export const BADLY_BROKEN = 0.1;
/** A voice is judged over this long. One moment of trouble is seen for no longer. */
export const OVER_MS = 3_000;
/** Without trouble for this long, one step up; and never longer than that. */
export const CLEAN_MS = 10_000;
export const MOST_CLEAN_MS = 60_000;
/** The first step, on a computer. */
export const FIRST_MS = 2_000;
/** Bits a second: the sharp picture, a new page of it at once, and the voices. */
export const SHARP_NEEDS = 1_200_000;
/** Without trouble for this long, what was before is forgotten. */
const FORGET_MS = 120_000;

export class PicturePace {
  now: Pace = "slow";
  /** It is slow, or stands still, because of the voices. */
  forVoices = false;
  /** How often this much of a picture broke the voices. */
  private failed = { full: 0, slow: 0 };
  private since: number;
  private cleanSince: number;
  private brokenSince: number | null = null;
  /** This person wants to see it, whatever it does to the voices. */
  private anyway = false;

  /** `gently`: a phone keeps to the small picture for longer. */
  constructor(private readonly gently: boolean, at: number) {
    this.since = this.cleanSince = at;
  }

  /** Another picture on the same line: what is known of the line stays known. */
  again(at: number): void {
    this.now = "slow";
    this.forVoices = this.anyway = false;
    this.since = this.cleanSince = at;
    this.brokenSince = null;
  }

  /** `broken`: the worst voice, 0 to 1; null while nobody can be heard. `speed`: of
   *  the line, in bits a second; null while it is not known, which is waited for. */
  hear(broken: number | null, speed: number | null, at: number): void {
    if ((broken ?? 0) <= BROKEN) return this.clean(speed, at);
    this.cleanSince = at;
    this.brokenSince ??= at;
    if (this.now === "paused") return;
    const goesOn = at - Math.max(this.brokenSince, this.since) > OVER_MS;
    if (this.now === "full" ? !goesOn && broken! < BADLY_BROKEN : !goesOn || this.anyway) return;
    this.failed[this.now] += 1;
    this.forVoices = true;
    this.go(this.now === "full" ? "slow" : "paused", at);
  }

  private clean(speed: number | null, at: number): void {
    this.brokenSince = null;
    const forLong = at - this.cleanSince;
    if (forLong >= FORGET_MS) this.failed = { full: 0, slow: 0 };
    if (this.now === "full") return;
    const next = this.now === "paused" ? "slow" : "full";
    const times = this.failed[next];
    const wait = times ? Math.min(MOST_CLEAN_MS, CLEAN_MS * 2 ** (times - 1)) : this.gently ? CLEAN_MS : FIRST_MS;
    if (forLong < wait || at - this.since < wait) return;
    if (next === "full") {
      if (speed === null && forLong < CLEAN_MS) return;
      this.forVoices = speed !== null && speed < SHARP_NEEDS;
      if (this.forVoices) return;
    }
    this.go(next, at);
  }

  /** Show Anyway: it moves again, small and slow while the voices suffer. */
  show(at: number): void {
    this.anyway = true;
    if (this.now === "paused") this.go("slow", at);
  }

  private go(to: Pace, at: number): void {
    this.now = to;
    this.since = at;
  }
}

/** What one voice has received so far, counted by the browser. */
export type Heard = { made: number; all: number };

/** The part of each voice that was made up lately, and of these the worst. */
export class BrokenVoices {
  private readonly past = new Map<string, (Heard & { at: number })[]>();

  worst(voices: Map<string, Heard>, at: number): number | null {
    let worst: number | null = null;
    for (const id of this.past.keys()) if (!voices.has(id)) this.past.delete(id);
    for (const [id, now] of voices) {
      let past = this.past.get(id) ?? [];
      // Another track, which counts from the beginning.
      if (past.length && now.all < past[past.length - 1].all) past = [];
      past = [...past.filter((x) => at - x.at <= OVER_MS), { ...now, at }];
      this.past.set(id, past);
      const first = past[0];
      // Not enough of it yet: a voice that has just come in always stumbles.
      if (at - first.at < OVER_MS / 2 || now.all <= first.all) continue;
      worst = Math.max(worst ?? 0, (now.made - first.made) / (now.all - first.all));
    }
    return worst;
  }
}

/** What has come of the picture so far, in how many packets and frames, and how
 *  long the frames took: from their first packet to their last. */
export type Arrived = { bytes: number; packets: number; frames: number; seconds: number };
const NOTHING: Arrived = { bytes: 0, packets: 0, frames: 0, seconds: 0 };
/** A look at less than this says nothing of a line, and none does for longer. */
const ENOUGH_BYTES = 3_000;
const ENOUGH_S = 0.05;
const KNOWN_FOR_MS = 60_000;

/**
 * How fast the line is, seen from the picture itself: a page comes all at once,
 * and takes as long as the line needs for it. The middle of many looks counts, and
 * not their average: of a page that breaks on its way the bytes are counted and
 * the time never is, and a slow line would look faster with every one.
 */
export class LineSpeed {
  private last = NOTHING;
  private looks: { speed: number; at: number }[] = [];
  private since = 0;
  /** This browser does not count the time: then the sharp picture is just tried. */
  untold = false;

  /** Another picture, which counts from nothing, on the same line. */
  again(): void {
    this.last = NOTHING;
  }
  arrived(now: Arrived, at: number): void {
    this.looks = this.looks.filter((x) => at - x.at <= KNOWN_FOR_MS);
    this.since += 1;
    const frames = now.frames - this.last.frames;
    // In the middle of one: its time comes with its end.
    if (frames < 1) return;
    const { bytes, packets, seconds } = this.last;
    this.last = now;
    const [size, time] = [now.bytes - bytes, now.seconds - seconds];
    if (time <= 0 || (size < ENOUGH_BYTES && time < ENOUGH_S)) return;
    // The clock starts with the first packet of a frame: that one took no time,
    // and in a small frame it is a good part of the whole.
    const timed = size * Math.max(0, 1 - frames / Math.max(1, now.packets - packets));
    this.looks.push({ speed: (8 * timed) / time, at });
    this.since = 0;
  }
  /** Bits a second; null while it is not known. One slow look is believed at once,
   *  a fast one when nothing slower has come right after it. */
  now(): number | null {
    if (this.untold) return Infinity;
    const all = this.looks.map((x) => x.speed).sort((a, b) => a - b);
    if (!all.length) return null;
    const middle = all[(all.length - 1) >> 1];
    return all.length === 1 && middle >= SHARP_NEEDS && this.since < 2 ? null : middle;
  }
}
