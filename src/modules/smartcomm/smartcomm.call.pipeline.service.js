/**
 * Smart Comms calls: the record pipeline (doc/SMART_COMMS_CALLS_AUDIT.md
 * PR-2; guide §4.5).
 *
 *   upload    each recorded part is a complete audio file (the recorder
 *             restarts at every part boundary). The server checks its
 *             container header, stores it under a key fixed by (call, side,
 *             part) and enqueues one `call-transcribe-part` job.
 *   part job  owner decision O1, exactly: one Groq attempt, then Gemini once,
 *             then the part has failed. Nothing retries it automatically.
 *             In front of it (PR-5, audit D2): the tenant's daily audio
 *             budget, and the shared provider limiters (smartcomm.call.gate):
 *             a full Groq limiter sends the part straight to Gemini, and
 *             with both full the part waits without calling anyone.
 *             The part is listened to before it is sent. Nobody speaks in
 *             it: no provider is asked. Of what one answers, the sentences
 *             nobody said are left out (smartcomm.call.silence).
 *   complete  each side declares how many parts it made
 *             (`POST /calls/:id/recording/complete`).
 *   finalise  runs once both sides are declared and every declared part has a
 *             result, or at the deadline (ended_at + 10 min). It assembles
 *             the transcript, drafts the summary (Gemini, then DeepSeek: O2)
 *             and notifies the caller once (`notified_at`). A transcript is
 *             CERTIFIED only when every declared part is; otherwise the draft
 *             names the minutes that are missing.
 *   post      a complete summary of a call that has just ended is posted in
 *             the conversation by itself (owner, 26/12/2026, PPL-12), as an
 *             automatic message from the caller. An incomplete one waits for
 *             the caller, as does every one where the company chose so.
 *
 * No job holds a database connection while a provider is working (audit D3):
 * each reads in one short connection, calls out with none, and writes in
 * another. The only automatic re-run is for work that never happened (a part
 * or a finalise whose job died), capped per part and per call.
 */
"use strict";

const { callSummary } = require("@praxis/shared");
const storage = require("../../services/storage.service");
const transcription = require("../../services/ai/transcription.service");
const geminiTranscription = require("../../services/ai/gemini-transcription.service");
const llm = require("../../services/ai/llm.service");
const governance = require("../ai/governance/governance.service");
const alerts = require("../../services/platform/alert-routing.service");
const repo = require("./smartcomm.call.repo");
const { CERTIFIED_PROVIDERS, PART_MAX_SECONDS, isGroup, isSide } = require("./smartcomm.call.vocab");
const events = require("./smartcomm.events");
const { emitEvent, audit, resolveActorId } = require("../../shared/events/emit");
const { atomically } = require("../../shared/db/tx");
const { AppError } = require("../../utils/errors");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const { logger } = require("../../config/logger");
const gate = require("./smartcomm.call.gate");
const signals = require("./smartcomm.call.signals");
const { SIDES, sidesOf, usersOf, readersOf, mayRead, seatSide, personAt, baseOf, placeOf } = require("./smartcomm.call.sides");
const {
  FINALISE_DEADLINE_MS, PART_NOMINAL_SECONDS, NEVER_ARRIVED_MS, isPipelineEligible, finaliseReady, recordingStartS, transcriptGaps,
  unrecordedSides, clock, gapNote, buildAttributedTranscript, conversationText, partOffsets, buildTurns,
} = require("./smartcomm.call.transcript");
const { CAREFUL } = require("./smartcomm.call.voice");
const { voiceIn } = require("./smartcomm.call.speech");
const { withoutInvented } = require("./smartcomm.call.silence");
const { summaryPrompt, DRAFT_LANGUAGES, MAX_PROMPT_TRANSCRIPT_CHARS } = require("./smartcomm.call.prompt");

/** One part of mono Opus at ~32 kbps for 120 s is ~0.5 MB; 12 MB bounds
 *  pathological input (a browser sending raw PCM), not a real part. */
const MAX_PART_BYTES = 12 * 1024 * 1024;
/** Per side, per call (audit B13). 30 minutes at 200 kbps is ~45 MB. */
const MAX_SIDE_BYTES = 50 * 1024 * 1024;
/** Uploads and declarations are accepted until this long after the end. */
const UPLOAD_WINDOW_MS = 15 * 60 * 1000;
/** A claim older than this belongs to a dead worker. */
const STALE_MINUTES = 10;
/** Automatic runs of a part whose job never finished (not provider failures). */
const PART_MAX_RUNS = 3;
/** A part of which more than this could not be opened says nothing about who
 *  speaks in it: all of it is sent, and all of the answer is kept. */
const UNOPENED_SECONDS = 3;
/** How often a person may re-run one failed part by hand. */
const PART_MAX_MANUAL_RUNS = 3;
/** Finalise runs a call may have before the sweep stops choosing it. */
const CALL_MAX_FINALISE_RUNS = 5;
const SUMMARY_MAX_TOKENS = 2048;
/** D7: audio is kept 30 days (tenant-overridable). */
const RETENTION_DAYS = 30;
/** Queue priorities (BullMQ: lower runs first). Parts of calls still going,
 *  then parts of calls that have ended (their summary is waiting), then the
 *  sweep's and an admin's re-runs (§3 PR-5 step 2). */
const PART_PRIORITY = Object.freeze({ live: 1, finalise: 2, reprocess: 3 });
/** A part of a group comes after every part of a call of two (group calls, G4). */
const GROUP_PART_PRIORITY = 4;
/** For so long after a group call its summary is still news. */
const LATE_NEWS_MS = 24 * 3_600_000;
/** The error stored on a part refused by the daily audio budget. */
const OVER_BUDGET = "over_budget";
/** The usage-ledger call type for call parts (featureKey stays `voice`). */
const USAGE_CALL_TYPE = "call.transcribe";

const cref = (id) => "comms_call:" + id;
const groupRepo = () => require("./smartcomm.group-call.repo");

/* ── Pure helpers (exported: they carry the contract) ───────────────────── */

/** The vendor's language answer as en/fr; anything else is the fallback. */
function toEnFr(value, fallback = "en") {
  const v = String(value || "").trim().toLowerCase();
  if (!v) return fallback;
  if (v.startsWith("en") || v.startsWith("english")) return "en";
  if (v.startsWith("fr") || v.startsWith("french")) return "fr";
  return fallback;
}

/** Which side of the call this user is on, or null. */
function sideOf(call, userId) {
  if (!call || !userId) return null;
  if (call.caller_id === userId) return "caller";
  if (call.callee_id === userId) return "callee";
  return null;
}

/**
 * The container a part's bytes are in, from its first bytes (audit A3). Only a
 * complete file starts with one of these; a slice of a longer WebM stream
 * starts with a Cluster (1F 43 B6 75) and no decoder can read it.
 */
function sniffContainer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0x1a && buffer[1] === 0x45 && buffer[2] === 0xdf && buffer[3] === 0xa3) {
    return { container: "webm", mediaType: "audio/webm", ext: "webm" };
  }
  if (buffer.toString("latin1", 4, 8) === "ftyp") return { container: "mp4", mediaType: "audio/mp4", ext: "mp4" };
  if (buffer.toString("latin1", 0, 4) === "OggS") return { container: "ogg", mediaType: "audio/ogg", ext: "ogg" };
  return null;
}

/** The storage key of one part: fixed by (call, side, part), so a re-upload
 *  replaces the object instead of orphaning it (audit B12). */
function partKey({ tenant, callId, side, partIndex, ext }) {
  return `tenant_${tenant}/comms/calls/${callId}/${side}_${String(partIndex).padStart(3, "0")}.${ext}`;
}

/**
 * Where a transcript's words came from, for the UI label.
 *   browser-live  any current row is from the retired in-call capture
 *   gemini        certified, and at least one part went to Gemini
 *   groq          certified, every part from Groq
 */
function transcriptProvenance(rows) {
  if (rows.some((r) => r.certified !== true)) return "browser-live";
  return rows.some((r) => r.provider === "gemini") ? "gemini" : "groq";
}

/** The LLM being down, or no words, outranks the transcript's provenance. */
function provenanceOf({ llmOk, rows }) {
  if (!llmOk || !rows.length) return "transcript-only";
  return transcriptProvenance(rows);
}

/** Prose plus the gap sentence, inside the contract's length. */
function withNote(text, note) {
  const max = callSummary.LIMITS.summaryMax;
  const body = String(text || "").trim();
  if (!note) return body.length > max ? `${body.slice(0, max - 1)}…` : body;
  const room = max - note.length - 2;
  const head = body.length > room ? `${body.slice(0, Math.max(0, room - 1))}…` : body;
  return head ? `${head}\n\n${note}` : note.slice(0, max);
}

/* ── Realtime (best-effort) ─────────────────────────────────────────────── */
function rtToUser(userId, event, payload, { slug = null } = {}) {
  // The person's COMMS room, which every socket of theirs joins in LIVE and in
  // TEST alike: a call rings whichever mode they have on screen, because calls
  // are live in both (smartcomm.env.js). `env` is no longer read here.
  const tenant = slug || requestContext.getTenant();
  if (tenant && userId) realtime.publishToCommsUser(tenant, userId, event, payload);
}

/** The tenant's recording switch: the one helper, failing closed (B14). */
function recordingEnabled(client) {
  return require("./smartcomm.call.service").recordingEnabled(client);
}

/** This call's: the tenant's switches, and the caller's choice (G0). */
function recordingForCall(client, call) {
  return require("./smartcomm.call.service").recordingForCall(client, call);
}

/* ── Queue ──────────────────────────────────────────────────────────────── */

/** Best-effort: a queue outage costs latency, and the record sweep picks up
 *  a part or a finalise whose job never ran. */
async function enqueueSafely(jobId, send) {
  try {
    return await send(require("../../jobs/queue-producer").enqueue);
  } catch (err) {
    logger.warn({ err, jobId }, "call: could not enqueue");
    return null;
  }
}

async function startPartJob({
  callId, side, partIndex, tenantMeta, env = "live", origin = "upload", suffix = "", live = false,
}) {
  const jobId = `callpart-${callId}-${side}-${partIndex}${suffix}`;
  const ofTwo = origin === "upload"
    ? (live ? PART_PRIORITY.live : PART_PRIORITY.finalise)
    : PART_PRIORITY.reprocess;
  const priority = SIDES.includes(side) ? ofTwo : GROUP_PART_PRIORITY;
  const queuedAt = Date.now();
  const job = await enqueueSafely(jobId, (enqueue) => enqueue("call-transcribe-part", "part", {
    callId, side, partIndex, tenantMeta, env, origin, queuedAt,
  }, {
    jobId,
    priority,
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: 100,
  }));
  if (job && tenantMeta) await signals.partQueued({ slug: tenantMeta.slug, env, jobId, now: queuedAt });
  return job;
}

function enqueueFinalise({
  callId, tenantMeta, env = "live", origin = "upload", deadline = false, delayMs = 0,
  jobId = deadline ? `callfinaldl-${callId}` : `callfinal-${callId}`,
}) {
  return enqueueSafely(jobId, (enqueue) => enqueue("call-finalise", "finalise", {
    callId, tenantMeta, env, origin, deadline,
  }, {
    jobId,
    delay: delayMs,
    attempts: 2,
    backoff: { type: "exponential", delay: 30_000 },
    removeOnComplete: true,
    removeOnFail: 100,
  }));
}

