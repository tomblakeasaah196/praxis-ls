/**
 * Where somebody speaks in a recorded part (16540;
 * doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G4).
 *
 * In a group each person is silent most of the time. The recorder measures its
 * own microphone and sends, with each part, the stretches that hold a voice:
 * `voice` is `[[from_ms, to_ms, level], ...]` in the part's own time, the level
 * in decibels below the loudest a microphone can say (0). A page that does not
 * measure sends none, and its part counts as a voice from end to end.
 */
"use strict";

/** Less voice than this in a part is a breath or a chair: the part is kept and
 *  sent to nobody, because a speech service invents sentences in silence. */
const LEAST_VOICE_MS = 1000;

/** Nobody speaks in this part: its page measured it. */
const isSilent = (part) => part.voice_ms !== null && part.voice_ms !== undefined && Number(part.voice_ms) < LEAST_VOICE_MS;

/** The stretches of a part, or null when nobody measured it. */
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

module.exports = { LEAST_VOICE_MS, isSilent, voiceOf, levelIn, usableSegments };
