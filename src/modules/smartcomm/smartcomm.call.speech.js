/**
 * The parts of a group call, from sound to words (guide G4).
 *
 * A part of a call of two goes to the speech service as it is, and nothing here
 * touches it but `voiceIn` (`transcribePartJob`). In a group each person is silent most of the
 * time, so a part is listened to first and only the voice in it is sent, together
 * with what the same person said in their other waiting parts:
 *
 *   1. listen      where in the part is a voice (smartcomm.call.voice.js)
 *   2. wait        too little for a request, and the person is still on the call:
 *                  the next part's job, or the end, sends it
 *   3. send        the voice of up to two minutes, end to end, to Groq with the
 *                  time of each word; else to Gemini, clip by clip
 *   4. put back    every sentence in its own part, at its own second
 *
 * A part that cannot be listened to is not lost for that: it goes as it is, whole
 * and alone, the way a part of a call of two does.
 *
 * Two attempts for each part, and then it has failed (O1), as for a call of two:
 * Groq once and Gemini once, or, while Groq is full, Gemini twice. A request that
 * fails takes none of its parts with it: the second attempt is for each part on
 * its own. And a service that is FULL is no failure: it listened to nothing, so
 * the parts go to the other one together. When both are, they are given back and
 * the job waits until there is room, because a group's words come a little later
 * and a call of two goes first. While Groq is full and Gemini does not work, the
 * parts keep their claim and are tried again when it has run out, as after a
 * worker that died: three times, and then they have failed.
 */
"use strict";

const storage = require("../../services/storage.service");
const transcription = require("../../services/ai/transcription.service");
const geminiTranscription = require("../../services/ai/gemini-transcription.service");
const { RATE, samplesOf, wavOf } = require("../../services/ai/speech-audio.service");
const { atomically } = require("../../shared/db/tx");
const { logger } = require("../../config/logger");
const repo = require("./smartcomm.call.repo");
const gate = require("./smartcomm.call.gate");
const signals = require("./smartcomm.call.signals");
const { personAt } = require("./smartcomm.call.sides");
const { FINALISE_DEADLINE_MS, PART_NOMINAL_SECONDS, sideIsIn } = require("./smartcomm.call.transcript");
const { LEAST_VOICE_MS, listen, lengthOf } = require("./smartcomm.call.voice");
const { BETWEEN_MS, nextRequest, secondsOf, lay, place, piecesOf } = require("./smartcomm.call.clips");

const pipeline = () => require("./smartcomm.call.pipeline.service");

/** A full service is asked again after this at the latest: it may have said an
 *  hour, and somebody may have raised its limit since. */
const LOOK_AGAIN_MS = 5 * 60_000;
/** A service that has been full for a day is one that does not work. */
const GIVE_UP_MS = 24 * 3_600_000;

const samplesIn = (ms) => Math.round((ms * RATE) / 1000);
const msIn = (samples) => (samples.length / RATE) * 1000;

async function soundOf(part) {
  const audio = await storage.get(part.vault_ref);
  if (!audio) throw new Error("no audio");
  return samplesOf(audio);
}

/* ── Listen ──────────────────────────────────────────────────────────────── */

/** Where in a waiting part is a voice, or null when it could not be listened to,
 *  or not all but `unopenedSeconds` of it. That says nothing about what is in it. */
async function voiceIn(part, { ear, unopenedSeconds = Infinity } = {}) {
  try {
    const samples = await soundOf(part);
    const opened = samples.length / RATE;
    if (Number(part.duration_seconds) - opened > unopenedSeconds) {
      throw new Error(`only ${Math.round(opened)} of ${part.duration_seconds} seconds could be opened`);
    }
    return listen(samples, RATE, ear);
  } catch (err) {
    logger.warn({ err, recording_id: part.recording_id }, "call: a part could not be listened to; it goes whole");
    return null;
  }
}

const settle = (client, part, more) => repo.setPartResult(client, {
  recordingId: part.recording_id, attempts: Number(part.attempts || 0), ...more,
});

/** Nobody speaks in it, so it is finished: no words, and nothing was sent. */
const silent = (client, part) => settle(client, part, { status: "OK" });

