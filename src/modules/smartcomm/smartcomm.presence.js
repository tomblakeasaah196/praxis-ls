/**
 * Presence in Redis, per user (calls audit B3, C9, D6, D8, E12; PR-5 step 4).
 *
 * One sorted set per user and env, `presence:<slug>:<env>:<uid>`: a member
 * per connected socket, scored with the time that socket stops counting
 * (now + 90 s). The replica holding the socket refreshes it every 30 s, and
 * the key itself expires 90 s after the last refresh. So:
 *   - a user is online while any socket on any replica is live;
 *   - a replica that crashes stops refreshing, and its sockets stop counting
 *     within 90 s (the old tenant-wide SET kept them forever: B3);
 *   - nothing grows without bound (D8): every key carries a TTL.
 *
 * `presence:flush:…` caps the `last_seen_at` write at one per user per 5
 * minutes (C9).
 *
 * Three keys are about CALLS, not sockets (field notes FN-2, FN-5). A socket
 * is not the call: the audio is peer-to-peer and this process cannot see it,
 * so a dropped WebSocket says nothing about a conversation, and an open one
 * says nothing either (a person who merely had Praxis open kept a dead call
 * alive for 30 minutes). So:
 *   - `presence:media:…`: each browser beats over HTTP while its sound is up,
 *     naming the call it is in. No beat from either side is what "nobody is
 *     on this call" means;
 *   - `presence:silent:…`: when a check first found a call silent, so that a
 *     second one can confirm it;
 *   - `presence:serving`: since when at least one API process has been here to
 *     hear a beat. Silence is counted only from then.
 *
 * Every function takes the Redis client and throws on a Redis error; callers
 * decide which way a failure falls.
 */
"use strict";

const PRESENCE = Object.freeze({
  ttlMs: 90_000,
  heartbeatMs: 30_000,
  lastSeenFlushS: 300,
  contactsCacheS: 300,
  /** A media beat counts for this long. Three missed beats plus slack, so a
   *  throttled background tab or one slow request never reads as dead audio
   *  (the client beats every MEDIA_BEAT_MS = 20 s; call-engine.ts). */
  mediaBeatS: 75,
  /** A first look at a silent call is confirmed by a second within this long.
   *  Later than that, the checker was away in between, and the look counts as
   *  a first one again. */
  silentMemoryS: 90,
  /** Every API process says it is here this often; the key outlives two. */
  servingBeatMs: 15_000,
  servingS: 45,
});

const keyOf = {
  sockets: (slug, env, uid) => `presence:${slug}:${env}:${uid}`,
  flush: (slug, env, uid) => `presence:flush:${slug}:${env}:${uid}`,
  contacts: (slug, env, uid) => `presence:contacts:${slug}:${env}:${uid}`,
  media: (slug, env, uid) => `presence:media:${slug}:${env}:${uid}`,
  view: (slug, env, callId, uid) => `presence:view:${slug}:${env}:${callId}:${uid}`,
  silent: (slug, env, callId) => `presence:silent:${slug}:${env}:${callId}`,
  serving: () => "presence:serving",
  group: (slug, callId) => `presence:group:${slug}:${callId}`,
};

/**
 * A socket connects. Returns how many live sockets the user had BEFORE this
 * one: 0 means the user has just come online.
 */
async function join(redis, { slug, env, userId, socketId, now = Date.now() }) {
  const key = keyOf.sockets(slug, env, userId);
  const res = await redis.multi()
    .zremrangebyscore(key, "-inf", now)
    .zcount(key, now, "+inf")
    .zadd(key, now + PRESENCE.ttlMs, socketId)
    .pexpire(key, PRESENCE.ttlMs)
    .exec();
  return Number(res[1][1]) || 0;
}

/** The replica's 30 s refresh for one socket. */
async function beat(redis, { slug, env, userId, socketId, now = Date.now() }) {
  const key = keyOf.sockets(slug, env, userId);
  await redis.multi()
    .zadd(key, now + PRESENCE.ttlMs, socketId)
    .pexpire(key, PRESENCE.ttlMs)
    .exec();
}

/**
 * A socket disconnects. Returns how many live sockets the user still has; at
 * 0 the user has gone offline.
 */
async function leave(redis, { slug, env, userId, socketId, now = Date.now() }) {
  const key = keyOf.sockets(slug, env, userId);
  const res = await redis.multi()
    .zrem(key, socketId)
    .zremrangebyscore(key, "-inf", now)
    .zcard(key)
    .exec();
  return Number(res[2][1]) || 0;
}

/** `{ uid: true|false }` for each user. */
async function onlineMap(redis, { slug, env, userIds, now = Date.now() }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return {};
  const p = redis.pipeline();
  for (const uid of ids) p.zcount(keyOf.sockets(slug, env, uid), now, "+inf");
  const res = await p.exec();
  const out = {};
  ids.forEach((uid, i) => { out[uid] = Number(res[i][1]) > 0; });
  return out;
}

/** True at most once per user per 5 minutes: the `last_seen_at` write (C9). */
async function claimLastSeenFlush(redis, { slug, env, userId }) {
  const ok = await redis.set(keyOf.flush(slug, env, userId), "1", "EX", PRESENCE.lastSeenFlushS, "NX");
  return ok === "OK";
}

