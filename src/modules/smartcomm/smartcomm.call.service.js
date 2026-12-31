/**
 * Smart Comms Calls (PR-1) — server-authoritative 1:1 call state machine.
 *
 * The server owns the call row: it creates it (RINGING), moves it to IN_CALL,
 * and closes it (ENDED / NO_ANSWER / CANCELLED / DECLINED / BUSY / FAILED).
 * Clients are renderers — a client that lies about the state changes nothing,
 * because every transition is a guarded UPDATE that only matches the status
 * it is leaving. Each call's deadlines are delayed jobs of its own
 * (smartcomm.call.clock.js, audit D1), re-checked against the ROW when they
 * fire, and a 5-minute safety sweep over tenants with calls backs them up. A
 * process restart therefore loses no deadline.
 *
 * Media never touches this process. This file deals in state and socket
 * signals only; the actual audio is P2P (STUN, TURN as the last tier).
 *
 * A call of more than two people is not this file's (smartcomm.group-call.*).
 * They meet in three places: nobody is on both at once, so a dial and an answer
 * look at the other person's groups too, under the same locks; a call that ends
 * while it is becoming a group says so to that group in the same transaction
 * (`endCall`); and what a page asks of "a call" (its beat, a no, a hang-up, the
 * relay, a read) is passed on when that call is a group.
 */
"use strict";

const repo = require("./smartcomm.call.repo");
const events = require("./smartcomm.events");
const { emitEvent, audit, resolveActorId } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const { COMMS_ENV } = require("./smartcomm.env");
const { logger } = require("../../config/logger");

const clock = require("./smartcomm.call.clock");
const presence = require("./smartcomm.presence");
const signals = require("./smartcomm.call.signals");
const { CALL_SCREENS, APP_LEVELS, isGroup, isLive, isDirectOf } = require("./smartcomm.call.vocab");
const holds = require("./smartcomm.call.hold");
const groupRepo = require("./smartcomm.group-call.repo");
const viewers = require("../../shared/db/viewer");
const { atomically } = require("../../shared/db/tx");

/** A group call's own files load this one, so they are loaded when they are used. */
const groupTurn = () => require("./smartcomm.group-call.turn");
const groupReads = () => require("./smartcomm.group-call.reads");
const groups = () => require("./smartcomm.group-call.service");
const screens = () => require("./smartcomm.call.show");

const cref = (id) => "comms_call:" + id;

/** The two timers, as constants on the row. Each call's clock jobs enforce
 *  them; the clients run the same constants for the UX (29:00 warning,
 *  hang-up at 30:00). */
const RING_TIMEOUT_S = 60;
const MAX_CALL_S = 1800;
/** How long neither browser may say its sound is up before the call counts as
 *  one nobody is on (field notes FN-1, FN-2 and FN-5). It is the life of a media
 *  beat, so it is measured by the beat's own expiry. */
const LIVENESS_SILENT_S = presence.PRESENCE.mediaBeatS;
/** And how much later a second check must still find it so. */
const LIVENESS_CONFIRM_S = 30;
/** Dial limits (audit C6). Per caller is the route's limiter; per callee is
 *  here, where the callee is known: a colleague cannot be rung more than this
 *  in a minute, by anyone. */
const DIAL_LIMITS = Object.freeze({ perCalleePerMinute: 6 });

/** A day counter for the platform metrics (audit D4), on the call's UTC
 *  start day. Best-effort, like every signal. */
function countCall(call, field, { slug = null, env = "live", by = 1 } = {}) {
  return signals.count({
    slug: slug || requestContext.getTenant(), env, field, by, startedAt: call && call.started_at,
  });
}

/** Push to ONE user's comms room, on every replica (best-effort; the row is
 *  already committed). Audit A9's sandbox call that rang live devices cannot
 *  recur: there is no sandbox call any more, every call is a live one. */
function rtToUser(userId, event, payload, { slug = null } = {}) {
  // The person's COMMS room, which every socket of theirs joins in LIVE and in
  // TEST alike: a call rings whichever mode they have on screen, because calls
  // are live in both (smartcomm.env.js). `env` is no longer read here.
  const tenant = slug || requestContext.getTenant();
  if (tenant && userId) realtime.publishToCommsUser(tenant, userId, event, payload);
}

/**
 * Is the recording half of calls on for this tenant (PR-2, decision row 2)?
 * Two switches, both required (PR-6, audit G1): the platform feature
 * `call_recording` (is recording available to this tenant) AND the tenant's
 * own opt-in, `comms.call_recording.enabled`, which a MOD-70 admin sets in
 * Settings → Calls and which starts OFF for a new tenant (14090).
 *
 * Read here rather than in the client so BOTH ends learn it from the same place
 * at the same moment: the caller from its dial response, the callee from its
 * ring payload. A callee whose app never asks the question would show no consent
 * banner over a call that IS being recorded, which is the one failure this must
 * not have.
 *
 * Fails CLOSED (false) on any error: an unreadable flag must not put a banner
 * over a call that is not being recorded, and the recorder then simply does not
 * arm. Never throws — a call is not cancelled because a flag could not be read.
 */
async function recordingEnabled(client) {
  try {
    const { rows } = await client.query(
      `SELECT state,
              (SELECT s.value -> 'enabled' FROM setting s
                WHERE s.section = 'comms' AND s.key = 'call_recording') AS tenant_enabled
         FROM feature_state WHERE feature_key = $1`,
      ["call_recording"],
    );
    const t = rows[0] && rows[0].tenant_enabled;
    return !!rows[0] && rows[0].state === "on" && (t === true || t === "true");
  } catch (err) {
    logger.warn({ err }, "call: could not read the recording flag");
    return false;
  }
}

/**
 * Is THIS call being recorded: the tenant's switches, and the caller's choice
 * (G0; owner, 29/12/2026). A call dialled before 16520 has no choice on it and
 * follows the old rule: recorded, unless the person called refused then.
 *
 * Of a call that is over the question is whether it WAS: a company that switches
 * recording off today did not un-record yesterday's calls.
 */
async function recordingForCall(client, call) {
  if (call && (call.recording_declined_at || call.recording_on === false)) return false;
  if (call && call.recording_on === true && call.status && !isLive(call)) return true;
  return recordingEnabled(client);
}

/**
 * The tenant's call settings (PR-3, §7.1) — the rows 14020 and 14060 seed.
 *
 * Read through `setting` rather than a column on some new table because that is
 * where every other tenant-level default lives (§3.5), and read HERE rather
 * than in the client for the same reason the recording flag is: both ends must
 * learn it from one place at one moment.
 *
 * FAILS OPEN TO THE PRODUCT DEFAULTS, and that is the opposite choice from
 * `recordingEnabled` above — deliberately. The recording flag fails closed
 * because a banner must not appear over a call that is not being recorded; a
 * NOISE FILTER is the other way round: if the settings table cannot be read the
 * honest answer is the shipped default (on, 30 days), and refusing to ring, to
 * filter, or to sweep would turn a settings blip into an outage of the feature
 * the settings belong to. Every value is clamped, because a setting is input:
 * a 900-day retention window is a typo, not a policy.
 */
async function callSettings(client) {
  const defaults = {
    recording_retention_days: 30,
    // Off until verified on devices (audit E5).
    noise_suppression: false,
    // comms.call_privacy (audit C13): relay-only calls, off by default.
    relay_only: false,
    // comms.call_recording.transcript_retention_days (audit G3): absent keeps
    // transcripts and summaries; a number deletes them after that many days.
    transcript_retention_days: null,
    // comms.call_recording.summary_send (PPL-12): a complete summary is posted
    // by itself unless the company chose "review". Until the settings have been
    // read it is false: nothing is said in a person's name on a guess.
    summary_auto_send: false,
  };
  try {
    const { rows } = await client.query(
      `SELECT key, value FROM setting WHERE section = 'comms' AND key = ANY($1)`,
      [["call_recording", "call_noise_suppression", "call_privacy"]],
    );
    defaults.summary_auto_send = true;
    for (const row of rows) {
      if (row.key === "call_recording" && row.value && row.value.summary_send === "review") {
        defaults.summary_auto_send = false;
      }
      if (row.key === "call_recording" && row.value && row.value.retention_days !== undefined) {
        const days = Math.trunc(Number(row.value.retention_days));
        if (Number.isFinite(days)) defaults.recording_retention_days = Math.min(Math.max(days, 1), 365);
      }
      if (row.key === "call_recording" && row.value && row.value.transcript_retention_days !== undefined
          && row.value.transcript_retention_days !== null) {
        const days = Math.trunc(Number(row.value.transcript_retention_days));
        if (Number.isFinite(days)) defaults.transcript_retention_days = Math.min(Math.max(days, 30), 3650);
      }
      if (row.key === "call_noise_suppression" && row.value && row.value.enabled !== undefined) {
        defaults.noise_suppression = row.value.enabled === true || row.value.enabled === "true";
      }
      if (row.key === "call_privacy" && row.value) {
        defaults.relay_only = row.value.relay_only === true || row.value.relay_only === "true";
      }
    }
  } catch (err) {
    logger.warn({ err }, "call: could not read the comms call settings — using the defaults");
  }
  return defaults;
}

/**
 * The company's call settings AS STORED, for Settings → Calls (CA-01).
 *
 * The page read them from `/settings/comms/...`, which is MOD-70's, so every
 * role without Settings view (Finance, Sales, Operations) got three 403s and
 * the shipped defaults presented as the company's: filter off, recording off,
 * 30 days, with "In force for you now" worked out from them. This is a read
 * under Calls itself, of the same three values the call service reads.
 *
 * NOT fail-open, unlike `callSettings`: a failure here is reported, because
 * showing the defaults as the company's is exactly the defect.
 */
async function companySettings(client) {
  const { rows } = await client.query(
    "SELECT key, value FROM setting WHERE section = 'comms' AND key = ANY($1)",
    [["call_recording", "call_noise_suppression", "call_privacy"]],
  );
  const out = { call_recording: null, call_noise_suppression: null, call_privacy: null };
  for (const row of rows) if (row.key in out) out[row.key] = row.value ?? null;
  return out;
}

