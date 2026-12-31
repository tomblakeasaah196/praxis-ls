"use strict";

/**
 * Speech a test can really hear.
 *
 * A stand-in for a speech service usually answers with words the test gave it,
 * whatever it was sent, so a recording cut at the wrong place or a voice that
 * was muted passes unnoticed. Here a sentence IS a sound: each has its own
 * tone, `record` writes them into a real Opus file with ffmpeg, and `hear`
 * decodes a file and says which sentences are in it and when. What a test reads
 * back is what was in the audio.
 */

const { execFileSync, spawnSync } = require("node:child_process");

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

const RATE = 8000;
/** Tone n, in Hz. Far enough apart to survive Opus and a wrong container. */
const FIRST_HZ = 300;
const STEP_HZ = 90;
const TONES = 36;
const hz = (n) => FIRST_HZ + n * STEP_HZ;
/** One look at the sound, and how loud it must be to be a voice. */
const WINDOW_MS = 40;
const LOUD = 0.01;
const OVERTONE = 0.2;

/**
 * A recording of `seconds`, silent but for `said`: `[{ tone, at, for, gain }]`,
 * in seconds from its start. `room` is a noise floor that is not a voice.
 */
function record({ seconds, said = [], room = 0, format = "webm" }) {
  const inputs = ["-f", "lavfi", "-i", `anoisesrc=r=48000:d=${seconds}:a=${room || 0.00001}`];
  for (const s of said) {
    inputs.push("-f", "lavfi", "-i", `sine=frequency=${hz(s.tone)}:duration=${s.for ?? 1}:sample_rate=48000`);
  }
  const filters = said.map((s, i) => `[${i + 1}:a]volume=${s.gain ?? 1},adelay=${Math.round(s.at * 1000)}:all=1[s${i}]`);
  const mixed = `[0:a]${said.map((_, i) => `[s${i}]`).join("")}amix=inputs=${said.length + 1}:duration=first:normalize=0[out]`;
  return execFileSync("ffmpeg", [
    "-v", "error", ...inputs, "-filter_complex", [...filters, mixed].join(";"), "-map", "[out]",
    "-ac", "1", "-c:a", "libopus", "-application", "audio", "-b:a", "32k", "-f", format, "pipe:1",
  ], { maxBuffer: 64 * 1024 * 1024 });
}

/** The samples of any audio file, 8 kHz mono, from -1 to 1. */
function samples(audio) {
  const pcm = spawnSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-f", "s16le", "-ac", "1", "-ar", String(RATE), "pipe:1"],
    { input: audio, maxBuffer: 64 * 1024 * 1024 });
  if (pcm.status !== 0) throw Object.assign(new Error(`could not decode: ${pcm.stderr}`), { status: 400 });
  const out = new Float32Array(Math.floor(pcm.stdout.length / 2));
  for (let i = 0; i < out.length; i += 1) out[i] = pcm.stdout.readInt16LE(i * 2) / 32768;
  return out;
}

/** How much of one frequency is in these samples (Goertzel). */
function power(x, from, to, f) {
  const k = 2 * Math.cos((2 * Math.PI * f) / RATE);
  let a = 0;
  let b = 0;
  for (let i = from; i < to; i += 1) {
    const c = x[i] + k * a - b;
    b = a;
    a = c;
  }
  return Math.sqrt(Math.max(0, a * a + b * b - k * a * b)) / (to - from);
}

/** Which tones are in these samples, and when: `[{ tone, start, end }]`. */
function tonesOf(x) {
  const size = (RATE * WINDOW_MS) / 1000;
  const heard = [];
  const open = new Map();
  for (let w = 0; (w + 1) * size <= x.length; w += 1) {
    const at = (w * WINDOW_MS) / 1000;
    const level = Array.from({ length: TONES + 2 }, (_, i) => power(x, w * size, (w + 1) * size, hz(i - 1)));
    // An overtone of a loud voice is not somebody else talking quietly.
    const least = Math.max(LOUD, Math.max(...level) * OVERTONE);
    for (let n = 0; n < TONES; n += 1) {
      const here = level[n + 1];
      if (here > least && here > level[n] && here > level[n + 2]) {
        const now = open.get(n);
        if (now && at - now.end <= 0.09) now.end = at + WINDOW_MS / 1000;
        else {
          const fresh = { tone: n, start: at, end: at + WINDOW_MS / 1000 };
          open.set(n, fresh);
          heard.push(fresh);
        }
      }
    }
  }
  // The edge of a cut is a click, which has a little of every tone in it.
  return heard.filter((h) => h.end - h.start >= 0.15).sort((a, b) => a.start - b.start)
    .map((h) => ({ tone: h.tone, start: Math.round(h.start * 100) / 100, end: Math.round(h.end * 100) / 100 }));
}

const tonesIn = (audio) => tonesOf(samples(audio));

/** The seconds of sound in a file, as a speech service would bill them. */
const secondsIn = (x) => Math.round((x.length / RATE) * 100) / 100;
const secondsOf = (audio) => secondsIn(samples(audio));

/**
 * A speech service that hears: `words[tone]` is what that tone says, and a tone
 * without words is a noise. Its answer has the shape of
 * `transcription.service.transcribe`.
 */
function hear(audio, words) {
  const x = samples(audio);
  const segments = tonesOf(x).filter((h) => words[h.tone]).map((h) => ({ start: h.start, end: h.end, text: words[h.tone] }));
  return { text: segments.map((s) => s.text).join(" "), segments, audio_seconds: secondsIn(x) };
}

module.exports = { hasFfmpeg, record, hear, tonesIn, secondsOf };