/** From the ENDED transition: the deadline finalise, for sides that never
 *  declare (a tab closed after hang-up, an old client). A `group` is looked at a
 *  minute after the end too: somebody who never came into the room is not waited
 *  for any longer than that, and nothing else would ask again. */
async function scheduleDeadline({ callId, tenantMeta = null, env = "live", group = false }) {
  if (!callId) return null;
  if (group) {
    await enqueueFinalise({
      callId, tenantMeta, env, origin: "hangup", delayMs: NEVER_ARRIVED_MS + 1000, jobId: `callfinal1m-${callId}`,
    });
  }
  return enqueueFinalise({
    callId, tenantMeta, env, origin: "hangup", deadline: true, delayMs: FINALISE_DEADLINE_MS,
  });
}

/** Enqueue finalise now if the call has everything it needs. */
async function finaliseIfReady(client, { callId, tenantMeta, env, origin }) {
  const call = await repo.findCall(client, callId);
  if (!call) return false;
  const parts = await repo.listRecordingParts(client, callId);
  if (!finaliseReady(call, parts, Date.now(), await peopleOn(client, call))) return false;
  await enqueueFinalise({ callId, tenantMeta, env, origin });
  return true;
}

/* ── Ingest ─────────────────────────────────────────────────────────────── */

/** Participant + role. A stranger's id answers exactly like a missing one. In a
 *  group the side is the person's seat (`p3`), and only somebody who came in has
 *  one: whoever was called and never joined reads nothing of what was said. */
async function participantCall(client, callId, userId) {
  const call = await repo.findCall(client, callId);
  if (!call) throw new AppError("NOT_FOUND", "Call not found", 404);
  const me = isGroup(call) ? await groupRepo().personOn(client, { callId: call.call_id, userId }) : null;
  const side = me ? me.joined_at && seatSide(me.seat) : sideOf(call, userId);
  if (!side) throw new AppError("NOT_FOUND", "Call not found", 404);
  return { call, side, me };
}

/** The same, to read what was said. */
async function readerCall(client, callId, userId) {
  const found = await participantCall(client, callId, userId);
  if (found.me && !mayRead(found.me)) {
    throw new AppError("CALL_RECORD_CLOSED", "You were taken out of this call, so its transcript and summary are not open to you.", 403);
  }
  return found;
}

/** Were somebody's words erased while the summary was being written? It was made
 *  of them too, so it is not kept. */
async function erasedSince(client, call, people) {
  if (!isGroup(call)) return false;
  const now = await groupRepo().peopleOf(client, call.call_id);
  return now.filter((p) => p.words_erased_at).length > people.filter((p) => p.words_erased_at).length;
}

/** The people of a group and every time each of them came in, for `sidesOf` and
 *  `runsOf`. A call of two has its own on its row. */
async function peopleOn(client, call) {
  if (!isGroup(call)) return null;
  const people = await groupRepo().peopleOf(client, call.call_id);
  const stays = await groupRepo().staysOf(client, call.call_id);
  return people.map((p) => ({ ...p, stays: stays.filter((x) => x.user_id === p.user_id) }));
}

/**
 * Where one side's part belongs, and how many its side has said there are: in a
 * group, of the time they came in that the number is of (`stay`).
 */
async function runFor(client, { call, side, userId, stay }) {
  if (!isGroup(call)) return { base: null, declared: call[`${side}_parts_declared`] };
  const mine = (await groupRepo().staysOf(client, call.call_id)).find((x) => x.user_id === userId && x.stay === stay);
  if (!mine) throw new AppError("STAY_UNKNOWN", "You were not on this call then", 409);
  return { base: baseOf(stay), declared: mine.parts_declared };
}

/** Recording is accepted while the call is live, and for a short while after
 *  it ended, and only for a call that connected (audit B13). */
function assertRecordingWindow(call, now = Date.now()) {
  if (call.status === "RINGING" || !call.connected_at) {
    throw new AppError("CALL_NOT_STARTED", "There is nothing recorded yet", 409);
  }
  if (call.status === "IN_CALL") return;
  const endedRecently = isPipelineEligible(call) && call.ended_at
    && now - Date.parse(call.ended_at) <= UPLOAD_WINDOW_MS;
  if (!endedRecently) {
    throw new AppError("RECORDING_CLOSED", "This call no longer accepts recordings", 409, {
      user_message: "This call ended too long ago to add its recording.",
    });
  }
}

/**
 * Was this call chosen not to be recorded, whatever the company's switch says:
 * by its caller, or (before 16520) by the person called?
 */
const chosenUnrecorded = (call) => call.recording_on === false || !!call.recording_declined_at;
const notRecorded = () => new AppError("CALL_NOT_RECORDED", "This call is not recorded.", 409);

/**
 * One recorded part. The row is written before the bytes are stored, both in
 * one transaction, so a refused row leaves no object behind (audit B11).
 * A part that already has a result is acknowledged and left alone.
 */
async function registerPart(client, {
  callId, actor, side, partIndex, partCount, durationMs, startedMs = null, language = null, file,
  slug = null, tenantMeta = null, env = "live",
}) {
  const { call, side: mine, me } = await participantCall(client, callId, actor.user_id);
  if (side !== mine) {
    throw new AppError("NOT_YOUR_SIDE", "You can only upload your own side of a call", 403);
  }
  assertRecordingWindow(call);
  // Nothing is stored for a call its caller does not record, or while the
  // tenant's own switch is off (G0, G1): a page that sends a part anyway is
  // refused here, whatever it believes.
  // The same once this person's records were erased: a late piece is not kept.
  if (chosenUnrecorded(call) || (me && me.words_erased_at)) throw notRecorded();
  if (!(await recordingEnabled(client))) throw require("./smartcomm.call.service").recordingOff();
  if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
    throw new AppError("NO_FILE", "No audio in this upload", 400);
  }
  if (file.buffer.length > MAX_PART_BYTES) {
    throw new AppError("FILE_TOO_LARGE", `A recording part exceeds ${MAX_PART_BYTES / (1024 * 1024)} MB`, 413, {
      user_message: "That recording part is too large to upload. The rest of the call is unaffected.",
    });
  }
  const sniffed = sniffContainer(file.buffer);
  if (!sniffed) {
    throw new AppError("RECORDING_NOT_AUDIO", "The part is not a complete WebM, MP4 or Ogg audio file", 422, {
      user_message: "That recording part could not be read as audio.",
    });
  }
  const place = isGroup(call) ? placeOf(partIndex) : { n: partIndex };
  const { declared } = await runFor(client, { call, side, userId: actor.user_id, stay: place && place.stay });
  if (declared !== null && declared !== undefined && place.n > Number(declared)) {
    throw new AppError("PART_NOT_DECLARED", `This side declared ${declared} parts`, 409);
  }

  const existing = await repo.findRecordingPart(client, { callId, side, partIndex });
  if (existing && existing.transcript_status !== "PENDING") return existing;

  const { bytes } = await repo.sideUploadedBytes(client, { callId, side, exceptPartIndex: partIndex });
  if (bytes + file.buffer.length > MAX_SIDE_BYTES) {
    throw new AppError("RECORDING_TOO_LARGE", "This call's recording has reached its size limit", 413, {
      user_message: "This call's recording is too large to store any more of it.",
    });
  }

  const tenant = slug || (tenantMeta && tenantMeta.slug) || requestContext.getTenant() || "tenant";
  const key = partKey({ tenant, callId, side, partIndex, ext: sniffed.ext });
  const seconds = Math.min(PART_MAX_SECONDS, Math.max(1, Math.round((Number(durationMs) || 0) / 1000)));
  const part = await atomically(client, async () => {
    const row = await repo.upsertRecordingPart(client, {
      callId,
      side,
      partIndex,
      partCount,
      vaultRef: key,
      mediaType: sniffed.mediaType,
      sizeBytes: file.buffer.length,
      durationSeconds: seconds,
      startedMs,
    });
    if (row) await storage.put(file.buffer, { key, contentType: sniffed.mediaType });
    return row;
  });
  // Settled by a concurrent upload of the same part between the read above
  // and the write: acknowledge what is there.
  if (!part) return repo.findRecordingPart(client, { callId, side, partIndex });
  if (existing && existing.vault_ref && existing.vault_ref !== key) {
    await storage.delete(existing.vault_ref).catch((err) => {
      logger.warn({ err, recording_id: existing.recording_id }, "call: replaced part object not deleted");
    });
  }

  if (call.caller_id === actor.user_id && DRAFT_LANGUAGES.includes(language) && call.summary_language !== language) {
    await repo.setSummaryLanguage(client, { callId, language });
  }
  if (!call.transcription_state) {
    await repo.setTranscriptionState(client, { callId, state: "PENDING" });
  }
  await startPartJob({ callId, side, partIndex, tenantMeta, env, origin: "upload", live: call.status === "IN_CALL" });
  logger.info({ callId, side, partIndex, bytes: file.buffer.length }, "call: recording part stored");
  return part;
}

/**
 * A side has finished recording and says how many parts it made (audit A2).
 * The count may not be lower than a part already uploaded, and it is fixed
 * once given. In a group it is said of one `stay`, the time this person came in,
 * and counts for no other.
 */
async function completeSide(client, { callId, actor, side, parts, stay = null, tenantMeta = null, env = "live" }) {
  const { call, side: mine } = await participantCall(client, callId, actor.user_id);
  if (side !== mine) {
    throw new AppError("NOT_YOUR_SIDE", "You can only complete your own side of a call", 403);
  }
  assertRecordingWindow(call);
  if (isGroup(call) && chosenUnrecorded(call)) throw notRecorded();
  const { base } = await runFor(client, { call, side, userId: actor.user_id, stay });
  const { maxPart } = await repo.sideUploadedBytes(client, { callId, side, base });
  const highest = Math.max(0, maxPart - (base || 0));
  if (parts < highest) {
    throw new AppError("PART_COUNT_TOO_LOW", `Part ${highest} was already uploaded for this side`, 409);
  }
  const updated = isGroup(call)
    ? await groupRepo().declareStay(client, { callId, userId: actor.user_id, stay, parts })
    : await repo.declareSide(client, { callId, side, parts });
  if (!updated) {
    throw new AppError("SIDE_ALREADY_COMPLETE", "This side already declared a different number of parts", 409);
  }
  // Nothing more is coming that a few last words could wait for.
  if (isGroup(call)) await sendWaiting(client, { call, side, tenantMeta, env });
  await finaliseIfReady(client, { callId, tenantMeta, env, origin: "complete" });
  const received = (await repo.listRecordingParts(client, callId))
    .filter((p) => p.side === side && (base === null || (placeOf(Number(p.part_index)) || {}).stay === stay)).length;
  return { call_id: callId, side, parts, received, ...(isGroup(call) ? { stay } : {}) };
}

/** In a group a part with little in it waits for more of the same person's voice
 *  (smartcomm.call.speech.js). This has what waits looked at again, under a name of
 *  its own: a part's own job may be running, and have looked a moment too early. */
