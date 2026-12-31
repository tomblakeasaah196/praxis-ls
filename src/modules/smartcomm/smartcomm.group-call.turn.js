/**
 * Smart Comms group calls: one change of one call, from the lock to what
 * everybody is told (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.4, §3.5).
 *
 * `turn(client, { callId }, fn)` is the only way a group call changes. It takes
 * the locks, gives `fn` the call and its people as they are now, asks the rules
 * what follows from the change (somebody's ring ran out, nobody is left, the
 * one-to-one call it grew from is over), writes that too, and tells people once
 * all of it is saved. So whoever acts and whoever was a moment late, the clock
 * included, see the same call and never half a change.
 *
 * THE ORDER OF THE LOCKS, always: people (sorted), the one-to-one call, the
 * group. A one-to-one call that ends takes its own row first and then the
 * group's (`directEnded`), which is the same order.
 *
 * THE CALL SERVER IS NEVER ASKED WHILE A LOCK IS HELD. What it has to do waits
 * for the commit (`t.later`), and if it cannot, the clock's next look repairs
 * it: everybody in a room who is not on the call is taken out, and rights that
 * differ are set again.
 *
 * A TURN SEES EVERYBODY ON THE CALL, whoever set it off: it runs as the system
 * (shared/db/viewer.js), or a rule about who may see whom (the company wall)
 * could make a call look emptier than it is and end it. Who may act was settled
 * before, by the reader's own reads, and what a turn returns is for the code
 * that asked and never for a person: an answer is read again as the reader.
 */
"use strict";

const callRepo = require("./smartcomm.call.repo");
const repo = require("./smartcomm.group-call.repo");
const rules = require("./smartcomm.group-call.rules");
const tell = require("./smartcomm.group-call.tell");
const ring = require("./smartcomm.group-call.ring");
const room = require("./smartcomm.room.service");
const clock = require("./smartcomm.call.clock");
const presence = require("./smartcomm.presence");
const events = require("./smartcomm.events");
const { isGroup, isLive } = require("./smartcomm.call.vocab");
const { emitEvent, audit, resolveActorId } = require("../../shared/events/emit");
const { atomically, afterCommit } = require("../../shared/db/tx");
const viewers = require("../../shared/db/viewer");
const { logger } = require("../../config/logger");

const calls = () => require("./smartcomm.call.service");
const cref = (id) => `comms_call:${id}`;
/** Once what is being written is saved, and like the turn itself for everybody. */
const onceSaved = (client, fn) => afterCommit(client, () => viewers.asSystem(client, fn));

/** A turn under way. Everything it changes is on `t`, and nothing outside it. */
function begin(client, { call, direct, people, now, actorId, where }) {
  const t = {
    client, where, actorId, now, people,
    call: { ...call },
    wasStatus: call.status,
    /** The one-to-one call it grew from, while that one is still on. */
    direct: isLive(direct) ? direct : null,
    /** What is written on the call's row at the end of the turn. */
    fields: {},
    /** Whose state changed: they are told once more, even if it took them out. */
    touched: new Set(),
    changed: false,
    ending: null,
    afterwards: [],
  };
  t.person = (userId) => t.people.find((p) => p.user_id === userId) || null;
  t.read = async () => { t.people = await repo.peopleOf(client, t.call.call_id); };
  t.set = async (userId, patch) => {
    await repo.setPerson(client, { callId: t.call.call_id, userId, ...patch });
    t.touched.add(userId);
    t.changed = true;
    await t.read();
  };
  t.add = async (person) => {
    await repo.addPerson(client, { callId: t.call.call_id, ...person });
    t.touched.add(person.userId);
    t.changed = true;
    await t.read();
  };
  t.change = (fields) => {
    Object.assign(t.fields, fields);
    Object.assign(t.call, fields);
    t.changed = true;
  };
  /** Once it is saved, and in this order after everybody has the new state. */
  t.later = (fn) => { t.afterwards.push(fn); };
  t.notice = (what, { by = null, who = null } = {}) => {
    t.later(() => tell.notice(client, t.call.call_id, { what, by, who, ...where }));
  };
  t.record = (action, { before = null, after = null, metadata = null } = {}) => audit(client, {
    actorUserId: t.actorId, action, moduleKey: events.MODULE, entityRef: cref(t.call.call_id), before, after, metadata,
  });
  return t;
}