/**
 * The design of the call screen, one for the whole company (owner,
 * 26/12/2026): `comms.call_screen {"design": "route" | "portrait"}`. No row is
 * the default, and so is a row this version does not know: how a call looks
 * must never be the reason a call cannot be shown.
 */
async function callScreen(client) {
  try {
    const { rows } = await client.query(
      "SELECT value ->> 'design' AS design FROM setting WHERE section = 'comms' AND key = 'call_screen'",
    );
    const design = rows[0] && rows[0].design;
    return CALL_SCREENS.includes(design) ? design : CALL_SCREENS[0];
  } catch (err) {
    logger.warn({ err }, "call: could not read the call screen setting — using the default");
    return CALL_SCREENS[0];
  }
}

/** Stored through the settings service, so it is versioned and audited there. */
async function setCallScreen(client, { design, actor }) {
  await require("../security/setting/setting.service").put(client, {
    section: "comms", key: "call_screen", value: { design }, actor,
  });
  return { design };
}

async function assertMember(client, groupId, userId) {
  const m = await require("./smartcomm.repo").findMember(client, groupId, userId);
  if (!m) throw new AppError("NOT_A_MEMBER", "You are not in this conversation.", 403);
  return m;
}

/**
 * The per-callee dial counter (audit C6), one Redis key per callee per
 * minute. Fails open: a Redis outage must not stop calls, and the route's
 * per-caller limiter still holds.
 */
async function assertCalleeNotFlooded(calleeId, env) {
  const tenant = requestContext.getTenant();
  let count = 0;
  try {
    const redis = require("../../config/redis").getClient();
    const key = `praxis:comms:dialled:${tenant}:${env}:${calleeId}`;
    count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60);
  } catch (err) {
    logger.warn({ err }, "call: dial counter unavailable — per-callee limit skipped");
    return;
  }
  if (count > DIAL_LIMITS.perCalleePerMinute) {
    // Generic on purpose: naming the callee would tell this caller that other
    // people have been calling them.
    throw new AppError("RATE_LIMITED", "Too many calls just now. Try again in a minute.", 429);
  }
}

/** Is this person on a group, or being rung for one? */
async function onAGroup(client, userId) {
  return (await groupRepo.groupsOf(client, { userId, states: ["JOINED", "RINGING", "WAITING"] })).length > 0;
}

/** "[Name] called": what the person who did not take the call is told. */
async function calledPayload(client, call) {
  return {
    call_id: call.call_id,
    group_id: call.group_id,
    status: call.status,
    reason: call.end_reason,
    at: call.started_at,
    from: { user_id: call.caller_id, name: await fullName(client, call.caller_id) },
  };
}

/**
 * The callee is on another call (owner, 29/12/2026): the call is kept as a
 * missed one, and both people's screens are told. No ring and no push: the
 * person is talking, so a quiet line on their call screen is all they get.
 * Returns the refusal the caller reads.
 */
async function calleeIsBusy(client, { groupId, callerId, calleeId, tenantMeta, env }) {
  const call = await repo.insertBusyCall(client, { groupId, callerId, calleeId });
  const actorId = await resolveActorId(client, callerId);
  await emitEvent(client, {
    eventTypeKey: events.CALL_CLOSED, moduleKey: events.MODULE, entityRef: cref(call.call_id), actorUserId: actorId,
  });
  await audit(client, {
    actorUserId: actorId, action: events.CALL_CLOSED, moduleKey: events.MODULE, entityRef: cref(call.call_id), after: call,
  });
  const payload = await calledPayload(client, call);
  rtToUser(calleeId, "call:busy", payload, { env });
  rtToUser(callerId, "call:busy", payload, { env });
  const counted = { slug: tenantMeta && tenantMeta.slug, env };
  await countCall(call, "calls_started", counted);
  await countCall(call, TERMINAL_COUNTERS.BUSY, counted);
  logger.info({ callId: call.call_id, caller: callerId, callee: calleeId }, "call: BUSY, the person called is on another call");
  return new AppError("CALLEE_BUSY", "That person is on another call", 409, { call_id: call.call_id });
}

/**
 * Dial: create the RINGING row and send the ring to the other participant.
 *
 * `groupId` is the DIRECT channel of the two of you — the icon sits on its
 * header — and membership of it is the authorisation. The partner is the
 * channel's other member, resolved server-side: the client names a channel,
 * never a person, so there is no id to get wrong and no way to dial a user
 * who is not in the conversation.
 *
 * `record` is the caller's choice, on unless they say otherwise; `app` is how
 * new their page is (0: it did not say).
 */
async function createCall(client, { groupId, actor, tenantMeta = null, env = "live", record = true, app = 0 }) {
  await assertMember(client, groupId, actor.user_id);
  const partner = await repo.directPartner(client, { groupId, userId: actor.user_id });
  if (!partner) {
    if (await repo.isDirectChannel(client, groupId)) {
      throw new AppError("CALLEE_INACTIVE", "That person's account is not active", 422);
    }
    throw new AppError("NOT_A_DIRECT_CHANNEL", "Calls are available on direct conversations", 422);
  }
  // Do not disturb (PR-6, audit C6): the callee has asked not to be rung.
  // Read fail-open: a preference that cannot be read must not stop a call.
  let prefs = {};
  try {
    prefs = (await repo.callPrefsFor(client, [partner.user_id]))[partner.user_id] || {};
  } catch (err) {
    logger.warn({ err }, "call: could not read the callee's call preferences");
  }
  if (prefs.do_not_disturb === true) {
    throw new AppError("CALLEE_DND", "That person has calls on do not disturb", 409, {
      user_message: "That person is not taking calls right now. Send them a message instead.",
    });
  }
  await assertCalleeNotFlooded(partner.user_id, env);

  // Stored as it will be: a call of a company that does not record is a call
  // that is not recorded, whatever the tick said.
  const available = await recordingEnabled(client);
  const recording = available && record !== false;
  const { newCallToken } = require("./smartcomm.turn.service");
  // One thing at a time for these two: a group that adds one of them at this
  // very moment, or an answer of theirs, comes before this or after it.
  const { call, waiting } = await atomically(client, async () => {
    await repo.lockPeople(client, [actor.user_id, partner.user_id]);
    // D8, named: the partial unique indexes are the guard, these SELECTs exist
    // so the error can say WHO is busy. What a rejoin or a switch does between
    // the check and the insert lands in insertCall's 23505 branch and is
    // answered with the same error.
    if (await repo.findActiveCall(client, actor.user_id) || await onAGroup(client, actor.user_id)) {
      throw new AppError("CALLER_BUSY", "You are already on a call", 409);
    }
    // What the other person is on, in numbers: their call may be with somebody
    // this caller does not see (the company wall), and who it is with is said to
    // nobody. On one call, and nobody waiting yet: this caller waits (owner,
    // 29/12/2026). Anything more, a call that is still ringing, or a group,
    // which nobody can put on hold: busy.
    const theirs = await viewers.asSystem(client, (c) => repo.openCallCounts(c, partner.user_id));
    const waits = theirs.in_call === 1 && theirs.ringing === 0 && theirs.waiting === 0 && !theirs.in_group;
    if (!waits && theirs.in_call + theirs.ringing + theirs.waiting + (theirs.in_group || 0) > 0) return { call: null };
    // The relay token is written with the row, so the dial response can mint
    // a credential even if the callee declines before it is sent (audit C2).
    const { call: row, busyWith } = await repo.insertCall(client, {
      groupId,
      callerId: actor.user_id,
      calleeId: partner.user_id,
      turnToken: newCallToken(),
      waiting: waits,
      recordingOn: recording,
      callerApp: app,
    });
    // Lost the race all the same. Say which of the two is on a call.
    const caller = !row && busyWith && (busyWith.caller_id === actor.user_id || busyWith.callee_id === actor.user_id);
    if (caller) throw new AppError("CALLER_BUSY", "You are already on a call", 409);
    return { call: row, waiting: waits };
  });
  if (!call) {
    throw await calleeIsBusy(client, { groupId, callerId: actor.user_id, calleeId: partner.user_id, tenantMeta, env });
  }

  await emitEvent(client, {
    eventTypeKey: events.CALL_STARTED,
    moduleKey: events.MODULE,
    entityRef: cref(call.call_id),
    actorUserId: await resolveActorId(client, actor.user_id),
  });
  await audit(client, {
    actorUserId: await resolveActorId(client, actor.user_id),
    action: events.CALL_STARTED,
    moduleKey: events.MODULE,
    entityRef: cref(call.call_id),
    after: call,
  });

  // The ring shows a NAME, not an id — and the callee's app may be a cold
  // start that has not loaded the directory, so the name rides the payload
  // instead of being looked up client-side (where a failed lookup would read
  // as "someone" ringing).
  const callerName = await fullName(client, actor.user_id);
  const settings = await callSettings(client);
  const ringPayload = {
    call_id: call.call_id,
    group_id: call.group_id,
    from: { user_id: actor.user_id, name: callerName },
    ring_timeout_s: RING_TIMEOUT_S,
    // The person called reads whether the call is recorded BEFORE answering, so
    // it arrives with the ring. A change of mind follows as `call:recording`.
    recording_enabled: recording,
    // PR-3: the ring is also where the tenant's noise-filter default arrives,
    // for the same reason — an engine that starts unfiltered and is told about
    // the filter 300 ms later has already sent 300 ms of forklift down the
    // wire, and the yard is exactly where that matters.
    noise_suppression: settings.noise_suppression,
    // The person called is on another call: no ring, a quiet line on their call
    // screen, and words for the caller.
    waiting,
  };
  rtToUser(partner.user_id, waiting ? "call:waiting" : "call:ringing", ringPayload, { env });
  // The caller's other devices: "calling X from another device".
  rtToUser(actor.user_id, "call:ringing_sent", {
    ...ringPayload,
    to: { user_id: partner.user_id, name: await fullName(client, partner.user_id) },
  }, { env });

  // The ring push goes to every device of the callee NOW, not after an ack
  // window (audit A12), through a job so a restart mid-ring loses nothing; the
  // job queues its own re-alerts.
  if (!waiting) void enqueueRingPush({ callId: call.call_id, tenantMeta, env, alert: 0 });
  // The ring's own deadline (D1); the tenant joins the safety sweep's set.
  await countCall(call, "calls_started", { slug: tenantMeta && tenantMeta.slug, env });
  await clock.markTenantActive(tenantMeta, env);
  await clock.scheduleRingDeadline({
    callId: call.call_id, tenantMeta, env, ringTimeoutS: RING_TIMEOUT_S, startedAt: call.started_at,
  });

  logger.info({ callId: call.call_id, caller: actor.user_id, callee: partner.user_id, waiting }, "call: RINGING");
  // The dialer's ICE config rides the create response, so its engine can
  // gather candidates while the callee's phone rings.
  return {
    ...publicCall(call),
    ice: await iceFor(client, call, actor.user_id, settings),
    call_key: keyFor(call, actor.user_id, tenantMeta),
    recording_enabled: recording,
    // Whether there is a choice to make at all: the caller's tick shows only then.
    recording_available: available,
    noise_suppression: settings.noise_suppression,
  };
}