async function sendWaiting(client, { call, side, tenantMeta, env }) {
  const parts = await repo.listRecordingParts(client, call.call_id);
  const next = parts.find((p) => p.side === side && p.transcript_status === "PENDING" && !p.purged_at);
  if (!next) return null;
  return startPartJob({ callId: call.call_id, side, partIndex: next.part_index, tenantMeta, env, suffix: "-end" });
}

/* ── The part job ───────────────────────────────────────────────────────── */

const errText = (err) => String((err && err.message) || err || "failed").slice(0, 200);

const isRateLimited = (err) => !!err && (err.status === 429 || err.statusCode === 429
  || (err.response && err.response.status === 429) || /\b429\b|rate.?limit/i.test(String(err.message || "")));

/**
 * One part (owner decision O1): one Groq attempt, then one Gemini attempt.
 * `first` is the gate's route: "gemini" when Groq's limiter was full, which
 * skips Groq and gives Gemini its one attempt. Gemini after a Groq error runs
 * only if its limiter has room; if not, the part fails exactly as a Gemini
 * 429 would. No language hint: a hint forces a code-switched call into one
 * language, and Whisper's failure mode is a fluent translation.
 *
 * DIAGNOSTICS MODE (calls audit PR-7, O5). `diagnostics = { audio, only }`
 * runs this same code for Comms → Setup → Test calls and the platform canary:
 * the bytes come from the caller instead of storage, nothing is counted in the
 * call signals (a test is not a call), and `only` ("groq" | "gemini") FORCES
 * one provider — possible only here, so a test can prove each provider on its
 * own. Without `only` the order is the production one (O1).
 */
async function transcribePart({ part, vendor, first = "groq", tenant = {}, diagnostics = null }) {
  const note = diagnostics
    ? async () => {}
    : (provider, err) => signals.providerResult({
      slug: tenant.slug, env: tenant.env, provider, rateLimited: isRateLimited(err),
    });
  const only = diagnostics && diagnostics.only ? diagnostics.only : null;
  if (only === "gemini") first = "gemini";
  let audio;
  try {
    audio = diagnostics ? diagnostics.audio : await storage.get(part.vault_ref);
    if (!audio) throw new Error("no audio");
  } catch (err) {
    // The bytes are gone: no provider can help, so no provider is called.
    logger.warn({ err, recording_id: part.recording_id }, "call: part bytes unreadable");
    return { ok: false, attempts: 0, error: "recording unreadable" };
  }
  let groqError = null;
  let attempts = 0;
  if (first === "groq") {
    attempts += 1;
    try {
      const out = await transcription.transcribe({
        audio,
        mimeType: part.media_type,
        language: null,
        vendor,
        detectLanguage: true,
        maxRetries: 0,
        // This pipeline asks Gemini itself, below, with the call's own gate, and
        // waits when the hour is full: nobody's voice notes stop for that.
        limitIsNoFault: !diagnostics,
        fallback: false,
      });
      await note("groq", null);
      if (!diagnostics) await gate.answered(redisClient(), "groq");
      return { ok: true, attempts, result: { ...out, provider: "groq" } };
    } catch (err) {
      groqError = err;
      await note("groq", err);
      if (!diagnostics && isRateLimited(err)) await gate.refused(redisClient(), "groq", err);
      if (only === "groq") return { ok: false, attempts, error: `groq: ${errText(err)}` };
      logger.warn({ err, recording_id: part.recording_id }, "call: groq failed; trying gemini once");
    }
    if (!(await gate.takeGemini(redisClient()))) {
      await signals.providerResult({ slug: tenant.slug, env: tenant.env, provider: "gemini", rateLimited: true });
      return { ok: false, attempts, error: `groq: ${errText(groqError)}; gemini: rate limited (limiter full)` };
    }
  }
  attempts += 1;
  try {
    const out = await geminiTranscription.transcribe({ audio, mimeType: part.media_type });
    await note("gemini", null);
    if (!diagnostics) await gate.answered(redisClient(), "gemini");
    return { ok: true, attempts, result: out };
  } catch (err) {
    await note("gemini", err);
    if (!diagnostics && isRateLimited(err)) await gate.refused(redisClient(), "gemini", err);
    logger.warn({ err, recording_id: part.recording_id }, "call: gemini failed; the part fails");
    const groq = groqError ? errText(groqError) : "skipped (limiter full)";
    return { ok: false, attempts, error: `groq: ${groq}; gemini: ${errText(err)}` };
  }
}

/** The shared Redis client for the gate; the gate falls back per process
 *  when it is missing or failing. */
function redisClient() {
  try {
    return require("../../config/redis").getClient();
  } catch {
    /* @silent:storage — the gate below falls back to its in-process limits. */
    return failingRedis;
  }
}
const failingRedis = new Proxy({}, {
  get: () => () => { throw new Error("redis not initialised"); },
});

/** Usage recording is bookkeeping: a failure to record it must not fail the
 *  transcription that has already happened and been paid for. */
async function recordVoiceUsage(client, { userId, result, fallbackSeconds }) {
  const usage = result.usage || {};
  try {
    await governance.recordUsage(client, {
      userId,
      featureKey: "voice",
      conversationId: null,
      provider: result.provider || "groq",
      model: result.model || null,
      callType: USAGE_CALL_TYPE,
      audioSeconds: result.audio_seconds || fallbackSeconds || 0,
      inputTokens: usage.promptTokenCount || 0,
      outputTokens: usage.candidatesTokenCount || 0,
    });
  } catch (err) {
    logger.warn({ err }, "call: recording voice usage failed");
  }
}

/** A part that will not reach a provider: its result is recorded now. */
async function failPart(client, part, error) {
  await repo.setPartResult(client, {
    recordingId: part.recording_id,
    status: "FAILED",
    error,
    attempts: Number(part.attempts || 0),
  });
}

/** Why nothing of this call may be sent to a speech service, or null. */
async function notToBeSent(client, call) {
  if (chosenUnrecorded(call)) return { skipped: "recording_off", error: "this call is not recorded" };
  if (!(await recordingEnabled(client))) return { skipped: "recording_off", error: "recording is switched off for this company" };
  const allowed = await governance.canUseFeature(client, { userId: call.caller_id, featureKey: "calls" });
  if (allowed.allowed) return null;
  return { skipped: "blocked", error: `not available: ${allowed.reason || "call transcription is not available on this plan"}` };
}

/** The tenant's daily audio budget, before any provider is asked (§4 item 7):
 *  over it, the part is settled as over budget, not as a failure. */
async function overBudget(client, seconds) {
  const { config } = require("../../config/env");
  const budget = await governance.audioBudget(client, {
    featureKey: "voice", callType: USAGE_CALL_TYPE, seconds, capMinutes: config.CALL_AUDIO_DAILY_MINUTES,
  });
  if (budget.allowed) return null;
  return { skipped: "over_budget", error: `${OVER_BUDGET}: the daily call audio budget (${Math.round(budget.cap_seconds / 60)} min) is used up` };
}

async function groqVendor() {
  try {
    return await require("../../services/platform/ai-vendor.service").getConfig("groq");
  } catch (err) {
    // transcription.service falls back to the env key; a platform-DB outage
    // must not be the reason a call has no transcript.
    logger.warn({ err }, "call: could not resolve the platform transcription vendor");
    return null;
  }
}

/**
 * The `call-transcribe-part` job body. `withDb(fn)` runs `fn` on a tenant
 * connection that is released when `fn` returns; the part is listened to and the
 * providers are called between two of them, holding none.
 */
async function transcribePartJob({ withDb, callId, side, partIndex, tenantMeta = null, env = "live", origin = "upload" }) {
  const read = await withDb(async (c) => {
    const part = await repo.findRecordingPart(c, { callId, side, partIndex });
    if (!part) return { skipped: "missing" };
    // A settled part is never sent to a provider again: certified is final,
    // and a part that failed on both providers waits for a person (O1).
    if (part.transcript_status !== "PENDING") return { skipped: "settled", status: part.transcript_status };
    const call = await repo.findCall(c, callId);
    if (!call) return { skipped: "missing" };
    const seconds = Number(part.duration_seconds) || PART_NOMINAL_SECONDS;
    const refused = (await notToBeSent(c, call)) || (await overBudget(c, seconds));
    if (refused) {
      await failPart(c, part, refused.error);
      return { skipped: refused.skipped, settled: true };
    }
    // The shared provider limiters (D2): nobody is called while both are full.
    const lane = await gate.route(redisClient(), { seconds });
    if (!lane.provider) return { deferred: true, retryInMs: lane.retryInMs };
    const claimed = await repo.claimPart(c, {
      recordingId: part.recording_id, staleMinutes: STALE_MINUTES, maxRuns: PART_MAX_RUNS,
    });
    if (!claimed) return { skipped: "claimed" };
    return { part: claimed, call, first: lane.provider };
  });
  if (!read.part) {
    if (read.settled) await withDb((c) => finaliseIfReady(c, { callId, tenantMeta, env, origin }));
    return read;
  }

  const { part, call, first } = read;
  // Null: it could not be listened to, and is sent as it is.
  const voice = await voiceIn(part, { ear: CAREFUL, unopenedSeconds: UNOPENED_SECONDS });
  if (voice && !voice.length) {
    return withDb(async (c) => {
      const settled = await repo.setPartResult(c, { recordingId: part.recording_id, status: "OK", attempts: Number(part.attempts || 0) });
      await finaliseIfReady(c, { callId, tenantMeta, env, origin });
      return { skipped: settled ? "nothing_said" : "settled_meanwhile" };
    });
  }
  const vendor = await groqVendor();
  const outcome = await transcribePart({ part, vendor, first, tenant: { slug: tenantMeta && tenantMeta.slug, env } });
  const attempts = Number(part.attempts || 0) + outcome.attempts;
  const words = outcome.ok ? withoutInvented(outcome.result, voice) : null;
  const text = words ? String(words.text || "").trim() : "";

  return withDb(async (c) => {
    let result;
    if (outcome.ok) {
      const language = toEnFr(outcome.result.detected_language, call.summary_language || "en");
      result = await atomically(c, async () => {
        const settled = await repo.setPartResult(c, {
          recordingId: part.recording_id,
          status: "OK",
          language,
          attempts,
          provider: outcome.result.provider,
        });
        if (!settled) return { skipped: "settled_meanwhile" };
        await repo.insertTranscriptRows(c, {
          callId,
          side,
          // A part with no words has no row: an empty one would have a summary
          // written of a call in which nothing was said.
          rows: text ? [{
            partIndex,
            text,
            language,
            provider: outcome.result.provider,
            certified: true,
            // When each sentence was said (Groq's segments; Gemini gives none).
            segments: words.segments || null,
          }] : [],
        });
        return {
          status: "OK", provider: outcome.result.provider, language, ...(words.leftOut ? { left_out: words.leftOut } : {}),
        };
      });
      if (result.status === "OK") {
        // D9: the call pipeline bills the same `voice` line as voice notes.
        await recordVoiceUsage(c, {
          userId: call.caller_id,
          result: outcome.result,
          fallbackSeconds: Number(part.duration_seconds) || 0,
        });
      }
    } else {
      await repo.setPartResult(c, {
        recordingId: part.recording_id, status: "FAILED", error: outcome.error, attempts,
      });
      result = { status: "FAILED", error: outcome.error };
    }
    await finaliseIfReady(c, { callId, tenantMeta, env, origin });
    return { ...result, attempts };
  });
}

