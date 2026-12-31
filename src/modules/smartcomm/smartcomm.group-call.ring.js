/**
 * Smart Comms group calls: the ring on a locked phone, and what is left of one
 * nobody answered (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.9).
 *
 * As with two people, on the same queue and with the same cadence, but one job
 * per PERSON: eight people are rung, answer and are missed each on their own. A
 * push is claimed on that person's row for one invitation (`invited_at`), so a
 * queue that repeats itself rings nobody twice, and being called again rings
 * from the start.
 *
 * English like every server string; the service worker says it in the device's
 * language from `data`.
 */
"use strict";

const repo = require("./smartcomm.group-call.repo");
const tell = require("./smartcomm.group-call.tell");
const rules = require("./smartcomm.group-call.rules");
const { logger } = require("../../config/logger");

const REALERT_MS = 15_000;
const MAX_REALERTS = 4;
const JOB = Object.freeze({ ring: "group-ring", cancel: "group-cancel", correct: "group-recording" });

const calls = () => require("./smartcomm.call.service");

/** Never throws: the ring has gone out on every open screen either way. */
async function queue(name, data, opts) {
  if (!data.tenantMeta) return null;
  try {
    return await calls().enqueueRingJob(name, data, opts);
  } catch (err) {
    logger.warn({ err, callId: data.callId, name }, "group call: could not queue a push");
    return null;
  }
}

/** Alert 0 at once, each one after it a quarter of a minute later. */
const enqueueRing = ({ callId, userId, invitedAt, alert = 0, tenantMeta, env = "live" }) => {
  const when = new Date(invitedAt);
  return queue(JOB.ring, { callId, userId, invitedAt: when.toISOString(), alert, tenantMeta, env }, {
    jobId: `groupring-${callId}-${userId}-${when.getTime()}-${alert}`,
    delay: alert === 0 ? 0 : REALERT_MS,
  });
};

/** The ring of one person is over: `outcome` is what the line left behind says. */
const enqueueCancel = ({ callId, userId, invitedAt, outcome, tenantMeta, env = "live" }) => queue(
  JOB.cancel, { callId, userId, outcome, tenantMeta, env },
  { jobId: `groupcancel-${callId}-${userId}-${new Date(invitedAt).getTime()}` },
);

/** Whether the call is recorded has changed while it rings: `rev` is the state of
 *  the call that says it, so each change has a job of its own. */
const enqueueCorrection = ({ callId, userId, rev, tenantMeta, env = "live" }) => queue(
  JOB.correct, { callId, userId, tenantMeta, env }, { jobId: `groupcorrect-${callId}-${userId}-${rev}` },
);

const said = (name, chat) => (chat ? `${name || "A colleague"} is calling ${chat}` : `${name || "A colleague"} is calling you to a group call`);
const people = (n) => (n === 1 ? "1 person" : `${n} people`);

/** One ring push (the job's body), to every device of one person. */
async function ringPush(client, { callId, userId, invitedAt, alert = 0, tenantMeta = null, env = "live" }) {
  const claimed = await repo.claimRing(client, { callId, userId, invitedAt, alert });
  if (!claimed) return { pushed: false, reason: "no longer ringing, or already sent" };
  const now = await tell.readState(client, callId);
  const me = now && now.people.find((p) => p.user_id === userId);
  const left = me ? Math.ceil((rules.ringEndsAt(me) - Date.now()) / 1000) : 0;
  if (left <= 0) return { pushed: false, reason: "ring window over" };
  if (alert < MAX_REALERTS && left * 1000 > REALERT_MS) {
    void enqueueRing({ callId, userId, invitedAt, alert: alert + 1, tenantMeta, env });
  }
  const delivery = await sendRing(client, { now, me, left, alert });
  logger.info({ callId, userId, alert, sent: delivery && delivery.sent }, "group call: ring pushed");
  return { pushed: true, alert, delivery };
}

/** The push that went out says the wrong thing about the recording: this one takes
 *  its place, and makes no sound. */
async function ringCorrect(client, { callId, userId }) {
  const now = await tell.readState(client, callId);
  const me = now && now.people.find((p) => p.user_id === userId);
  if (!me || me.state !== "RINGING") return { pushed: false, reason: "no longer ringing" };
  if (me.ring_alerts === null) return { pushed: false, reason: "no ring was pushed" };
  const left = Math.ceil((rules.ringEndsAt(me) - Date.now()) / 1000);
  if (left <= 0) return { pushed: false, reason: "ring window over" };
  return { pushed: true, delivery: await sendRing(client, { now, me, left, alert: Number(me.ring_alerts), again: false }) };
}