/**
 * What a page opened before 16520 is told when it answers a recorded call and
 * asks for it not to be. Such a page prints the server's sentence as it
 * comes and cannot hold the French of one written after it, so it is sent in
 * the reader's language.
 */
const CALL_IS_RECORDED = Object.freeze({
  en: "Calls here are recorded. Reload into the new version, then press Answer.",
  fr: "Les appels sont enregistrés ici. Rechargez la nouvelle version, puis appuyez sur Répondre.",
});
async function callIsRecorded(client, userId) {
  const { appLanguage } = require("../../shared/notifications/mail/language");
  const lang = await appLanguage(client, userId);
  return new AppError("CALL_IS_RECORDED", CALL_IS_RECORDED[lang] || CALL_IS_RECORDED.en, 409);
}

/**
 * The callee answers. Must happen while the call is still RINGING — the
 * five-second grace in the guide is the UI's, not the row's: a ring that
 * timed out is NO_ANSWER and cannot be answered after.
 *
 * `holdFirst` is Hold and Answer (owner, 29/12/2026): the call this person is
 * on goes on hold and this one is answered, both or neither.
 *
 * Whether the call is recorded is the caller's choice alone (owner,
 * 29/12/2026). `record: false` can only come from a page opened before that:
 * its reader believes nothing will be recorded, so a call that IS recorded is
 * refused rather than answered and recorded behind their back.
 */
async function acceptCall(client, {
  id, actor, tenantMeta = null, env = "live", record = true, app = 0, holdFirst = false,
}) {
  const call = await repo.findCall(client, id);
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  if (call.caller_id === actor.user_id) {
    throw new AppError("BAD_ROLE", "The caller cannot answer their own call", 422);
  }
  const refusesRecording = record === false;
  if (refusesRecording && call.status === "RINGING" && await recordingForCall(client, call)) {
    throw await callIsRecorded(client, actor.user_id);
  }
  const answer = (more = {}) => repo.transition(client, {
    callId: id,
    fromStatus: "RINGING",
    status: "IN_CALL",
    fields: { connected_at: new Date().toISOString(), callee_app: app, ...more },
    ...(refusesRecording ? { recordingAsRead: call.recording_on ?? null } : {}),
  });
  let held = null;
  const orBusy = call.waiting ? holds.orCannotHold : (fn) => fn();
  const updated = await orBusy(() => atomically(client, async () => {
    await repo.lockPeople(client, [call.caller_id, call.callee_id]);
    // On a group meanwhile, on this device or another: one call at a time.
    if ((await groupRepo.groupsOf(client, { userId: actor.user_id, states: ["JOINED"] })).length) {
      throw new AppError("ON_ANOTHER_CALL", "You are on another call", 409);
    }
    if (!call.waiting) return answer();
    const current = await repo.callTheyAreOn(client, { userId: actor.user_id, exceptId: id });
    if (current && !holdFirst) throw new AppError("ON_ANOTHER_CALL", "You are on another call", 409);
    if (current) {
      // It is becoming a group: somebody is being called into it.
      if (await groupRepo.grownFrom(client, current.call_id)) throw holds.cannotHold();
      held = await holds.putAway(client, current, actor.user_id);
    }
    const row = await answer({ waiting: false });
    if (!row) throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
    return row;
  }));
  if (!updated && refusesRecording) {
    // The caller ticked it again between the read and the answer: look afresh.
    const now = await repo.findCall(client, id);
    if (now && now.status === "RINGING") return acceptCall(client, { id, actor, tenantMeta, env, record, app, holdFirst });
  }
  if (!updated) {
    throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
  }
  if (held) await holds.holdStarted(held, { tenantMeta, env });
  await groupTurn().busyElsewhere(client, { userId: actor.user_id, exceptId: id, tenantMeta, env });
  const recording = await recordingForCall(client, updated);
  const other = call.caller_id;
  const payload = { call_id: id, by: { user_id: actor.user_id }, recording_enabled: recording };
  rtToUser(other, "call:accepted", payload, { env });
  // The callee's own room too: their other devices stop ringing (audit E8).
  rtToUser(actor.user_id, "call:accepted", payload, { env });
  void enqueueRingCancel({ callId: id, outcome: "answered", tenantMeta, env });
  // The 30-minute cap (D1), and the first look at whether anybody is on it.
  await countCall(updated, "calls_answered", { slug: tenantMeta && tenantMeta.slug, env });
  await clock.markTenantActive(tenantMeta, env);
  await clock.scheduleCap({ callId: id, tenantMeta, env, maxCallS: MAX_CALL_S, connectedAt: updated.connected_at });
  await clock.scheduleLiveness({
    callId: id, tenantMeta, env,
    atMs: new Date(updated.connected_at).getTime() + LIVENESS_SILENT_S * 1000 + clock.GRACE_MS,
  });
  logger.info({ callId: id }, "call: IN_CALL");
  // The callee's engine starts now, so its ICE config rides this response.
  const settings = await callSettings(client);
  return {
    ...publicCall(updated),
    ice: await iceFor(client, updated, actor.user_id, settings),
    call_key: keyFor(updated, actor.user_id, tenantMeta),
    recording_enabled: recording,
    noise_suppression: settings.noise_suppression,
    ...(held ? { on_hold: holds.holdState(held) } : {}),
  };
}

/**
 * POST /calls/:id/record: the caller decides whether this call is recorded
 * (G0; owner, 29/12/2026).
 *
 * While it rings, both ways: nothing is recorded before the answer. During the
 * call only on, and it stays on: once people have been told they are recorded,
 * a switch back would leave them guessing what was kept. Turned on during the
 * call, `recording_on_at` is where the transcript starts.
 *
 * Both people's screens are told (`call:recording`), and while it rings so is a
 * notification already on a locked phone, which can be answered from there.
 */
async function setRecording(client, { id, actor, on, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, id);
  if (isGroup(call)) return groups().setRecording(client, { id, actor, on, tenantMeta, env });
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  if (call.caller_id !== actor.user_id) {
    throw new AppError("NOT_CALLER", "Only the caller decides whether this call is recorded.", 403);
  }
  if (call.status !== "RINGING" && call.status !== "IN_CALL") {
    throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
  }
  const during = call.status === "IN_CALL";
  const already = await recordingForCall(client, call);
  if (already === on) return recordingAnswer(call, on);
  if (!on && during) throw recordingStaysOn();
  if (on && !(await recordingEnabled(client))) throw recordingOff();
  if (on && during && Number(call.callee_app || 0) < APP_LEVELS.recordingChoice) {
    // Their page would show nothing and record nothing.
    const name = (await fullName(client, call.callee_id)) || "The other person";
    throw new AppError("OTHER_APP_OLD", `${name} has an old version open, so this call cannot be recorded. After the call, ask them to press Reload.`, 409);
  }

  const at = during ? new Date().toISOString() : null;
  const updated = await repo.setRecordingOn(client, {
    callId: id, fromStatus: call.status, on, at, by: during ? actor.user_id : null,
  });
  // Answered, or ended, between the read and the write: the rules are now the
  // other ones, so the request is looked at again.
  if (!updated) return setRecording(client, { id, actor, on, tenantMeta, env });

  if (during) {
    const actorId = await resolveActorId(client, actor.user_id);
    await emitEvent(client, {
      eventTypeKey: events.CALL_RECORDING_ON, moduleKey: events.MODULE, entityRef: cref(id), actorUserId: actorId,
    });
    await audit(client, {
      actorUserId: actorId, action: events.CALL_RECORDING_ON, moduleKey: events.MODULE, entityRef: cref(id), before: call, after: updated,
    });
  }
  const payload = { call_id: id, on, at: updated.recording_on_at || null, by: { user_id: actor.user_id } };
  rtToUser(call.caller_id, "call:recording", payload, { env });
  rtToUser(call.callee_id, "call:recording", payload, { env });
  if (!during) void enqueueRingRecording({ callId: id, tenantMeta, env });
  // Somebody is being added to it: the group it becomes is recorded the same.
  else await groups().followDirect(client, { direct: call, actor, on, tenantMeta, env });
  logger.info({ callId: id, on, during }, "call: the caller set the recording");
  return recordingAnswer(updated, on);
}

/** What a page reads of a call's recording: is it on, and since when if it was
 *  turned on during the call. */
const recordingAnswer = (call, on) => ({
  call_id: call.call_id, recording_enabled: on, recording_on_at: on ? call.recording_on_at || null : null,
});

const recordingStaysOn = () => new AppError("RECORDING_STAYS_ON", "Recording cannot be stopped during a call.", 409);

/** The refusal while the company's own switch is off, the same wherever it is
 *  met (the caller's button, a part that arrives). */
function recordingOff() {
  return new AppError("RECORDING_OFF", "Call recording is switched off for this company", 409, {
    user_message: "Call recording is switched off for your company.",
  });
}

/** The same for a page that takes a call up or finds one, and whether the
 *  choice is this side's to make. */
const recordingRead = async (client, call, side) => ({
  ...recordingAnswer(call, await recordingForCall(client, call)),
  recording_available: side === "caller" && (await recordingEnabled(client)),
});