/** Is this person still on the call, so that more of their voice may come? */
function moreIsComing(call, person) {
  const last = person && person.stays[person.stays.length - 1];
  return call.status === "IN_CALL" && !!last && !last.left_at && (last.parts_declared === null || last.parts_declared === undefined);
}

/**
 * How long this person speaks on the whole call, as far as it was listened to,
 * and whether nothing can be added to that any more: every part of theirs is
 * here, or is not waited for any longer. A part that went whole may be full of
 * words, so it counts as somebody who spoke.
 */
function saidBy(call, people, side, parts) {
  const known = (p) => p.voice !== null || p.transcript_status !== "PENDING";
  const ms = parts.filter((p) => p.side === side)
    .reduce((n, p) => n + (p.voice === null ? (p.transcript_status === "OK" ? LEAST_VOICE_MS : 0) : Number(p.voice_ms)), 0);
  const over = !!call.ended_at && Date.now() - Date.parse(call.ended_at) >= FINALISE_DEADLINE_MS;
  return { ms, all: over || sideIsIn(call, side, parts, known, Date.now(), people) };
}

/* ── Send ────────────────────────────────────────────────────────────────── */

/**
 * The clips with their samples, and where each lies in the recording sent. Only
 * those samples are kept: somebody who says little may have an hour waiting, and
 * an hour of sound does not fit in a worker's memory.
 */
async function cut(request) {
  const parts = new Map();
  const kept = [];
  for (const part of request.parts) {
    const all = await soundOf(part);
    const index = Number(part.part_index);
    parts.set(index, { ms: msIn(all), startMs: part.started_ms === null ? null : Number(part.started_ms) });
    for (const c of request.clips) {
      if (c.index === index) kept.push({ index, from: c.from, samples: all.slice(samplesIn(c.from), samplesIn(c.to)) });
    }
  }
  const laid = lay(request.clips, { partMs: (i) => parts.get(i).ms, startMs: (i) => parts.get(i).startMs });
  const samples = (index, from, to) => {
    const clip = kept.filter((k) => k.index === index && k.from <= from).pop();
    return clip.samples.subarray(samplesIn(from) - samplesIn(clip.from), samplesIn(to) - samplesIn(clip.from));
  };
  return { laid, samples };
}

/** The one recording Groq gets: the clips, and silence between two that were apart. */
function together({ laid, samples }) {
  const silence = new Int16Array(samplesIn(BETWEEN_MS));
  return wavOf(laid.flatMap((c, i) => [
    ...(i && laid[i - 1].run !== c.run ? [silence] : []), samples(c.index, c.from, c.to),
  ]));
}

async function byGroq({ sound, vendor }) {
  const out = await transcription.transcribe({
    audio: together(sound), mimeType: "audio/wav", language: null, vendor, detectLanguage: true, wordTimes: true,
    maxRetries: 0, fallback: false, limitIsNoFault: true,
  });
  return { ...out, provider: "groq", byPart: place(sound.laid, out), languages: new Map() };
}

async function byGemini({ sound, parts }) {
  const theirs = new Set(parts.map((p) => Number(p.part_index)));
  const pieces = piecesOf(sound.laid.filter((c) => theirs.has(c.index)), parts).filter((p) => p.to > p.from);
  const out = await geminiTranscription.transcribeClips({
    clips: pieces.map((p) => wavOf([sound.samples(p.index, p.from, p.to)])), mimeType: "audio/wav",
  });
  const byPart = new Map();
  const languages = new Map();
  pieces.forEach((p, i) => {
    const { text, detected_language: language } = out.clips[i];
    if (!text) return;
    if (!byPart.has(p.index)) byPart.set(p.index, []);
    byPart.get(p.index).push({ start: Math.round(p.from / 10) / 100, end: Math.round(p.to / 10) / 100, text });
    // The language of a part is the one most of its words are in.
    const said = languages.get(p.index) || { en: 0, fr: 0 };
    said[pipeline().toEnFr(language)] += text.length;
    languages.set(p.index, said);
  });
  return { ...out, byPart, languages };
}

/** One part as it was recorded. A service that gives no times gives its words the
 *  time of the part. */
