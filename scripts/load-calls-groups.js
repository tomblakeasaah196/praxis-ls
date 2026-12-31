/**
 * scripts/load-calls-groups.js — the group calls of scripts/load-calls.js
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, chapter G2).
 *
 * FIVE CALLS OF EIGHT AT ONE COMPANY, which is the hard case: they share that
 * company's few database connections, and forty pages say that they are there
 * every twenty seconds. The calls start in the same second, and:
 *
 *   - seven people are rung, six come in between two and fifteen seconds later,
 *     the eighth lets it ring and is a missed call at sixty seconds;
 *   - she is asked again and comes in, so that all eight are on it;
 *   - half way through, one page dies without a word, and the call has to
 *     notice it by itself (doc §3.6: at most a minute and a quarter);
 *   - the microphones are locked and opened again, and the host ends the call.
 *
 * MEASURED: each request as its page waits for it, how long after an answer
 * the last person on the call is told of it, how late a ring ends, how long a
 * dead page is on the list, and what the company's connections were asked for.
 *
 * NOT MEASURED: sound. The call server is replaced by one that answers in 5 to
 * 25 ms and holds nobody's voice; chapter G1 measured the real one.
 */
"use strict";

const PEOPLE_BEAT_MS = 20_000;

/** The call server, as far as our server asks it anything. */
function stubCallServer(room, { sleep, jitter }) {
  const open = new Map();
  const answer = async (v) => { await sleep(jitter(5, 25)); return v; };
  Object.assign(room, {
    configured: () => true,
    healthy: async () => true,
    answering: async () => true,
    publicUrl: () => null,
    passFor: async ({ callId, userId }) => `${callId}:${userId}`,
    makeRoom: ({ callId }) => { open.set(callId, { people: new Map(), since: new Date() }); return answer(); },
    rooms: (ids) => answer([...open].filter(([id]) => !ids || ids.includes(id)).map(([callId, r]) => ({ callId, people: r.people.size, since: r.since }))),
    people: (callId) => answer(open.has(callId) ? [...open.get(callId).people].map(([userId, may]) => ({ userId, since: new Date(), tracks: [], may })) : null),
    setRights: ({ callId, userId, rights }) => {
      const r = open.get(callId);
      if (!r || !r.people.has(userId)) return answer(false);
      r.people.set(userId, rights.canPublish ? rights.canPublishSources : []);
      return answer(true);
    },
    mute: () => answer(true),
    remove: ({ callId, userId }) => answer(open.has(callId) && open.get(callId).people.delete(userId)),
    closeRoom: (callId) => answer(open.delete(callId)),
  });
  return {
    enter: (callId, userId, may) => { const r = open.get(callId); if (r) r.people.set(userId, may); },
    gone: (callId, userId) => { const r = open.get(callId); if (r) r.people.delete(userId); },
    open,
  };
}

/** `calls` conversations of `size` colleagues, at one company. */
async function groupFixtures(db, { calls, size }) {
  const c = await db.connect();
  try {
    await c.query("SET search_path = live, public");
    const out = [];
    for (let g = 0; g < calls; g += 1) {
      const chat = (await c.query("INSERT INTO comms_group (kind, name) VALUES ('DEPARTMENT', $1) RETURNING group_id", [`Load ${g}`])).rows[0].group_id;
      const people = [];
      for (let p = 0; p < size; p += 1) {
        const id = (await c.query(
          "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
          [`group${g}-${p}@load.test`, `Group ${g} Person ${p}`])).rows[0].user_id;
        await c.query("INSERT INTO comms_member (group_id, user_id) VALUES ($1, $2)", [chat, id]);
        people.push(id);
      }
      out.push({ chat, people });
    }
    return out;
  } finally {
    c.release();
  }
}

/**
 * `tools` is what load-calls.js already has: its emulated pool, its workers,
 * its list of what was sent to the pages and its little functions.
 */
