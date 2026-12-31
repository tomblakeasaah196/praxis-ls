/**
 * Smart Comms group calls: the call server (LiveKit), and the only file that
 * speaks to it (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.2, §3.3).
 *
 * A ROOM on the call server carries sound and picture; the CALL is a row in the
 * tenant's database. The room's name is the call id and a person's identity is
 * their user id: nothing else about anyone is sent there.
 *
 * WHERE IT RUNS is two settings and nothing else, so moving it to another
 * server or to a cloud changes no code (doc/GROUP_CALLS_SERVER_SETUP.md):
 * SFU_INTERNAL_URL for this file, SFU_PUBLIC_URL for browsers.
 *
 * FOUR TRAPS, all found by testing and all closed here so no caller meets them:
 *   - An empty list of allowed sources means "everything" to LiveKit. Closing
 *     everything is `canPublish: false` (`rightsOf`).
 *   - The people of a room that does not exist are an empty list, not an error.
 *     `people()` answers null for "no such room", and [] for "nobody in it".
 *   - Rights cannot be changed for someone who is not in the room yet. `setRights`
 *     answers false, and the caller applies them again when they arrive.
 *   - Taking out somebody whose page is leaving in the same moment gets no answer,
 *     and their pass STILL WORKS. Asked again, it is cancelled (`remove`).
 *
 * EVERY REQUEST GIVES UP AFTER 3 SECONDS. A call server that hangs must not
 * hold a request of ours, or a database transaction, open behind it.
 */
"use strict";

const { AccessToken, RoomServiceClient, TrackSource } = require("livekit-server-sdk");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");
const { AppError } = require("../../utils/errors");

const LIMIT_S = 3;
const HEALTH_MS = 15_000;
/** A pass is for entering; LiveKit renews it by itself for someone inside. */
const PASS_TTL_S = 10 * 60;
/** LiveKit's own default keeps an empty room five minutes. */
const EMPTY_S = 120;
const DEPARTURE_S = 60;
/** Set by group-calls-setup.sh --update; it dies by itself, so a script that
 *  was interrupted cannot leave group calls switched off. */
const PAUSE_KEY = "comms:group-calls:paused";
const PAUSE_S = 60 * 60;

/**
 * THE CALL SERVER IS AWAY, PRAXIS IS NOT. A 503 means to every page that Praxis
 * itself cannot be reached: a page that tries to come back into its call read
 * "Connection restored." after each try, and loaded everything anew. 424 (failed
 * dependency) says what happened, as for the exchange rates (currency.sync.js).
 */
const unavailable = () => new AppError(
  "GROUP_CALLS_UNAVAILABLE", "Group calls are not available right now. One-to-one calls work.", 424,
);

let client = null;
let clientFor = "";

const settings = () => ({
  url: String(config.SFU_INTERNAL_URL || "").trim(),
  key: String(config.SFU_API_KEY || "").trim(),
  secret: String(config.SFU_API_SECRET || "").trim(),
});

/** Is there a call server to speak to at all? Says nothing about its health. */
function configured() {
  const s = settings();
  return Boolean(s.url && s.key && s.secret && !/^__/.test(s.secret));
}

function server() {
  if (!configured()) throw unavailable();
  const s = settings();
  const id = `${s.url}|${s.key}|${s.secret}`;
  if (!client || clientFor !== id) {
    client = new RoomServiceClient(s.url, s.key, s.secret, { requestTimeout: LIMIT_S, failover: false });
    clientFor = id;
  }
  return client;
}

/**
 * LiveKit's own "there is no such room / person". A bare 404 is not that: it
 * comes from something else at a wrong address, or in front of the call server,
 * and reading it as "already closed" would leave people in an open room.
 */
const isMissing = (err) => Boolean(err) && err.code === "not_found";

/** Nobody answered in time: LiveKit's own 408 or 503, or our limit was first. */
const isNoAnswer = (err) => Boolean(err) && (err.status === 408 || err.status === 503 || err.name === "TimeoutError");

