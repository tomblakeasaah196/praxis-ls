/**
 * Smart Comms group calls: what a person does
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.5, §3.7, §3.8).
 *
 * Start, join, answer, refuse, leave, call somebody else into it, and what the
 * host does: remove, mute, lock the microphones, name another host, end it for
 * everybody. Each of them is one turn of the call (smartcomm.group-call.turn.js),
 * which knows what follows from it; what happens with nobody pressing anything is
 * the clock's (smartcomm.group-call.clock.js).
 *
 * THE CALL SERVER COMES FIRST. A room is made before the call is written: when it
 * does not answer, nobody was rung for a call that cannot be heard.
 *
 * WHO MAY DO WHAT is read from the row that is locked, never from the page.
 */
"use strict";

const { randomUUID } = require("node:crypto");
const callRepo = require("./smartcomm.call.repo");
const repo = require("./smartcomm.group-call.repo");
const rules = require("./smartcomm.group-call.rules");
const reads = require("./smartcomm.group-call.reads");
const tell = require("./smartcomm.group-call.tell");
const room = require("./smartcomm.room.service");
const clock = require("./smartcomm.call.clock");
const groupClock = require("./smartcomm.group-call.clock");
const presence = require("./smartcomm.presence");
const calls = require("./smartcomm.call.service");
const events = require("./smartcomm.events");
const { turn, gone, lead, startRing, ringAgain, stopRing, endDirect, applyRights, putOut, closeRoom, busyElsewhere } = require("./smartcomm.group-call.turn");
const { isGroup, isDirectOf, isLive, APP_LEVELS, GROUP_CALL_CHATS } = require("./smartcomm.call.vocab");
const { emitEvent } = require("../../shared/events/emit");
const { atomically } = require("../../shared/db/tx");
const viewers = require("../../shared/db/viewer");
const companyWall = require("../../services/tenant/company-wall.service");
const { AppError } = require("../../utils/errors");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");

const refuse = {
  notFound: () => new AppError("NOT_FOUND", "Call not found", 404),
  over: () => new AppError("CALL_MOVED_ON", "This call has already ended", 409),
  full: () => new AppError("CALL_FULL", `This call is full (${config.GROUP_CALL_MAX_PEOPLE} people).`, 409),
  notHost: () => new AppError("NOT_HOST", "Only the host can do this.", 403),
  notOnIt: () => new AppError("NOT_ON_THIS_CALL", "Join this call first.", 409),
  removed: () => new AppError("CALL_REMOVED", "You were removed from this call.", 403),
  stillRinging: () => new AppError("CALL_STILL_RINGING", "Nobody has answered yet. Stay on the call you are on.", 409),
  onAnother: () => new AppError("ON_ANOTHER_CALL", "You are on another call", 409),
  // The same words for somebody who does not exist and for somebody this person
  // may not see (the company wall).
  cannotAdd: () => new AppError("CANNOT_ADD", "That person cannot be added to this call.", 422),
  cannotGrow: () => new AppError("CALL_CANNOT_GROW", "Finish the call on hold first, then add someone.", 409),
};

const newToken = () => require("./smartcomm.turn.service").newCallToken();
const placesAt = () => config.GROUP_CALL_MAX_PEOPLE;

/** Is there a call server, and is there room on it for one call more? */
async function assertCallServer() {
  if (!(await room.healthy())) throw room.unavailable();
  if ((await room.rooms()).length >= config.GROUP_CALL_MAX_LIVE) {
    throw new AppError("GROUP_CALLS_FULL", "All group calls are in use. Try again in a few minutes.", 409);
  }
}

/** The rows decide how many are on a call. The room lets in two more, because
 *  somebody who has just left can still be in it when the next one arrives. */
const makeRoom = (callId) => room.makeRoom({ callId, maxPeople: placesAt() + 2 });

/** The wall's own refusal, in a call's words. Only a CEO can meet it: nobody else
 *  sees the people it is about. Asked under the lock, of everybody. */
async function assertOneCompany(client, adding, already = []) {
  try {
    await viewers.asSystem(client, (c) => companyWall.assertOneSide(c, adding, already));
  } catch (err) {
    if (err.code !== "COMPANIES_APART") throw err;
    throw new AppError("COMPANIES_APART", "Your companies are kept apart, so one call cannot hold people of both.", 422);
  }
}

/* ── Calling people into it ─────────────────────────────────────────────── */

/**
 * What is known about these people before anything is locked, `{ id: why }`: who
 * is not rung whatever happens next. A preference that cannot be read stops
 * nobody (as with two people), and a colleague cannot be rung more than so often
 * in a minute, by anyone.
 */
