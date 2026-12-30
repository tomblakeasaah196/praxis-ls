/**
 * The chords a person hears while the other one is busy (owner, 29/12/2026,
 * point 20). Twenty seconds of four soft chords, over and over.
 *
 * Made in the app, like the ringback: no file to fetch, nothing a tenant has to
 * brand. The owner chose the sound by ear, and the numbers here are that sound:
 * they are not to be tidied. They are played by the device of whoever waits, so
 * they are never sent to anybody and never recorded.
 *
 * It is built once, a chord at a time so that a phone's screen does not freeze
 * under it, and with sines that step from one sample to the next instead of
 * being worked out anew: the recipe is some twenty-seven million of them.
 */
import { sharedAudioContext } from "@/lib/notif-sound";
import { callAudioContext } from "./call-awake";

export const CHORDS_RATE = 24_000;
export const CHORDS_LOOP_S = 20;
/** MIDI notes, five seconds each. The first of each is its lowest. */
const CHORDS = [
  [60, 64, 67, 71, 76],
  [57, 60, 64, 67, 72],
  [53, 57, 60, 64, 69],
  [55, 59, 62, 64, 71],
];
const CHORD_S = 5;
/** A pad note runs on under the next chord. */
const PAD_S = 7;
const PAD_VOICES = [{ tune: 1, shift: 0 }, { tune: 1.0018, shift: 1.1 }];
const PAD_HARMONICS = [1, 0.28, 0.08];
/** Which note of the chord each bell takes; the first is an octave higher. */
const BELLS = [0, 2, 3, 4, 3, 2, 1, 2];
const BELL_EVERY_S = 0.625;
const BELL_S = 3.2;
/** Level and how fast it dies away, per harmonic. */
const BELL_HARMONICS = [{ level: 1, fade: 0 }, { level: 0.22, fade: 3 }, { level: 0.06, fade: 6 }];
const PEAK = 10 ** (-13 / 20);
const FADE_IN_S = 1;
const FADE_OUT_S = 0.15;

const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** Add `level(t) * sin(2 pi f t + shift)` to `out`, wrapping round its end. */
function addSine(out: Float64Array, from: number, count: number, f: number, shift: number, level: (i: number) => number): void {
  const step = (2 * Math.PI * f) / CHORDS_RATE;
  const twice = 2 * Math.cos(step);
  let before = Math.sin(shift - step);
  let now = Math.sin(shift);
  for (let i = 0; i < count; i += 1) {
    out[(from + i) % out.length] += level(i) * now;
    const next = twice * now - before;
    before = now;
    now = next;
  }
}

/** The pad's volume, the same for every note of it. */
function padEnvelope(): Float64Array {
  return Float64Array.from({ length: PAD_S * CHORDS_RATE }, (_, i) => {
    const t = i / CHORDS_RATE;
    return Math.min(1, t / 1.6) ** 2 * Math.min(1, (PAD_S - t) / 2.4) ** 1.5;
  });
}
function bellEnvelopes(): Float64Array[] {
  return BELL_HARMONICS.map(({ level, fade }) => Float64Array.from({ length: BELL_S * CHORDS_RATE }, (_, i) => {
    const t = i / CHORDS_RATE;
    return 0.55 * level * Math.min(1, t / 0.012) * Math.exp(-(1.9 + fade) * t);
  }));
}

function toPeak(samples: Float64Array): void {
  let peak = 0;
  for (const s of samples) peak = Math.max(peak, Math.abs(s));
  if (!peak) return;
  for (let i = 0; i < samples.length; i += 1) samples[i] *= PEAK / peak;
}

/** The loop, one channel. `rest` lets the page breathe between two chords. */
export async function buildChords(rest: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<Float32Array> {
  const length = CHORDS_LOOP_S * CHORDS_RATE;
  const pad = new Float64Array(length);
  const bells = new Float64Array(length);
  const swell = padEnvelope();
  const rings = bellEnvelopes();
  for (const [c, chord] of CHORDS.entries()) {
    const at = c * CHORD_S * CHORDS_RATE;
    chord.forEach((note, i) => {
      const volume = i === 0 ? 0.9 : 0.6;
      for (const { tune, shift } of PAD_VOICES) {
        PAD_HARMONICS.forEach((level, h) =>
          addSine(pad, at, swell.length, hz(note) * tune * (h + 1), shift, (n) => volume * level * swell[n]));
      }
    });
    BELLS.forEach((which, b) => {
      const f = hz(chord[which] + (which === 0 ? 12 : 0));
      const from = at + Math.round(b * BELL_EVERY_S * CHORDS_RATE);
      rings.forEach((ring, h) => addSine(bells, from, ring.length, f * (h + 1), 0, (n) => ring[n]));
    });
    await rest();
  }
  toPeak(pad);
  toPeak(bells);
  for (let i = 0; i < length; i += 1) pad[i] = 0.8 * pad[i] + 0.45 * bells[i];
  toPeak(pad);
  return Float32Array.from(pad);
}

let built: Promise<Float32Array> | null = null;
let contextFor = (): AudioContext | null => callAudioContext() ?? sharedAudioContext();
let wanted = false;
let playing: { source: AudioBufferSourceNode; gain: GainNode; context: AudioContext } | null = null;

type Sinkable = AudioContext & { setSinkId?: (id: string) => Promise<void> };

async function start(sinkId: string): Promise<void> {
  const samples = await (built ??= buildChords());
  // They are back already, or a second hold started it.
  if (!wanted || playing) return;
  const context = contextFor() as Sinkable | null;
  if (!context) return;
  try {
    if (context.state === "suspended") void context.resume().catch(quiet);
    // Where the call's own sound goes, on a computer that was asked to.
    if (sinkId && context.setSinkId) void context.setSinkId(sinkId).catch(quiet);
    const buffer = context.createBuffer(1, samples.length, CHORDS_RATE);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, context.currentTime);
    gain.gain.linearRampToValueAtTime(1, context.currentTime + FADE_IN_S);
    source.connect(gain);
    gain.connect(context.destination);
    source.start();
    playing = { source, gain, context };
  } catch {
    /* @silent:teardown — a context torn down under us: the person waits in
       silence, and the screen says why. */
  }
}

/* @silent:teardown — a context that will not start or move stays as it is; the
   words on the call screen say the same thing as the chords. */
const quiet = () => {};

function stop(): void {
  const now = playing;
  playing = null;
  if (!now) return;
  try {
    const t = now.context.currentTime;
    now.gain.gain.cancelScheduledValues(t);
    now.gain.gain.setTargetAtTime(0, t, FADE_OUT_S / 3);
    now.source.stop(t + FADE_OUT_S);
  } catch {
    /* @silent:teardown — closed with the call. */
  }
}

/** Play them while this person waits. Idempotent. */
export function syncChords(on: boolean, sinkId = ""): void {
  if (on === wanted) return;
  wanted = on;
  if (on) void start(sinkId);
  else stop();
}

export const chordsPlaying = (): boolean => playing !== null;

/** Tests only: a fake context in place of the call's. */
export function setChordsContextForTest(factory: (() => AudioContext | null) | null): void {
  syncChords(false);
  contextFor = factory ?? (() => callAudioContext() ?? sharedAudioContext());
}