async function runGroups(tools, { calls, size, minutes }) {
  const { req, db, meta, events, held, startWorkers, sleep, jitter, pct, round, say, redis, requestContext, registry } = tools;
  await redis.flushdb();
  events.length = 0;
  held.clear();
  const room = req("src/modules/smartcomm/smartcomm.room.service");
  const rights = room.rightsOf;
  const sfu = stubCallServer(room, { sleep, jitter });
  const service = req("src/modules/smartcomm/smartcomm.group-call.service");
  const { APP_LEVELS } = req("src/modules/smartcomm/smartcomm.call.vocab");
  const presence = req("src/modules/smartcomm/smartcomm.presence");
  const app = APP_LEVELS.groupCalls;

  say(`\n== ${calls} group calls of ${size} at one company, ${minutes} minutes`);
  const chats = await groupFixtures(db, { calls, size });
  const workers = startWorkers();
  // The API process says it is there, or nobody's silence would mean anything.
  const serving = setInterval(() => presence.markServing(redis).catch(() => {}), 10_000);
  await presence.markServing(redis);

  const took = { start: [], join: [], alive: [], add: [], lock: [], end: [] };
  const problems = [];
  /** One request, as the page that sent it waits for it. */
  const ask = async (kind, userId, fn) => {
    const at = Date.now();
    try {
      return await requestContext.run({ tenant: meta.slug, env: "live", userId }, () =>
        registry.withTenantConnection(meta, "live", (c) => fn(c, { actor: { user_id: userId }, tenantMeta: meta, env: "live" }), { viewer: userId }));
    } catch (err) {
      problems.push(`${kind}: ${err.code || err.message}`);
      return null;
    } finally {
      took[kind].push(Date.now() - at);
    }
  };
  /** The last person on the call was first told of this, that many ms after `from`. */
  const toldAfter = (callId, from, what) => {
    const first = new Map();
    for (const e of events) {
      if (e.kind === "rt" && e.payload && e.payload.call_id === callId && e.at >= from && what(e) && !first.has(e.userId)) first.set(e.userId, e.at);
    }
    return first.size ? Math.max(...first.values()) - from : null;
  };
  const stateOf = (e, userId) => (e.event === "call:group_state" && e.payload.people.find((p) => p.user_id === userId) || {}).state;

  const known = [];
  const rings = [];
  const deaths = [];
  const pages = new Set();
  const t0 = Date.now();
  const until = t0 + minutes * 60_000;

  async function page(callId, userId, stay) {
    const key = `${callId}:${userId}`;
    pages.add(key);
    sfu.enter(callId, userId, rights({ host_id: null }, { user_id: userId }).canPublishSources);
    while (pages.has(key) && Date.now() < until) {
      await ask("alive", userId, (c, who) => service.alive(c, { id: callId, stay, ...who }));
      await sleep(PEOPLE_BEAT_MS);
    }
  }

  async function oneCall({ chat, people }, n) {
    const [host, ...others] = people;
    const late = others[others.length - 1];
    const begun = await ask("start", host, (c, who) => service.start(c, { groupId: chat, ring: others, app, ...who }));
    if (!begun) return null;
    const callId = begun.call_id;
    const beats = [page(callId, host, begun.stay)];
    const come = async (userId) => {
      const at = Date.now();
      const me = await ask("join", userId, (c, who) => service.join(c, { id: callId, app, ...who }));
      if (!me) return;
      beats.push(page(callId, userId, me.stay));
      await sleep(2_000);
      known.push(toldAfter(callId, at, (e) => stateOf(e, userId) === "JOINED"));
    };
    await Promise.all(others.slice(0, -1).map(async (u) => { await sleep(jitter(2_000, 15_000)); await come(u); }));

    // The eighth lets it ring, is asked again, and comes.
    const due = new Date(begun.started_at).getTime() + 60_000;
    while (Date.now() < due + 6_000) await sleep(250);
    const missed = events.find((e) => e.kind === "rt" && e.payload && e.payload.call_id === callId && stateOf(e, late) === "MISSED");
    rings.push(missed ? (missed.at - due) / 1000 : null);
    await ask("add", host, (c, who) => service.add(c, { id: callId, userIds: [late], app, ...who }));
    await come(late);

    await sleep(Math.max(0, t0 + (minutes * 60_000) / 2 - Date.now()) + n * 500);
    const dead = others[0];
    pages.delete(`${callId}:${dead}`);
    sfu.gone(callId, dead);
    const died = Date.now();
    await ask("lock", host, (c, who) => service.lock(c, { id: callId, locked: true, ...who }));
    await ask("lock", host, (c, who) => service.lock(c, { id: callId, locked: false, ...who }));
    while (Date.now() < died + 100_000 && !events.some((e) => e.at > died && e.kind === "rt" && e.payload && e.payload.call_id === callId && stateOf(e, dead) === "LEFT")) await sleep(250);
    const seen = events.find((e) => e.at > died && e.kind === "rt" && e.payload && e.payload.call_id === callId && stateOf(e, dead) === "LEFT");
    deaths.push(seen ? (seen.at - died) / 1000 : null);

    await sleep(Math.max(0, until - Date.now()));
    // Nobody else was taken for gone.
    const last = events.filter((e) => e.kind === "rt" && e.event === "call:group_state" && e.payload.call_id === callId).pop();
    const on = last.payload.people.filter((p) => p.state === "JOINED").length;
    const at = Date.now();
    await ask("end", host, (c, who) => service.endForAll(c, { id: callId, ...who }));
    await sleep(2_000);
    const told = new Set(events.filter((e) => e.event === "call:group_ended" && e.payload.call_id === callId).map((e) => e.userId)).size;
    await Promise.all(beats);
    return { on, told, end_told_ms: toldAfter(callId, at, (e) => e.event === "call:group_ended") };
  }

  const done = (await Promise.all(chats.map(oneCall))).filter(Boolean);
  await sleep(3_000);
  clearInterval(serving);
  await Promise.all(workers.map((w) => w.close()));

  const ms = (xs) => ({ asked: xs.length, p50: pct(xs, 50), p95: pct(xs, 95), max: Math.max(0, ...xs) });
  const pool = held.get(meta.slug) || { max: 0, waits: [], timeouts: 0 };
  const result = {
    group_calls: calls,
    people_each: size,
    minutes,
    requests_ms: Object.fromEntries(Object.entries(took).map(([k, xs]) => [k, ms(xs)])),
    an_answer_is_known_by_all_ms: { p50: pct(known.filter((x) => x !== null), 50), p95: pct(known.filter((x) => x !== null), 95), max: Math.max(0, ...known) },
    a_ring_ends_late_by_s: rings.map((x) => round(x, 2)),
    a_dead_page_is_noticed_after_s: deaths.map((x) => round(x, 1)),
    people_on_each_call_at_the_end: done.map((d) => d.on),
    told_of_the_end: done.map((d) => d.told),
    the_end_is_known_by_all_ms: done.map((d) => d.end_told_ms),
    rooms_left_open: sfu.open.size,
    refused_or_failed: problems,
    pool: { budget: tools.poolMax, max_held: pool.max, checkouts: pool.waits.length, wait_ms_p95: pct(pool.waits, 95), wait_ms_max: Math.max(0, ...pool.waits), acquire_timeouts: pool.timeouts },
  };
  result.ok = done.length === calls && !problems.length && pool.timeouts === 0 && sfu.open.size === 0
    && rings.every((x) => x !== null && x <= 5) && deaths.every((x) => x !== null && x <= 80)
    && done.every((d) => d.on === size - 1 && d.told === size);
  say(JSON.stringify(result, null, 2));
  return result;
}

module.exports = { runGroups };
