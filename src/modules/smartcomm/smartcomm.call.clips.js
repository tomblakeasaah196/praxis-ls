/**
 * The voice of one person cut out of their parts, sent in one request, and the
 * words put back where they were said (guide G4).
 *
 * In a group a part of two minutes holds a few sentences, and a request for each
 * part would use up a speech service's requests on silence. So the stretches of
 * several parts go together, with a short silence between two that were apart.
 * What comes back has the times of THAT recording: `place` says for each word
 * which stretch it is of, and so its part and its second. Pure: no sound and no
 * service in here.
 */
"use strict";

const { voiceOf, LEAST_VOICE_MS } = require("./smartcomm.call.voice");

/** Kept around a stretch, so that no first or last sound is cut off. */
const BEFORE_MS = 300;
const AFTER_MS = 300;
/** Two stretches this close are one: a pause is part of how a sentence is heard. */
const PAUSE_MS = 500;
/** The silence between two stretches that were apart. */
const BETWEEN_MS = 600;

/**
 * The most voice in one request, and how much is worth one while the call goes
 * on. Whisper settles on one language for a request, so one person's French and
 * English in the same one could come back as one of the two: two minutes is what
 * a part of a one-to-one call holds, and no more than that is put together.
 */
const MOST_MS = 120_000;
const ENOUGH_MS = 60_000;
const MOST_CLIPS = 40;

/** Without times of its own, a service is asked for pieces no longer than this. */
const LONGEST_PIECE_MS = 20_000;

/** What of a part is sent: `[{ index, from, to }]`, in ms of the part. */
function clipsOf(part) {
  const index = Number(part.part_index);
  const clips = [];
  for (const [from, to] of voiceOf(part) || []) {
    const last = clips[clips.length - 1];
    const start = Math.max(0, from - BEFORE_MS);
    if (last && start - last.to <= PAUSE_MS) last.to = to + AFTER_MS;
    else clips.push({ index, from: start, to: to + AFTER_MS });
  }
  return clips;
}

const secondsOf = (clips) => clips.reduce((ms, c) => ms + c.to - c.from, 0) / 1000;

/**
 * Which of one person's waiting parts go in the next request: the oldest first,
 * as many as fit. Null when it is better to wait for more of what they say, which
 * is only while they are still on the call (`more`).
 *
 * `said`: how long this person speaks on the whole call as far as it is known,
 * and whether that is all of it (`{ ms, all }`). Under a second altogether is a
 * breath or a chair, and is sent to nobody (`silent`). But somebody's short last
 * "yes" is a sentence like any other, however little there is of it here: only
 * the whole call tells the two apart, so until it is known, it waits.
 *
 * @returns {{ parts: object[], clips: object[], seconds: number, silent: boolean }|null}
 */
function nextRequest(waiting, { more, said = null }) {
  const out = { parts: [], clips: [], seconds: 0, silent: false };
  let full = false;
  for (const part of [...waiting].sort((a, b) => Number(a.part_index) - Number(b.part_index))) {
    const clips = clipsOf(part);
    const seconds = secondsOf(clips);
    if (out.parts.length && ((out.seconds + seconds) * 1000 > MOST_MS || out.clips.length + clips.length > MOST_CLIPS)) {
      full = true;
      break;
    }
    out.parts.push(part);
    out.clips.push(...clips);
    out.seconds += seconds;
  }
  if (!out.parts.length) return null;
  if (more && !full && out.seconds * 1000 < ENOUGH_MS) return null;
  out.silent = !!said && said.ms < LEAST_VOICE_MS;
  if (out.silent && !said.all) return null;
  return out;
}

/**
 * Where each clip lies in the recording that is sent, in ms. `partMs` is how long
 * each part really is. A sentence that goes on over the end of a part into the
 * next one is not cut in two: the clips on both sides of that seam follow each
 * other without a silence and share a `run`.
 */
function lay(clips, { partMs, startMs = () => null }) {
  let at = 0;
  let run = 0;
  return clips.map((c, i) => {
    const before = clips[i - 1];
    const length = partMs(c.index);
    const to = Math.min(c.to, length);
    const from = Math.min(c.from, to);
    if (before) {
      const seam = c.index === before.index + 1 && before.to >= partMs(before.index) && c.from === 0
        && startMs(c.index) !== null && startMs(before.index) !== null
        && Math.abs(startMs(c.index) - startMs(before.index) - partMs(before.index)) <= 1000;
      if (!seam) {
        run += 1;
        at += BETWEEN_MS;
      }
    }
    const out = { index: c.index, from, to, at, run };
    at += to - from;
    return out;
  });
}