/**
 * Change one group call. `lock`: the people whose other calls this looks at or
 * changes. Null when there is no such group; `t.over` when it had already ended,
 * and then `fn` was not run.
 */
async function turn(client, { callId, lock = [], actor = null, tenantMeta = null, env = "live" }, fn) {
  return viewers.asSystem(client, () => atomically(client, async () => {
    if (lock.length) await callRepo.lockPeople(client, lock);
    const seen = await callRepo.findCall(client, callId);
    if (!isGroup(seen)) return null;
    const direct = seen.from_call_id ? await repo.lockCall(client, seen.from_call_id) : null;
    const call = await repo.lockCall(client, callId);
    const t = begin(client, {
      call, direct,
      people: await repo.peopleOf(client, callId),
      now: await repo.clockMs(client),
      actorId: actor ? await resolveActorId(client, actor.user_id) : null,
      where: { tenantMeta, env },
    });
    t.over = !isLive(call);
    if (t.over) return t;
    t.out = await fn(t);
    await settle(t);
    return t;
  }));
}

/** What follows from the change, written with it; then who is told. */
async function settle(t) {
  for (const userId of rules.ringsOver(t.people, t.now)) await missed(t, userId);
  const v = rules.verdict(t.call, t.people, { now: t.now, direct: t.direct });
  for (const userId of v.late) await gone(t, userId, { state: "LEFT" });
  if (v.endDirect) await endDirect(t);
  const end = t.ending || v.end;
  if (end) return finish(t, end);
  const { client, where, call: { call_id: callId } } = t;
  if (t.changed) {
    t.call = await repo.changeCall(client, { callId, fields: t.fields });
    await onceSaved(client, () => tell.state(client, callId, { also: [...t.touched], ...where }));
  }
  for (const fn of t.afterwards) await onceSaved(client, fn);
  if (t.changed && !t.call.from_call_id) await onceSaved(client, () => tell.progress(client, callId, where));
  await onceSaved(client, () => clock.schedule("group", {
    callId, ...where,
    delayMs: v.nextAt - t.now + clock.GRACE_MS,
    jobId: `callclock-group-${callId}-${t.call.people_rev}-${Math.ceil(v.nextAt / 1000)}`,
  }));
  return t;
}

/* ── What happens to one person ─────────────────────────────────────────── */

/** Their devices stop ringing, and a quiet line takes the ring's place. */
function stopRing(t, person, outcome) {
  if (person.state !== "RINGING") return;
  const { call_id: callId } = t.call;
  t.later(() => ring.enqueueCancel({ callId, userId: person.user_id, invitedAt: person.invited_at, outcome, ...t.where }));
}

/** They are being called, from now: on every screen, and on a locked phone. */
function startRing(t, userId) {
  const { client, where, call: { call_id: callId } } = t;
  t.later(async () => {
    const p = await repo.personOn(client, { callId, userId });
    if (!p || p.state !== "RINGING") return;
    await tell.ringing(client, callId, { userIds: [userId], ...where });
    await ring.enqueueRing({ callId, userId, invitedAt: p.invited_at, ...where });
  });
}

/** What the ring says has changed (whether the call is recorded): once more on
 *  every screen of theirs, and in silence in the place of the push that went out. */
function ringAgain(t, person) {
  const { client, where, call: { call_id: callId } } = t;
  t.later(async () => {
    await tell.ringing(client, callId, { userIds: [person.user_id], ...where });
    await ring.enqueueCorrection({ callId, userId: person.user_id, rev: t.call.people_rev, ...where });
  });
}

async function missed(t, userId) {
  const { client, call: { call_id: callId } } = t;
  stopRing(t, t.person(userId), "missed");
  await t.set(userId, { state: "MISSED" });
  t.later(() => ring.missedAlert(client, { callId, userId }));
}