async function whyNotRung(client, colleagues, env) {
  let prefs = {};
  try {
    prefs = await callRepo.callPrefsFor(client, colleagues.map((p) => p.user_id));
  } catch (err) {
    logger.warn({ err }, "group call: could not read the call preferences of who is called");
  }
  const why = {};
  for (const { user_id: id, active } of colleagues) {
    if (!active) why[id] = "inactive";
    else if (prefs[id] && prefs[id].do_not_disturb === true) why[id] = "dnd";
    else {
      try {
        await calls.assertCalleeNotFlooded(id, env);
      } catch (err) {
        if (err.code !== "RATE_LIMITED") throw err;
        why[id] = "too_many";
      }
    }
  }
  return why;
}

const STATE_FOR = Object.freeze({ dnd: "DND", busy: "BUSY", too_many: "MISSED" });

/**
 * Call these people, inside a turn: `not_rung` says who is not, and why. Nobody
 * is rung twice, and there is a place for everybody who is, or for none of them.
 */
async function callThem(t, { colleagues, why, by, exceptCallIds = [] }) {
  const { client, call: { call_id: callId } } = t;
  const wanted = colleagues.filter((p) => !repo.PLACES.includes((t.person(p.user_id) || {}).state));
  const busy = new Set(await repo.busyPeople(client, {
    userIds: wanted.map((p) => p.user_id), exceptCallIds: [callId, ...exceptCallIds],
  }));
  const reason = (p) => why[p.user_id] || (busy.has(p.user_id) ? "busy" : null);
  const rung = wanted.filter((p) => !reason(p));
  if (rules.placesTaken(t.people) + rung.length > placesAt()) throw refuse.full();
  for (const p of wanted) {
    if (why[p.user_id] === "inactive") continue;
    const state = STATE_FOR[reason(p)] || "RINGING";
    if (t.person(p.user_id)) await t.set(p.user_id, { state, asked: by, turnToken: newToken() });
    else await t.add({ userId: p.user_id, state, invitedBy: by, turnToken: newToken() });
    await t.record(events.CALL_PERSON_ADDED, { after: { user_id: p.user_id, state } });
    if (state === "RINGING") startRing(t, p.user_id);
    if (state === "MISSED") t.later(() => require("./smartcomm.group-call.ring").missedAlert(client, { callId, userId: p.user_id }));
  }
  return {
    rung: rung.map((p) => p.user_id),
    not_rung: wanted.filter(reason).map((p) => ({ user_id: p.user_id, name: p.name, why: reason(p) })),
  };
}

/** The colleagues asked for, as this person sees them: all of them, or a refusal. */
async function colleaguesOf(client, userIds) {
  const ids = [...new Set(userIds)];
  const found = await repo.colleagues(client, ids);
  if (found.length !== ids.length) throw refuse.cannotAdd();
  return found;
}

/* ── Starting one ───────────────────────────────────────────────────────── */

async function assertCallableChat(client, groupId, userId) {
  await calls.assertMember(client, groupId, userId);
  const chat = await require("./smartcomm.repo").getChannel(client, groupId);
  if (chat.kind === "DIRECT") {
    throw new AppError("NOT_A_GROUP_CHANNEL", "Group calls start from a group conversation.", 422);
  }
  if (chat.kind && !GROUP_CALL_CHATS.includes(chat.kind)) {
    throw new AppError("STAFF_CALLS_ONLY", "Group calls are for colleagues only.", 403);
  }
  if (chat.status && chat.status !== "ACTIVE") {
    throw new AppError("CHAT_ARCHIVED", "This conversation is archived.", 409);
  }
}

/** The one that is already on in this conversation: the page offers to join it. */
const alreadyRunning = (call) => new AppError(
  "GROUP_CALL_RUNNING", "A call is already going on in this conversation. Join it.", 409, { call_id: call.call_id },
);

/**
 * POST /calls/group: the call and its room, and everybody ticked is called.
 *
 * Whoever starts it is on it at once, alone; it is a call (`IN_CALL`) from the
 * moment a second person comes in. Nobody ticked is allowed: the conversation
 * shows that a call is on, and people join by themselves. It is recorded where
 * the company records, unless whoever starts it says no (`record`).
 */
