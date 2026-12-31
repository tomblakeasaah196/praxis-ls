/**
 * The words nobody said, in a call of two (30/12/2026).
 *
 * A part of a call of two goes to the speech service whole, and in a silence the
 * service invents words: "Thank you for watching!", "you". So the server listens
 * to the part as well (smartcomm.call.voice.js, with its CAREFUL ear). Where nobody
 * speaks in all of it, nothing is asked. Otherwise a sentence that lies where there
 * is no voice is left out.
 *
 * In doubt it stays. A certified transcript with a "you" too many can be read; one
 * without somebody's "oui" is wrong. And the service's times are no more than
 * roughly right: mostly to a second, now and then wrong by several, above all after
 * a silence. So a sentence goes only when
 *
 *   1. there is no voice within two seconds of it, and
 *   2. no voice in the half minute around it is still without a sentence and long
 *      enough to be these very words, put at a wrong moment.
 *
 * Nothing here reads a database, a store or a service.
 */
"use strict";

/** How far a time may be out before the second rule has to help. */
const LEEWAY_MS = 2000;
/** The service listens to half a minute at a time, and no time in it can be more
 *  wrong than that. */
const WINDOW_MS = 30_000;
/** The quickest speaker needs so long for a letter. */
const LETTER_MS = 40;
/** So much voice without a sentence is no cough and no chair, whatever the words. */
const SURELY_SPEECH_MS = 1000;
/** A pause between two words of one sentence. */
const PAUSE_MS = 700;

/** Stretches of voice with no more than a pause between them, as one. */
function joined(voice) {
  const out = [];
  for (const [from, to] of voice) {
    const last = out[out.length - 1];
    if (last && from - last[1] <= PAUSE_MS) last[1] = to;
    else out.push([from, to]);
  }
  return out;
}

const within = (s, [from, to], ms) => to >= s.start * 1000 - ms && from <= s.end * 1000 + ms;

/** The sentences (`{ start, end, text }`, in seconds) that somebody said. */
function saidIn(sentences, voice) {
  const near = new Set(sentences.filter((s) => voice.some((v) => within(s, v, LEEWAY_MS))));
  const without = joined(voice.filter((v) => ![...near].some((s) => within(s, v, LEEWAY_MS))));
  const mayBe = (s, v) => within(s, v, WINDOW_MS) && v[1] - v[0] >= Math.min(SURELY_SPEECH_MS, LETTER_MS * s.text.length);
  return sentences.filter((s) => near.has(s) || without.some((v) => mayBe(s, v)));
}

/**
 * What a speech service answered about a part, without what nobody said. Words
 * with no times stay as they are, and so does everything when the part could not
 * be listened to (`voice` null). `leftOut`: how many sentences went.
 */
function withoutInvented(result, voice) {
  const all = Array.isArray(result.segments) ? result.segments : [];
  const said = voice ? saidIn(all, voice) : all;
  if (said.length === all.length) return { ...result, leftOut: 0 };
  return { ...result, text: said.map((s) => s.text).join(" "), segments: said, leftOut: all.length - said.length };
}

module.exports = { saidIn, withoutInvented };