async function wholePart(part) {
  const audio = await storage.get(part.vault_ref);
  if (!audio) throw new Error("no audio");
  const mimeType = part.media_type;
  const placed = (out, provider) => {
    const text = String(out.text || "").trim();
    const all = text ? [{ start: 0, end: Number(part.duration_seconds) || 0, text }] : [];
    const segments = Array.isArray(out.segments) && out.segments.length ? out.segments : all;
    return { ...out, provider, byPart: new Map([[Number(part.part_index), segments]]), languages: new Map() };
  };
  return {
    groq: async (vendor) => placed(await transcription.transcribe({
      audio, mimeType, language: null, vendor, detectLanguage: true, maxRetries: 0, fallback: false, limitIsNoFault: true,
    }), "groq"),
    gemini: async () => placed(await geminiTranscription.transcribe({ audio, mimeType }), "gemini"),
  };
}

/** What each service is asked with, once the sound of a request is there. */
async function soundFor(request) {
  if (request.whole) return wholePart(request.parts[0]);
  const sound = await cut(request);
  return { groq: (vendor) => byGroq({ sound, vendor }), gemini: (parts) => byGemini({ sound, parts }) };
}

/** How many seconds of a request are of these parts. */
const secondsIn = (request, parts) => (request.whole
  ? request.seconds
  : secondsOf(request.clips.filter((c) => parts.some((p) => Number(p.part_index) === c.index))));

/**
 * One request, and what became of each part of it:
 *
 *   done      `[{ parts, result, attempts }]`, one for each answer
 *   left      no service had room: `[{ part, error, attempts }]`
 *   failed    the same, for those that were tried twice
 *   groqFull  Groq was not tried, or said that it is full
 */
async function send({ sound, parts, first, tenant }) {
  const { errText, isRateLimited, groqVendor, redisClient } = pipeline();
  const redis = redisClient();
  const out = { done: [], left: [], failed: [], groqFull: first !== "groq" };
  const ask = async (provider, fn) => {
    try {
      const result = await fn();
      await signals.providerResult({ slug: tenant.slug, env: tenant.env, provider });
      await gate.answered(redis, provider);
      return { result };
    } catch (err) {
      const full = isRateLimited(err);
      await signals.providerResult({ slug: tenant.slug, env: tenant.env, provider, rateLimited: full });
      if (full) await gate.refused(redis, provider, err);
      logger.warn({ err, provider, full }, "call: a speech service did not take a group's words");
      return { err, full };
    }
  };
  let attempts = 1;
  let groq = "skipped (limiter full)";
  /** False when these were several and it did not work: each is then asked for alone. */
  const askGemini = async (some) => {
    const { result, err, full } = await ask("gemini", () => sound.gemini(some));
    if (result) out.done.push({ parts: some, result, attempts });
    else if (some.length > 1 && !full) return false;
    else out[full ? "left" : "failed"].push(...some.map((part) => ({ part, attempts, error: `groq: ${groq}; gemini: ${errText(err)}` })));
    return true;
  };
  if (first === "groq") {
    const { result, err, full } = await ask("groq", async () => sound.groq(await groqVendor()));
    if (result) return { ...out, done: [{ parts, result, attempts }] };
    groq = errText(err);
    out.groqFull = full;
  }
  const hasRoom = () => gate.takeGemini(redis, { group: true });
  const wait = (some) => out.left.push(...some.map((part) => ({ part, attempts: 1, error: `groq: ${groq}; gemini: rate limited (limiter full)` })));
  if (out.groqFull) {
    // Known to be full (`route` took Gemini's turn), or found out just now.
    if (first === "groq" && !(await hasRoom())) {
      wait(parts);
      return out;
    }
    if (await askGemini(parts)) return out;
  }
  attempts = 2;
  for (const part of parts) {
    if (await hasRoom()) await askGemini([part]);
    else wait([part]);
  }
  return out;
}

/* ── The job ─────────────────────────────────────────────────────────────── */

/** When to look again, once both services are full: the first one that has room. */
async function roomInMs(redis, retryInMs = 0) {
  const waits = await Promise.all(["groq", "gemini"].map((p) => gate.fullForMs(redis, p)));
  return Math.max(1000, Math.min(LOOK_AGAIN_MS, Math.max(retryInMs, Math.min(...waits))));
}

const tooLate = (parts) => parts.some((p) => Date.now() - Date.parse(p.created_at) > GIVE_UP_MS);