async function start(client, { groupId, ring: ticked = [], record = true, actor, app, tenantMeta = null, env = "live" }) {
  const me = actor.user_id;
  const where = { tenantMeta, env };
  await assertCallableChat(client, groupId, me);
  const members = new Map((await repo.chatMembers(client, groupId)).map((m) => [m.user_id, m]));
  const ids = [...new Set(ticked)].filter((id) => id !== me);
  if (ids.some((id) => !members.has(id))) throw refuse.cannotAdd();
  if (ids.length > placesAt() - 1) throw refuse.full();
  await assertCallServer();
  const colleagues = await colleaguesOf(client, ids);
  const why = await whyNotRung(client, colleagues, env);
  const recordingOn = record !== false && await calls.recordingEnabled(client);

  const callId = randomUUID();
  await makeRoom(callId);
  let asked;
  try {
    asked = await atomically(client, async () => {
      await callRepo.lockPeople(client, [me, ...ids]);
      await repo.lockChat(client, groupId);
      const running = await repo.liveInChat(client, groupId);
      if (running) throw alreadyRunning(running);
      if ((await viewers.asSystem(client, (c) => repo.busyPeople(c, { userIds: [me] }))).length) {
        throw new AppError("CALLER_BUSY", "You are already on a call", 409);
      }
      await assertOneCompany(client, [me, ...ids]);
      await repo.insertGroup(client, { callId, groupId, callerId: me, callerApp: app, recordingOn });
      await repo.addPerson(client, { callId, userId: me, state: "JOINED", app, turnToken: newToken() });
      await repo.openStay(client, { callId, userId: me });
      const t = await turn(client, { callId, actor, ...where }, async (now) => {
        await started(now);
        return callThem(now, { colleagues, why, by: me });
      });
      return t.out;
    });
  } catch (err) {
    await closeRoom(callId, where);
    throw err;
  }
  await counted(client, callId, where);
  logger.info({ callId, rung: asked.rung.length }, "group call: started");
  return { ...(await entry(client, { callId, actor, ...where })), not_rung: asked.not_rung };
}

/** The first turn of a call: its event, its line in the audit, its clock. */
async function started(t) {
  const { client, call, where } = t;
  t.changed = true;
  await emitEvent(client, {
    eventTypeKey: events.CALL_STARTED, moduleKey: events.MODULE, entityRef: `comms_call:${call.call_id}`, actorUserId: t.actorId,
  });
  await t.record(events.CALL_STARTED, { after: call });
  t.later(() => groupClock.scheduleLook({ callId: call.call_id, ...where }));
}

async function counted(client, callId, where) {
  const call = await callRepo.findCall(client, callId);
  const to = { slug: tell.slugOf(where), env: where.env };
  await calls.countCall(call, "calls_started", to);
  await calls.countCall(call, "group_calls_started", to);
  await clock.markTenantActive(where.tenantMeta, where.env);
}

/* ── Coming in ──────────────────────────────────────────────────────────── */

/**
 * What a page needs to be on the call, and all it needs: a page that was
 * refreshed asks for nothing else. The pass is made from the row as it now is.
 */
async function entry(client, { callId, actor, ...where }) {
  const me = actor.user_id;
  const now = await tell.readState(client, callId);
  const mine = now && await repo.personOn(client, { callId, userId: me });
  if (!now || !isLive(now.call) || !mine || mine.state !== "JOINED") throw refuse.over();
  const [pass, relay, settings] = await Promise.all([
    room.passFor({ callId, userId: me, rights: room.rightsOf(now.call, mine) }),
    relayOf(now.call, mine),
    calls.callSettings(client),
  ]);
  const theirs = now.call.caller_id === me; // whether it is recorded is theirs to choose
  return {
    ...now.state,
    seat: mine.seat,
    stay: mine.stay,
    pass,
    // Null: the address the page itself is on (the controller writes it out).
    url: room.publicUrl(),
    relay,
    call_key: keyOf(callId, me, where),
    noise_suppression: settings.noise_suppression,
    recording_available: theirs && await calls.recordingEnabled(client),
  };
}

function keyOf(callId, userId, where) {
  const slug = tell.slugOf(where);
  return slug ? require("./smartcomm.call.key").issue({ callId, userId, slug, group: true }) : null;
}

/** The relay, on this person's own token. Good for what can be left of the call,
 *  and a minute. The company's relay-only choice hides one colleague's address
 *  from the other; in a group only our own server ever sees it. */
function relayOf(call, person, now = Date.now()) {
  const { waitingS, callS } = rules.LIMITS;
  const until = rules.endsAt(call) || new Date(call.started_at).getTime() + (waitingS + callS) * 1000;
  const ttlSeconds = Math.max(0, Math.ceil((until - now) / 1000)) + 60;
  return calls.iceForToken({ token: person.turn_token, ttlSeconds, relayOnly: false });
}

/** A fresh credential for the relay, for somebody on the call. */
async function relayFor(client, { id, actor }) {
  const { call, me } = await myPlace(client, { id, actor });
  if (!isLive(call) || me.state !== "JOINED") throw refuse.notFound();
  return relayOf(call, me);
}

/**
 * POST /calls/:id/join: answers a ring, joins from the conversation, comes back
 * after a refresh, or arrives from the one-to-one call that grew into this.
 *
 * `locked`: the page holds only the call's key, because Praxis is locked. It
 * comes back into the call it is on and into nothing else, and reads no name.
 */
