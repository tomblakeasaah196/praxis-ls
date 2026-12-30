/**
 * The parts of a group call, from sound to words (guide G4).
 *
 * A part of a call of two goes to the speech service as it is, and nothing here
 * touches it (`transcribePartJob`). In a group each person is silent most of the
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
 * One Groq attempt, then one Gemini attempt, then the parts have failed (O1), as
 * for a call of two. The one difference: a service that is FULL is no failure.
 * The parts are given back and the job waits until there is room, because a
 * group's words come a little later and a call of two goes first. While Groq is
 * full and Gemini does not work, the parts keep their claim and are tried again
 * when it has run out, as after a worker that died: three times, and then they
 * have failed.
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
const { listen, lengthOf } = require("./smartcomm.call.voice");
const { BETWEEN_MS, nextRequest, lay, place, piecesOf } = require("./smartcomm.call.clips");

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

/** One waiting part, listened to: `{ part, voice }`, or `{ part, error }`. */
async function heard(part) {
  try {
    return { part, voice: listen(await soundOf(part), RATE) };
  } catch (err) {
    // The bytes are gone or are no sound: no service can help either.
    logger.warn({ err, recording_id: part.recording_id }, "call: a part of a group could not be listened to");
    return { part, error: "recording unreadable" };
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

async function byGemini({ sound, request }) {
  const pieces = piecesOf(sound.laid, request.parts).filter((p) => p.to > p.from);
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

/**
 * One request: Groq once, then Gemini once. `{ ok, result }`, or `{ ok: false,
 * error }`: with `full` when neither had room, and `groqFull` when Groq had none
 * and Gemini failed.
 */
async function send({ request, first, tenant }) {
  const { errText, isRateLimited, groqVendor, redisClient } = pipeline();
  const redis = redisClient();
  let sound;
  try {
    sound = await cut(request);
  } catch (err) {
    logger.warn({ err }, "call: the parts of a group could not be cut");
    return { ok: false, attempts: 0, error: "recording unreadable" };
  }
  const ask = async (provider, fn) => {
    try {
      const result = await fn();
      await signals.providerResult({ slug: tenant.slug, env: tenant.env, provider });
      return { result };
    } catch (err) {
      const full = isRateLimited(err);
      await signals.providerResult({ slug: tenant.slug, env: tenant.env, provider, rateLimited: full });
      if (full) await gate.markFull(redis, provider, gate.retryAfterMs(err));
      logger.warn({ err, provider, full }, "call: a speech service did not take a group's words");
      return { err, full };
    }
  };
  let attempts = 0;
  let groq = "skipped (limiter full)";
  let groqFull = first !== "groq";
  if (first === "groq") {
    attempts += 1;
    const out = await ask("groq", async () => byGroq({ sound, vendor: await groqVendor() }));
    if (out.result) return { ok: true, attempts, result: out.result };
    groq = errText(out.err);
    groqFull = out.full;
    if (!(await gate.takeGemini(redis, { group: true }))) return { ok: false, full: true, attempts, error: `groq: ${groq}; gemini: rate limited (limiter full)` };
  }
  attempts += 1;
  const out = await ask("gemini", () => byGemini({ sound, request }));
  if (out.result) return { ok: true, attempts, result: out.result };
  return { ok: false, full: out.full, groqFull, attempts, error: `groq: ${groq}; gemini: ${errText(out.err)}` };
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
 * job has its company's turn already.
 */
async function oneRequest({ withDb, callId, side, tenantMeta, env, turn }) {
  const p = pipeline();
  const redis = p.redisClient();
  const slug = tenantMeta && tenantMeta.slug;

  const read = await withDb(async (c) => {
    const call = await repo.findCall(c, callId);
    if (!call) return { skipped: "missing" };
    const waiting = waitingOf(await repo.listRecordingParts(c, callId), side);
    if (!waiting.length) return { skipped: "settled" };
    const refused = await p.notToBeSent(c, call);
    if (!refused) return { unheard: waiting.filter((x) => x.voice === null) };
    for (const part of waiting) await settle(c, part, { status: "FAILED", error: refused.error });
    return { skipped: refused.skipped };
  });
  if (read.skipped) return read;

  const listened = [];
  for (const part of read.unheard) listened.push(await heard(part));

  const chosen = await withDb(async (c) => {
    for (const { part, voice, error } of listened) {
      if (error) await settle(c, part, { status: "FAILED", error });
      else {
        const row = await repo.setPartVoice(c, { recordingId: part.recording_id, voice, voiceMs: lengthOf(voice) });
        if (row && !voice.length) await silent(c, row);
      }
    }
    const call = await repo.findCall(c, callId);
    const person = personAt(await p.peopleOn(c, call), side);
    const mine = waitingOf(await repo.listRecordingParts(c, callId), side).filter((x) => x.voice !== null);
    const request = nextRequest(mine, { more: moreIsComing(call, person) });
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
  const outcome = await send({ request, first, tenant: { slug, env } });
  if (outcome.full && !tooLate(request.parts)) {
    await withDb((c) => repo.releaseParts(c, request.parts.map((x) => x.recording_id)));
    return { deferred: true, retryInMs: await roomInMs(redis), slotAt: Date.now() };
  }
  if (outcome.groqFull && request.parts.every((x) => Number(x.job_runs) < p.PART_MAX_RUNS)) {
    return { deferred: true, retryInMs: p.STALE_MINUTES * 60_000 + 1000, slotAt: Date.now() };
  }
  await withDb(async (c) => {
    if (outcome.ok) {
      await atomically(c, () => store(c, { callId, side, call, request, outcome }));
      await p.recordVoiceUsage(c, { userId: call.caller_id, result: outcome.result, fallbackSeconds: Math.round(request.seconds) });
      return;
    }
    for (const part of request.parts) {
      await settle(c, part, { status: "FAILED", error: outcome.error, attempts: Number(part.attempts || 0) + outcome.attempts });
    }
  });
  return {
    sent: {
      status: outcome.ok ? "OK" : "FAILED", parts: request.parts.map((x) => Number(x.part_index)), seconds: Math.round(request.seconds),
      ...(outcome.ok ? { provider: outcome.result.provider } : { error: outcome.error }), attempts: outcome.attempts,
    },
  };
}

/**
 * The `call-transcribe-part` job of a person in a group. The job is named after
 * one part and works on everything of that person's that waits, one request after
 * another: a part that came in while this one was busy may have found its own job
 * already here. `slotAt`: this job has waited for its company's turn.
 */
async function groupPartJob({ withDb, callId, side, tenantMeta = null, env = "live", origin = "upload", slotAt = null }) {
  const requests = [];
  let turn = !!slotAt;
  let out;
  for (;;) {
    out = await oneRequest({ withDb, callId, side, tenantMeta, env, turn });
    if (!out.sent) break;
    requests.push(out.sent);
    turn = false;
  }
  await withDb((c) => pipeline().finaliseIfReady(c, { callId, tenantMeta, env, origin }));
  return { ...out, ...(requests.length ? { requests } : {}) };
}

/** The words of each part, under its own number and in its own seconds. */
async function store(client, { callId, side, call, request, outcome }) {
  const { result, attempts } = outcome;
  const { toEnFr } = pipeline();
  const whole = toEnFr(result.detected_language, call.summary_language || "en");
  const rows = [];
  for (const part of request.parts) {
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

module.exports = { groupPartJob, GIVE_UP_MS };