/**
 * One request. "Missing" passes through as itself for the caller to read;
 * anything else is one plain error, with the real reason in the log only.
 */
async function ask(what, fn) {
  try {
    return await fn(server());
  } catch (err) {
    if (err instanceof AppError || isMissing(err)) throw err;
    logger.warn({ what, status: err.status, code: err.code, reason: String((err.cause && err.cause.code) || err.message || err).slice(0, 200) },
      "the call server did not do what was asked");
    throw unavailable();
  }
}

// ── Is it there ─────────────────────────────────────────────────────────────

let health = { at: 0, ok: false, asking: null };

/**
 * Does it answer, now? A signed question, so a wrong key pair fails here and
 * not in the middle of someone's call. Never throws, never cached: the watch
 * and the daily check use it.
 */
async function answering() {
  if (!configured()) return false;
  try {
    await ask("health", (r) => r.listRooms(["health"]));
    return true;
  } catch {
    // @silent:teardown — "no" is the answer; `ask` has logged the reason.
    return false;
  }
}

/** Is an update holding new group calls back? Redis in doubt means no. */
async function paused(redis = null) {
  try {
    return Boolean(await (redis || require("../../config/redis").getClient()).exists(PAUSE_KEY));
  } catch (err) {
    logger.warn({ err: err.message }, "group calls: could not read the pause note");
    return false;
  }
}

/**
 * May a group call start now? Kept 15 seconds, and asked once however many
 * people want to know at the same moment.
 */
async function healthy({ now = Date.now() } = {}) {
  if (!configured()) return false;
  if (now - health.at < HEALTH_MS) return health.ok;
  if (!health.asking) {
    health.asking = (async () => {
      const ok = !(await paused()) && (await answering());
      health = { at: Date.now(), ok, asking: null };
      return ok;
    })();
  }
  return health.asking;
}

const forgetHealth = () => { health = { at: 0, ok: false, asking: null }; };

/** For --update: hold new group calls back, or let them start again. */
async function pause(on, redis = null) {
  const r = redis || require("../../config/redis").getClient();
  if (on) await r.set(PAUSE_KEY, "1", "EX", PAUSE_S);
  else await r.del(PAUSE_KEY);
}

// ── Rights and passes ───────────────────────────────────────────────────────

/**
 * What one person may send in one call: used for the pass and for every later
 * change, so the two can never disagree. Never returns an empty list with
 * `canPublish: true`: LiveKit reads that as "everything is allowed".
 *
 * @param {{ mics_locked?: boolean, host_id?: string, presenter_id?: string|null }} call
 * @param {{ user_id: string }} person
 */
function rightsOf(call, person) {
  const canPublishSources = [];
  if (!call.mics_locked || person.user_id === call.host_id) canPublishSources.push(TrackSource.MICROPHONE);
  if (call.presenter_id && call.presenter_id === person.user_id) canPublishSources.push(TrackSource.SCREEN_SHARE);
  return { canPublish: canPublishSources.length > 0, canPublishSources, canSubscribe: true, canPublishData: true };
}

/**
 * One person's way into one room. The caller has already checked that they are
 * on the call.
 */
async function passFor({ callId, userId, rights, ttlSeconds = PASS_TTL_S }) {
  if (!callId || !userId) throw new Error("a pass needs a call and a person");
  if (!rights || (rights.canPublish && !(rights.canPublishSources || []).length)) {
    throw new Error("a pass needs rights from rightsOf()");
  }
  const s = settings();
  if (!configured()) throw unavailable();
  const pass = new AccessToken(s.key, s.secret, { identity: String(userId), ttl: ttlSeconds });
  pass.addGrant({ roomJoin: true, room: String(callId), ...rights });
  return pass.toJwt();
}

/**
 * The address a browser opens, or null for "the one your page is on"
 * (wss://<tenant host>/sfu, which nginx passes on). LiveKit's library adds
 * /rtc to it by itself.
 */