async function join(client, { id, actor, app, stay = null, locked = false, tenantMeta = null, env = "live" }) {
  const me = actor.user_id;
  const where = { tenantMeta, env };
  const { call } = await reads.openTo(client, { id, actor });
  if (!isLive(call)) throw refuse.over();
  await makeRoom(id);

  const direct = call.from_call_id ? await callRepo.findCall(client, call.from_call_id) : null;
  const two = direct ? [direct.caller_id, direct.callee_id] : [];
  const { dropped, first } = await atomically(client, async () => {
    await callRepo.lockPeople(client, [me, ...two]);
    const gaveUp = await leaveOthers(client, { userId: me, call });
    const t = await turn(client, { callId: id, actor, ...where }, (now) => {
      if (locked && (now.person(me) || {}).state !== "JOINED") throw refuse.over();
      return comeIn(now, { me, app, stay });
    });
    if (!t || t.over) throw refuse.over();
    if (t.out.first && two.length) gaveUp.push(...await closeWaiting(client, two));
    return { dropped: gaveUp, first: t.out.first };
  });
  for (const closed of dropped) await calls.announceEnd(client, closed, { fromStatus: "RINGING", ...where });
  await busyElsewhere(client, { userId: me, exceptId: id, ...where });
  if (first) {
    await calls.countCall(call, "calls_answered", { slug: tell.slugOf(where), env });
    if (two.length) tell.move({ callId: id, fromCallId: call.from_call_id, userIds: two, ...where });
  }
  await clock.markTenantActive(tenantMeta, env);
  const mine = await entry(client, { callId: id, actor, ...where });
  return locked ? rules.nameless(mine) : mine;
}

/**
 * Nobody is on two calls. One they answered is theirs to end first (the page asks
 * and does it), and so is one they dialled; somebody who rings them, or waits for
 * them, reads what anybody reads who calls a person on a call.
 */
async function leaveOthers(client, { userId, call }) {
  return viewers.asSystem(client, async (c) => {
    const others = (await repo.openDirect(c, userId)).filter((d) => d.call_id !== call.from_call_id);
    const rings = (d) => d.status === "RINGING" && d.callee_id === userId;
    if (others.some((d) => !rings(d))) throw refuse.onAnother();
    if ((await repo.groupsOf(c, { userId, states: ["JOINED", "WAITING"], exceptId: call.call_id })).length) throw refuse.onAnother();
    return closeRings(c, others);
  });
}

const closeRings = async (client, rows) => {
  const closed = [];
  for (const d of rows) closed.push(await calls.closeRow(client, { id: d.call_id, ...calls.GAVE_UP_WAITING }));
  return closed;
};
/** Whoever waited for one of the two can no longer be put through. */
const closeWaiting = (client, two) => viewers.asSystem(client, async (c) => closeRings(c, await callRepo.callsWaitingFor(c, two)));

/** One person comes in: the turn's own part of `join`. */
async function comeIn(t, { me, app, stay }) {
  const { client, call } = t;
  const was = t.person(me);
  const { call_id: callId } = call;
  if (was && was.state === "REMOVED") throw refuse.removed();
  if (call.from_call_id) {
    if (!was) throw refuse.notFound();
    if (call.status === "RINGING" && !t.direct) throw refuse.over();
    // The two hear the group is on from their own call; before that, there is
    // nothing to come into.
    if (was.state === "WAITING" && call.status === "RINGING") throw refuse.stillRinging();
  }
  if (!(was && repo.PLACES.includes(was.state)) && rules.placesTaken(t.people) >= placesAt()) throw refuse.full();
  if (!was) {
    // Somebody of the other company came in while this one was asking: from now
    // on this call is not there for them, and that is what they read. The wall's
    // own words would say who is on it.
    await assertOneCompany(client, [me], t.people.map((p) => p.user_id)).catch((err) => {
      throw err.code === "COMPANIES_APART" ? refuse.notFound() : err;
    });
  }

  // The same page back in its own stay keeps it; anything else is a new one, and
  // whatever an older page says from now on is about a stay that is over.
  const samePage = was && was.state === "JOINED" && stay !== null && was.stay === stay;
  if (samePage) await repo.reopenStay(client, { callId, userId: me, stay });
  else await repo.openStay(client, { callId, userId: me });
  if (was) {
    stopRing(t, was, "answered");
    await t.set(me, { state: "JOINED", app, turnToken: newToken() });
  } else {
    await t.add({ userId: me, state: "JOINED", app, turnToken: newToken() });
  }

  // Whoever started it leads it again when they come back.
  const leads = t.person(t.call.host_id);
  const cameBack = me === call.caller_id && was && was.state !== "JOINED" && was.state !== "WAITING";
  if (cameBack || !leads || !["JOINED", "WAITING"].includes(leads.state)) await lead(t, me);

  const first = call.status === "RINGING" && (!!call.from_call_id || rules.inState(t.people, "JOINED").length > 1);
  if (first) t.change({ status: "IN_CALL", connected_at: new Date(t.now).toISOString() });
  return { first };
}

/* ── Going ──────────────────────────────────────────────────────────────── */

/**
 * This person's own place on a call. Read for everybody, not as the reader: going
 * is always allowed, also for somebody whose company changed during the call.
 * The answers built on it name nobody.
 */