/** How new the page on this side is, kept on the row while it changes. */
async function noteApp(client, call, side, app) {
  if (Number.isInteger(app) && Number(call[`${side}_app`] || 0) !== app) {
    await repo.setCallApp(client, { callId: call.call_id, side, app });
  }
}

/**
 * This device takes part in the call from now on (owner, 29/12/2026): the page
 * was refreshed or crashed, or the person pressed Continue Here on another
 * device. It is given what dial and answer gave the first one, and every other
 * page of theirs is told to let go (`device` is the page that has it now).
 *
 * `next_part` is where its recording goes on. A page that knows its own last
 * number uses that; another device cannot, and the first one may still be
 * sending its last pieces, so two numbers are left for them. `last_part` is the
 * highest one here, for a device that ends the call and recorded nothing.
 */
const PARTS_LEFT_FOR_THE_OTHER_DEVICE = 2;
async function rejoin(client, { id, actor, device, app = 0, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, id);
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  if (call.status !== "IN_CALL") throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
  const side = holds.sideOf(call, actor.user_id);
  const settings = await callSettings(client);
  const { maxPart } = await repo.sideUploadedBytes(client, { callId: id, side });
  // The page that has the call now may be older or newer than the one before it.
  await noteApp(client, call, side, app);
  // A page that was closed on a phone had said that it left the screen.
  await holds.backInView(call, actor.user_id, { tenantMeta, env });
  rtToUser(actor.user_id, "call:moved", { call_id: id, device }, { env });
  logger.info({ callId: id, side }, "call: taken up again");
  return {
    ...publicCall(call),
    ...holds.holdState(call),
    side,
    caller_name: await fullName(client, call.caller_id),
    callee_name: await fullName(client, call.callee_id),
    elapsed_ms: Math.max(0, Date.now() - new Date(call.connected_at).getTime()),
    last_part: maxPart,
    next_part: maxPart + 1 + PARTS_LEFT_FOR_THE_OTHER_DEVICE,
    ice: await iceFor(client, call, actor.user_id, settings),
    call_key: keyFor(call, actor.user_id, tenantMeta),
    ...(await recordingRead(client, call, side)),
    ...(await screens().cameBack(client, call, actor.user_id, { tenantMeta })),
    noise_suppression: settings.noise_suppression,
  };
}

/** How a call that waited and was never taken ends (owner, 29/12/2026): the
 *  same missed call as one that could not wait at all. */
const GAVE_UP_WAITING = Object.freeze({ fromStatus: "RINGING", status: "BUSY", reason: "busy" });

/** The callee refuses. A hang-up from the CALLEE while still RINGING is the
 *  same act, and `hangup` routes it here. */
async function declineCall(client, { id, actor, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, id);
  if (isGroup(call)) return groups().decline(client, { id, actor, tenantMeta, env });
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  // Somebody who waited and gave up: the missed call of a busy person.
  if (call.status === "RINGING" && call.waiting && call.caller_id === actor.user_id) {
    return endCall(client, { id, ...GAVE_UP_WAITING, tenantMeta, env, actorUserId: actor.user_id });
  }
  const terminal = call.status === "RINGING" && call.caller_id === actor.user_id
    ? "CANCELLED"
    : "DECLINED";
  const reason = terminal === "CANCELLED" ? "cancelled" : "declined";
  return endCall(client, {
    id,
    fromStatus: "RINGING",
    status: terminal,
    reason,
    notifyEvent: terminal === "CANCELLED" ? "call:cancelled" : "call:declined",
    tenantMeta,
    env,
    actorUserId: actor.user_id,
  });
}

/**
 * Hang-up, from either end, at any point.
 *
 * RINGING + caller  → CANCELLED (they gave up ringing)
 * RINGING + callee → DECLINED  (a hang-up that means "no")
 * IN_CALL + anyone → ENDED (hangup)
 * A lost connection is the engine's report below, not this.
 */
async function hangup(client, { id, actor, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, id);
  if (isGroup(call)) return groups().leave(client, { id, actor, tenantMeta, env });
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  if (call.status === "RINGING") {
    return declineCall(client, { id, actor, tenantMeta, env });
  }
  if (call.status === "IN_CALL") {
    // The reason is the server's (audit B9): a person hanging up is a
    // hangup, whatever the client claims.
    return endCall(client, {
      id, fromStatus: "IN_CALL", status: "ENDED", reason: "hangup", tenantMeta, env, actorUserId: actor.user_id,
    });
  }
  throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
}

/** Stages at which the reporting device never had any sound: its engine did
 *  not start, or an answered call was still silent when its time to connect
 *  ran out. `media` is sound that came and was lost. */
const NEVER_HAD_SOUND = new Set(["start", "connect"]);

/**
 * A device says the call's sound is gone for good. Only legal while the call
 * is still RINGING or IN_CALL: a call that already ended is history, and "it
 * failed" is not a second ending.
 *
 * A call that took place is never FAILED (owner, 29/12/2026): it ENDED, its
 * connection lost, with its length. FAILED is a call that never connected:
 * one that never got past the ring, or one answered whose sound never came,
 * which has no length because nobody heard anything. A device from before
 * 29/12/2026 sends `media` either way and is taken at its word.
 */
async function reportFailure(client, { id, actor, stage = null, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, id);
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  const fromStatus = call.status;
  if (fromStatus !== "RINGING" && fromStatus !== "IN_CALL") {
    throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
  }
  const tookPlace = !!call.connected_at
    && (!NEVER_HAD_SOUND.has(stage) || await soundWasUp(call, { slug: (tenantMeta && tenantMeta.slug) || requestContext.getTenant(), env }));
  return endCall(client, {
    id,
    fromStatus,
    ...(tookPlace ? { status: "ENDED", reason: "disconnected" } : { status: "FAILED", reason: "ice_failed" }),
    tenantMeta,
    env,
    actorUserId: actor.user_id,
  });
}

/** Has either side said its sound is up (the media beat)? */
async function soundWasUp(call, { slug, env }) {
  if (!slug) return false;
  try {
    const left = await presence.mediaLeftMs(require("../../config/redis").getClient(), {
      slug, env, userIds: [call.caller_id, call.callee_id], callId: call.call_id,
    });
    return left > 0;
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call: Redis unreadable, so the device's word is taken for whether it had sound");
    return false;
  }
}

/**
 * Terminal transition + the notification both ends need.
 *
 * The guarded UPDATE is the whole concurrency story: two racers (a hang-up
 * and the 30-minute sweep, a decline and a timeout) both call this, exactly
 * one matches `fromStatus`, and the loser gets CALL_MOVED_ON — which the
 * controller answers 409, the client reads as "it ended first, sync state",
 * and re-fetches. No locks, no second chance for a stale transition.
 *
 * A group that was growing from this call (Add Someone) hears of it in the same
 * transaction: whoever hangs up in the middle of the move has left that one too.
 */
async function endCall(client, { notifyEvent, tenantSlug = null, tenantMeta = null, env = "live", ...end }) {
  const closed = await atomically(client, async () => {
    const out = await closeRow(client, end);
    await groupTurn().directEnded(client, out.updated, { reason: end.reason, actorUserId: end.actorUserId, tenantMeta, env });
    return out;
  });
  await announceEnd(client, closed, { fromStatus: end.fromStatus, notifyEvent, tenantSlug, tenantMeta, env });
  return publicCall(closed.updated);
}

/** The end on the row, with its event and its audit line. `{ before, updated }`. */
async function closeRow(client, { id, fromStatus, status, reason, actorUserId = null, heldForS = null }) {
  const before = await repo.findCall(client, id);
  if (!before) throw new AppError("NOT_FOUND", "Call not found", 404);

  const fields = { end_reason: reason, ...(before.presenter_id ? { presenter_id: null } : {}) };
  if (status === "ENDED" || status === "FAILED") {
    fields.ended_at = new Date().toISOString();
    // A FAILED call was never heard, so it has no length.
    fields.duration_seconds = status === "FAILED" ? 0 : durationSeconds(before);
  }
  if (status === "BUSY") fields.ended_at = new Date().toISOString();
  const updated = await repo.transition(client, { callId: id, fromStatus, status, fields, heldForS });
  if (!updated) {
    throw new AppError("CALL_MOVED_ON", "This call has already ended", 409);
  }

  // The person who acted (audit B8); null only for the sweep.
  const actorId = actorUserId ? await resolveActorId(client, actorUserId) : null;
  await emitEvent(client, {
    eventTypeKey: status === "ENDED" ? events.CALL_ENDED : events.CALL_CLOSED,
    moduleKey: events.MODULE,
    entityRef: cref(id),
    actorUserId: actorId,
  });
  await audit(client, {
    actorUserId: actorId,
    action: status === "ENDED" ? events.CALL_ENDED : events.CALL_CLOSED,
    moduleKey: events.MODULE,
    entityRef: cref(id),
    before,
    after: updated,
  });
  return { before, updated };
}

