/**
 * Where somebody speaks in a recorded part (16540;
 * doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G4).
 *
 * In a group each person is silent most of the time, and a speech service
 * invents sentences in silence. So the server listens to a part first: `voice`
 * is `[[from_ms, to_ms, level], ...]` in the part's own time, the level in
 * decibels below the loudest a recording can hold (0). Only that is sent, cut
 * out and put end to end, and every word is put back where it was said.
 *
 * Listening is done here and not in the browser that recorded: a hidden tab's
 * clock runs slowly, two clocks never agree, and a part that a crash left behind
 * was measured by nobody. A part without `voice` counts as a voice from end to
 * end.
 *
 * In doubt it is a voice: too much sent costs a little, too little loses words.
 */
"use strict";

/** Less voice than this is a breath or a chair: the part is kept and not sent
 *  by itself. "Oui" is shorter, and goes along with what else the person said. */
const LEAST_VOICE_MS = 1000;

/** One look at the sound. */
const FRAME_MS = 50;
/** Below this pitch is the building, the table and the lorry, not a voice. */
const RUMBLE_HZ = 150;
/** In a loud room everything counts as a voice. */
const LOUDEST_ROOM_DB = -32;
/** Quieter than any room: the microphone was muted, or a noise filter took the
 *  room away. What is heard between two such silences says nothing about a room
 *  unless it lasts longer than people speak without a gap. */
const MUTED_DB = -85;
const ROOM_MS = 2000;
/** A pause inside a sentence. */
const BREATH_MS = 300;
/**
 * What it takes to be a voice: how far above the room, from which level on in a
 * silent one (a whisper counts), the shortest sound that can be a word, and how
 * clear its pitch is where somebody types.
 *
 * `USUAL` says which sounds of a group are sent. `CAREFUL` is for a call of two,
 * where all of a part has always been sent: words are only left out where there is
 * nothing at all (smartcomm.call.silence.js). Of 600 short words as loud as the
 * noise around them, or hardly to be heard, it misses none.
 */
const USUAL = Object.freeze({ aboveRoomDb: 9, quietestDb: -50, shortestMs: 150, pitch: 0.9 });
const CAREFUL = Object.freeze({ aboveRoomDb: 6, quietestDb: -58, shortestMs: 100, pitch: 0.8 });
/** A long stretch is kept in pieces of this, each with its own level. */
const SLICE_MS = 2000;

/** Typing, a pen on the table: a sound of short knocks and of nothing else. The
 *  loudest fifth of it holds this much of the whole (a voice and a whisper stay
 *  under 0.75, typing is above 0.85), and nowhere in it is there a pitch (0.9
 *  and more in a spoken word, 1 is a pure tone). */
const KNOCKS = 0.8;
const LOOK_MS = 10;
/** The highest and the lowest voice, and the samples a second to look at them. */
const VOICE_HZ = [400, 75];
const PITCH_RATE = 4000;

/** How loud each 50 ms (or `every`) of these samples is, in dB. */
function levelsOf(samples, rate, every = FRAME_MS) {
  const size = Math.round((rate * every) / 1000);
  const keep = Math.exp((-2 * Math.PI * RUMBLE_HZ) / rate);
  const levels = [];
  let before = 0;
  let y = 0;
  for (let at = 0; at + size <= samples.length; at += size) {
    let sum = 0;
    for (let i = at; i < at + size; i += 1) {
      const x = samples[i] / 32768;
      y = keep * (y + x - before);
      before = x;
      sum += y * y;
    }
    levels.push(10 * Math.log10(sum / size + 1e-12));
  }
  return levels;
}

/** The level from which a sound in this part is a voice: so much above its room,
 *  which is what is left when nobody speaks, between two words too. */
function leastOf(levels, { aboveRoomDb, quietestDb }) {
  const room = [];
  for (let from = 0, n = 0; n <= levels.length; n += 1) {
    if (n < levels.length && levels[n] > MUTED_DB) continue;
    // Without its edges, where the sound comes up and dies away.
    if ((n - from) * FRAME_MS >= ROOM_MS) room.push(...levels.slice(from + 2, n - 2));
    from = n + 1;
  }
  if (!room.length) return quietestDb;
  room.sort((a, b) => a - b);
  return Math.min(LOUDEST_ROOM_DB, Math.max(quietestDb, room[Math.floor(room.length / 50)] + aboveRoomDb));
}

/** How clear a pitch is in the 40 ms from sample `at`, 0 to 1: how much the sound
 *  is like itself a moment later. */
