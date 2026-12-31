/**
 * Voice-to-text (AI_ARCHITECTURE §3/§6). Provider: Groq/Whisper (OpenAI-compatible
 * transcription endpoint). Keys come from the tenant's governance vendor config
 * where set, else the platform env. Swappable behind this one function; throws a
 * clear error when no provider is configured (parity with PDF needing Chromium).
 */
"use strict";

const { config } = require("../../config/env");
const platformVendors = require("../platform/ai-vendor.service");

const { logger } = require("../../config/logger");

/**
 * transcribe({ audio, mimeType, language, vendor }) → { text, audio_seconds, provider }.
 * `audio` is a Buffer; `vendor` is an optional decrypted governance config
 * ({ api_key, endpoint_url, model }) resolved from governance (DB).
 *
 * `language` is an ISO-639-1 hint ("en" / "fr"), and it is a hint the caller
 * should give whenever it has one. Whisper detects the language on its own and
 * is good at it on a clean thirty-second clip — it is markedly less good on a
 * five-second one with a forklift behind it, and its failure mode is not an
 * error but a fluent TRANSLATION into the language it guessed. A transcript
 * that reads as confident English of a French instruction is worse than no
 * transcript, because nothing about it looks wrong.
 *
 * `detectLanguage: true` is the CALLER-PART path (Smart Comms PR-2, guide row
 * 7): the request asks the vendor for `verbose_json`, the ONE response format
 * that reports what language it decided the audio was in, and the answer comes
 * back as `detected_language`. A call deliberately sends NO hint at all — a
 * code-switched conversation is transcribed in 60–120 s parts, each part
 * detected on its own, so a mid-call switch survives verbatim instead of being
 * forced into whichever language the call started in. This is opt-in rather
 * than the default because the hint is the right answer for every other caller
 * in the product (a voice note is one language, and the reader said which).
 */
async function transcribe({ fallback = true, ...args } = {}) {
  try {
    return await transcribeWithGroq(args);
  } catch (err) {
    // Nothing to send: no provider can help, so none is asked.
    if (!fallback || !Buffer.isBuffer(args.audio) || args.audio.length === 0) throw err;
    return transcribeWithGemini(args, err);
  }
}

/**
 * Gemini stands in when Groq cannot answer: its limit reached, paused, down,
 * or not set up (owner, 17/12/2026: "Never fail. We are really dependent on
 * these transcripts."). Calls already did this in their own pipeline, which
 * passes `fallback: false` to keep its per-part bookkeeping; every other voice
 * feature (voice notes, dictation, training notes, vacancy intake) comes here.
 * The Groq failure was already counted toward pausing it. When Gemini fails
 * too, Groq's error is the one thrown, so a queued note still parks and a
 * screen still says what Groq said.
 */
async function transcribeWithGemini({ audio, mimeType = "audio/mpeg", language = null, detectLanguage = false }, groqError) {
  let out;
  try {
    out = await require("./gemini-transcription.service").transcribe({ audio, mimeType, purpose: "audio", language });
  } catch (err) {
    logger.warn({ err, groq: groqError && groqError.message }, "transcription failed on Groq and on Gemini");
    throw groqError;
  }
  logger.warn({ err: groqError }, "Groq could not transcribe; Gemini did");
  return {
    text: out.text || "",
    audio_seconds: out.audio_seconds || 0,
    provider: "gemini",
    model: out.model,
    usage: out.usage,
    detected_language: detectLanguage ? out.detected_language || null : null,
    // Gemini gives the words without times.
    segments: null,
  };
}