/* ── Finalise ───────────────────────────────────────────────────────────── */

/** Names for the transcript header and the prompt, by side. */
async function participantNames(client, call, people = null) {
  const users = usersOf(call, people);
  const { rows } = await client.query(
    "SELECT user_id, full_name FROM app_user WHERE user_id = ANY($1::uuid[])",
    [users.map((u) => u.user_id)],
  );
  const byId = new Map(rows.map((r) => [r.user_id, r.full_name]));
  return Object.fromEntries(users.map((u) => [u.side, byId.get(u.user_id) || null]));
}

/** Statuses a call cannot leave. RINGING and IN_CALL are the only live ones. */
const TERMINAL_STATUSES = new Set(["ENDED", "FAILED", "NO_ANSWER", "CANCELLED", "DECLINED", "BUSY"]);

/** Does the record of this call hold anything yet: words, a summary, or the end of
 *  a finalise? The company's switch is about what is recorded from now on, so it
 *  never makes a call that was recorded one that was not. */
async function hasRecord(client, call) {
  return !!call.finalised_at || ["CERTIFIED", "TRANSCRIPTION_FAILED"].includes(call.transcription_state)
    || !!(await repo.getSummary(client, call.call_id))
    || (await repo.listCurrentTranscripts(client, call.call_id)).length > 0;
}

/** Terminal: nothing to transcribe (audit A5). No LLM, no alert, no push. */
async function markNoRecording(client, callId, reason) {
  await repo.setTranscriptionState(client, { callId, state: "NO_RECORDING", error: null });
  return { skipped: "no_recording", reason };
}

/** How far the words of a call go, in ms: the last time a part was settled, or
 *  somebody's device said that it is done. To the millisecond: `Date.parse` of a
 *  date drops them, and a part that settled in the second of the last draft was
 *  never put into the next one. */
function wordsUpTo(call, parts, people = null) {
  const said = isGroup(call)
    ? people.flatMap((p) => p.stays.map((x) => x.completed_at))
    : [call.caller_completed_at, call.callee_completed_at];
  return Math.max(0, ...[...said, ...parts.map((p) => p.transcribed_at)].filter(Boolean).map((v) => new Date(v).getTime()));
}

/** Has anything the draft is built from changed since `at`? */
const changedSince = (call, parts, at, people = null) => wordsUpTo(call, parts, people) > new Date(at).getTime();

/** What finalise concludes from the parts: the state, the gaps, the reasons. */
function assess({ call, parts, names, people = null }) {
  const gaps = transcriptGaps({ call, parts, people });
  const unrecorded = unrecordedSides(call, parts, people);
  const failures = [
    ...unrecorded.map((side) => `${side}: no recording was uploaded for this side`),
    ...gaps.map((g) => `${g.side}: ${clock(g.from_s)}–${clock(g.to_s)} could not be transcribed`),
  ];
  const certified = !gaps.length && !unrecorded.length;
  return {
    gaps,
    unrecorded,
    failures,
    certified,
    state: certified ? "CERTIFIED" : "TRANSCRIPTION_FAILED",
    note: (language) => gapNote({ gaps, unrecorded, names, language }),
  };
}

/**
 * The `call-finalise` job body. `deadline` runs finalise even when a side has
 * not declared; `origin` "sweep" never notifies anyone (audit A4), except of a
 * group call of the last day.
 */
async function finaliseCall({
  withDb, callId, tenantMeta = null, env = "live", origin = "upload", deadline = false, user = null,
}) {
  const slug = (tenantMeta && tenantMeta.slug) || null;
  const rt = { slug, env };
  const read = await withDb(async (c) => {
    const call = await repo.findCall(c, callId);
    if (!call) return { skipped: "missing" };
    if (call.transcription_state === "NO_RECORDING") return { skipped: "no_recording" };
    if (!isPipelineEligible(call)) {
      // Never connected: no audio. Terminal, so the sweep never picks it (B5).
      if (TERMINAL_STATUSES.has(call.status)) return markNoRecording(c, callId, "never_connected");
      return { skipped: "not_ended", status: call.status };
    }
    if (call.transcription_state === "PROCESSING" && call.transcription_updated_at
        && Date.now() - Date.parse(call.transcription_updated_at) < STALE_MINUTES * 60_000) {
      return { skipped: "in_flight" };
    }
    if (chosenUnrecorded(call)) return markNoRecording(c, callId, "not_recorded");
    if (!(await recordingEnabled(c))) {
      return await hasRecord(c, call) ? { skipped: "recording_off" } : markNoRecording(c, callId, "recording_off");
    }
    let parts = await repo.listRecordingParts(c, callId);
    const people = await peopleOn(c, call);
    if (!finaliseReady(call, parts, Date.now(), people)) {
      if (!deadline) {
        // The call is over: what waited for more of somebody's voice goes now.
        const waited = isGroup(call)
          ? await repo.listStalledParts(c, { staleMinutes: STALE_MINUTES, queuedMinutes: 0, maxRuns: PART_MAX_RUNS, callId, limit: 500 })
          : [];
        return { waiting: true, ...(waited.length ? { kick: waited } : {}) };
      }
      // Past the deadline: parts whose job never ran get one more chance, and
      // the draft waits for them rather than naming them as missing.
      await repo.closeExhaustedParts(c, { staleMinutes: STALE_MINUTES, maxRuns: PART_MAX_RUNS, callId });
      const stalled = await repo.listStalledParts(c, {
        staleMinutes: STALE_MINUTES, queuedMinutes: 0, maxRuns: PART_MAX_RUNS, callId, limit: 500,
      });
      parts = await repo.listRecordingParts(c, callId);
      const inFlight = parts.some((p) => p.transcript_status === "PENDING");
      if (stalled.length || inFlight) return { waiting: true, kick: stalled };
    }
    if (!parts.length) return markNoRecording(c, callId, "no_parts");
    const summary = await repo.getSummary(c, callId);
    if (summary && call.finalised_at && !changedSince(call, parts, call.finalised_at, people)) {
      return { skipped: "unchanged", summary_status: summary.draft_status };
    }
    const firstFailure = call.transcription_state !== "TRANSCRIPTION_FAILED";
    await repo.bumpTranscriptionAttempts(c, callId);
    await repo.setTranscriptionState(c, { callId, state: "PROCESSING" });
    return {
      call,
      parts,
      summary,
      people,
      rows: await repo.listCurrentTranscripts(c, callId),
      names: await participantNames(c, call, people),
      firstFailure,
    };
  });
  if (read.kick) {
    for (const p of read.kick) {
      await startPartJob({ callId, side: p.side, partIndex: p.part_index, tenantMeta, env, origin });
    }
    return { waiting: true, kicked: read.kick.length };
  }
  if (!read.call) return read;

  const { call, people, parts, summary, rows, names, firstFailure } = read;
  // The words of a group may wait an hour for a speech service that is full, and
  // the sweep is then what finds them ready: that is no old call dug up again.
  const announce = origin !== "sweep" || (isGroup(call) && Date.now() - Date.parse(call.ended_at) < LATE_NEWS_MS);
  const upTo = wordsUpTo(call, parts, people);
  const verdict = assess({ call, parts, names, people });
  const language = DRAFT_LANGUAGES.includes(call.summary_language) ? call.summary_language : "en";
  const status = summary ? summary.draft_status : null;
  // Only a pending (or absent) draft is written; a sent or discarded one is
  // the caller's decision and is not redrafted (no LLM call either). One that is
  // on the record only is nobody's decision: late words make a better one.
  const onRecord = staysOnRecord(call);
  const drafted = status === null || status === "PENDING_REVIEW" || status === "KEPT"
    ? await draftSummary({ call, people, names, rows, parts, language, verdict })
    : null;
  if (drafted && drafted.paused && tenantMeta) {
    // The real summary is redone once Praxis AI answers (decision 4). It
    // rewrites a draft still pending review and sends nothing to anyone.
    await require("../../services/platform/service-health.service")
      .deferRedo("ai", {
        queue: "call-summary-regenerate",
        jobName: "regenerate",
        data: { callId, language, tenantMeta, env, force: true },
        key: `call-summary:${tenantMeta.slug}:${env}:${callId}`,
        tenant: tenantMeta.slug,
      })
      .catch((err) => logger.warn({ err, callId }, "call: summary redo not booked"));
  }

  const written = await withDb(async (c) => {
    if (await erasedSince(c, call, people)) {
      await repo.setTranscriptionState(c, { callId, state: "PENDING" });
      await enqueueFinalise({ callId, tenantMeta, env, origin, deadline: true, delayMs: 1000, jobId: `callfinalerased-${callId}` });
      return { skipped: "erased_meanwhile" };
    }
    await repo.setTranscriptionState(c, {
      callId,
      state: verdict.state,
      error: verdict.certified ? null : verdict.failures.join(" · ").slice(0, 500),
    });
    const actorUserId = await resolveActorId(c, user && user.user_id);
    const eventKey = verdict.certified ? events.CALL_TRANSCRIBED : events.CALL_TRANSCRIPTION_FAILED;
    await emitEvent(c, { eventTypeKey: eventKey, moduleKey: events.MODULE, entityRef: cref(callId), actorUserId });
    await audit(c, {
      actorUserId,
      action: eventKey,
      moduleKey: events.MODULE,
      entityRef: cref(callId),
      after: { state: verdict.state, failures: verdict.failures },
    });
    if (!verdict.certified) {
      if (announce) {
        const payload = { call_id: callId, reason: transcriptionReason({ ...call, transcription_state: verdict.state }, parts, people) };
        for (const u of readersOf(call, people)) rtToUser(u.user_id, "call:transcription_failed", payload, rt);
      }
      // Ops hears about a call's first failure only (audit A4), and not about
      // a call refused only by its tenant's own budget.
      const overBudgetOnly = parts.some(isOverBudget)
        && parts.filter((p) => p.transcript_status === "FAILED").every(isOverBudget);
      if (firstFailure && !overBudgetOnly) await raiseOpsAlert({ call, failures: verdict.failures, tenantMeta, env });
      if (firstFailure) {
        await signals.count({ slug, env, field: "transcription_failed", startedAt: call.started_at });
        const reason = transcriptionReason({ ...call, transcription_state: verdict.state }, parts, people) || "TRANSCRIPTION_FAILED";
        await signals.count({ slug, env, field: `reason:${reason}`, startedAt: call.started_at });
      }
    }
    await repo.markFinalised(c, callId, new Date(upTo));
    const base = { call_id: callId, state: verdict.state, gaps: verdict.gaps.length };

    if (status === "DISCARDED") return { ...base, summary: "discarded" };
    if (status === "SENT" || status === "SENDING") {
      // A sent summary is never rewritten; the caller is offered an update
      // when the record became fully certified after it was sent.
      const improved = verdict.certified && !CERTIFIED_PROVIDERS.includes(summary.provenance);
      if (improved && await repo.markUpdateAvailable(c, callId) && announce) {
        rtToUser(call.caller_id, "call:summary_ready", {
          call_id: callId, status: "UPDATE_AVAILABLE", provenance: transcriptProvenance(rows),
        }, rt);
      }
      return { ...base, summary: improved ? "update_available" : "kept" };
    }

    const stored = await repo.upsertSummaryDraft(c, {
      callId,
      summaryText: drafted.summary_text,
      keyPoints: drafted.key_points,
      followUps: drafted.follow_ups,
      language: drafted.language,
      provenance: drafted.provenance,
      status: onRecord ? "KEPT" : "PENDING_REVIEW",
    });
    // Sent or discarded while the LLM was working (audit B6): left as it is.
    if (!stored) return { ...base, summary: "kept" };
    if (drafted.llm) await recordSummaryUsage(c, { call, out: drafted.llm });
    await emitEvent(c, {
      eventTypeKey: events.CALL_SUMMARY_DRAFTED,
      moduleKey: events.MODULE,
      entityRef: cref(callId),
      actorUserId: null,
    });
    // Posted by itself (PPL-12): only the FIRST draft of a call that has just
    // ended, and only a whole one. A draft the caller has been told about is
    // theirs to finish, and the sweep's old calls are nobody's news.
    const posted = announce && status === null && !onRecord && verdict.certified && drafted.llm
      && await postByItself(c, { call, tenantMeta, env });
    // Notify once per call (audit A4); a sweep run never claims. A redraft
    // (late parts) only refreshes an open conversation.
    if (announce && await repo.claimSummaryNotification(c, callId)) {
      if (onRecord) await tellOnRecord(c, { call, userIds: readersOf(call, people).map((u) => u.user_id), summary: stored, rt });
      else if (posted || readersOf(call, people).some((u) => u.user_id === call.caller_id)) await notifySummaryReady(c, { call, summary: posted ? { ...stored, draft_status: "SENT" } : stored, names, rt });
      // The §4 target: 95% of summaries within 2 minutes of hang-up.
      if (call.ended_at) {
        await signals.summaryLatency({
          slug, env, callId, seconds: (Date.now() - Date.parse(call.ended_at)) / 1000,
        });
      }
    } else if (announce) {
      for (const userId of onRecord ? readersOf(call, people).map((u) => u.user_id) : [call.caller_id]) {
        rtToUser(userId, "call:summary_ready", {
          call_id: callId, status: stored.draft_status, provenance: stored.provenance, redraft: true,
        }, rt);
      }
    }
    logger.info({ callId, state: verdict.state, provenance: drafted.provenance }, "call: finalised");
    return {
      ...base,
      summary: {
        provenance: drafted.provenance, language: drafted.language, draft_status: posted ? "SENT" : stored.draft_status,
      },
    };
  });
  if (!written.skipped && await withDb((c) => cameLate(c, callId, upTo))) {
    await enqueueFinalise({
      callId, tenantMeta, env, origin, deadline, delayMs: 1000, jobId: `callfinallate-${callId}-${Math.floor(Date.now() / 1000)}`,
    });
  }
  return written;
}