/** What everybody is told of an end that is saved, and what it sets going. */
async function announceEnd(client, { before, updated }, {
  fromStatus, notifyEvent = null, tenantSlug = null, tenantMeta = null, env = "live",
}) {
  const { call_id: id, status, end_reason: reason } = updated;
  const payload = {
    call_id: id,
    reason,
    status,
    duration_seconds: updated.duration_seconds ?? null,
    ended_at: updated.ended_at ?? null,
  };
  rtToUser(before.caller_id, notifyEvent || "call:ended", payload, { slug: tenantSlug, env });
  if (status === "BUSY") {
    rtToUser(before.callee_id, "call:busy", await calledPayload(client, updated), { slug: tenantSlug, env });
  } else {
    rtToUser(before.callee_id, notifyEvent || "call:ended", payload, { slug: tenantSlug, env });
  }
  logger.info({ callId: id, status, reason, env }, "call: terminal");
  const counted = { slug: tenantSlug || (tenantMeta && tenantMeta.slug), env };
  if (TERMINAL_COUNTERS[status]) await countCall(updated, TERMINAL_COUNTERS[status], counted);
  if ((status === "ENDED" || status === "FAILED") && updated.connected_at) {
    await countCall(updated, "answered_ended", counted);
    await countCall(updated, "duration_sum", { ...counted, by: Number(updated.duration_seconds) || 0 });
  }
  if (fromStatus === "IN_CALL") {
    screens().over(before);
    await forgetMedia(before, { slug: tenantSlug || (tenantMeta && tenantMeta.slug), env });
  }
  // A ring that ends unanswered: replace it on the callee's devices (A7).
  if (fromStatus === "RINGING" && status !== "BUSY") {
    void enqueueRingCancel({ callId: id, outcome: CANCEL_OUTCOMES[status] || "ended", tenantMeta, env });
  }

  // The record half (audit PR-2): each part is transcribed as it uploads and
  // each side declares when it is done, which starts finalise. This delayed
  // job is the deadline for a side that never declares. Fire-and-forget: the
  // transition has committed, and a queue outage must not fail the hang-up.
  if (updated && (status === "ENDED" || (status === "FAILED" && updated.connected_at))) {
    await require("./smartcomm.call.pipeline.service").scheduleDeadline({ callId: id, tenantMeta, env });
  }
  if (fromStatus === "IN_CALL") {
    await ringWhoWaited(client, [before.caller_id, before.callee_id], { tenantSlug, tenantMeta, env });
  }
}

/**
 * Whoever waited for one of these two, now that they are on no call: the wait
 * is over and it rings, for what is left of the time. The row may be hidden
 * from the person who ended this call, so the look is the system's.
 */
async function ringWhoWaited(client, userIds, { tenantSlug = null, tenantMeta = null, env = "live" }) {
  let rows = [];
  try {
    rows = await viewers.asSystem(client, (c) => repo.releaseWaiting(c, userIds));
  } catch (err) {
    // The call that ended has ended; the one that waits is still a missed call.
    logger.warn({ err }, "call: whoever waited could not be put through");
    return;
  }
  for (const call of rows) {
    const left = ringSecondsLeft(call);
    if (left <= 0) continue; // The ring's own deadline closes it.
    const settings = await callSettings(client);
    rtToUser(call.callee_id, "call:ringing", {
      call_id: call.call_id,
      group_id: call.group_id,
      from: { user_id: call.caller_id, name: await viewers.asSystem(client, (c) => fullName(c, call.caller_id)) },
      ring_timeout_s: left,
      // As the caller chose while they waited, not as the company has it.
      recording_enabled: await recordingForCall(client, call),
      noise_suppression: settings.noise_suppression,
      waiting: false,
    }, { slug: tenantSlug, env });
    rtToUser(call.caller_id, "call:rings", { call_id: call.call_id }, { slug: tenantSlug, env });
    void enqueueRingPush({ callId: call.call_id, tenantMeta, env, alert: 0 });
    logger.info({ callId: call.call_id }, "call: no longer waiting, RINGING");
  }
}

/**
 * Talk time: from `connected_at` (a call that rang 40 s and talked 30 min
 * lasted 30 min), clamped to the cap, so the sweep's max_duration end records
 * exactly 1800.
 */
function durationSeconds(call) {
  if (!call.connected_at) return 0;
  const measured = Math.round((Date.now() - new Date(call.connected_at).getTime()) / 1000);
  return Math.max(0, Math.min(MAX_CALL_S, measured));
}

/**
 * The safety sweep (jobs/handlers/comms-call-sweep.js), every 5 minutes, for
 * a tenant in the active set only. Each call's own clock jobs are the primary
 * deadlines (D1); this catches a job that was never queued or was lost.
 *
 * Ends ring calls older than RING_TIMEOUT_S (NO_ANSWER), in-call calls older
 * than MAX_CALL_S (ENDED max_duration), calls five minutes on hold (ENDED
 * hold_timeout) and in-call calls nobody is on any more (ENDED disconnected;
 * livenessVerdict). Every end is a guarded transition, so racing a real hang-up
 * or another replica is harmless. Returns how many it moved and how many
 * calls are still live, so the scheduler can drop an idle tenant.
 */
async function sweep(client, { tenantSlug = null, tenantMeta = null, env = "live" } = {}) {
  const due = await client.query(
    `SELECT * FROM comms_call
     WHERE (status = 'RINGING' AND started_at <= now() - make_interval(secs => $1::int))
        OR (status = 'IN_CALL' AND connected_at <= now() - make_interval(secs => $2::int))`,
    [RING_TIMEOUT_S, MAX_CALL_S],
  );
  let moved = 0;
  // A group has its own deadlines, and its own clock says them.
  for (const call of due.rows.filter((c) => !isGroup(c))) {
    const result = await sweepOne(client, call, tenantSlug, { tenantMeta, env });
    if (result) moved += 1;
  }
  const { rows: live } = await client.query("SELECT * FROM comms_call WHERE status IN ('RINGING','IN_CALL')");
  let disconnected = 0;
  await require("./smartcomm.group-call.clock").sweep(client, { calls: live, tenantMeta, env });
  for (const call of live) {
    if (call.status !== "IN_CALL" || isGroup(call)) continue;
    const out = holds.heldSince(call)
      ? await expireHold(client, { callId: call.call_id, tenantSlug, tenantMeta, env })
      : await judgeLiveness(client, call, { tenantSlug, tenantMeta, env });
    if (out.moved) disconnected += 1;
  }
  return { moved: moved + disconnected, live: live.length - disconnected };
}

async function sweepOne(client, call, tenantSlug, { tenantMeta = null, env = "live" } = {}) {
  let target = { status: "ENDED", reason: "max_duration", notifyEvent: "call:ended" };
  if (call.status === "RINGING") {
    target = call.waiting ? GAVE_UP_WAITING : { status: "NO_ANSWER", reason: "no_answer", notifyEvent: "call:no_answer" };
  }
  try {
    await endCall(client, {
      id: call.call_id,
      fromStatus: call.status,
      tenantSlug,
      tenantMeta,
      env,
      ...target,
    });
    return true;
  } catch (err) {
    // The hang-up (or the other replica's sweep) landed first: the row is
    // terminal either way, and the 409 is the guarded transition telling us
    // the other writer won. Anything else is a real error — let it retry.
    if (err && err.status === 409) return false;
    throw err;
  }
}

/** The ring's deadline job: NO_ANSWER if the row still rings and is due. */
async function expireRing(client, { callId, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, callId);
  if (!call || isGroup(call) || call.status !== "RINGING") return { moved: false, reason: "not ringing" };
  const dueAt = new Date(call.started_at).getTime() + RING_TIMEOUT_S * 1000;
  if (dueAt > Date.now()) {
    await clock.scheduleRingDeadline({ callId, tenantMeta, env, ringTimeoutS: RING_TIMEOUT_S, startedAt: call.started_at });
    return { moved: false, reason: "not due" };
  }
  return { moved: await sweepOne(client, call, tenantMeta && tenantMeta.slug, { tenantMeta, env }) };
}

/** The 30-minute cap job: ENDED(max_duration) if still in the call. */
async function capCall(client, { callId, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, callId);
  if (!call || isGroup(call) || call.status !== "IN_CALL") return { moved: false, reason: "not in a call" };
  const dueAt = new Date(call.connected_at).getTime() + MAX_CALL_S * 1000;
  if (dueAt > Date.now()) {
    await clock.scheduleCap({ callId, tenantMeta, env, maxCallS: MAX_CALL_S, connectedAt: call.connected_at });
    return { moved: false, reason: "not due" };
  }
  return { moved: await sweepOne(client, call, tenantMeta && tenantMeta.slug, { tenantMeta, env }) };
}

/** The end of a hold (smartcomm.call.hold.js): ENDED(hold_timeout), unless
 *  whoever was away has just come back. */
function expireHold(client, { callId, tenantSlug = null, tenantMeta = null, env = "live" }) {
  return holds.expireHold(client, { callId, tenantMeta, env }, async (call) => {
    try {
      await endCall(client, {
        id: call.call_id, fromStatus: "IN_CALL", status: "ENDED", reason: "hold_timeout", notifyEvent: "call:ended",
        heldForS: holds.HOLD_MAX_S, tenantSlug: tenantSlug || (tenantMeta && tenantMeta.slug), tenantMeta, env,
      });
      return true;
    } catch (err) {
      if (err && err.status === 409) return false;
      throw err;
    }
  });
}

/**
 * Is nobody on this call any more (field notes FN-1, FN-2 and FN-5)?
 *
 * Judged by the SOUND, whoever is online. Each browser beats over HTTP while
 * its sound is up; an open socket only says that somebody has Praxis open, and
 * a dead one says nothing about audio that never touches this process.
 *
 * `{ gone, dueAt }`. Gone means: no beat from either side for
 * LIVENESS_SILENT_S, counted from the answer when there was never one, and
 * still none at a second check LIVENESS_CONFIRM_S later. `dueAt` is when to
 * look again. Silence counts only from when an API process was there to hear a
 * beat, and a first look that is too old is a first look again: a server that
 * was itself away must never end a healthy call.
 *
 * Any Redis failure answers "not gone", and the 30-minute cap remains.
 */
async function livenessVerdict(call, { tenantSlug, env }, now = Date.now()) {
  if (!tenantSlug) return { gone: false, reason: "no tenant" };
  // Nobody is heard during a hold, on purpose. Its own five minutes end it.
  const since = holds.heldSince(call);
  if (since) return { gone: false, dueAt: Math.max(now, since + holds.HOLD_MAX_S * 1000), reason: "on hold" };
  const redis = require("../../config/redis").getClient();
  const who = { slug: tenantSlug, env, userIds: [call.caller_id, call.callee_id], callId: call.call_id };
  const silentMs = LIVENESS_SILENT_S * 1000;
  try {
    const left = await presence.mediaLeftMs(redis, who);
    if (left > 0) {
      await presence.clearSilent(redis, who);
      return { gone: false, dueAt: now + left, reason: "media alive" };
    }
    const serving = await presence.servingSince(redis);
    if (serving === null) return { gone: false, dueAt: now + silentMs, reason: "no server to hear a beat" };
    const countedFrom = Math.max(new Date(call.connected_at).getTime(), serving);
    if (now < countedFrom + silentMs) return { gone: false, dueAt: countedFrom + silentMs, reason: "not silent long enough" };
    const foundAt = await presence.silentSince(redis, { ...who, now });
    const confirmAt = foundAt + LIVENESS_CONFIRM_S * 1000;
    if (now < confirmAt) return { gone: false, dueAt: confirmAt, reason: "silent, to be confirmed" };
    return { gone: true };
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "call liveness: Redis unreadable — not ending the call");
    return { gone: false, dueAt: now + silentMs, reason: "unknown" };
  }
}

