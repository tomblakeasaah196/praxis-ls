/**
 * What keeps a phone awake during a call (guide §4.4; field note FN-6).
 *
 * A PHONE STOPS THE MICROPHONE OF A PAGE IT NO LONGER SHOWS. Android since 9:
 * an app in the background "cannot access the microphone or camera"; an iPhone
 * mutes the track. The call goes on, and the other person hears nothing. A
 * screen that goes dark takes the page out of view exactly like another app
 * does, so a call left alone for two minutes went silent on one side.
 *
 * So on a phone or a tablet the screen is held on from the dial or the answer
 * until the end. The audit had refused that (E13), because a lit screen against
 * a cheek presses Mute and End Call and the web cannot read the proximity
 * sensor. Both are answered now: the call screen covers itself (call-cover.tsx).
 * A computer needs neither: its microphone runs on with the screen off or the
 * window behind another.
 *
 * It follows the call's phase (call-session.ts), not a screen: locking the app
 * or leaving a page takes screens away, and the call goes on.
 *
 * A held screen is a request, never a promise. The browser lets it go whenever
 * the page is hidden, and a battery saver may refuse it. It is taken again on
 * the lock's own `release` event and on return to the page; refused, the person
 * is told once per call, because only they can keep that screen on.
 */
import * as React from "react";
import { TOUCH_QUERY } from "@/lib/use-media-query";

type Sentinel = {
  release: () => Promise<void>;
  addEventListener?: (type: "release", fn: () => void, opts?: { once?: boolean }) => void;
};
type WakeLockApi = { request: (type: "screen") => Promise<Sentinel> };

/** The phases in which this device is on a call, from the dial or the answer. */
const AWAKE = new Set(["dialing", "outgoing", "connecting", "in_call"]);
/** A lock taken away while the page is in view is asked for again after this. */
const RETAKE_MS = 1_000;
/** How long the sentence stays on the call screen. */
export const NOTE_MS = 20_000;

let wanted = false;
let asking = false;
let sentinel: Sentinel | null = null;
let listening = false;
/** Said once per call. */
let told = false;
/** Somebody has opened the cover of the call screen in this call. */
let opened = false;
let note = false;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
const subs = new Set<() => void>();

/** A phone or a tablet: the main pointer is a finger. */
export const isHandheld = (): boolean =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(TOUCH_QUERY).matches;

function setNote(on: boolean): void {
  clearTimeout(noteTimer);
  if (on) noteTimer = setTimeout(() => setNote(false), NOTE_MS);
  if (note === on) return;
  note = on;
  subs.forEach((fn) => fn());
}

function refused(): void {
  if (told) return;
  told = true;
  setNote(true);
}

async function takeScreen(): Promise<void> {
  if (!wanted || sentinel || asking || document.visibilityState !== "visible") return;
  const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
  if (!api) return refused();
  asking = true;
  try {
    const held = await api.request("screen");
    if (!wanted) {
      letGo(held);
      return;
    }
    sentinel = held;
    held.addEventListener?.("release", () => {
      if (sentinel !== held) return;
      sentinel = null;
      setTimeout(() => void takeScreen(), RETAKE_MS);
    }, { once: true });
  } catch {
    /* @silent:teardown — a refused lock is not a fault: the battery is low, or
       the page was hidden while it was asked for. In view, the person is told. */
    if (wanted && document.visibilityState === "visible") refused();
  } finally {
    asking = false;
  }
}

function letGo(held: Sentinel): void {
  void held.release().catch(() => {
    /* @silent:teardown — releasing a lock the browser already took back. */
  });
}

const onVisible = () => {
  if (document.visibilityState === "visible") void takeScreen();
};

/** Follow the call. Called on every change of the session; it does nothing
 *  when nothing about the phase has changed. */
export function syncCallAwake(phase: string): void {
  if (phase === "in_call") startAudioKeepAlive();
  else stopAudioKeepAlive();

  const want = AWAKE.has(phase) && isHandheld();
  if (want === wanted) return;
  wanted = want;
  if (want) {
    told = false;
    opened = false;
    if (!listening) {
      listening = true;
      document.addEventListener("visibilitychange", onVisible);
    }
    void takeScreen();
    return;
  }
  setNote(false);
  const held = sentinel;
  sentinel = null;
  if (held) letGo(held);
}

/** Remembered here and not on the call screen, which goes away whenever the call
 *  is made small, and is another one when a call of two becomes a group. */
export function coverOpened(): void {
  opened = true;
}
export const coverWasOpened = (): boolean => opened;

/** Should the call screen say that this phone's screen must stay on? */
export function useKeepScreenOnNote(): boolean {
  return React.useSyncExternalStore(
    (fn) => {
      subs.add(fn);
      return () => void subs.delete(fn);
    },
    () => note,
    () => note,
  );
}

/* ── The audio session ───────────────────────────────────────────────────── */

let audioCtx: AudioContext | null = null;

/** An inaudible (zero-gain) looping tone, which keeps the audio session alive
 *  while the call has sound. The other side never hears it. */
function startAudioKeepAlive(): void {
  if (audioCtx || typeof window === "undefined" || !window.AudioContext) return;
  try {
    audioCtx = new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    gain.gain.value = 0; // inaudible; the point is the session, not sound
    osc.frequency.value = 20; // below most phone speakers' response
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
  } catch {
    audioCtx = null;
  }
}

/** The call's own running context, for what this device plays or measures while
 *  the call is on (call-chords.ts, call-mic-watch.ts): a context made at that
 *  moment may not be allowed to start, and an older iPhone counts them. */
export const callAudioContext = (): AudioContext | null => audioCtx;

function stopAudioKeepAlive(): void {
  if (!audioCtx) return;
  void audioCtx.close().catch(() => {
    /* @silent:teardown — closing a closed context is a no-op. */
  });
  audioCtx = null;
}