async function myPlace(client, { id, actor }) {
  return viewers.asSystem(client, async (c) => {
    const call = await callRepo.findCall(c, id);
    if (!isGroup(call)) throw refuse.notFound();
    const me = await repo.personOn(c, { callId: id, userId: actor.user_id });
    if (!me) throw refuse.notFound();
    return { call, me, recording: await calls.recordingForCall(c, call) };
  });
}

/**
 * How the call and this person's place on it stand: numbers and states, and no
 * names. It is the answer to a page that says it is there, that it goes, or that
 * holds only the call's key because Praxis is locked.
 */
function standing({ call, me, recording }) {
  const until = isLive(call) && rules.endsAt(call);
  return {
    call_id: call.call_id,
    kind: "GROUP",
    status: call.status,
    end_reason: call.end_reason || null,
    rev: Number(call.people_rev),
    my_state: me.state,
    stay: me.stay || null,
    connected_at: call.connected_at || null,
    ends_at: until ? new Date(until).toISOString() : null,
    ended_at: call.ended_at || null,
    duration_seconds: call.duration_seconds ?? null,
    ...calls.recordingAnswer(call, recording),
    server_now: new Date().toISOString(),
  };
}
const whereIStand = async (client, who) => standing(await myPlace(client, who));

/**
 * POST /calls/:id/leave. `stay` is the page that says it: one that says so after
 * the person came back somewhere else changes nothing. `closing` is only a page
 * that closes, and may be a refresh: whether they are gone is looked at later.
 */
async function leave(client, { id, actor, stay = null, closing = false, tenantMeta = null, env = "live" }) {
  const me = actor.user_id;
  const where = { tenantMeta, env };
  const { call, me: mine } = await myPlace(client, { id, actor });
  if (closing) {
    if (mine.state === "JOINED" && (stay === null || stay === mine.stay)) {
      await groupClock.scheduleClosing({ callId: id, userId: me, stay: mine.stay, ...where });
    }
    return whereIStand(client, { id, actor });
  }
  const isPlaced = mine.state === "WAITING" || mine.state === "JOINED";
  if (isLive(call) && isPlaced && call.from_call_id && await leaveDirect(client, { call, actor, where })) {
    return whereIStand(client, { id, actor });
  }
  await turn(client, { callId: id, actor, ...where }, async (t) => {
    const p = t.person(me);
    if (p.state === "RINGING" || p.state === "BUSY") return gone(t, me, { state: "DECLINED" });
    if (p.state !== "JOINED" && p.state !== "WAITING") return null;
    if (stay !== null && p.stay !== stay) return null;
    return gone(t, me, { state: "LEFT" });
  });
  return whereIStand(client, { id, actor });
}

/** One of the two leaves while their own call is still on: they hang that one up,
 *  and the end of it takes them out of here in the same transaction. */
async function leaveDirect(client, { call, actor, where }) {
  const direct = await callRepo.findCall(client, call.from_call_id);
  if (!isLive(direct) || !isDirectOf(direct, actor.user_id)) return false;
  try {
    await calls.hangup(client, { id: direct.call_id, actor, ...where });
    return true;
  } catch (err) {
    // It ended at this very moment, as a call that became this one.
    if (err.code === "CALL_MOVED_ON") return false;
    throw err;
  }
}

/** POST /calls/:id/decline: "no" to a ring, on every device of theirs. */
async function decline(client, { id, actor, tenantMeta = null, env = "live" }) {
  const me = actor.user_id;
  await myPlace(client, { id, actor });
  await turn(client, { callId: id, actor, tenantMeta, env }, async (t) => {
    const p = t.person(me);
    // Answered on another device meanwhile: this one is late, and leaving is not
    // what was pressed.
    if (p.state === "JOINED" || p.state === "WAITING") throw refuse.over();
    if (p.state === "RINGING" || p.state === "BUSY") await gone(t, me, { state: "DECLINED" });
  });
  return whereIStand(client, { id, actor });
}

/* ── Being there ────────────────────────────────────────────────────────── */

/**
 * POST /calls/:id/alive, from inside the room: on arriving and every 20 seconds.
 * The first one of a stay writes that this person is in, and gives them their
 * rights once more: a pass lives ten minutes and can be older than a change.
 *
 * `here: false` says that this page's place is gone (it was taken out, or found
 * silent, or the person is on another device), and it asks to join again or not.
 */
async function alive(client, { id, actor, stay = null, tenantMeta = null, env = "live" }) {
  const me = actor.user_id;
  const where = { tenantMeta, env };
  const place = await myPlace(client, { id, actor });
  const onIt = ({ call, me: mine }) => isLive(call) && mine.state === "JOINED" && mine.stay === stay;
  const arriving = onIt(place) && (!place.me.in_room_at || place.me.left_at);
  if (onIt(place)) await heard({ callId: id, userId: me, ...where });
  if (arriving) await arrive(client, { id, actor, stay, where });
  const now = arriving ? await myPlace(client, { id, actor }) : place;
  return { ...standing(now), here: onIt(now) };
}