/**
 * POST /calls/:id/alive — one browser's "my audio is up" beat (FN-2).
 *
 * Deliberately not a socket event: the socket is the thing that may be down.
 * Deliberately not trusted to KEEP a call alive on its own either — it only
 * answers the liveness sweep, and the 30-minute cap still ends the call
 * whatever any client claims. A beat for a call that is not in progress, or
 * from somebody who is not in it, is the same 404 as everything else here.
 *
 * The answer also says whether the call is recorded (G0): a page that was
 * locked, or whose live connection was away, when the caller turned it on never
 * heard `call:recording`, and must neither stay silent about it nor leave its
 * side out. `app` is how new the page is; one that does not say changes nothing.
 * `stay` is a group call's: which coming in of this person the page is.
 */
async function recordMediaBeat(client, { id, actor, tenantMeta = null, env = "live", app = null, stay = null }) {
  const call = await repo.findCall(client, id);
  if (isGroup(call)) return groups().alive(client, { id, actor, stay, tenantMeta, env });
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  if (call.status !== "IN_CALL") return { recorded: false, status: call.status };
  await noteApp(client, call, holds.sideOf(call, actor.user_id), app);
  // The state rides back with every beat: a device whose live connection missed
  // a hold, or its end, or that the call is recorded now, learns it here.
  const now = {
    status: call.status, ...holds.holdState(call), ...recordingAnswer(call, await recordingForCall(client, call)),
    ...screens().stateOf(call),
  };
  const slug = (tenantMeta && tenantMeta.slug) || requestContext.getTenant();
  if (!slug) return { recorded: false, ...now };
  try {
    await presence.markMediaAlive(require("../../config/redis").getClient(), {
      slug, env, userId: actor.user_id, callId: call.call_id,
    });
  } catch (err) {
    // The beat is an optimisation on top of presence, not a promise to the
    // caller: a Redis blip costs this call a longer liveness window, nothing
    // that the client can or should do anything about.
    logger.debug({ err, callId: id }, "call: media beat not recorded");
    return { recorded: false, ...now };
  }
  return { recorded: true, ...now };
}

async function endDisconnected(client, call, { tenantSlug, tenantMeta, env }) {
  try {
    await endCall(client, {
      id: call.call_id,
      fromStatus: "IN_CALL",
      status: "ENDED",
      reason: "disconnected",
      notifyEvent: "call:ended",
      tenantSlug,
      tenantMeta,
      env,
    });
    return true;
  } catch (err) {
    if (err && err.status === 409) return false; // a hang-up won the race
    throw err;
  }
}

/** End the call if nobody is on it; otherwise queue the next look. */
async function judgeLiveness(client, call, { tenantSlug, tenantMeta, env }) {
  const verdict = await livenessVerdict(call, { tenantSlug, env });
  if (verdict.gone) return { moved: await endDisconnected(client, call, { tenantSlug, tenantMeta, env }) };
  if (verdict.dueAt) {
    await clock.scheduleLiveness({ callId: call.call_id, tenantMeta, env, atMs: verdict.dueAt + clock.GRACE_MS });
  }
  return { moved: false, reason: verdict.reason };
}

/**
 * The liveness job. Every answered call has one, first due LIVENESS_SILENT_S
 * after the answer; each look queues the next for the moment the newest beat
 * runs out, so a call whose sound stops is ended LIVENESS_SILENT_S +
 * LIVENESS_CONFIRM_S after its last beat, and both people are free to call.
 */
async function checkLiveness(client, { callId, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, callId);
  if (!call || call.status !== "IN_CALL") return { moved: false, reason: "not in a call" };
  return judgeLiveness(client, call, { tenantSlug: tenantMeta && tenantMeta.slug, tenantMeta, env });
}

/** What Redis holds about a call that has ended. Never throws. */
async function forgetMedia(call, { slug, env }) {
  if (!slug || !call) return;
  const redis = require("../../config/redis").getClient();
  const who = { slug, env, userIds: [call.caller_id, call.callee_id], callId: call.call_id };
  try {
    await presence.clearMediaAlive(redis, who);
    await presence.clearSilent(redis, who);
  } catch {
    /* @silent:storage — both keys expire on their own within 90 s. */
  }
}

/* ── The ring on every device (PR-4; O4, audit A7, A12, A14) ─────────────── */

/** Re-alert cadence while the row still rings, and how many re-alerts. */
const RING_REALERT_MS = 15_000;
const RING_MAX_REALERTS = 4;
/** A ring's vibration on the devices that vibrate. */
const RING_VIBRATE = Object.freeze([600, 250, 600, 250, 600]);

/** The channels an ack may name (the metric's closed vocabulary; 14020 has
 *  no CHECK on the column). */
const RING_CHANNELS = new Set(["socket", "notification", "push"]);

/** The day counter a terminal status adds to (audit D4). */
const TERMINAL_COUNTERS = Object.freeze({
  NO_ANSWER: "calls_no_answer", DECLINED: "calls_declined", BUSY: "calls_busy", FAILED: "calls_failed",
});

/** A terminal status reached from RINGING, as the cancel push says it. */
const CANCEL_OUTCOMES = Object.freeze({ DECLINED: "declined", CANCELLED: "missed", NO_ANSWER: "missed", FAILED: "ended" });

async function fullName(client, userId) {
  const { rows } = await client.query("SELECT full_name FROM app_user WHERE user_id = $1", [userId]);
  return rows[0]?.full_name || null;
}

/** Seconds left in the ring window, by this process's clock. */
function ringSecondsLeft(call, now = Date.now()) {
  return Math.ceil((new Date(call.started_at).getTime() + RING_TIMEOUT_S * 1000 - now) / 1000);
}

/**
 * Ring-queue priority (BullMQ: lower runs first). First alerts and cancels
 * go ahead of re-alerts; within a class, each tenant's jobs are ranked by how
 * many it has queued in the last 10 s, so a burst at one tenant cannot delay
 * another tenant's ring (every tenant's first ring has rank 1).
 */
const RING_RANK_SPAN = 100_000;
const RING_RANK_WINDOW_S = 10;
async function ringPriority({ slug, urgent }) {
  let rank = 1;
  try {
    const bucket = Math.floor(Date.now() / (RING_RANK_WINDOW_S * 1000));
    const key = `praxis:ringrank:${slug}:${bucket}`;
    const r = require("../../config/redis").getClient();
    rank = Number(await r.incr(key)) || 1;
    if (rank === 1) await r.expire(key, RING_RANK_WINDOW_S * 3);
  } catch {
    /* @silent:storage — unranked, the job still runs in its class. */
  }
  return 1 + (urgent ? 0 : RING_RANK_SPAN) + Math.min(rank - 1, RING_RANK_SPAN - 1);
}

async function enqueueRingJob(name, data, opts) {
  const { enqueue } = require("../../jobs/queue-producer");
  const urgent = name === "cancel" || !data.alert;
  const priority = await ringPriority({ slug: data.tenantMeta && data.tenantMeta.slug, urgent });
  return enqueue("comms-call-ring-escalate", name, data, {
    attempts: 1, removeOnComplete: true, removeOnFail: 50, priority, ...opts,
  });
}

/**
 * Queue one ring push: alert 0 at once, each re-alert RING_REALERT_MS after
 * the one before. The jobId is per call and alert, so a retried dial cannot
 * queue two. Never throws: the socket ring has gone out either way.
 */
async function enqueueRingPush({ callId, tenantMeta, env = "live", alert = 0 }) {
  if (!callId || !tenantMeta) return null;
  try {
    return await enqueueRingJob("ring", { callId, tenantMeta, env, alert }, {
      jobId: `callring-${callId}-${alert}`,
      delay: alert === 0 ? 0 : RING_REALERT_MS,
    });
  } catch (err) {
    logger.warn({ err, callId, alert }, "call: could not queue the ring push");
    return null;
  }
}

/**
 * Queue the ring notification again after the caller changed the recording
 * while it rings, so a locked phone never says the wrong thing (G0). One job
 * per change: the last one to run reads the row as it then is. Never throws.
 */
async function enqueueRingRecording({ callId, tenantMeta, env = "live" }) {
  if (!callId || !tenantMeta) return null;
  try {
    return await enqueueRingJob("recording", { callId, tenantMeta, env }, { jobId: `callringrec-${callId}-${Date.now()}` });
  } catch (err) {
    logger.warn({ err, callId }, "call: could not queue the ring's new recording text");
    return null;
  }
}

/** Queue the cancel push for a ring that ended. Never throws. */
async function enqueueRingCancel({ callId, outcome, tenantMeta, env = "live" }) {
  if (!callId || !tenantMeta) return null;
  try {
    return await enqueueRingJob("cancel", { callId, outcome, tenantMeta, env }, { jobId: `callcancel-${callId}` });
  } catch (err) {
    logger.warn({ err, callId }, "call: could not queue the ring cancel");
    return null;
  }
}

/**
 * A device says the ring landed, and on which channel: the ring-channel
 * metric (§7.4.4), first ack wins (guarded UPDATE). It stops nothing, on this
 * device or any other: every device keeps ringing until the call is answered,
 * declined or ends (audit A12).
 */
async function ackRing(client, { id, actor, channel = "socket" }) {
  const call = await repo.findCall(client, id);
  if (!isDirectOf(call, actor.user_id)) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  if (call.status !== "RINGING") return null;
  if (call.caller_id === actor.user_id) return null;
  const safeChannel = RING_CHANNELS.has(channel) ? channel : "socket";
  const updated = await repo.markRingAck(client, { callId: id, channel: safeChannel });
  if (updated) {
    logger.info({ callId: id, channel: safeChannel }, "call: ring acked");
    await countCall(updated, `ring_${safeChannel}`, { env: COMMS_ENV });
  }
  return updated;
}