async function transcribeWithGroq({
  audio, mimeType = "audio/mpeg", language = null, vendor = null, detectLanguage = false, maxRetries, wordTimes = false, limitIsNoFault = false,
}) {
  // Synchronous transcription callers (mail dictation, vacancy intake,
  // training notes and Smart Comms) do not pass a vendor object. The queued AI
  // worker does, but requiring every caller to repeat that lookup made the
  // Platform Console configuration invisible to the synchronous paths: they
  // checked only GROQ_API_KEY and incorrectly said voice input was not set up.
  // Resolve the same deploy-wide `groq` row here, at the shared boundary.
  let resolved = vendor;
  if (!resolved) {
    try {
      resolved = await platformVendors.getConfig("groq");
    } catch (err) {
      // Preserve the documented env fallback during a platform-DB outage.
      logger.warn({ err }, "could not resolve platform transcription vendor; using environment fallback");
    }
  }
  const enabledVendor = resolved && resolved.is_active !== false ? resolved : null;
  const apiKey = (enabledVendor && enabledVendor.api_key) || config.GROQ_API_KEY;
  const baseURL = (enabledVendor && enabledVendor.endpoint_url) || config.WHISPER_BASE_URL;
  if (!apiKey) throw new Error("voice transcription provider not configured (Groq/Whisper key missing)");
  if (!Buffer.isBuffer(audio) || audio.length === 0) throw new Error("transcribe needs a non-empty audio Buffer");

  // Paused (decision 4): the calm SERVICE_PAUSED, and a queued voice note is
  // parked to be transcribed once the provider answers (workers.js).
  const health = require("../platform/service-health.service");
  await health.assertAvailable("transcription");

  const OpenAI = require("openai");
  // `maxRetries` is the SDK's own retry count (2 when omitted). The call
  // pipeline passes 0: one Groq attempt, then Gemini (owner decision A-1).
  const groq = new OpenAI({ apiKey, baseURL, ...(maxRetries !== undefined ? { maxRetries } : {}) });
  const model = (enabledVendor && enabledVendor.model) || "whisper-large-v3";
  try {
    const res = await groq.audio.transcriptions.create({
      file: await toFile(audio, `audio.${extFor(mimeType)}`, mimeType),
      model,
      // Omitted rather than sent empty: the endpoint treats an empty string as
      // a language it cannot parse on some deployments, where absent means
      // "detect it yourself", which is the behaviour we want when nobody said.
      ...(LANGUAGES.has(String(language || "").toLowerCase())
        ? { language: String(language).toLowerCase() }
        : {}),
      // `verbose_json` is the only response format that carries the vendor's
      // own language decision (see the header). Opt-in, so every existing
      // caller keeps the plain `{ text }` answer it has always parsed.
      ...(detectLanguage ? { response_format: "verbose_json" } : {}),
      // Each word with its time as well: a recording put together from several
      // pieces is taken apart again by them (smartcomm.call.speech.js).
      ...(detectLanguage && wordTimes ? { timestamp_granularities: ["word", "segment"] } : {}),
    });
    health.success("transcription");
    return {
      text: (res && res.text) || "",
      audio_seconds: res.duration || 0,
      provider: "groq",
      // Absent unless `detectLanguage` asked for it: null, never a guess made
      // up here from the hint we sent (the hint is what we ASKED for; this
      // field is what the vendor HEARD, and conflating them would defeat the
      // whole point of per-part detection).
      detected_language: (res && (res.language || null)) || null,
      // WHEN each sentence was said, in seconds from the start of this audio.
      // `verbose_json` has always carried it and it was dropped here, which is
      // why a call's transcript could only be two blocks, one per person: with
      // no times there is no order between what the two of them said. Null
      // when the format was not asked for or the vendor sent none.
      segments: detectLanguage ? cleanSegments(res && res.segments) : null,
      ...(wordTimes ? { words: cleanWords(res && res.words) } : {}),
    };
  } catch (err) {
    logger.warn({ err }, "transcription failed");
    // Audit 08/12: warn only. A provider failure counts toward pausing it.
    // Whoever knows what to do with a full limit says so: it is not a failure
    // then, and must not pause everybody's voice notes.
    if (!(limitIsNoFault && health.isRateLimited(err))) health.failure("transcription", err, { what: "transcribe" });
    throw err;
  }
}

/** The most segments kept for one part. A two-minute part is a few dozen. */
const MAX_SEGMENTS = 400;

/**
 * The vendor's segments, reduced to what is kept: `{ start, end, text }`, in
 * seconds, in order. Anything that is not a usable time and some words is
 * dropped, so a caller never has to check again. Null when there are none.
 */
function cleanSegments(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const s of raw) {
    if (!s) continue;
    const start = Number(s.start);
    const end = Number(s.end);
    const text = String(s.text || "").replace(/\s+/g, " ").trim();
    if (!Number.isFinite(start) || start < 0 || !text) continue;
    out.push({
      start: Math.round(start * 100) / 100,
      end: Math.round((Number.isFinite(end) && end >= start ? end : start) * 100) / 100,
      text: text.slice(0, 2000),
    });
    if (out.length >= MAX_SEGMENTS) break;
  }
  out.sort((a, b) => a.start - b.start);
  return out.length ? out : null;
}

/** The vendor's words with their times, `{ word, start, end }` in seconds, or null. */
function cleanWords(raw) {
  if (!Array.isArray(raw)) return null;
  const out = raw
    .map((w) => ({ word: String((w && w.word) || "").trim(), start: Number(w && w.start), end: Number(w && w.end) }))
    .filter((w) => w.word && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start);
  return out.length ? out : null;
}

/** The language hints this deployment accepts. Two, because two is what the
 *  corridor speaks and an unchecked passthrough is a free-text field going to
 *  a vendor. */
const LANGUAGES = new Set(["en", "fr"]);

/**
 * The extension Whisper is given.
 *
 * The endpoint decides what a file IS partly from its name, and a buffer sent as
 * a bare "audio" is a coin flip — so the container the browser recorded in is
 * named explicitly. Falls back to mp3, which is what the default mimeType says.
 */
function extFor(mimeType) {
  const type = String(mimeType || "").split(";")[0].trim().toLowerCase();
  return (
    {
      "audio/webm": "webm",
      "audio/ogg": "ogg",
      "audio/mp4": "mp4",
      "audio/m4a": "m4a",
      "audio/x-m4a": "m4a",
      "audio/wav": "wav",
      "audio/x-wav": "wav",
      "audio/mpeg": "mp3",
    }[type] || "mp3"
  );
}

// openai SDK's toFile helper (lazy so tests without the dep still load this file).
async function toFile(buffer, name, type) {
  const { toFile: tf } = require("openai");
  return tf(buffer, name, { type });
}

module.exports = { transcribe, cleanSegments };