async function heard({ callId, userId, ...where }) {
  try {
    await presence.markOnGroup(require("../../config/redis").getClient(), { slug: tell.slugOf(where), callId, userId });
  } catch (err) {
    // Nobody is taken out while this cannot be read (smartcomm.group-call.clock.js).
    logger.debug({ err, callId }, "group call: a signal was not kept");
  }
}

async function arrive(client, { id, actor, stay, where }) {
  await turn(client, { callId: id, actor, ...where }, async (t) => {
    const p = t.person(actor.user_id);
    if (!p || p.state !== "JOINED" || p.stay !== stay) return;
    if (!(await repo.enterStay(client, { callId: id, userId: p.user_id, stay }))) return;
    t.changed = true;
    await t.read();
    t.later(() => applyRights(client, id, [p.user_id]));
  });
}

/* ── Somebody else into it ──────────────────────────────────────────────── */

/** POST /calls/:id/people. On a call of two people it makes a group of it (§3.7). */
async function add(client, { id, actor, userIds, app = 0, tenantMeta = null, env = "live" }) {
  const where = { tenantMeta, env };
  const ids = userIds.filter((u) => u !== actor.user_id);
  const call = await callRepo.findCall(client, id);
  if (isDirectOf(call, actor.user_id)) return grow(client, { call, actor, ids, app, where });
  const open = await reads.openTo(client, { id, actor });
  if (!isLive(open.call)) throw refuse.over();
  const colleagues = await colleaguesOf(client, ids);
  return addTo(client, { id, actor, colleagues, why: await whyNotRung(client, colleagues, env), where });
}

async function addTo(client, { id, actor, colleagues, why, where }) {
  const me = actor.user_id;
  const t = await turn(client, {
    callId: id, lock: [me, ...colleagues.map((p) => p.user_id)], actor, ...where,
  }, async (now) => {
    const p = now.person(me);
    if (!p || !["JOINED", "WAITING"].includes(p.state)) throw refuse.notOnIt();
    await assertOneCompany(client, colleagues.map((x) => x.user_id), now.people.map((x) => x.user_id));
    const asked = await callThem(now, { colleagues, why, by: me });
    for (const who of asked.rung) now.notice("added", { by: me, who });
    return asked;
  });
  if (!t || t.over) throw refuse.over();
  return answerTo(client, id, t.out);
}

/** The call as it now stands, and who could not be called. */
async function answerTo(client, id, { not_rung: notRung = [] } = {}) {
  const now = await tell.readState(client, id);
  if (!now) throw refuse.notFound();
  return { ...now.state, not_rung: notRung };
}

/**
 * Add Someone, on a call of two people: a group beside it, with the two of them
 * on their way in and the new person called. Their own call is not touched until
 * somebody answers. Pressed again, by either of the two, it adds to that group.
 */
async function grow(client, { call: direct, actor, ids, app, where }) {
  if (direct.status !== "IN_CALL") throw refuse.over();
  const two = [direct.caller_id, direct.callee_id];
  const otherId = two.find((u) => u !== actor.user_id);
  if (!ids.length || ids.includes(otherId)) throw refuse.cannotAdd();
  const colleagues = await colleaguesOf(client, ids);
  await assertOtherPageIsNew(client, { direct, otherId });
  const why = await whyNotRung(client, colleagues, where.env);

  const running = await repo.grownFrom(client, direct.call_id);
  if (running) return addTo(client, { id: running.call_id, actor, colleagues, why, where });
  if (colleagues.every((p) => why[p.user_id] === "dnd")) {
    throw new AppError("CALLEE_DND", "That person has calls on do not disturb", 409, {
      user_message: "That person is not taking calls right now. Send them a message instead.",
    });
  }
  if (colleagues.every((p) => why[p.user_id] === "inactive")) throw refuse.cannotAdd();
  await assertCallServer();
  const callId = randomUUID();
  await makeRoom(callId);
  let made;
  try {
    made = await atomically(client, async () => {
      await callRepo.lockPeople(client, [...two, ...ids]);
      const locked = await repo.lockCall(client, direct.call_id);
      if (locked.status !== "IN_CALL") throw refuse.over();
      // Both pressed it at the same moment: one group, and this one adds to it.
      const other = await repo.grownFrom(client, direct.call_id);
      if (other) return { id: other.call_id };
      await assertPlain(client, locked);
      await assertOneCompany(client, ids, two);
      await repo.insertGroup(client, {
        callId, groupId: direct.group_id, callerId: direct.caller_id, fromCallId: direct.call_id,
        // The caller chose for the whole of it (D11).
        recordingOn: await calls.recordingForCall(client, locked),
        callerApp: app && actor.user_id === direct.caller_id ? app : locked.caller_app,
      });
      for (const userId of two) await repo.addPerson(client, { callId, userId, state: "WAITING", turnToken: newToken() });
      const t = await turn(client, { callId, actor, ...where }, async (now) => {
        await started(now);
        return callThem(now, { colleagues, why, by: actor.user_id, exceptCallIds: [direct.call_id] });
      });
      return { id: callId, asked: t.out };
    });
  } catch (err) {
    await closeRoom(callId, where);
    throw err;
  }
  if (made.id !== callId) {
    await closeRoom(callId, where);
    return addTo(client, { id: made.id, actor, colleagues, why, where });
  }
  await counted(client, callId, where);
  logger.info({ callId, from: direct.call_id }, "group call: a call of two is becoming one");
  return answerTo(client, callId, made.asked);
}