/** This person's parts that nobody is working on, a dead worker's among them. */
function waitingOf(all, side) {
  const stale = Date.now() - pipeline().STALE_MINUTES * 60_000;
  return all.filter((p) => p.side === side && p.transcript_status === "PENDING" && !p.purged_at
    && (!p.transcribe_started_at || Date.parse(p.transcribe_started_at) <= stale));
}

/**
 * The next request of one person: `{ sent }`, or why there is none. `turn`: this
 * job has its company's turn already. `whole`: the parts that cannot be listened
 * to, which this job found out.
 */
async function oneRequest({ withDb, callId, side, tenantMeta, env, turn, whole }) {
  const p = pipeline();
  const redis = p.redisClient();
  const slug = tenantMeta && tenantMeta.slug;

  const read = await withDb(async (c) => {
    const call = await repo.findCall(c, callId);
    if (!call) return { skipped: "missing" };
    const waiting = waitingOf(await repo.listRecordingParts(c, callId), side);
    if (!waiting.length) return { skipped: "settled" };
    const refused = await p.notToBeSent(c, call);
    if (!refused) return { unheard: waiting.filter((x) => x.voice === null && !whole.has(x.recording_id)) };
    for (const part of waiting) await settle(c, part, { status: "FAILED", error: refused.error });
    return { skipped: refused.skipped };
  });
  if (read.skipped) return read;

  const listened = [];
  for (const part of read.unheard) {
    const voice = await voiceIn(part);
    if (voice) listened.push({ part, voice });
    else whole.add(part.recording_id);
  }

  const chosen = await withDb(async (c) => {
    for (const { part, voice } of listened) {
      await repo.setPartVoice(c, { recordingId: part.recording_id, voice, voiceMs: lengthOf(voice) });
    }
    const call = await repo.findCall(c, callId);
    const people = await p.peopleOn(c, call);
    const all = await repo.listRecordingParts(c, callId);
    const mine = [];
    for (const part of waitingOf(all, side)) {
      if (part.voice && !part.voice.length) await silent(c, part);
      else if (part.voice || whole.has(part.recording_id)) mine.push(part);
    }
    const alone = mine.find((x) => whole.has(x.recording_id));
    const request = alone
      ? { whole: true, parts: [alone], clips: [], seconds: Number(alone.duration_seconds) || PART_NOMINAL_SECONDS }
      : nextRequest(mine, { more: moreIsComing(call, personAt(people, side)), said: saidBy(call, people, side, all) });
    if (!request) return { skipped: mine.length ? "waiting_for_more" : "nothing_said" };
    if (request.silent) {
      for (const part of request.parts) await silent(c, part);
      return { skipped: "nothing_said" };
    }
    // A bucket of their own: groups never take the turn of a call of two.
    const turnMs = turn ? 0 : await gate.reserveTenantSlot(redis, { slug: `${slug}:groups` });
    if (turnMs > 0) return { deferred: true, retryInMs: turnMs, slotAt: Date.now() + turnMs };
    const over = await p.overBudget(c, request.seconds);
    if (over) {
      for (const part of request.parts) await settle(c, part, { status: "FAILED", error: over.error });
      return { skipped: over.skipped };
    }
    const lane = await gate.route(redis, { seconds: request.seconds, group: true });
    if (!lane.provider && !tooLate(request.parts)) {
      return { deferred: true, retryInMs: await roomInMs(redis, lane.retryInMs), slotAt: Date.now() };
    }
    const claimed = [];
    for (const part of request.parts) {
      const row = await repo.claimPart(c, { recordingId: part.recording_id, staleMinutes: p.STALE_MINUTES, maxRuns: p.PART_MAX_RUNS });
      if (row) claimed.push(row);
    }
    if (!claimed.length) return { skipped: "claimed" };
    const indexes = new Set(claimed.map((x) => Number(x.part_index)));
    return { call, first: lane.provider || "gemini", request: { ...request, parts: claimed, clips: request.clips.filter((x) => indexes.has(x.index)) } };
  });
  if (!chosen.request) return chosen;

  const { call, first, request } = chosen;
  const sound = await soundFor(request).catch((err) => {
    logger.warn({ err, callId, side, whole: !!request.whole }, "call: the sound of a group's parts could not be read");
    return null;
  });
  if (!sound && !request.whole) {
    // They were listened to, and cannot be opened now: each goes as it is.
    request.parts.forEach((x) => whole.add(x.recording_id));
    await withDb((c) => repo.releaseParts(c, request.parts.map((x) => x.recording_id)));
    return { again: true };
  }
  const outcome = sound
    ? await send({ sound, parts: request.parts, first, tenant: { slug, env } })
    // The bytes are gone: no service can help either.
    : { done: [], left: [], failed: [{ part: request.parts[0], attempts: 0, error: "recording unreadable" }], groqFull: false };

  const late = tooLate(request.parts);
  const kept = outcome.failed.filter((x) => outcome.groqFull && Number(x.part.job_runs) < p.PART_MAX_RUNS);
  const back = late ? [] : outcome.left;
  const lost = [...outcome.failed.filter((x) => !kept.includes(x)), ...(late ? outcome.left : [])];
  await withDb(async (c) => {
    for (const { parts, result, attempts } of outcome.done) {
      await atomically(c, () => store(c, { callId, side, call, parts, result, attempts }));
      await p.recordVoiceUsage(c, { userId: call.caller_id, result, fallbackSeconds: Math.round(secondsIn(request, parts)) });
    }
    if (back.length) await repo.releaseParts(c, back.map((x) => x.part.recording_id));
    for (const { part, attempts, error } of lost) {
      await settle(c, part, { status: "FAILED", error, attempts: Number(part.attempts || 0) + attempts });
    }
  });
  const numbers = (list) => list.map((x) => Number((x.part || x).part_index));
  const sent = {
    seconds: Math.round(request.seconds),
    ...(request.whole ? { whole: true } : {}),
    done: outcome.done.map((x) => ({ parts: numbers(x.parts), provider: x.result.provider, attempts: x.attempts })),
    ...(lost.length ? { failed: numbers(lost), error: lost[0].error } : {}),
  };
  if (back.length) return { sent, deferred: true, retryInMs: await roomInMs(redis), slotAt: Date.now() };
  if (kept.length) return { sent, deferred: true, retryInMs: p.STALE_MINUTES * 60_000 + 1000, slotAt: Date.now() };
  return { sent };
}