/** The clip that most of `start` to `end` is in, else the nearest one. */
function clipAt(laid, start, end) {
  let best = laid[0];
  let most = -Infinity;
  for (const c of laid) {
    // Below zero it is how far away: a word can be heard a little too early.
    const shared = Math.min(end, c.at + c.to - c.from) - Math.max(start, c.at);
    if (shared > most) {
      best = c;
      most = shared;
    }
  }
  return best;
}

const plain = (w) => String(w || "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "");

/** The words of a sentence with their times, where the service gave them. */
function timedWords(text, words, from) {
  let next = from;
  const tokens = text.split(/\s+/).filter(Boolean).map((token) => {
    const wanted = plain(token);
    // The two lists are the same words; a few apart at most, where the service
    // writes a number or a dash in its own way.
    for (let i = next; wanted && i < Math.min(words.length, next + 4); i += 1) {
      if (plain(words[i].word) === wanted) {
        next = i + 1;
        return { token, start: words[i].start * 1000, end: words[i].end * 1000 };
      }
    }
    return { token, start: null, end: null };
  });
  return { tokens, next };
}

/**
 * The sentences of each part, in its own seconds: `Map(part_index -> [{ start,
 * end, text }])`. `segments` and `words` are the service's, in the seconds of the
 * recording that was sent.
 *
 * A service may hear two stretches as one sentence ("Yes. We load on Friday" said
 * a minute apart), and may let a sentence begin where the last one ended, before
 * the silence. So each word is placed by itself, and a sentence goes in as many
 * pieces as it is of runs.
 */
function place(laid, { segments, words = null, text = "" }) {
  const out = new Map();
  const add = (from, to, said) => {
    const first = clipAt(laid, from, to);
    const end = first.at + first.to - first.from;
    const start = Math.min(Math.max(from, first.at), end);
    const stop = Math.max(start, first.run === clipAt(laid, to, to).run ? to : end);
    const secs = (ms) => Math.round((first.from + ms - first.at) / 10) / 100;
    if (!out.has(first.index)) out.set(first.index, []);
    out.get(first.index).push({ start: secs(start), end: secs(stop), text: said });
  };
  const said = Array.isArray(segments) && segments.length
    ? segments
    : (String(text || "").trim() ? [{ start: laid[0].at / 1000, end: laid[0].at / 1000, text: String(text).trim() }] : []);
  let next = 0;
  for (const s of said) {
    const timed = timedWords(s.text, words || [], next);
    next = timed.next;
    const pieces = [];
    for (const { token, start, end } of timed.tokens) {
      const open = pieces[pieces.length - 1];
      const run = start === null ? open && open.run : clipAt(laid, start, end).run;
      if (open && (run === undefined || run === open.run)) {
        open.tokens.push(token);
        if (end !== null) open.to = end;
      } else pieces.push({ run, tokens: [token], from: start, to: end });
    }
    if (pieces.length > 1) {
      for (const p of pieces) add(p.from ?? s.start * 1000, p.to ?? s.end * 1000, p.tokens.join(" "));
    } else {
      // Its own words say where it is, better than its edges, which may lie in the
      // silence before it.
      const [p] = pieces;
      add(p && p.from !== null ? Math.max(p.from, s.start * 1000) : s.start * 1000, p && p.to !== null ? p.to : s.end * 1000, s.text);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.start - b.start);
  return out;
}

/**
 * The same stretches for a service that gives no times: pieces of at most 20
 * seconds, cut where the person paused. Each is asked for by itself and stands at
 * its own start, so what is in it is never further off than it is long.
 */
function piecesOf(clips, parts) {
  return clips.flatMap((clip) => {
    const voice = voiceOf(parts.find((p) => Number(p.part_index) === clip.index)) || [];
    // Between two stretches is a pause; between two slices of one, only a place
    // where a cut is possible.
    const inside = voice.filter(([from]) => from > clip.from && from < clip.to);
    const cuts = inside.map(([from]) => {
      const before = voice.filter(([, to]) => to <= from).pop();
      return { at: before ? Math.round((before[1] + from) / 2) : from, pause: !!before && before[1] < from };
    });
    const pieces = [];
    let from = clip.from;
    while (clip.to - from > LONGEST_PIECE_MS) {
      const start = from;
      const near = cuts.filter((c) => c.at > start && c.at - start <= LONGEST_PIECE_MS);
      const cut = near.filter((c) => c.pause).pop() || near.pop() || { at: start + LONGEST_PIECE_MS };
      pieces.push({ index: clip.index, from, to: cut.at });
      from = cut.at;
    }
    pieces.push({ index: clip.index, from, to: clip.to });
    return pieces;
  });
}

module.exports = { MOST_MS, ENOUGH_MS, BETWEEN_MS, LONGEST_PIECE_MS, clipsOf, secondsOf, nextRequest, lay, place, piecesOf };