/**
 * One ring push (the job's body): to EVERY device of the callee, while the
 * row still rings. Each alert is claimed on the row before it is sent, so a
 * queue retry cannot send it twice; the next re-alert is queued before the
 * send, while the window has room for it.
 */
async function ringPush(client, { callId, alert = 0, tenantSlug = null, tenantMeta = null, env = "live" }) {
  const call = await repo.findCall(client, callId);
  if (!call) return { pushed: false, reason: "call not found" };
  if (call.status !== "RINGING") return { pushed: false, reason: "no longer ringing" };
  const left = ringSecondsLeft(call);
  if (left <= 0) return { pushed: false, reason: "ring window over" };
  const claimed = await repo.claimRingAlert(client, { callId, alert });
  if (!claimed) return { pushed: false, reason: "already sent" };
  if (alert < RING_MAX_REALERTS && left * 1000 > RING_REALERT_MS) {
    void enqueueRingPush({ callId, tenantMeta, env, alert: alert + 1 });
  }
  // The row as it was claimed: the caller may have changed the recording since
  // the read above.
  const result = await sendRing(client, claimed, { left, alert });
  logger.info(
    { callId: call.call_id, alert, tenantSlug: tenantSlug || null, env, sent: result && result.sent, reason: result && result.reason },
    "call: ring pushed",
  );
  return { pushed: true, alert, delivery: result };
}

/**
 * The caller changed the recording while it rings (the job's body): the
 * notification on the callee's devices is replaced under its own tag, without
 * ringing again. Nothing to replace when no ring push went out yet: the first
 * one reads the row and is right already.
 */
async function ringRecording(client, { callId, tenantSlug = null }) {
  const call = await repo.findCall(client, callId);
  if (!call) return { pushed: false, reason: "call not found" };
  if (call.status !== "RINGING") return { pushed: false, reason: "no longer ringing" };
  if (!call.ring_push_sent_at) return { pushed: false, reason: "no ring was pushed" };
  const left = ringSecondsLeft(call);
  if (left <= 0) return { pushed: false, reason: "ring window over" };
  const result = await sendRing(client, call, { left, alert: Math.max(0, Number(call.ring_alerts || 1) - 1), again: false });
  logger.info({ callId, tenantSlug: tenantSlug || null, sent: result && result.sent }, "call: ring's recording text replaced");
  return { pushed: true, delivery: result };
}

/**
 * One ring notification to every device of the callee. It says whether the call
 * is recorded, because it can be answered from the lock screen (G0). `again`:
 * alert the person anew; false replaces the text in silence.
 */
async function sendRing(client, call, { left, alert, again = true }) {
  const callerName = await fullName(client, call.caller_id);
  const recording = await recordingForCall(client, call);
  const expiresAt = new Date(new Date(call.started_at).getTime() + RING_TIMEOUT_S * 1000).toISOString();
  const push = require("../../shared/push/push.service");
  // English here like every server string; the service worker renders the
  // body and actions in the device's language. The title is the caller.
  return push.sendToUser(client, {
    user_id: call.callee_id,
    title: callerName || "Praxis LS",
    body: `Incoming call. ${recording ? "This call is recorded." : "This call is not recorded."}`,
    url: `/comms?ring=${call.call_id}`,
    tag: `call:${call.call_id}`,
    renotify: again,
    requireInteraction: true,
    vibrate: [...RING_VIBRATE],
    urgency: "high",
    // Never delivered after the ring is over.
    ttl: left,
    timestamp: new Date(call.started_at).getTime(),
    actions: [
      { action: "accept", title: "Answer" },
      { action: "decline", title: "Decline" },
    ],
    data: {
      kind: "call_ring",
      call_id: call.call_id,
      group_id: call.group_id,
      caller_id: call.caller_id,
      caller_name: callerName,
      expires_at: expiresAt,
      alert,
      recording,
    },
  });
}

const CANCEL_TITLES = Object.freeze({
  answered: () => "Answered on another device",
  declined: () => "Call ended",
  missed: (name) => (name ? `Missed call: ${name}` : "Missed call"),
  ended: () => "Call ended",
});

/**
 * The ring is over: replace it on the callee's devices (same tag) with a
 * quiet, non-sticky line. A push that shows nothing breaks the browsers'
 * user-visible rule, and Safari revokes subscriptions for it, so the cancel
 * is a real notification (the service worker localises it). Sent only when
 * a ring push went out: otherwise there is nothing to replace.
 */
async function ringCancel(client, { callId, outcome = "ended", tenantSlug = null }) {
  const call = await repo.findCall(client, callId);
  if (!call) return { pushed: false, reason: "call not found" };
  if (!call.ring_push_sent_at) return { pushed: false, reason: "no ring was pushed" };
  const safeOutcome = CANCEL_TITLES[outcome] ? outcome : "ended";
  const callerName = await fullName(client, call.caller_id);
  const push = require("../../shared/push/push.service");
  const result = await push.sendToUser(client, {
    user_id: call.callee_id,
    title: CANCEL_TITLES[safeOutcome](callerName),
    body: "",
    url: `/comms?channel=${call.group_id}`,
    tag: `call:${call.call_id}`,
    renotify: false,
    requireInteraction: false,
    urgency: "high",
    // A missed call is still worth reading hours later; the rest only need
    // to reach a device that got the ring.
    ttl: safeOutcome === "missed" ? 86_400 : 3_600,
    timestamp: Date.now(),
    data: {
      kind: "call_cancel",
      call_id: call.call_id,
      group_id: call.group_id,
      outcome: safeOutcome,
      caller_name: callerName,
    },
  });
  logger.info({ callId, outcome: safeOutcome, tenantSlug: tenantSlug || null, sent: result && result.sent }, "call: ring cancelled");
  return { pushed: true, delivery: result };
}

/** GET /calls/ringing — the calls ringing for me now (audit A13), a group among
 *  them for a page that knows what one is. */
async function listRinging(client, actor, { app = 0 } = {}) {
  const rows = await repo.listRingingForUser(client, { userId: actor.user_id, windowS: RING_TIMEOUT_S });
  const group = groupReads().knowsGroups(app) ? await groupReads().ringing(client, actor.user_id) : [];
  if (!rows.length && !group.length) return [];
  const settings = await callSettings(client);
  const out = [];
  for (const r of rows) {
    out.push({
      ...publicCall(r),
      caller_name: r.caller_name || null,
      ring_seconds_left: Number(r.ring_seconds_left) || 0,
      recording_enabled: await recordingForCall(client, r),
      noise_suppression: settings.noise_suppression,
    });
  }
  return [...out, ...group.map((g) => ({ ...g, noise_suppression: settings.noise_suppression }))];
}

/**
 * GET /calls/current: the call I am on or that is ringing, from either end, or
 * null (owner, 29/12/2026), with the one I have on hold and whoever waits. A device learned that only from events, so one it
 * missed left a call on the server that no screen showed and nobody could end.
 *
 * A page that knows groups (`app`) is given the group it is on instead, and a
 * one-to-one call that is becoming one with that group beside it.
 */
async function currentCall(client, actor, { app = 0 } = {}) {
  const rows = await repo.openCallsForUser(client, actor.user_id);
  const mine = [];
  for (const call of rows) {
    const side = holds.sideOf(call, actor.user_id);
    mine.push({
      ...publicCall(call),
      ...holds.holdState(call),
      ...(await recordingRead(client, call, side)),
      side,
      since: call.connected_at || call.started_at,
      ...(call.status === "RINGING" ? { ring_seconds_left: ringSecondsLeft(call) } : {}),
    });
  }
  const answered = mine.filter((c) => c.status === "IN_CALL");
  // The one I am talking on comes first; one I put on hold is beside it.
  const talking = answered.find((c) => !c[`${c.side}_away_since`]) || answered[0];
  // Somebody who waits for me is a line on my call, not a call I am on.
  const waits = mine.find((c) => c.status === "RINGING" && c.waiting && c.side === "callee");
  const call = talking || mine.find((c) => c.status === "RINGING" && c !== waits) || waits;
  const group = groupReads();
  if (!group.knowsGroups(app)) return call ? { ...call, ...besides() } : null;
  if (!call) return group.current(client, actor.user_id);
  return { ...call, ...besides(), group_call: await group.growingFrom(client, call.call_id, actor.user_id) };

  function besides() {
    return {
      held_call: answered.find((c) => c !== call) || null,
      waiting_call: waits && waits !== call ? waits : null,
    };
  }
}

/** The call's own key for one of its two sides (smartcomm.call.key.js). */
function keyFor(call, userId, tenantMeta) {
  const slug = (tenantMeta && tenantMeta.slug) || requestContext.getTenant();
  return slug ? require("./smartcomm.call.key").issue({ callId: call.call_id, userId, slug }) : null;
}

/** POST /calls/test-ring — a ring-shaped push to THIS device only (A15). */
async function testRing(client, { actor, endpoint, nonce = null }) {
  const push = require("../../shared/push/push.service");
  return push.sendToUser(client, {
    user_id: actor.user_id,
    endpoint,
    title: "Test ring",
    body: "This device can ring for calls.",
    url: "/settings/calls",
    tag: "call:test",
    renotify: true,
    requireInteraction: false,
    vibrate: [...RING_VIBRATE],
    urgency: "high",
    ttl: 60,
    timestamp: Date.now(),
    // `nonce`: Test calls' step 4 — the service worker echoes it to the page,
    // which is how the run knows the push reached THIS device.
    data: nonce ? { kind: "call_test", nonce } : { kind: "call_test" },
  });
}

/** The tenant's call settings, for the sweeps and the clients that need the
 *  numbers rather than the payload. */
async function settingsFor(client) {
  return callSettings(client);
}

/**
 * Relay credentials and the TTL they carry (audit C2). Minted only for a call
 * that is RINGING or IN_CALL: an ended call's id is worth nothing to a relay.
 * The TTL is what is left of the call plus a minute. A ringing call can still
 * become a full-length one, so it gets the rest of the ring plus the cap.
 */