/**
 * Somebody is no longer on the call. Their stay is over, what they were showing
 * is, and when they led the call somebody else does now.
 */
async function gone(t, userId, { state, at = null, outcome = "ended" }) {
  stopRing(t, t.person(userId), outcome);
  await repo.closeStays(t.client, { callId: t.call.call_id, userIds: [userId], at });
  await t.set(userId, { state, at });
  if (t.call.presenter_id === userId) t.change({ presenter_id: null });
  if (t.call.host_id === userId) {
    const next = rules.nextHost(t.call, t.people, userId);
    if (next) await lead(t, next);
  }
  if (t.call.next_host_id === userId) t.change({ next_host_id: null });
}

/** Somebody else leads the call. */
async function lead(t, userId, { by = null } = {}) {
  const before = t.call.host_id;
  if (before === userId) return;
  t.change({ host_id: userId, ...(t.call.next_host_id === userId ? { next_host_id: null } : {}) });
  await t.record(events.CALL_HOST_CHANGED, { before: { host_id: before }, after: { host_id: userId } });
  t.notice("host", { by, who: userId });
  t.later(() => applyRights(t.client, t.call.call_id));
}

/** What everybody in the room (or only these people) may send, as the call now
 *  says. Who the call server did not answer for is set again when they arrive, or
 *  by the clock. */
async function applyRights(client, callId, only = null) {
  const now = await tell.readState(client, callId);
  if (!now || !isLive(now.call)) return;
  const who = now.people.filter((p) => rules.inRoom(p) && (!only || only.includes(p.user_id)));
  await Promise.all(who.map((p) => setRights(now.call, p)));
}
async function setRights(call, person) {
  try {
    await room.setRights({ callId: call.call_id, userId: person.user_id, rights: room.rightsOf(call, person) });
  } catch (err) {
    logger.warn({ err, callId: call.call_id }, "group call: rights not set now, the clock's next look sets them");
  }
}

/**
 * Out of the room, for a person the call has let go. For a request: start it and
 * do not wait (`letOut`). Their page leaves at the word of the call, and the call
 * server may then need its three seconds to notice that nobody is there.
 */
async function putOut(callId, userId) {
  try {
    await room.remove({ callId, userId });
  } catch (err) {
    logger.warn({ err, callId }, "group call: somebody was not taken out of the room now, the clock's next look does it");
  }
}

/** The same without holding up whoever pressed the button. It never rejects. */
const letOut = (callId, userId) => { void putOut(callId, userId); };

/* ── The end ────────────────────────────────────────────────────────────── */

/** The one-to-one call it grew from is over: its two people are here now. */
async function endDirect(t) {
  if (!t.direct) return;
  const { client, where } = t;
  const closed = await calls().closeRow(client, {
    id: t.direct.call_id, fromStatus: "IN_CALL", status: "ENDED", reason: "became_group",
  });
  t.direct = null;
  t.later(() => calls().announceEnd(client, closed, { fromStatus: "IN_CALL", ...where }));
}

/** How long people talked, from the second person's arrival, at most the whole. */
const lengthOf = (call, now) => (call.connected_at
  ? Math.max(0, Math.min(rules.LIMITS.callS, Math.round((now - new Date(call.connected_at).getTime()) / 1000))) : 0);