/** Their page would be moved into something it does not know, in mid-sentence. */
async function assertOtherPageIsNew(client, { direct, otherId }) {
  const theirs = direct.caller_id === otherId ? direct.caller_app : direct.callee_app;
  if (Number(theirs || 0) >= APP_LEVELS.groupCalls) return;
  const name = (await calls.fullName(client, otherId)) || "The other person";
  throw new AppError("OTHER_APP_OLD", `${name} has an old version open, so nobody can be added to this call. After the call, ask them to press Reload.`, 409);
}

/** Neither of the two has a call on hold, this one or another. */
async function assertPlain(client, direct) {
  const held = require("./smartcomm.call.hold").heldSince;
  if (held(direct)) throw refuse.cannotGrow();
  const both = [direct.caller_id, direct.callee_id];
  const others = await viewers.asSystem(client, async (c) => (await Promise.all(both.map((u) => repo.openDirect(c, u)))).flat());
  if (others.some((d) => d.call_id !== direct.call_id && d.status === "IN_CALL")) throw refuse.cannotGrow();
}

/* ── The host ───────────────────────────────────────────────────────────── */

/** One change by whoever leads the call. */
async function asHost(client, { id, actor, ...where }, fn) {
  const open = await reads.openTo(client, { id, actor });
  if (!isLive(open.call)) throw refuse.over();
  const t = await turn(client, { callId: id, actor, ...where }, async (now) => {
    if (now.call.host_id !== actor.user_id) throw refuse.notHost();
    return fn(now);
  });
  if (!t || t.over) throw refuse.over();
  return t.out;
}

/** The person a host means has to be on the call now. */
function assertOn(t, userId) {
  const p = t.person(userId);
  if (!p) throw refuse.notFound();
  if (p.state !== "JOINED") throw new AppError("NOT_ON_THE_CALL_NOW", `${p.name} is not on this call now.`, 409);
}

/**
 * DELETE /calls/:id/people/:userId. The host takes somebody out, for good unless
 * they are added again. Whoever called somebody may also take that back while it
 * rings, host or not.
 */
async function remove(client, { id, userId, actor, tenantMeta = null, env = "live" }) {
  const where = { tenantMeta, env };
  const me = actor.user_id;
  if (userId === me) throw new AppError("USE_LEAVE", "Press Leave to go.", 422);
  const open = await reads.openTo(client, { id, actor });
  if (!isLive(open.call)) throw refuse.over();
  const t = await turn(client, { callId: id, actor, ...where }, async (now) => {
    const p = now.person(userId);
    const rung = p && (p.state === "RINGING" || p.state === "BUSY");
    if (now.call.host_id !== me && !(rung && p.invited_by === me)) throw refuse.notHost();
    if (!p) throw refuse.notFound();
    if (p.state === "REMOVED") return;
    const one = now.direct && isDirectOf(now.direct, userId);
    // Their own call is all there is so far: nothing here to take them out of.
    if (one && now.call.status === "RINGING") throw refuse.stillRinging();
    if (one) await endDirect(now);
    await gone(now, userId, { state: "REMOVED" });
    await now.record(events.CALL_PERSON_REMOVED, { before: { user_id: userId, state: p.state }, after: { user_id: userId, state: "REMOVED" } });
    now.later(() => putOut(id, userId));
    if (!rung) now.notice("removed", { by: me, who: userId });
    // Taken back before anybody answered: nobody else is being asked, and this
    // was not "no answer".
    if (now.call.from_call_id && now.call.status === "RINGING" && !rules.inState(now.people, "RINGING", "BUSY").length) {
      now.ending = { status: "CANCELLED", reason: "cancelled" };
    }
  });
  if (!t || t.over) throw refuse.over();
  return answerTo(client, id);
}

/** Mute one person. Only they can open their microphone again. */
async function mute(client, { id, userId, actor, tenantMeta = null, env = "live" }) {
  await asHost(client, { id, actor, tenantMeta, env }, async (t) => assertOn(t, userId));
  const done = await room.mute({ callId: id, userId });
  if (done) await tell.notice(client, id, { what: "muted", by: actor.user_id, who: userId, tenantMeta, env });
  return { call_id: id, muted: done ? [userId] : [] };
}