/** The ring as a notification, for the `left` seconds it still has. `again` false
 *  replaces one that is there without a sound. */
function sendRing(client, { now, me, left, alert, again = true }) {
  const { call_id: callId } = now.call;
  const ring = tell.ringOf(now, me);
  return require("../../shared/push/push.service").sendToUser(client, {
    user_id: me.user_id,
    title: said(ring.from.name, ring.channel_name),
    body: `Incoming group call, ${people(ring.people)}. ${ring.recording_enabled ? "This call is recorded." : "This call is not recorded."}`,
    url: `/comms?ring=${callId}`,
    tag: `call:${callId}`,
    renotify: again,
    requireInteraction: true,
    vibrate: [...calls().RING_VIBRATE],
    urgency: "high",
    // Never delivered after the ring is over.
    ttl: left,
    timestamp: new Date(me.invited_at).getTime(),
    actions: [
      { action: "accept", title: "Join" },
      { action: "decline", title: "Decline" },
    ],
    data: {
      kind: "group_ring",
      call_id: callId,
      group_id: ring.group_id,
      channel_name: ring.channel_name,
      caller_id: ring.from.user_id,
      caller_name: ring.from.name,
      people: ring.people,
      expires_at: new Date(rules.ringEndsAt(me)).toISOString(),
      alert,
      recording: ring.recording_enabled,
    },
  });
}

const CANCEL_TITLES = Object.freeze({
  answered: () => "Answered on another device",
  missed: (name) => (name ? `Missed group call: ${name}` : "Missed group call"),
  // They are on another call now: this one goes on without ringing them.
  busy: () => "Group call in progress",
  ended: () => "Call ended",
});

/**
 * The ring is over for this person: a quiet line takes its place under the same
 * tag. Only when a ring did go out, or there is nothing to replace.
 */
async function ringCancel(client, { callId, userId, outcome = "ended" }) {
  const now = await tell.readState(client, callId);
  const me = now && now.people.find((p) => p.user_id === userId);
  if (!me) return { pushed: false, reason: "not on this call" };
  if (me.ring_alerts === null) return { pushed: false, reason: "no ring was pushed" };
  if (me.state === "RINGING") return { pushed: false, reason: "being called again" };
  const how = CANCEL_TITLES[outcome] ? outcome : "ended";
  const { from, group_id: groupId, channel_name: channelName } = tell.ringOf(now, me);
  const delivery = await require("../../shared/push/push.service").sendToUser(client, {
    user_id: userId,
    title: CANCEL_TITLES[how](from.name),
    body: "",
    url: groupId ? `/comms?channel=${groupId}` : "/comms",
    tag: `call:${callId}`,
    renotify: false,
    requireInteraction: false,
    urgency: "high",
    // A missed call is still worth reading hours later.
    ttl: how === "missed" ? 86_400 : 3_600,
    timestamp: Date.now(),
    data: { kind: "group_cancel", call_id: callId, group_id: groupId, channel_name: channelName, outcome: how, caller_name: from.name },
  });
  return { pushed: true, delivery };
}

/**
 * Somebody missed a call that is in none of their conversations: they were
 * asked from outside it, or into a call that grew from two people's own. For
 * everybody else the conversation itself says so, and counts it as unread.
 *
 * In the bell only: the phone already has the line that took the ring's place.
 */
async function missedAlert(client, { callId, userId }) {
  try {
    const now = await tell.readState(client, callId);
    const me = now && now.people.find((p) => p.user_id === userId);
    if (!me || me.state !== "MISSED") return false;
    if (!now.call.from_call_id && (await require("./smartcomm.repo").findMember(client, now.call.group_id, userId))) return false;
    const ring = tell.ringOf(now, me);
    const name = ring.from.name || "A colleague";
    await require("../notification/notification.service").notifyMany(client, [userId], {
      eventTypeKey: "comms.group_call_missed",
      title: `Missed group call: ${name}`,
      body: `${ring.channel_name ? `It came from ${ring.channel_name}. ` : ""}Open the call to see who was on it.`,
      about: { person: ring.from.name, at: new Date(me.invited_at).toISOString(), group: ring.channel_name },
      entityRef: `comms_call:${callId}`,
      category: "comms",
      url: `/comms/calls/${callId}`,
      silentFor: [userId],
    });
    return true;
  } catch (err) {
    logger.warn({ err, callId, userId }, "group call: the missed call was not put in the bell");
    return false;
  }
}

module.exports = { JOB, REALERT_MS, MAX_REALERTS, enqueueRing, enqueueCancel, enqueueCorrection, ringPush, ringCorrect, ringCancel, missedAlert };
