/**
 * The ringback: what the CALLER hears while the other phone rings (CALL-04).
 *
 * The person placing a call heard silence until the other side picked up, and
 * silence on a phone reads as "it did not go through". A soft, standard ring
 * tone now plays for the caller only, from the moment the server rings the
 * other side (`outgoing`) until anything else happens: answered (`connecting`),
 * declined, no answer, cancelled, or a failure (`ended` / `idle`). It stops at
 * once, mid-tone if need be. The owner chose no off switch (17/12/2026).
 *
 * ── THE SOUND ───────────────────────────────────────────────────────────────
 *
 * One 425 Hz sine (the ITU tone most of Europe and Central Africa use), 1.5 s
 * on and 3.5 s off, quiet, with a short fade in and out so it never clicks.
 * Synthesised on the page's one shared AudioContext (lib/notif-sound): no file
 * to fetch, nothing a tenant has to brand, and the same autoplay latch.
 *
 * ── AUTOPLAY ────────────────────────────────────────────────────────────────
 *
 * A call is placed from a tap, and `dial()` resumes the shared context inside
 * that tap, so the browser lets it play. If it is still suspended the tone is
 * simply silent; the call itself is unaffected.
 *
 * Driven from call-session's `set()`, so every path that changes the phase
 * (a click, a socket event, the ring timeout, a sweep) starts or stops it.
 */
import { sharedAudioContext } from "@/lib/notif-sound";
import type { Phase } from "./call-session";

export const RINGBACK_HZ = 425;
export const RINGBACK_ON_S = 1.5;
export const RINGBACK_PERIOD_MS = 5000;
const RINGBACK_GAIN = 0.06;
const FADE_S = 0.04;

type Voice = { osc: OscillatorNode; gain: GainNode };

let contextFor: () => AudioContext | null = sharedAudioContext;
let timer: ReturnType<typeof setInterval> | null = null;
let voices: Voice[] = [];

/** Only the caller, and only while the other phone rings. */
export function ringbackWanted(phase: Phase): boolean {
  return phase === "outgoing";
}

export function isRingbackPlaying(): boolean {
  return timer !== null;
}

function burst(): void {
  const ac = contextFor();
  if (!ac) return;
  if (ac.state === "suspended") {
    void ac.resume().catch(() => {
      /* @silent:teardown — resume outside a gesture never settles; the tone is
         silent this time and the call carries on regardless. */
    });
  }
  try {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = RINGBACK_HZ;
    const t0 = ac.currentTime;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(RINGBACK_GAIN, t0 + FADE_S);
    gain.gain.setValueAtTime(RINGBACK_GAIN, t0 + RINGBACK_ON_S - FADE_S);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + RINGBACK_ON_S);
    osc.connect(gain);
    gain.connect(ac.destination);
    const voice = { osc, gain };
    voices.push(voice);
    osc.onended = () => {
      voices = voices.filter((v) => v !== voice);
    };
    osc.start(t0);
    osc.stop(t0 + RINGBACK_ON_S + 0.05);
  } catch {
    /* @silent:teardown — an oscillator throws on a context torn down mid
       navigation. One burst is lost; the next interval tries again. */
  }
}

function start(): void {
  if (timer) return;
  burst();
  timer = setInterval(burst, RINGBACK_PERIOD_MS);
}

/** Silence now: the interval and any tone already sounding. */
export function stopRingback(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  const ac = contextFor();
  for (const { osc, gain } of voices) {
    try {
      const now = ac ? ac.currentTime : 0;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      osc.stop(now);
    } catch {
      /* @silent:teardown — the oscillator already stopped on its own. */
    }
  }
  voices = [];
}

/** Bring the tone in line with the call's phase. Idempotent. */
export function syncRingback(phase: Phase): void {
  if (ringbackWanted(phase)) start();
  else if (timer || voices.length) stopRingback();
}

/** Tests only: a fake context in place of the page's shared one. */
export function setRingbackContextForTest(factory: (() => AudioContext | null) | null): void {
  stopRingback();
  contextFor = factory || sharedAudioContext;
}