/** Did words come in while the summary was being written? Their own finalise was
 *  turned away meanwhile, because this one was at work. */
async function cameLate(client, callId, upTo) {
  const call = await repo.findCall(client, callId);
  return changedSince(call, await repo.listRecordingParts(client, callId), upTo, await peopleOn(client, call));
}

/** The summary of a call that grew from two people's own stays on the record of
 *  the call (D12): the conversation it hangs on is those two people's, and what a
 *  group said is not for it. */
const staysOnRecord = (call) => isGroup(call) && !!call.from_call_id;

async function nameOf(client, userId) {
  const { rows } = await client.query("SELECT full_name FROM app_user WHERE user_id = $1", [userId]);
  return (rows[0] && rows[0].full_name) || null;
}

/**
 * Post the finished summary in the caller's name, unless the company chose to
 * have each one reviewed first. True when it went. A post that fails leaves
 * the draft waiting for the caller, exactly as when nothing is automatic.
 */
async function postByItself(client, { call, tenantMeta, env }) {
  try {
    const settings = await require("./smartcomm.call.service").callSettings(client);
    if (!settings.summary_auto_send) return false;
    await sendSummary(client, {
      callId: call.call_id,
      actor: { user_id: call.caller_id, display_name: await nameOf(client, call.caller_id) },
      tenantMeta,
      env,
      automatic: true,
    });
    return true;
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: the summary did not post by itself; it waits for the caller");
    return false;
  }
}

/** Ops alert for a call's first transcription failure. Never throws. */
async function raiseOpsAlert({ call, failures, tenantMeta, env = "live" }) {
  try {
    await alerts.raise({
      event: "comms.transcription_failed",
      subject: `Call transcript incomplete after Groq and Gemini (${failures[0] || "reason unknown"})`,
      detail: {
        env,
        call_id: call.call_id,
        caller_id: call.caller_id,
        ...(isGroup(call) ? { group: true } : { callee_id: call.callee_id }),
        failures,
        note: "Parts that failed on both providers are not retried automatically; an admin can re-run them from the call page.",
      },
      tenant: (tenantMeta && tenantMeta.slug) || requestContext.getTenant() || null,
    });
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: ops alert failed");
  }
}

/**
 * The draft (§4.10). The model's JSON through the shared schema, or, when no
 * model answers, the labelled transcript ('transcript-only'). Either way the
 * minutes that are missing are named. Makes no database call.
 */
/**
 * `diagnostics = { only }` (calls audit PR-7) forces one summary vendor with
 * no fallback hop, so a test proves Gemini and Claude each on their own.
 * Production never passes it (O2: Gemini first, Claude as the last resort).
 */
async function draftSummary({ call, people = null, names, rows, parts, language, verdict, diagnostics = null }) {
  const v = verdict || assess({ call, parts, names, people });
  const note = v.note(language);
  const startS = recordingStartS(call);
  const group = isGroup(call);
  const transcript = buildAttributedTranscript({ rows, names, gaps: v.gaps, parts, startS, call, people });
  // No words, no summary: asking the model anyway is how "(no words were
  // captured)" became a confident summary of a call (audit A5).
  if (!rows.length || (group && !transcript.sides.some((x) => x.parts.length))) {
    return {
      provenance: "transcript-only",
      language,
      summary_text: withNote(language === "fr"
        ? "Aucune parole n'a été transcrite pour cet appel."
        : "No speech was transcribed for this call.", note),
      key_points: [],
      follow_ups: [],
      llm: null,
    };
  }
  const prompt = summaryPrompt({
    transcript: group && transcript.timed
      ? conversationText(transcript.turns, { who: (t) => `${t.side} ${t.name || ""}`.trim() })
      : transcript.text,
    meta: {
      language,
      callerName: names.caller,
      calleeName: names.callee,
      ...(group ? {
        people: transcript.people,
        startedBy: (usersOf(call, people).find((u) => u.user_id === call.caller_id) || {}).side,
        reviewed: !staysOnRecord(call),
      } : {}),
      durationSeconds: call.duration_seconds,
      startS,
      missing: gapNote({ gaps: v.gaps, unrecorded: v.unrecorded, names, language: "en" }) || null,
    },
  });

  let out = null;
  try {
    out = await llm.chat({
      client: null,
      messages: [
        { role: "system", content: prompt.system, cachePrefix: prompt.system },
        { role: "user", content: prompt.user },
      ],
      responseFormat: { type: "json_object" },
      temperature: 0.2,
      maxTokens: SUMMARY_MAX_TOKENS,
      // Owner decision O2: Gemini first, a second vendor only as the last resort.
      // That second vendor is Claude since DeepSeek was retired (3 Dec 2026).
      vendorName: diagnostics && diagnostics.only ? diagnostics.only : "gemini",
      fallbackVendor: "anthropic",
      singleVendor: !!(diagnostics && diagnostics.only),
    });
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: summary LLM call threw");
  }
  // `llm.chat` degrades to a stub with `provider: null` when every vendor is
  // down; a reply that does not parse is the same for our purposes.
  const parsed = out && out.provider && out.text ? callSummary.sanitise(out.text, group ? { people: names } : {}) : null;
  // Praxis AI paused (decision 4): the transcript-only draft below stands for
  // now, and the caller books the real summary for when it answers again.
  const paused = !!(out && out.paused);
  if (parsed) {
    return {
      provenance: provenanceOf({ llmOk: true, rows }),
      language,
      summary_text: withNote(parsed.summary, [note, prompt.cut].filter(Boolean).join(" ")),
      // Minutes in the draft language (CALL-06, owner 17/12/2026); the exact
      // words stay in the transcript behind Show Transcript.
      key_points: parsed.key_points,
      follow_ups: parsed.follow_ups,
      llm: out,
    };
  }
  return {
    provenance: provenanceOf({ llmOk: false, rows }),
    language,
    // The note says what is missing, in the reader's language.
    summary_text: withNote(group && transcript.timed ? conversationText(transcript.turns.filter((t) => !t.gap)) : transcript.text, note),
    key_points: [],
    follow_ups: [],
    llm: null,
    ...(paused ? { paused: true } : {}),
  };
}

/** The summary's tokens are metered against the `calls` feature line. */
async function recordSummaryUsage(client, { call, out }) {
  const usage = (out && out.usage) || {};
  try {
    await governance.recordUsage(client, {
      userId: call.caller_id,
      featureKey: "calls",
      provider: out.provider,
      model: out.model || null,
      callType: "call_summary",
      inputTokens: usage.prompt_tokens || 0,
      outputTokens: usage.completion_tokens || 0,
    });
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: summary usage recording failed");
  }
}

/** "24/09/2026" and "14:05" in the tenant's timezone (hr.timezone), day-first. */
function dayFirst(iso, timeZone) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone, day: "2-digit", month: "2-digit", year: "numeric",
  }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(at);
  return { date, time };
}

/** Where the summary notification lands: the conversation, with the pinned
 *  draft open (owner decision O3). */
function summaryLink(call) {
  return `/comms?channel=${call.group_id}&summary=${call.call_id}`;
}

/**
 * Tell the caller (socket + one notification with its push). The copy names
 * the other person, a day-first time and the duration (audit A11); the service
 * worker re-renders it in the device's language from `pushData`. Best-effort:
 * the draft is already stored, and a failed push must not lose it.
 */
/** "HH:mm" → minutes since midnight. */
const minutesOf = (hhmm) => {
  const [h, m] = String(hhmm).split(":").map(Number);
  return h * 60 + m;
};

/**
 * Is `now`, in the company's timezone, inside the window `{from, to}`? A
 * window that crosses midnight (22:00 → 07:00) wraps.
 */