function pitchAt(samples, rate, at) {
  const step = Math.round(rate / PITCH_RATE);
  const [first, last] = VOICE_HZ.map((hz) => Math.round(PITCH_RATE / hz));
  const size = PITCH_RATE / 25;
  const x = Array.from({ length: size + last }, (_, i) => {
    let sum = 0;
    for (let k = 0; k < step; k += 1) sum += samples[at + i * step + k] || 0;
    return sum / step;
  });
  const mean = x.reduce((a, b) => a + b, 0) / x.length;
  const like = (lag) => {
    let both = 0;
    let here = 1;
    let there = 1;
    for (let i = 0; i < size; i += 1) {
      const a = x[i] - mean;
      const b = x[i + lag] - mean;
      both += a * b;
      here += a * a;
      there += b * b;
    }
    return both / Math.sqrt(here * there);
  };
  let best = 0;
  // Every sound is like itself at once: a pitch is what comes back after that.
  let away = false;
  for (let lag = 1; lag <= last; lag += 1) {
    const now = like(lag);
    away = away || now < 0.5;
    if (away && lag >= first) best = Math.max(best, now);
  }
  return best;
}

/** Is this stretch knocks and nothing else? A whisper has no pitch and is no
 *  knocks; a word said while typing has a pitch. */
function isKnocks(samples, rate, fromMs, toMs, pitch) {
  const at = (ms) => Math.round((ms * rate) / 1000);
  const looks = levelsOf(samples.subarray(at(fromMs), at(toMs)), rate, LOOK_MS).map((l) => 10 ** (l / 10)).sort((a, b) => b - a);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  if (sum(looks.slice(0, Math.round(looks.length / 5))) < KNOCKS * sum(looks)) return false;
  for (let ms = fromMs; ms < toMs; ms += 2 * LOOK_MS) if (pitchAt(samples, rate, at(ms)) >= pitch) return false;
  return true;
}

/** Where a voice is in these samples: `[[from_ms, to_ms, level], ...]`. */
function listen(samples, rate, ear = USUAL) {
  const levels = levelsOf(samples, rate);
  const least = leastOf(levels, ear);
  const stretches = [];
  levels.forEach((level, n) => {
    if (level < least) return;
    const open = stretches[stretches.length - 1];
    if (open && (n - open.to) * FRAME_MS <= BREATH_MS) Object.assign(open, { to: n + 1, loud: open.loud + 1 });
    else stretches.push({ from: n, to: n + 1, loud: 1 });
  });
  const each = SLICE_MS / FRAME_MS;
  const voices = stretches.filter((s) => s.loud * FRAME_MS >= ear.shortestMs && !isKnocks(samples, rate, s.from * FRAME_MS, s.to * FRAME_MS, ear.pitch));
  return voices.flatMap(({ from, to }) => {
    const slices = [];
    for (let at = from; at < to; at += each) {
      const end = Math.min(to, at + each);
      const loud = levels.slice(at, end).filter((l) => l >= least).map((l) => 10 ** (l / 10));
      const level = loud.length ? 10 * Math.log10(loud.reduce((a, b) => a + b, 0) / loud.length) : least;
      slices.push([at * FRAME_MS, end * FRAME_MS, Math.round(level)]);
    }
    return slices;
  });
}

/** How long somebody speaks in it, in ms. */
const lengthOf = (voice) => voice.reduce((ms, [from, to]) => ms + to - from, 0);

/** Nobody speaks in this part: it was listened to. */
const isSilent = (part) => part.voice_ms !== null && part.voice_ms !== undefined && Number(part.voice_ms) < LEAST_VOICE_MS;

/** The stretches of a part, or null when nobody listened to it. */
const voiceOf = (part) => (part && Array.isArray(part.voice) ? part.voice : null);

/** How loud this part is between two moments of it, in ms: the mean of the
 *  stretches there, by how long each is in it. Null when it is not known. */
function levelIn(part, fromMs, toMs) {
  let ms = 0;
  let sum = 0;
  for (const [from, to, level] of voiceOf(part) || []) {
    const shared = Math.min(to, toMs) - Math.max(from, fromMs);
    if (shared > 0 && Number.isFinite(level)) {
      ms += shared;
      sum += shared * level;
    }
  }
  return ms ? sum / ms : null;
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    /* @silent:parse a segments value that is not JSON is a row with no times:
       it is shown as its part's words, which is what the row always was. */
    return null;
  }
}

/** The sentences a transcript row holds with their times, if they can be used. */
function usableSegments(row) {
  const raw = typeof row.segments === "string" ? safeParse(row.segments) : row.segments;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((s) => ({ start: Number(s && s.start), end: Number(s && s.end), text: String((s && s.text) || "").trim() }))
    .filter((s) => Number.isFinite(s.start) && s.start >= 0 && s.text);
}

module.exports = { LEAST_VOICE_MS, CAREFUL, listen, lengthOf, isSilent, voiceOf, levelIn, usableSegments };