function publicUrl() {
  return String(config.SFU_PUBLIC_URL || "").trim().replace(/\/+$/, "") || null;
}

// ── Rooms ───────────────────────────────────────────────────────────────────

/** Safe to repeat: LiveKit answers with the room that is already there. */
async function makeRoom({ callId, maxPeople = config.GROUP_CALL_MAX_PEOPLE }) {
  await ask("makeRoom", (r) => r.createRoom({
    name: String(callId), emptyTimeout: EMPTY_S, departureTimeout: DEPARTURE_S, maxParticipants: maxPeople,
  }));
}

/** The rooms that are open: `{ callId, people, since }`, all of them or those named. */
async function rooms(callIds = undefined) {
  const list = await ask("rooms", (r) => r.listRooms(callIds && callIds.map(String)));
  return list.map((x) => ({ callId: x.name, people: x.numParticipants, since: new Date(Number(x.creationTime) * 1000) }));
}

/**
 * Who is in the room: their user ids and their sending tracks. NULL when there
 * is no such room, which is not the same as nobody being in it.
 */
async function people(callId) {
  if (!(await rooms([callId])).length) return null;
  const list = await ask("people", (r) => r.listParticipants(String(callId)));
  return list.map((p) => ({
    userId: p.identity,
    since: new Date(Number(p.joinedAt) * 1000),
    tracks: p.tracks.map((t) => ({ sid: t.sid, source: t.source, muted: t.muted })),
    // What they may send now, to compare with what `rightsOf` says.
    may: p.permission && p.permission.canPublish ? [...p.permission.canPublishSources] : [],
  }));
}

/** New rights for someone in the room. False: they are not in it (yet). */
async function setRights({ callId, userId, rights }) {
  try {
    await ask("setRights", (r) => r.updateParticipant(String(callId), String(userId), { permission: rights }));
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

/**
 * Mute one person's microphone. Opening it again is theirs alone: the call
 * server refuses it from anyone else, and that stays so.
 */
async function mute({ callId, userId }) {
  const one = ((await people(callId)) || []).find((p) => p.userId === String(userId));
  if (!one) return false;
  const open = one.tracks.filter((t) => t.source === TrackSource.MICROPHONE && !t.muted);
  for (const t of open) {
    try {
      await ask("mute", (r) => r.mutePublishedTrack(String(callId), String(userId), t.sid, true));
    } catch (err) {
      if (!isMissing(err)) throw err; // they left, or stopped sending, meanwhile
    }
  }
  return true;
}

/**
 * Take someone out, and stop the pass already in their hands from working. A
 * new pass, if they are asked back, works. Also for someone still on their way
 * in: LiveKit cancels the pass of a person it has not met.
 *
 * NO ANSWER IS NOT "DONE", it is asked once more. Told that they are out, a page
 * leaves by itself; when that crosses this request, LiveKit waits its three
 * seconds for somebody who has gone, gives up (408 or 503) and leaves the pass as
 * good as it was. By then they are gone for certain, and the second time it
 * answers at once.
 */
async function remove({ callId, userId, now = Date.now() }) {
  try {
    await ask("remove", async (r) => {
      const out = () => r.removeParticipant(String(callId), String(userId), {
        revokeTokenTs: BigInt(Math.floor(now / 1000) + 1),
      });
      try {
        return await out();
      } catch (err) {
        if (!isNoAnswer(err)) throw err;
        return out();
      }
    });
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

/** Everyone out, room gone. A room that is not there is already closed. */
async function closeRoom(callId) {
  try {
    await ask("closeRoom", (r) => r.deleteRoom(String(callId)));
    return true;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

module.exports = {
  configured, healthy, answering, unavailable, paused, pause, forgetHealth, publicUrl,
  rightsOf, passFor,
  makeRoom, rooms, people, setRights, mute, remove, closeRoom,
  TrackSource, PASS_TTL_S, PAUSE_KEY, PAUSE_S,
};