function withinWindow(window, now, timeZone) {
  if (!window || !window.from || !window.to) return false;
  const parts = new Intl.DateTimeFormat("en-GB", { // @date-format:parts — only formatToParts() is read
    timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const hh = Number(parts.find((p) => p.type === "hour").value);
  const mm = Number(parts.find((p) => p.type === "minute").value);
  const t = hh * 60 + mm;
  const from = minutesOf(window.from);
  const to = minutesOf(window.to);
  if (from === to) return false;
  return from < to ? t >= from && t < to : t >= from || t < to;
}

/** Is this user inside their quiet hours now? Fails open to "no". */
async function inQuietHours(client, userId, now = new Date()) {
  try {
    const prefs = (await repo.callPrefsFor(client, [userId]))[userId] || {};
    if (!prefs.quiet_hours) return false;
    const { timezoneOf } = require("../hr/attendance/attendance.reconcile");
    return withinWindow(prefs.quiet_hours, now, await timezoneOf(client));
  } catch (err) {
    logger.warn({ err }, "call: could not read quiet hours");
    return false;
  }
}

/** When a call ended, on the company's clock, and how many minutes it lasted. */
async function whenAndLong(client, call) {
  const { timezoneOf } = require("../hr/attendance/attendance.reconcile");
  const when = call.ended_at ? dayFirst(call.ended_at, await timezoneOf(client)) : null;
  const minutes = Number(call.duration_seconds) > 0
    ? Math.max(1, Math.round(Number(call.duration_seconds) / 60))
    : null;
  return { when, minutes };
}

/**
 * The people of a group who find the summary nowhere but on the call's record:
 * all of them when it grew from a one-to-one call, else whoever was on it and is
 * not in the conversation the summary was posted in (D12). In the bell only: it
 * asks them for nothing.
 */
async function tellOnRecord(client, { call, userIds, summary, rt = {} }) {
  if (!userIds.length) return;
  for (const userId of userIds) {
    rtToUser(userId, "call:summary_ready", {
      call_id: call.call_id, group_id: null, status: summary.draft_status, provenance: summary.provenance,
    }, rt);
  }
  try {
    const { when, minutes } = await whenAndLong(client, call);
    await require("../notification/notification.service").notifyMany(client, userIds, {
      silentFor: userIds,
      eventTypeKey: "comms.call_summary_ready",
      title: "Call summary ready",
      body: [
        "Your group call",
        when ? ` on ${when.date} at ${when.time}` : "",
        minutes ? ` (${minutes} min)` : "",
        ". The summary is on the call's record.",
      ].join(""),
      about: {
        at: call.ended_at ? new Date(call.ended_at).toISOString() : null, variant: "record",
        facts: [[["Call", "Appel"], minutes ? { say: [`${minutes} min`, `${minutes} min`] } : null]],
      },
      entityRef: cref(call.call_id),
      category: "comms",
      url: `/comms/calls/${call.call_id}`,
    });
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: the people of a group were not told of its summary");
  }
}

/** Whoever was on this group, may read it, and is not in the conversation it was
 *  started from. */
async function outsideTheChat(client, call) {
  const { rows } = await client.query(
    `SELECT p.user_id FROM comms_call_participant p
      WHERE p.call_id = $1 AND p.joined_at IS NOT NULL AND p.removed_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM comms_member m WHERE m.group_id = $2 AND m.user_id = p.user_id)`,
    [call.call_id, call.group_id],
  );
  return rows.map((r) => r.user_id);
}

async function notifySummaryReady(client, { call, summary, names, rt = {} }) {
  rtToUser(call.caller_id, "call:summary_ready", {
    call_id: call.call_id,
    group_id: call.group_id,
    status: summary.draft_status,
    provenance: summary.provenance,
  }, rt);
  try {
    const peer = (names && names.callee) || null;
    const { when, minutes } = await whenAndLong(client, call);
    const sent = summary.draft_status === "SENT";
    const variant = [isGroup(call) && "group", sent && "sent"].filter(Boolean).join("_");
    const body = [
      isGroup(call) ? "Your group call" : peer ? `Your call with ${peer}` : "Your call",
      when ? ` on ${when.date} at ${when.time}` : "",
      minutes ? ` (${minutes} min)` : "",
      sent ? ". The summary is in your conversation." : ". Review and send the summary.",
    ].join("");
    // Quiet hours (PR-6, A11): inside the caller's window the notification
    // lands in-app only, with no push and no email.
    // One that posted itself asks for nothing, so it never pushes or emails.
    const quiet = sent || await inQuietHours(client, call.caller_id);
    await require("../notification/notification.service").notifyMany(client, [call.caller_id], {
      silentFor: quiet ? [call.caller_id] : [],
      eventTypeKey: "comms.call_summary_ready",
      title: sent ? "Call summary sent" : "Call summary ready",
      body,
      about: {
        person: peer, at: call.ended_at ? new Date(call.ended_at).toISOString() : null,
        ...(variant ? { variant } : {}),
        facts: [[["Call", "Appel"], minutes ? { say: [`${minutes} min`, `${minutes} min`] } : null]],
      },
      entityRef: cref(call.call_id),
      category: "comms",
      url: sent ? `/comms?channel=${call.group_id}` : summaryLink(call),
      pushTag: `comms:call:${call.call_id}`,
      pushData: {
        kind: "call_summary",
        call_id: call.call_id,
        group_id: call.group_id,
        peer_name: peer,
        ...(isGroup(call) ? { group: true } : {}),
        ended_at: call.ended_at || null,
        duration_seconds: Number(call.duration_seconds) || null,
      },
    });
  } catch (err) {
    /* @silent:storage|parse|teardown */
    logger.warn({ err, callId: call.call_id }, "call: summary notification failed");
  }
}

/* ── The sweep's share: work that never happened ────────────────────────── */

/**
 * The daily record sweep's reprocess (per tenant and env). It re-enqueues
 * only parts and finalises whose job never ran or died, within their caps. A
 * part that failed on both providers is not touched (owner decision O1).
 */
async function sweepStalled(client, { tenantMeta = null, env = "live" } = {}) {
  const closed = await repo.closeExhaustedParts(client, { staleMinutes: STALE_MINUTES, maxRuns: PART_MAX_RUNS });
  const stalled = await repo.listStalledParts(client, { staleMinutes: STALE_MINUTES, maxRuns: PART_MAX_RUNS });
  for (const p of stalled) {
    await startPartJob({ callId: p.call_id, side: p.side, partIndex: p.part_index, tenantMeta, env, origin: "sweep" });
  }
  const unfinished = await repo.listUnfinalisedCalls(client, { maxAttempts: CALL_MAX_FINALISE_RUNS });
  const calls = new Set([...unfinished.map((c) => c.call_id), ...closed.map((r) => r.call_id)]);
  for (const callId of calls) {
    await enqueueFinalise({ callId, tenantMeta, env, origin: "sweep", deadline: true });
  }
  return { parts: stalled.length, closed: closed.length, calls: calls.size };
}

const isOverBudget = (p) => String((p && p.error) || "").startsWith(OVER_BUDGET);

/**
 * Why a transcript is incomplete, as a code a client can translate (audit
 * C11). The stored `transcription_error` and each part's `error` can hold a
 * provider's own message; they stay in the database and the server logs.
 */
function transcriptionReason(call, parts, people = null) {
  if (!call || call.transcription_state !== "TRANSCRIPTION_FAILED") return null;
  if (unrecordedSides(call, parts, people).length) return "SIDE_NOT_RECORDED";
  const failed = parts.filter((p) => p.transcript_status === "FAILED");
  if (failed.length && failed.every(isOverBudget)) return "OVER_BUDGET";
  if (failed.length) return "PARTS_NOT_TRANSCRIBED";
  return "TRANSCRIPTION_FAILED";
}

/* ── Reads ──────────────────────────────────────────────────────────────── */

/** Per-part status for the call page: what was recorded, and what is missing. */
function recordingView(call, parts, people = null) {
  return {
    parts: parts.map((p) => ({
      side: p.side,
      part_index: Number(p.part_index),
      status: p.transcript_status,
      duration_seconds: Number(p.duration_seconds) || 0,
      provider: p.provider || null,
      purged: !!p.purged_at,
    })),
    gaps: transcriptGaps({ call, parts, people }),
  };
}

/** Where the words of a call stand. A group that is not recorded has none coming,
 *  and says so from the start. */
const stateOf = (call) => call.transcription_state || (isGroup(call) && chosenUnrecorded(call) ? "NO_RECORDING" : "PENDING");

/** The attributed transcript, for a participant. */
async function getTranscript(client, { callId, actor }) {
  const { call } = await readerCall(client, callId, actor.user_id);
  const rows = await repo.listCurrentTranscripts(client, callId);
  const parts = await repo.listRecordingParts(client, callId);
  const people = await peopleOn(client, call);
  const recording = recordingView(call, parts, people);
  const names = await participantNames(client, call, people);
  const built = buildAttributedTranscript({ rows, names, gaps: recording.gaps, parts, startS: recordingStartS(call), call, people });
  const anyFlagged = rows.some((r) => r.certified !== true);
  return {
    call_id: callId,
    state: stateOf(call),
    reason: transcriptionReason(call, parts, people),
    certified: rows.length > 0 && !anyFlagged,
    provenance: transcriptProvenance(rows),
    text: built.text,
    sides: built.sides,
    // The call as a conversation, when the times were kept (see buildTurns).
    // `timed: false` means read `sides` instead: one block per person.
    timed: built.timed,
    turns: built.turns,
    parts: rows.map((r) => ({
      side: r.side,
      part_index: r.part_index,
      language: r.language,
      provider: r.provider,
      certified: r.certified === true,
    })),
    recording: recording.parts,
    gaps: recording.gaps,
    // Seconds into the call, when the recording was turned on during it (G0).
    recording_started_s: recordingStartS(call) || null,
    // Everybody who was on a group, and what became of their words: who said
    // nothing is not somebody who was not recorded.
    ...(isGroup(call) ? { people: built.people } : {}),
  };
}

/** The people of a group by side, for the points of its summary. */
const namedSides = (call, people) => usersOf(call, people).map((u) => ({
  ...u, name: people.find((p) => p.user_id === u.user_id).name || null,
}));

/** The current draft, for a participant. The callee can read it; only the
 *  caller can send or regenerate it. */
async function getSummary(client, { callId, actor }) {
  const { call } = await readerCall(client, callId, actor.user_id);
  const summary = await repo.getSummary(client, callId);
  const recording = await recordingForCall(client, call);
  const parts = await repo.listRecordingParts(client, callId);
  const people = await peopleOn(client, call);
  return {
    call_id: callId,
    group_id: call.group_id,
    transcription_state: stateOf(call),
    transcription_reason: transcriptionReason(call, parts, people),
    recording_enabled: recording,
    is_caller: call.caller_id === actor.user_id,
    gaps: transcriptGaps({ call, parts, people }),
    ...(isGroup(call) ? { people: namedSides(call, people) } : {}),
    summary: summary
      ? {
        summary_id: summary.summary_id,
        summary_text: summary.summary_text,
        key_points: summary.key_points || [],
        follow_ups: summary.follow_ups || [],
        language: summary.language,
        provenance: summary.provenance,
        draft_status: summary.draft_status === "SENDING" ? "PENDING_REVIEW" : summary.draft_status,
        sent_message_id: summary.sent_message_id || null,
        update_available: summary.update_available === true,
        update_message_id: summary.update_message_id || null,
        regenerate_count: Number(summary.regenerate_count) || 0,
      }
      : null,
  };
}

/**
 * The card a chat reader sees, resolved live for a page of CALL attachments.
 * A card resolves only for the message that posted it: the summary must be
 * SENT and the attachment's message must be its `sent_message_id` or
 * `update_message_id` (audit C4). Any other message naming the call id gets
 * nothing. Keyed `<message_id>:<call_id>`.
 *
 * `may_read`, of a group: may THIS reader (`userId`) open its transcript. It is one
 * person's answer, so it is given only here, where one person reads the thread:
 * the message that goes out by event or by push carries no card at all.
 */
const cardKey = (messageId, callId) => `${messageId}:${callId}`;
async function cardsForCallIds(client, refs, { userId = null } = {}) {
  const wanted = (refs || []).filter((r) => r && r.call_id && r.message_id);
  if (!wanted.length) return new Map();
  const { rows } = await client.query(
    `SELECT s.call_id, s.summary_text, s.key_points, s.follow_ups, s.language,
            s.provenance, s.draft_status, s.update_available,
            s.sent_message_id, s.update_message_id,
            c.duration_seconds, c.started_at, c.ended_at, c.status AS call_status,
            c.transcription_state, c.kind,
            cu.full_name AS caller_name, bu.full_name AS callee_name
       FROM comms_call_summary s
       JOIN comms_call c ON c.call_id = s.call_id
       LEFT JOIN app_user cu ON cu.user_id = c.caller_id
       LEFT JOIN app_user bu ON bu.user_id = c.callee_id
      WHERE s.call_id = ANY($1::uuid[])
        AND s.draft_status = 'SENT'
        AND (s.sent_message_id = ANY($2::uuid[]) OR s.update_message_id = ANY($2::uuid[]))`,
    [[...new Set(wanted.map((r) => r.call_id))], [...new Set(wanted.map((r) => r.message_id))]],
  );
  const byCall = new Map(rows.map((r) => [r.call_id, r]));
  const groups = rows.filter(isGroup);
  const onGroups = groups.length ? await groupRepo().peopleOf(client, groups.map((r) => r.call_id)) : [];
  const cards = new Map();
  for (const { call_id: callId, message_id: messageId } of wanted) {
    const row = byCall.get(callId);
    if (!row || row.draft_status !== "SENT") continue;
    if (row.sent_message_id !== messageId && row.update_message_id !== messageId) continue;
    const card = { ...row };
    delete card.sent_message_id;
    delete card.update_message_id;
    delete card.transcription_error;
    if (isGroup(row)) {
      const people = onGroups.filter((p) => p.call_id === callId);
      card.people = namedSides(row, people);
      card.may_read = mayRead(people.find((p) => p.user_id === userId));
    } else delete card.kind;
    cards.set(cardKey(messageId, callId), card);
  }
  return cards;
}

/** The caller's drafts waiting in a conversation, for the pinned card (O3). */
async function pendingDrafts(client, { groupId, actor }) {
  const rows = await repo.pendingDraftsInChannel(client, { groupId, userId: actor.user_id });
  return rows.map((r) => ({
    call_id: r.call_id,
    drafted_at: r.drafted_at,
    started_at: r.started_at,
    ended_at: r.ended_at,
    duration_seconds: r.duration_seconds === null ? null : Number(r.duration_seconds),
    provenance: r.provenance,
    transcription_state: r.transcription_state || null,
    put_away_at: r.put_away_at || null,
  }));
}

/* ── The caller's actions (and the only writer of a chat message) ────────── */

/** The caller's own side, or a 403 — the callee reads, the caller acts. What posts
 *  itself in their name (`automatic`) goes also when they were taken out. */
async function callerCall(client, callId, userId, { automatic = false } = {}) {
  const { call } = await (automatic ? participantCall : readerCall)(client, callId, userId);
  if (call.caller_id !== userId) {
    throw new AppError("NOT_CALLER", "Only the caller can send this summary", 403);
  }
  return call;
}

/**
 * POST /calls/:id/summary/send — the caller's one tap on an editable draft.
 *
 * One transaction (audit B7): the draft is claimed (PENDING_REVIEW → SENDING,
 * with the caller's final words), the message is written, and the draft is
 * marked SENT with it. A double tap blocks on the claimed row and then finds
 * nothing to claim; a failed post rolls the claim back. The message's
 * broadcast and notifications go out only after the commit.
 *
 * Sendable in two states only: PENDING_REVIEW (the first send) and SENT with
 * an update offered (the optional second message).
 *
 * `automatic`: finalise posting a complete summary by itself (PPL-12). The
 * same claim, so a caller's own tap at that moment still makes one message.
 */
async function sendSummary(client, {
  callId, actor, summaryText, keyPoints, followUps, tenantMeta = null, env = "live", automatic = false,
}) {
  const call = await callerCall(client, callId, actor.user_id, { automatic });
  const summary = await repo.getSummary(client, callId);
  if (!summary) throw new AppError("NO_SUMMARY", "There is no summary for this call yet", 404);
  if (summary.draft_status === "DISCARDED") {
    throw new AppError("SUMMARY_DISCARDED", "That draft was discarded", 409);
  }
  if (summary.draft_status === "KEPT") {
    throw new AppError("SUMMARY_ON_RECORD", "This summary stays on the call's record. It is not sent to a conversation.", 409);
  }
  const isUpdate = summary.draft_status === "SENT" && summary.update_available === true;
  if (summary.draft_status !== "PENDING_REVIEW" && !isUpdate) {
    throw new AppError("SUMMARY_ALREADY_SENT", "That summary has already been sent", 409);
  }

  // The strict shared schema: the caller's own edit must satisfy the contract.
  const people = await peopleOn(client, call);
  const parsed = (isGroup(call) ? callSummary.schemaFor(sidesOf(call, people)) : callSummary.schema).parse({
    summary: summaryText ?? summary.summary_text,
    key_points: keyPoints ?? summary.key_points ?? [],
    follow_ups: followUps ?? summary.follow_ups ?? [],
  });
  const body = isUpdate ? `${parsed.summary}\n\n[Updated call summary]` : parsed.summary;
  const attachments = [{
    attachment_kind: "CALL",
    call_id: callId,
    content_type: "application/vnd.praxis.call-summary",
    filename: null,
    size_bytes: null,
  }];
  const smartcomm = require("./smartcomm.service");

  const posted = await atomically(client, async () => {
    const edit = {
      callId, summaryText: parsed.summary, keyPoints: parsed.key_points, followUps: parsed.follow_ups,
    };
    const claimed = isUpdate
      ? await repo.claimUpdateForSend(client, edit)
      : await repo.claimDraftForSend(client, edit);
    if (!claimed) {
      throw new AppError("SUMMARY_ALREADY_SENT", "That summary has already been sent", 409);
    }
    const message = await smartcomm.writeMessage(client, {
      groupId: call.group_id, body, attachments, actor,
      // The chat marks it "Automatic message": the caller did not write it.
      auto: automatic ? { kind: "CALL_SUMMARY" } : null,
    });
    const updated = isUpdate
      ? await repo.markSummaryUpdateSent(client, { callId, messageId: message.message_id })
      : await repo.markSummarySent(client, { callId, messageId: message.message_id });
    await emitEvent(client, {
      eventTypeKey: events.CALL_SUMMARY_SENT,
      moduleKey: events.MODULE,
      entityRef: cref(callId),
      actorUserId: await resolveActorId(client, actor.user_id),
    });
    return { message, updated, claimed };
  });

  await smartcomm.announceMessage(client, {
    groupId: call.group_id, body, attachments, m: posted.message, actor, tenantMeta, env,
  });
  if (isGroup(call) && !isUpdate) {
    await tellOnRecord(client, {
      call, userIds: await outsideTheChat(client, call), summary: { ...summary, draft_status: "SENT" },
      rt: { slug: tenantMeta && tenantMeta.slug, env },
    });
  }
  logger.info({ callId, isUpdate, automatic, messageId: posted.message.message_id }, "call: summary posted");
  return {
    call_id: callId,
    is_update: isUpdate,
    message_id: posted.message.message_id,
    draft_status: posted.updated ? posted.updated.draft_status : "SENT",
    summary: {
      summary_text: posted.claimed.summary_text,
      key_points: posted.claimed.key_points,
      follow_ups: posted.claimed.follow_ups,
    },
  };
}

/** POST /calls/:id/summary/discard — the caller says no. */
async function discardSummary(client, { callId, actor }) {
  await callerCall(client, callId, actor.user_id);
  const row = await repo.markSummaryDiscarded(client, callId);
  if (!row) {
    throw new AppError("SUMMARY_NOT_PENDING", "There is no draft waiting to be discarded", 409);
  }
  return { call_id: callId, draft_status: row.draft_status };
}

/** POST /calls/:id/summary/later: the card goes, the draft stays in Calls (PPL-12). */
async function putSummaryAway(client, { callId, actor }) {
  await callerCall(client, callId, actor.user_id);
  const row = await repo.markSummaryPutAway(client, callId);
  if (!row) {
    throw new AppError("SUMMARY_NOT_PENDING", "There is no draft waiting to be put away", 409);
  }
  return { call_id: callId, put_away_at: row.put_away_at };
}

/** Rewrites a draft may have in its life (audit C8). */
const REGENERATE_MAX = 6;

/**
 * POST /calls/:id/summary/regenerate { language } — the EN/FR toggle (§4.10).
 *
 * Queues the rewrite and answers at once (audit C8): the model is called by
 * the `call-summary-regenerate` job, never inside the request. Only the
 * caller, only a PENDING_REVIEW draft, only a different language, and at
 * most REGENERATE_MAX times; the route also rate-limits per call.
 */
async function requestRegenerate(client, { callId, actor, language, tenantMeta = null, env = "live" }) {
  await callerCall(client, callId, actor.user_id);
  if (!DRAFT_LANGUAGES.includes(language)) {
    throw new AppError("BAD_LANGUAGE", "That language is not supported", 422);
  }
  const summary = await repo.getSummary(client, callId);
  if (!summary) throw new AppError("NO_SUMMARY", "There is no summary for this call yet", 404);
  if (summary.draft_status !== "PENDING_REVIEW") {
    throw new AppError(
      "SUMMARY_NOT_PENDING_REVIEW",
      "Only a draft that has not been sent can be regenerated",
      409,
    );
  }
  if (summary.language === language) {
    throw new AppError("SAME_LANGUAGE", "The draft is already in that language", 422);
  }
  if (Number(summary.regenerate_count) >= REGENERATE_MAX) {
    throw new AppError("REGENERATE_LIMIT", `A draft can be rewritten ${REGENERATE_MAX} times`, 409);
  }
  // The row's id, not the URL's spelling of it, so one call has one job id.
  const canonicalId = summary.call_id || callId;
  const jobId = `callregen-${canonicalId}-${language}`;
  const queued = await enqueueSafely(jobId, (enqueue) => enqueue("call-summary-regenerate", "regenerate", {
    callId: canonicalId, language, userId: actor.user_id, tenantMeta, env,
  }, {
    jobId,
    attempts: 1,
    removeOnComplete: true,
    // Not kept: BullMQ ignores an add whose jobId exists, failed jobs
    // included, so a kept failure would swallow every later request.
    removeOnFail: true,
  }));
  if (!queued) {
    throw new AppError("QUEUE_UNAVAILABLE", "The summary could not be rewritten right now. Try again.", 503);
  }
  return { call_id: canonicalId, language, queued: true };
}

/**
 * The `call-summary-regenerate` job body: read, call the model with no
 * connection held (D3), then write through the guarded upsert (B6) and tell
 * the caller's open screens.
 */
async function regenerateSummaryJob({ withDb, callId, language, userId, tenantMeta = null, env = "live", force = false }) {
  const read = await withDb(async (c) => {
    const call = await repo.findCall(c, callId);
    const summary = await repo.getSummary(c, callId);
    // One on the record is nobody's to rewrite, but the one written while Praxis
    // AI was paused is still redone.
    const open = summary && (summary.draft_status === "PENDING_REVIEW" || (summary.draft_status === "KEPT" && force));
    if (!call || !open) return { skipped: "not_pending" };
    // `force`: the redo of a draft written while Praxis AI was paused, in the
    // same language, which is the point of it.
    if (summary.language === language && !force) return { skipped: "same_language" };
    const people = await peopleOn(c, call);
    return {
      call,
      people,
      names: await participantNames(c, call, people),
      rows: await repo.listCurrentTranscripts(c, callId),
      parts: await repo.listRecordingParts(c, callId),
    };
  });
  if (!read.call) return read;
  const { call, people, names, rows, parts } = read;
  const drafted = await draftSummary({ call, people, names, rows, parts, language });
  // Still paused: keep the draft there is, and park this job (workers.js).
  if (drafted.paused) throw require("../../services/platform/service-health.service").pausedError("ai");

  const stored = await withDb(async (c) => {
    if (await erasedSince(c, call, people)) return null;
    const row = await repo.upsertSummaryDraft(c, {
      callId,
      summaryText: drafted.summary_text,
      keyPoints: drafted.key_points,
      followUps: drafted.follow_ups,
      language: drafted.language,
      provenance: drafted.provenance,
      status: staysOnRecord(call) ? "KEPT" : "PENDING_REVIEW",
    });
    // Sent or discarded while the model worked (B6): left as it is.
    if (!row) return null;
    if (drafted.llm) await recordSummaryUsage(c, { call, out: drafted.llm });
    await repo.bumpRegenerateCount(c, { callId, language: drafted.language });
    await emitEvent(c, {
      eventTypeKey: events.CALL_SUMMARY_DRAFTED,
      moduleKey: events.MODULE,
      entityRef: cref(callId),
      actorUserId: await resolveActorId(c, userId),
    });
    return row;
  });
  if (!stored) return { skipped: "not_pending" };
  for (const to of staysOnRecord(call) ? readersOf(call, people).map((u) => u.user_id) : [call.caller_id]) {
    rtToUser(to, "call:summary_ready", {
      call_id: callId, status: stored.draft_status, provenance: drafted.provenance, language: drafted.language, redraft: true,
    }, { slug: (tenantMeta && tenantMeta.slug) || null, env });
  }
  logger.info({ callId, language: drafted.language }, "call: summary draft regenerated");
  return { call_id: callId, language: drafted.language, provenance: drafted.provenance, draft_status: stored.draft_status };
}

/**
 * POST /calls/:id/recording/:side/:part/rerun — an admin runs O1 once more on
 * a part that failed on both providers. Never automatic; capped per part.
 */
async function rerunPart(client, { callId, actor, side, partIndex, tenantMeta = null, env = "live" }) {
  if (!isSide(side) || !Number.isInteger(partIndex) || partIndex < 1) {
    throw new AppError("PART_NOT_FOUND", "That part of the recording does not exist", 404);
  }
  const { call } = await readerCall(client, callId, actor.user_id);
  const part = await repo.findRecordingPart(client, { callId, side, partIndex });
  if (!part) throw new AppError("PART_NOT_FOUND", "That part of the recording does not exist", 404);
  const speaker = isGroup(call) && personAt(await peopleOn(client, call), side);
  if (part.purged_at || (speaker && speaker.words_erased_at)) {
    throw new AppError("PART_AUDIO_DELETED", "The audio for that part has been deleted", 409);
  }
  if (part.transcript_status !== "FAILED") {
    throw new AppError("PART_NOT_FAILED", "Only a part that failed can be re-run", 409);
  }
  const reopened = await repo.reopenFailedPart(client, {
    recordingId: part.recording_id, maxManual: PART_MAX_MANUAL_RUNS,
  });
  if (!reopened) {
    throw new AppError("RERUN_LIMIT", `A part can be re-run ${PART_MAX_MANUAL_RUNS} times`, 409);
  }
  await audit(client, {
    actorUserId: await resolveActorId(client, actor.user_id),
    action: "comms.call_part_rerun",
    moduleKey: events.MODULE,
    entityRef: cref(callId),
    after: { side, part_index: partIndex, manual_runs: reopened.manual_runs },
  });
  await startPartJob({
    callId, side, partIndex, tenantMeta, env, origin: "manual", suffix: `-m${reopened.manual_runs}`,
  });
  return { call_id: callId, side, part_index: partIndex, status: reopened.transcript_status };
}

/* ── Retention (D7) ─────────────────────────────────────────────────────── */

/**
 * Delete the recorded AUDIO of calls past the retention window; transcripts
 * and summaries are the record and stay. A row is marked purged only when
 * its bytes are really gone or already missing.
 */
/**
 * Text retention (PR-6, audit G3): the tenant's
 * `comms.call_recording.transcript_retention_days`, absent = keep. Deletes the
 * transcripts and the UNSENT summary drafts of calls that ended before the
 * window; a SENT summary is a message in the conversation now and is kept
 * with it. The call row itself (who, when, how long) stays: it is the call
 * history, not the content. Batched like the audio purge.
 */
async function purgeExpiredText(client, { days, batch = PURGE_BATCH, maxBatches = PURGE_MAX_BATCHES } = {}) {
  if (!days) return { calls: 0, transcripts: 0, drafts: 0 };
  let calls = 0;
  let transcripts = 0;
  let drafts = 0;
  for (let b = 0; b < maxBatches; b += 1) {
    const ids = await repo.callsWithExpiredText(client, { olderThanDays: days, limit: batch });
    if (!ids.length) break;
    const out = await repo.deleteCallText(client, ids);
    calls += ids.length;
    transcripts += out.transcripts;
    drafts += out.drafts;
    if (ids.length < batch) break;
  }
  return { calls, transcripts, drafts };
}

/**
 * An admin's erasure of one person's call records (PR-6, audit G3), for a
 * data-subject request: every call they took part in loses its audio (the
 * objects are deleted, the rows marked purged), its transcripts and its
 * unsent drafts. Audited with the counts. Sent summaries are messages in a
 * conversation and follow the chat's own erasure, not this one.
 *
 * Of a group call only what is theirs goes: their audio and their lines, and the
 * summary, which was made of everybody's words together. What the others said is
 * not this person's to have erased, and stays.
 */
async function eraseUserCallRecords(client, { userId, actor }) {
  const callIds = await repo.callIdsForUser(client, userId);
  let audio = 0;
  let failed = 0;
  const parts = callIds.length ? await repo.unpurgedPartsForCalls(client, callIds) : [];
  const groups = await groupRepo().sidesOfUser(client, userId);
  const text = { transcripts: 0, drafts: 0 };
  const add = (out) => { text.transcripts += out.transcripts; text.drafts += out.drafts; };
  // The words first: from here on nothing of theirs can come in any more.
  for (const g of groups) {
    add(await repo.eraseSide(client, { callId: g.call_id, side: g.side }));
    parts.push(...await repo.unpurgedPartsForSide(client, { callId: g.call_id, side: g.side }));
  }
  const gone = [];
  for (let i = 0; i < parts.length; i += PURGE_CONCURRENCY) {
    await Promise.all(parts.slice(i, i + PURGE_CONCURRENCY).map(async (p) => {
      try {
        await storage.delete(p.vault_ref);
        gone.push(p.recording_id);
      } catch (err) {
        failed += 1;
        logger.warn({ err, recording_id: p.recording_id }, "call: erasure could not delete one part");
      }
    }));
  }
  audio = await repo.markPartsPurged(client, gone);
  if (callIds.length) add(await repo.deleteCallText(client, callIds));
  const result = { user_id: userId, calls: callIds.length + groups.length, audio_parts: audio, audio_failed: failed, ...text };
  const actorId = await resolveActorId(client, actor && actor.user_id);
  await audit(client, {
    actorUserId: actorId,
    action: events.CALL_RECORDS_ERASED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${userId}`,
    after: result,
  });
  logger.info(result, "call: records erased for a user");
  return result;
}

/** Audio purge batches (audit D9): 500 parts a read, 8 deletes at a time,
 *  and at most PURGE_MAX_BATCHES a run; what is left waits for tomorrow. */
const PURGE_BATCH = 500;
const PURGE_CONCURRENCY = 8;
const PURGE_MAX_BATCHES = 40;

async function purgeExpiredAudio(client, { days = RETENTION_DAYS, batch = PURGE_BATCH, maxBatches = PURGE_MAX_BATCHES } = {}) {
  const failedIds = [];
  let due = 0;
  let purged = 0;
  for (let b = 0; b < maxBatches; b += 1) {
    const rows = await repo.partsAwaitingPurge(client, { olderThanDays: days, limit: batch, skip: failedIds });
    if (!rows.length) break;
    due += rows.length;
    const gone = [];
    for (let i = 0; i < rows.length; i += PURGE_CONCURRENCY) {
      await Promise.all(rows.slice(i, i + PURGE_CONCURRENCY).map(async (part) => {
        try {
          await storage.delete(part.vault_ref);
          gone.push(part.recording_id);
        } catch (err) {
          // Skipped for the rest of this run, so one bad object cannot loop it.
          failedIds.push(part.recording_id);
          logger.warn({ err, recording_id: part.recording_id }, "call: audio purge failed for one part");
        }
      }));
    }
    purged += await repo.markPartsPurged(client, gone);
    if (rows.length < batch) break;
  }
  return { due, purged, failed: failedIds.length };
}

module.exports = {
  // ingest
  recordingEnabled,
  registerPart,
  completeSide,
  // jobs
  transcribePartJob,
  finaliseCall,
  scheduleDeadline,
  sweepStalled,
  startPartJob,
  PART_PRIORITY,
  // what the parts of a group share with those of a call of two (call.speech.js)
  notToBeSent,
  overBudget,
  groqVendor,
  recordVoiceUsage,
  finaliseIfReady,
  redisClient,
  isRateLimited,
  errText,
  peopleOn,
  STALE_MINUTES,
  OVER_BUDGET,
  USAGE_CALL_TYPE,
  transcribePart,
  draftSummary,
  assess,
  purgeExpiredText,
  eraseUserCallRecords,
  withinWindow,
  inQuietHours,
  isPipelineEligible,
  purgeExpiredAudio,
  // reads
  getTranscript,
  getSummary,
  cardsForCallIds,
  pendingDrafts,
  // the caller's actions
  sendSummary,
  discardSummary,
  putSummaryAway,
  requestRegenerate,
  regenerateSummaryJob,
  REGENERATE_MAX,
  transcriptionReason,
  rerunPart,
  // pure helpers (the contract, tested directly)
  toEnFr,
  sideOf,
  sidesOf,
  sniffContainer,
  partKey,
  finaliseReady,
  recordingStartS,
  transcriptGaps,
  gapNote,
  buildAttributedTranscript,
  buildTurns,
  partOffsets,
  transcriptProvenance,
  provenanceOf,
  summaryPrompt,
  // constants
  SIDES,
  RETENTION_DAYS,
  MAX_PART_BYTES,
  MAX_SIDE_BYTES,
  UPLOAD_WINDOW_MS,
  FINALISE_DEADLINE_MS,
  PART_MAX_RUNS,
  PART_MAX_MANUAL_RUNS,
  CALL_MAX_FINALISE_RUNS,
  MAX_PROMPT_TRANSCRIPT_CHARS,
};
