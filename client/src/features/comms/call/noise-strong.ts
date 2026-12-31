/**
 * The stronger noise filter (GTCRN, in the package RNNoise comes from), for a
 * device that is fast enough for it.
 *
 * It hears a yard better: with a truck's reversing beeper or metal on metal
 * behind the voice, speech stays clearly easier to follow than with RNNoise. It
 * also costs about three times as much, and a filter that is too slow makes the
 * voice crackle. So the device tries it first, on noise it makes itself, on a
 * thread of its own and beside the call: RNNoise is on from the first second and
 * the call moves over only if the try went well (noise-suppression.ts). It keeps
 * the voice up to 8 kHz, as HD calls on a phone do.
 *
 * Measured with six noises and three voices (30/12/2026); the figures are in
 * doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, chapter G6.
 */

export type FilterNode = AudioWorkletNode & { destroy?: () => void };
/** Makes the filter's node in a context, live or offline. */
export type MakeFilter = (ctx: BaseAudioContext) => Promise<FilterNode>;

/** The filter knows this rate and 16 kHz, and no other. */
export const STRONG_RATE = 48_000;
/** How much of one processor core it may take. It works in bursts, one for
 *  every 16 ms of sound: at this share a burst takes 3 ms, which the smallest
 *  sound buffers of phones still cover. */
export const MAX_SHARE = 0.2;
/** Sound the device filters in the try. */
const TRY_MS = 1_500;
/** The node starts by itself and does not say when. A first try also pays for
 *  starting up (17 % of a core on a PC where the filter then takes 7 %), so one
 *  that came out slow, or heard nothing, is made once more. */
const TRY_AFTER_MS = [300, 1_500];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function load(): Promise<MakeFilter> {
  const [worklet, wasm, lib] = await Promise.all([
    import("@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url"),
    import("@sapphi-red/web-noise-suppressor/gtcrn.wasm?url"),
    import("@sapphi-red/web-noise-suppressor"),
  ]);
  const workletUrl = (worklet as { default: string }).default;
  const wasmBinary = await lib.loadGtcrn({ url: (wasm as { default: string }).default });
  return async (ctx) => {
    await ctx.audioWorklet.addModule(workletUrl);
    return new lib.GtcrnWorkletNode(ctx as AudioContext, { maxChannels: 1, wasmBinary });
  };
}

/** The share of a core the filter takes here, or null when it gave no sound. */
async function measure(make: MakeFilter, afterMs: number): Promise<number | null> {
  if (typeof OfflineAudioContext === "undefined") return null;
  const ctx = new OfflineAudioContext(1, (STRONG_RATE * TRY_MS) / 1_000, STRONG_RATE);
  const node = await make(ctx);
  try {
    const noise = ctx.createBuffer(1, ctx.length, STRONG_RATE);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 0.4 - 0.2;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.connect(node);
    node.connect(ctx.destination);
    source.start();
    await wait(afterMs);
    const from = performance.now();
    const out = (await ctx.startRendering()).getChannelData(0);
    const share = (performance.now() - from) / TRY_MS;
    return out.some((v) => v !== 0) ? share : null;
  } finally {
    node.destroy?.();
  }
}

export type StrongDeps = {
  load?: () => Promise<MakeFilter>;
  measure?: (make: MakeFilter, afterMs: number) => Promise<number | null>;
};

/** What the try found, for Test Calls and for whoever looks into a device. */
export type StrongTry = {
  used: boolean;
  /** The share of a core it took, when it gave sound. */
  share: number | null;
  /** Why the device keeps RNNoise. */
  reason: string | null;
};

let tried: Promise<MakeFilter | null> | null = null;
let last: StrongTry = { used: false, share: null, reason: null };

/**
 * The stronger filter, or null when this device should keep RNNoise. Tried once
 * for as long as the page is open; a download that failed is tried again at the
 * next call. Never rejects.
 */
export function strongFilter(deps: StrongDeps = {}): Promise<MakeFilter | null> {
  tried ??= (async () => {
    try {
      const make = await (deps.load ?? load)();
      for (const afterMs of TRY_AFTER_MS) {
        const share = await (deps.measure ?? measure)(make, afterMs);
        last = { used: share !== null && share <= MAX_SHARE, share, reason: null };
        if (last.used) return make;
      }
      last.reason = last.share === null ? "no_sound" : "too_slow";
      return null;
    } catch (err) {
      last = { used: false, share: null, reason: err instanceof Error ? err.message : String(err) };
      tried = null;
      return null;
    }
  })();
  return tried;
}

/** It fell behind, or went silent, in a real call: not again on this page. */
export function strongFilterFailed(reason: string): void {
  last = { ...last, used: false, reason };
  tried = Promise.resolve(null);
}

export const strongFilterTry = (): StrongTry => last;

/** For the tests. */
export function resetStrongFilter(): void {
  tried = null;
  last = { used: false, share: null, reason: null };
}

/**
 * Is the sound thread falling behind? A context that cannot keep up plays less
 * sound than the time that passed: its clock runs late. Two windows in a row,
 * and `onLag` is called, once. A page that slept proves nothing and starts over.
 */
export function watchForLag({
  audioTime, running, onLag, wallTime = () => performance.now(),
  everyMs = 1_000, windowMs = 4_000, lostShare = 0.03,
}: {
  /** Seconds of sound so far (`AudioContext.currentTime`). */
  audioTime: () => number;
  running: () => boolean;
  onLag: () => void;
  wallTime?: () => number;
  everyMs?: number;
  windowMs?: number;
  lostShare?: number;
}): () => void {
  let from = wallTime();
  let fromAudio = audioTime();
  let last = from;
  let late = 0;
  const again = (now: number) => {
    from = now;
    fromAudio = audioTime();
  };
  const timer = setInterval(() => {
    const now = wallTime();
    const slept = now - last > everyMs * 3;
    last = now;
    if (slept || !running()) {
      late = 0;
      again(now);
      return;
    }
    if (now - from < windowMs) return;
    const played = (audioTime() - fromAudio) * 1_000;
    late = played < (now - from) * (1 - lostShare) ? late + 1 : 0;
    again(now);
    if (late < 2) return;
    clearInterval(timer);
    onLag();
  }, everyMs);
  return () => clearInterval(timer);
}