/** Mute everybody but the host. */
async function muteAll(client, { id, actor, tenantMeta = null, env = "live" }) {
  const ids = await asHost(client, { id, actor, tenantMeta, env }, async (t) => rules.inState(t.people, "JOINED")
    .map((p) => p.user_id).filter((u) => u !== actor.user_id));
  const done = await Promise.all(ids.map((userId) => room.mute({ callId: id, userId })));
  await tell.notice(client, id, { what: "muted_all", by: actor.user_id, tenantMeta, env });
  return { call_id: id, muted: ids.filter((_, i) => done[i]) };
}

/** Only the host speaks, or everybody may again. */
async function lock(client, { id, locked, actor, tenantMeta = null, env = "live" }) {
  await asHost(client, { id, actor, tenantMeta, env }, async (t) => {
    if (t.call.mics_locked === locked) return;
    t.change({ mics_locked: locked });
    t.notice(locked ? "locked" : "unlocked", { by: actor.user_id });
    t.later(() => applyRights(client, id));
  });
  return answerTo(client, id);
}

/** Somebody else leads now (`userId`), or when this host leaves (`next`, null to
 *  name nobody). */
async function setHost(client, { id, userId = null, next = undefined, actor, tenantMeta = null, env = "live" }) {
  await asHost(client, { id, actor, tenantMeta, env }, async (t) => {
    if (userId) {
      assertOn(t, userId);
      await lead(t, userId, { by: actor.user_id });
      return;
    }
    if (next && next !== actor.user_id) assertOn(t, next);
    t.change({ next_host_id: next === actor.user_id ? null : next });
  });
  return answerTo(client, id);
}

/** End for Everyone. Before a second person came it is a call taken back. */
async function endForAll(client, { id, actor, tenantMeta = null, env = "live" }) {
  await asHost(client, { id, actor, tenantMeta, env }, async (t) => {
    if (t.call.status === "RINGING") {
      t.ending = { status: "CANCELLED", reason: "cancelled" };
      return;
    }
    if (t.direct) await endDirect(t);
    t.ending = { status: "ENDED", reason: "ended_by_host" };
  });
  return answerTo(client, id);
}

/**
 * POST /calls/:id/record on a group: whoever started it decides whether it is
 * recorded, whoever leads it now. The rules are those of a call of two: both ways
 * until it is under way, then only on.
 *
 * While a call of two is becoming this one, the two of them are still talking on
 * their own, and that is the one being recorded: the choice is made there, with
 * its rules, and this one follows (`followDirect`).
 */
async function setRecording(client, { id, actor, on, tenantMeta = null, env = "live" }) {
  const where = { tenantMeta, env };
  const { call } = await reads.openTo(client, { id, actor });
  if (call.caller_id !== actor.user_id) {
    throw new AppError("NOT_CALLER", "Only the caller decides whether this call is recorded.", 403);
  }
  if (!isLive(call)) throw refuse.over();
  if (on && !(await calls.recordingEnabled(client))) throw calls.recordingOff();
  const direct = call.from_call_id ? await callRepo.findCall(client, call.from_call_id) : null;
  if (isLive(direct)) await calls.setRecording(client, { id: direct.call_id, actor, on, ...where });
  const t = await switchRecording(client, { id, actor, on, where });
  if (!t || t.over) throw refuse.over();
  return calls.recordingAnswer(t.call, on);
}

/** The group a call of two is becoming is recorded, or not, as that one now is. */
async function followDirect(client, { direct, actor, on, ...where }) {
  const group = await repo.grownFrom(client, direct.call_id);
  if (group) await switchRecording(client, { id: group.call_id, actor, on, where });
}

function switchRecording(client, { id, actor, on, where }) {
  return turn(client, { callId: id, actor, ...where }, async (t) => {
    if (t.call.recording_on === on) return;
    const during = t.call.status === "IN_CALL";
    if (!on && during) throw calls.recordingStaysOn();
    t.change({
      recording_on: on,
      recording_on_at: during ? new Date(t.now).toISOString() : null,
      recording_on_by: during ? actor.user_id : null,
    });
    if (during) {
      await emitEvent(client, {
        eventTypeKey: events.CALL_RECORDING_ON, moduleKey: events.MODULE, entityRef: `comms_call:${id}`, actorUserId: t.actorId,
      });
      await t.record(events.CALL_RECORDING_ON, { after: { recording_on: true } });
    }
    // Whoever is being called reads the right sentence before they answer.
    for (const p of rules.inState(t.people, "RINGING")) ringAgain(t, p);
    logger.info({ callId: id, on, during }, "group call: the caller set the recording");
  });
}

/** What a page may offer (GET /calls/capabilities): null when the company does
 *  not have group calls, and not available while the call server is away. */
async function capability(client) {
  const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = $1", ["group_calls"]);
  if (!rows[0] || rows[0].state !== "on") return null;
  return { available: await room.healthy(), max_people: placesAt() };
}

module.exports = {
  start, join, leave, decline, alive, add, remove, mute, muteAll, lock, setHost, endForAll, setRecording, followDirect,
  relayFor, capability, held: whereIStand,
};