/** The user's DIRECT contacts, cached for 5 minutes. `load()` reads the DB. */
async function contactsFor(redis, { slug, env, userId, load }) {
  const key = keyOf.contacts(slug, env, userId);
  const hit = await redis.get(key);
  if (hit) {
    try {
      const list = JSON.parse(hit);
      if (Array.isArray(list)) return list;
    } catch {
      /* @silent:parse — a bad cache entry is re-read from the database below. */
    }
  }
  const list = await load();
  await redis.set(key, JSON.stringify(list), "EX", PRESENCE.contactsCacheS);
  return list;
}

/** Forget cached contacts (a DIRECT channel was created). */
async function dropContacts(redis, { slug, env, userIds }) {
  const ks = userIds.filter(Boolean).map((uid) => keyOf.contacts(slug, env, uid));
  if (ks.length) await redis.del(...ks);
}

/**
 * This user's browser says its media path for `callId` is up, right now
 * (FN-2). The value is the call id, not a flag: a beat left over from the
 * previous call must not keep the next one alive, and the TTL alone cannot
 * tell the two apart.
 */
async function markMediaAlive(redis, { slug, env, userId, callId }) {
  await redis.set(keyOf.media(slug, env, userId), callId, "EX", PRESENCE.mediaBeatS);
}

/** How long (ms) the newest beat for THIS call still counts; 0 when neither
 *  side's does. A beat for another call is not one. */
async function mediaLeftMs(redis, { slug, env, userIds, callId }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length || !callId) return 0;
  const p = redis.pipeline();
  for (const uid of ids) p.get(keyOf.media(slug, env, uid)).pttl(keyOf.media(slug, env, uid));
  const res = await p.exec();
  let left = 0;
  ids.forEach((_uid, i) => {
    if (res[2 * i][1] !== callId) return;
    const ttl = Number(res[2 * i + 1][1]);
    left = Math.max(left, ttl > 0 ? ttl : PRESENCE.mediaBeatS * 1000);
  });
  return left;
}

/** A check found the call silent: when it was FIRST found so, this time
 *  round. Forgotten after `silentMemoryS`, or as soon as sound is back. */
async function silentSince(redis, { slug, env, callId, now = Date.now() }) {
  const key = keyOf.silent(slug, env, callId);
  await redis.set(key, String(now), "EX", PRESENCE.silentMemoryS, "NX");
  return Number(await redis.get(key)) || now;
}

async function clearSilent(redis, { slug, env, callId }) {
  await redis.del(keyOf.silent(slug, env, callId));
}

/** This API process is here and answering, now. */
async function markServing(redis, { now = Date.now() } = {}) {
  await redis.set(keyOf.serving(), String(now), "EX", PRESENCE.servingS, "NX");
  await redis.expire(keyOf.serving(), PRESENCE.servingS);
}

/** Since when (ms) there has been an API process to hear a beat, or null
 *  while there is none. */
async function servingSince(redis) {
  return Number(await redis.get(keyOf.serving())) || null;
}

/** Forget the beats of a call that has ended, so nothing survives it. */
async function clearMediaAlive(redis, { slug, env, userIds, callId }) {
  for (const uid of userIds.filter(Boolean)) {
    const key = keyOf.media(slug, env, uid);
    if ((await redis.get(key)) === callId) await redis.del(key);
  }
}

/* ── Who is heard on a group call ───────────────────────────────────────────
 *
 * The same beat, and its own key: one sorted set per call, person by the time
 * they were last heard. The clock compares it with who is in the room on the
 * call server (smartcomm.group-call.clock.js); on its own it ends nothing.
 */
const GROUP_KEY_S = 3_600;
async function markOnGroup(redis, { slug, callId, userId, now = Date.now() }) {
  await redis.multi()
    .zadd(keyOf.group(slug, callId), now, userId)
    .expire(keyOf.group(slug, callId), GROUP_KEY_S)
    .exec();
}

/** `{ uid: ms }`: when each person on the call was last heard. */
async function heardOnGroup(redis, { slug, callId }) {
  const flat = await redis.zrange(keyOf.group(slug, callId), 0, -1, "WITHSCORES");
  const out = {};
  for (let i = 0; i + 1 < flat.length; i += 2) out[flat[i]] = Number(flat[i + 1]);
  return out;
}

const forgetGroup = (redis, { slug, callId }) => redis.del(keyOf.group(slug, callId));

/**
 * This person's page left the screen during the call, and whether its
 * microphone went on working there (smartcomm.call.hold.js). The whole call's
 * length at most; the page clears it when it is back.
 */
async function markOutOfView(redis, { slug, env, callId, userId, at, mic }) {
  await redis.set(keyOf.view(slug, env, callId, userId), JSON.stringify({ at, mic: !!mic }), "EX", 1_800);
}

async function clearOutOfView(redis, { slug, env, callId, userId }) {
  await redis.del(keyOf.view(slug, env, callId, userId));
}

/** `{ at, mic }`, or null while the page is in view as far as anybody knows. */
async function viewOf(redis, { slug, env, callId, userId }) {
  try {
    return JSON.parse(await redis.get(keyOf.view(slug, env, callId, userId)));
  } catch (err) {
    if (err instanceof SyntaxError) return null; // @silent:parse not one of ours.
    throw err;
  }
}

module.exports = {
  PRESENCE,
  keyOf,
  join,
  beat,
  leave,
  onlineMap,
  claimLastSeenFlush,
  contactsFor,
  dropContacts,
  markMediaAlive,
  mediaLeftMs,
  clearMediaAlive,
  markOutOfView,
  clearOutOfView,
  viewOf,
  silentSince,
  clearSilent,
  markServing,
  servingSince,
  markOnGroup,
  heardOnGroup,
  forgetGroup,
};