/** The call is over for everybody at once, and its room is closed. */
async function finish(t, { status, reason }) {
  const { client, where, call: { call_id: callId } } = t;
  const asked = t.people.filter((p) => p.state === "RINGING" || p.state === "BUSY");
  for (const p of asked) {
    stopRing(t, p, "missed");
    t.later(() => ring.missedAlert(client, { callId, userId: p.user_id }));
  }
  await repo.closePeople(client, callId);
  const before = t.call;
  const tookPlace = status === "ENDED" || status === "FAILED";
  // What the turn had changed on the row goes into the same write as its end.
  const fields = {
    ...t.fields, people_rev: Number(before.people_rev) + 1, end_reason: reason, presenter_id: null,
    ...(tookPlace ? { ended_at: new Date(t.now).toISOString(), duration_seconds: lengthOf(before, t.now) } : {}),
  };
  delete fields.status;
  t.call = await callRepo.transition(client, { callId, fromStatus: t.wasStatus, status, fields });
  const action = status === "ENDED" ? events.CALL_ENDED : events.CALL_CLOSED;
  await emitEvent(client, { eventTypeKey: action, moduleKey: events.MODULE, entityRef: cref(callId), actorUserId: t.actorId });
  await t.record(action, { before, after: t.call, metadata: { people: t.people.filter((p) => p.joined_at).length } });

  await onceSaved(client, () => tell.state(client, callId, where));
  for (const fn of t.afterwards) await onceSaved(client, fn);
  await onceSaved(client, () => closeRoom(callId, where));
  if (!t.call.from_call_id) await onceSaved(client, () => tell.progress(client, callId, where));
  await onceSaved(client, () => ended(t.call, where));
  logger.info({ callId, status, reason }, "group call: terminal");
  return t;
}

/** What is counted, what is forgotten, and the record's deadline, as with two. */
async function ended(call, where) {
  const count = (field, by = 1) => calls().countCall(call, field, { slug: tell.slugOf(where), env: where.env, by });
  if (calls().TERMINAL_COUNTERS[call.status]) await count(calls().TERMINAL_COUNTERS[call.status]);
  if (call.connected_at) {
    await count("answered_ended");
    await count("duration_sum", Number(call.duration_seconds) || 0);
    await require("./smartcomm.call.pipeline.service").scheduleDeadline({ callId: call.call_id, group: true, ...where });
  }
  try {
    const redis = require("../../config/redis").getClient();
    await presence.forgetGroup(redis, { slug: tell.slugOf(where), callId: call.call_id });
  } catch {
    /* @silent:storage it expires by itself. */
  }
}

/** Everybody out. A call server that does not answer is asked again by a job. */
async function closeRoom(callId, where) {
  try {
    await room.closeRoom(callId);
  } catch (err) {
    logger.warn({ err, callId }, "group call: the room could not be closed now, it is tried again");
    await clock.schedule("group-close", { callId, ...where, delayMs: 5_000, jobId: `callclock-gclose-${callId}` });
  }
}

/* ── From the other calls ───────────────────────────────────────────────── */

/**
 * A one-to-one call is over, in its own transaction (smartcomm.call.service),
 * while it was becoming a group. Before anybody answered, the ring stops. After,
 * the group goes on, without whoever hung up: they meant to leave.
 */
async function directEnded(client, call, { reason, actorUserId = null, ...where }) {
  if (reason === "became_group") return;
  const group = await repo.grownFrom(client, call.call_id);
  if (!group) return;
  await turn(client, { callId: group.call_id, actor: actorUserId ? { user_id: actorUserId } : null, ...where }, async (t) => {
    const left = actorUserId && t.person(actorUserId);
    if (t.call.status === "IN_CALL" && left && (left.state === "WAITING" || left.state === "JOINED")) {
      await gone(t, actorUserId, { state: "LEFT" });
      t.later(() => letOut(t.call.call_id, actorUserId));
    }
  });
}

/**
 * This person is on a call now, so no other group rings them: it says on their
 * screen that it is there, and lets them end this one to join it. Each group in
 * a turn of its own, after the call they took is saved: two groups locked at
 * once could wait for each other.
 */
async function busyElsewhere(client, { userId, exceptId, ...where }) {
  for (const g of await repo.groupsOf(client, { userId, states: ["RINGING"], exceptId })) {
    await turn(client, { callId: g.call_id, ...where }, async (t) => {
      const me = t.person(userId);
      if (!me || me.state !== "RINGING") return;
      stopRing(t, me, "busy");
      await t.set(userId, { state: "BUSY" });
    });
  }
}

module.exports = { turn, gone, lead, startRing, ringAgain, stopRing, endDirect, applyRights, setRights, putOut, letOut, closeRoom, directEnded, busyElsewhere };