/**
 * The `call-transcribe-part` job of a person in a group. The job is named after
 * one part and works on everything of that person's that waits, one request after
 * another: a part that came in while this one was busy may have found its own job
 * already here. `slotAt`: this job has waited for its company's turn.
 */
async function groupPartJob({ withDb, callId, side, tenantMeta = null, env = "live", origin = "upload", slotAt = null }) {
  const requests = [];
  const whole = new Set();
  let turn = !!slotAt;
  let out;
  do {
    out = await oneRequest({ withDb, callId, side, tenantMeta, env, turn, whole });
    if (out.sent) requests.push(out.sent);
    turn = false;
  } while ((out.sent || out.again) && !out.deferred);
  await withDb((c) => pipeline().finaliseIfReady(c, { callId, tenantMeta, env, origin }));
  delete out.sent;
  return { ...out, ...(requests.length ? { requests } : {}) };
}

/** The words of each part, under its own number and in its own seconds. */
async function store(client, { callId, side, call, parts, result, attempts }) {
  const { toEnFr } = pipeline();
  const whole = toEnFr(result.detected_language, call.summary_language || "en");
  const rows = [];
  for (const part of parts) {
    const index = Number(part.part_index);
    const said = result.languages.get(index);
    const language = said ? (said.fr > said.en ? "fr" : "en") : whole;
    // Null: settled meanwhile, because this person's words were erased.
    const kept = await repo.setPartResult(client, {
      recordingId: part.recording_id, status: "OK", language, attempts: Number(part.attempts || 0) + attempts, provider: result.provider,
    });
    if (!kept) continue;
    const segments = result.byPart.get(index) || [];
    rows.push({
      partIndex: index, text: segments.map((x) => x.text).join(" "), language, provider: result.provider, certified: true, segments,
    });
  }
  await repo.insertTranscriptRows(client, { callId, side, rows });
}

module.exports = { groupPartJob, voiceIn, GIVE_UP_MS };