function credentialTtl(call, now = Date.now()) {
  const since = (iso) => (now - new Date(iso).getTime()) / 1000;
  const remaining = call.status === "IN_CALL" && call.connected_at
    ? MAX_CALL_S - since(call.connected_at)
    : RING_TIMEOUT_S - since(call.started_at) + MAX_CALL_S;
  return Math.max(0, Math.ceil(remaining)) + 60;
}

/** ICE config of ONE of the two, for a call the caller of this function has just
 *  seen live (created, answered, or checked by turnFor). The token comes from
 *  the row; only a call dialled before 14060 has none, and gets one here. Each
 *  signs with a name of their own made from it (turn.service `sideToken`). */
async function iceFor(client, call, userId, settings = null) {
  const { newCallToken, sideToken } = require("./smartcomm.turn.service");
  if (!isDirectOf(call, userId)) throw new AppError("NOT_FOUND", "Call not found", 404);
  const shared = call.turn_token
    || await repo.ensureTurnToken(client, { callId: call.call_id, token: newCallToken() });
  if (!shared) throw new AppError("NOT_FOUND", "Call not found", 404);
  const { relay_only: relayOnly } = settings || await callSettings(client);
  const token = sideToken(shared, holds.sideOf(call, userId));
  return iceForToken({ token, ttlSeconds: credentialTtl(call), relayOnly });
}

/**
 * The ICE config for one relay token: the ONE place the relay and its secret
 * are resolved. Calls use it through `iceFor`; Settings → Calls → Test Calls
 * uses it for step 7, so the test proves the relay exactly as a call reaches
 * it. (CALL-01, 11/12/2026: the test called `iceConfigFor` itself, without the
 * relay or the secret #696 made inputs, and every run 500'd on step 7 while
 * real calls connected.)
 */
async function iceForToken({ token, ttlSeconds, relayOnly = false }) {
  const { iceConfigFor } = require("./smartcomm.turn.service");
  // The relay's host and ports are settable from the platform console, so they
  // are read per call through the runtime config (cached, ~30 s) rather than
  // captured from env at boot — a console change reaches the next call.
  const relay = await require("../../services/platform/runtime-config.service").turn();
  // Fetched here rather than carried on `relay`: the secret's lifetime is
  // these two lines, and nothing that only needs to describe the relay is
  // handed the means to impersonate it.
  const secret = await require("./smartcomm.turn.secret.service").activeSecret();
  return iceConfigFor({ token, ttlSeconds, relayOnly, relay, secret });
}

/** GET /calls/:id/turn — a refreshed credential for a participant of a live
 *  call. Anything else (a stranger, an ended call) is the same 404. */
async function turnFor(client, { id, actor }) {
  const call = await repo.findCall(client, id);
  if (isGroup(call)) return groups().relayFor(client, { id, actor });
  if (!isDirectOf(call, actor.user_id)
      || (call.status !== "RINGING" && call.status !== "IN_CALL")) {
    throw new AppError("NOT_FOUND", "Call not found", 404);
  }
  return iceFor(client, call, actor.user_id);
}

/**
 * "How calls are processed" (PR-6, audit G2): the outside companies that
 * actually receive this tenant's call data, read from the configured vendors
 * rather than hard-coded. Order is the pipeline's (owner decisions O1, O2):
 * transcription Groq, then Google (Gemini) when Groq fails; summaries Google
 * (Gemini), then Claude as the last resort. A vendor with neither an active
 * platform credential nor an environment key is left out: it receives nothing.
 *
 * `named` is for a settings admin. Anyone else learns whether outside services
 * are used, and not which (owner, 26/12/2026): the names belong on the settings
 * page, not in front of every person who picks up the phone. Withheld here
 * rather than on the screen, so the answer itself does not carry them.
 */
const PROCESSORS = Object.freeze({
  groq: { name: "Groq", country: "United States" },
  gemini: { name: "Google (Gemini)", country: "United States" },
  anthropic: { name: "Anthropic (Claude)", country: "United States" },
});

async function vendorConfigured(vendor) {
  const { config } = require("../../config/env");
  const envKey = { groq: config.GROQ_API_KEY, gemini: config.GEMINI_API_KEY, anthropic: config.ANTHROPIC_API_KEY }[vendor];
  try {
    const cfg = await require("../../services/platform/ai-vendor.service").getConfig(vendor);
    if (cfg && cfg.is_active !== false && cfg.api_key) return true;
  } catch (err) {
    logger.warn({ err, vendor }, "call: could not read a vendor for the processing disclosure");
  }
  return !!envKey;
}

async function processingDisclosure(client, { named = false } = {}) {
  const pick = async (vendor, role) => ((await vendorConfigured(vendor)) ? [{ vendor, role, ...PROCESSORS[vendor] }] : []);
  const { usesGoogleStun, turnConfigured } = require("./smartcomm.turn.service");
  const relay = await require("../../services/platform/runtime-config.service").turn();
  const transcription = [...(await pick("groq", "first")), ...(await pick("gemini", "when_first_fails"))];
  const summary = [...(await pick("gemini", "first")), ...(await pick("anthropic", "last_resort"))];
  return {
    recording_enabled: await recordingEnabled(client),
    named,
    outside_services: transcription.length > 0 || summary.length > 0,
    // Whether a relay of the company's own exists at all. Settings → Calls
    // reads it to stop "Relay-only calls" being switched on into a
    // deployment that has no relay, where the switch keeps its promise by
    // connecting no calls at all (audit C13).
    relay_configured: turnConfigured(relay),
    transcription: named ? transcription : [],
    summary: named ? summary : [],
    // Connection set-up only (no audio): Google's STUN sees the callers'
    // network addresses when no relay of the company's own is configured.
    network: named && usesGoogleStun(relay) ? [{ vendor: "google_stun", role: "connection_setup", name: "Google (STUN)", country: "United States" }] : [],
  };
}

/** A call row as clients read it: without the relay token, and without the
 *  stored transcription error, which can hold vendor text (audit C11). */
function publicCall(row) {
  if (!row) return row;
  const rest = { ...row };
  delete rest.turn_token;
  delete rest.transcription_error;
  return rest;
}

// ── Reads ──────────────────────────────────────────────────────────────────
async function listCalls(client, actor, { app = 0 } = {}) {
  const two = (await repo.listCallsForUser(client, actor.user_id)).map(publicCall);
  if (!groupReads().knowsGroups(app)) return two;
  const group = await groupReads().listFor(client, actor.user_id);
  return [...two, ...group].sort((a, b) => new Date(b.started_at) - new Date(a.started_at)).slice(0, CALLS_LISTED);
}
/** As many as the list of two people's calls alone. */
const CALLS_LISTED = 50;

/** What a page holding only the call's key is told: how the call stands, and
 *  whether it is recorded. */
async function heldCallState(client, call, actor = null) {
  if (isGroup(call)) return groups().held(client, { id: call.call_id, actor });
  const { status, end_reason: reason, connected_at: connectedAt, ended_at: endedAt, duration_seconds: seconds } = call;
  return {
    ...holds.holdState(call), status, end_reason: reason, connected_at: connectedAt, ended_at: endedAt, duration_seconds: seconds,
    ...recordingAnswer(call, await recordingForCall(client, call)),
  };
}

async function getCall(client, { id, actor, app = 0 }) {
  if (isGroup(await repo.findCall(client, id))) return groupReads().view(client, { id, actor, app });
  const ok = await repo.isParticipant(client, { callId: id, userId: actor.user_id });
  if (!ok) throw new AppError("NOT_FOUND", "Call not found", 404);
  const { rows } = await client.query(
    `SELECT c.*, g.name AS channel_name,
            cu.full_name AS caller_name,
            bu.full_name AS callee_name,
            s.draft_status
     FROM comms_call c
     JOIN comms_group g ON g.group_id = c.group_id
     JOIN app_user cu ON cu.user_id = c.caller_id
     JOIN app_user bu ON bu.user_id = c.callee_id
     LEFT JOIN comms_call_summary s ON s.call_id = c.call_id
     WHERE c.call_id = $1`,
    [id],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "Call not found", 404);
  // Every call row a client reads says whether the call is recorded, so a screen
  // opened mid-call (or a reload) says it too.
  return { ...publicCall(rows[0]), ...holds.holdState(rows[0]), recording_enabled: await recordingForCall(client, rows[0]) };
}

module.exports = {
  DIAL_LIMITS,
  RING_TIMEOUT_S,
  MAX_CALL_S,
  RING_REALERT_MS,
  RING_MAX_REALERTS,
  RING_CHANNELS,
  RING_VIBRATE,
  TERMINAL_COUNTERS,
  ringPriority,
  createCall,
  acceptCall,
  rejoin,
  hold: holds.hold,
  resume: holds.resume,
  switchTo: holds.switchTo,
  view: holds.view,
  checkView: holds.checkView,
  expireHold,
  declineCall,
  hangup,
  // What a group call needs of this one (smartcomm.group-call.*).
  closeRow,
  announceEnd,
  countCall,
  enqueueRingJob,
  assertCalleeNotFlooded,
  assertMember,
  fullName,
  GAVE_UP_WAITING,
  reportFailure,
  sweep,
  expireRing,
  capCall,
  checkLiveness,
  LIVENESS_SILENT_S,
  LIVENESS_CONFIRM_S,
  recordMediaBeat,
  listCalls,
  currentCall,
  heldCallState,
  getCall,
  turnFor,
  iceForToken,
  credentialTtl,
  publicCall,
  // The one recording-flag helper (audit B14): the pipeline reads it too.
  recordingEnabled,
  recordingForCall,
  recordingAnswer,
  recordingStaysOn,
  recordingOff,
  setRecording,
  processingDisclosure,
  callScreen,
  setCallScreen,
  // PR-3.
  callSettings,
  settingsFor,
  companySettings,
  ackRing,
  ringPush,
  ringRecording,
  ringCancel,
  enqueueRingPush,
  enqueueRingRecording,
  enqueueRingCancel,
  listRinging,
  testRing,
};
