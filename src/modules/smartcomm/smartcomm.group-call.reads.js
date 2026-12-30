/**
 * Smart Comms group calls: every read of them, and who may make one
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.5, §3.8).
 *
 * A call may be read by whoever has a place in it, and by the members of the
 * conversation it was started from. One that grew from two people's own call is
 * nobody else's: only the people who were added. Everybody else gets the 404 of
 * a call that does not exist.
 *
 * A page that does not know what a group is (`app` below 2) is given none: it
 * would show a call with nobody on the other end and could not join it.
 */
"use strict";

const callRepo = require("./smartcomm.call.repo");
const repo = require("./smartcomm.group-call.repo");
const tell = require("./smartcomm.group-call.tell");
const { isGroup, isLive, APP_LEVELS } = require("./smartcomm.call.vocab");
const { mayRead } = require("./smartcomm.call.sides");
const { AppError } = require("../../utils/errors");

const calls = () => require("./smartcomm.call.service");
const notFound = () => new AppError("NOT_FOUND", "Call not found", 404);
const knowsGroups = (app) => Number(app || 0) >= APP_LEVELS.groupCalls;

/** This group, for somebody it is open to: `{ call, me }`, `me` null for a member
 *  of the conversation who was never asked. Anybody else: 404. */
async function openTo(client, { id, actor }) {
  const call = await callRepo.findCall(client, id);
  if (!isGroup(call)) throw notFound();
  const me = await repo.personOn(client, { callId: id, userId: actor.user_id });
  if (me) return { call, me };
  if (call.from_call_id) throw notFound();
  if (!(await require("./smartcomm.repo").findMember(client, call.group_id, actor.user_id))) throw notFound();
  return { call, me: null };
}

const byCall = (people) => {
  const map = new Map();
  for (const p of people) map.set(p.call_id, [...(map.get(p.call_id) || []), p]);
  return map;
};

/** What one person reads of a call: the whole of it, and their own place in it. */
function mine(call, people, userId, { chatName, recording }) {
  const me = people.find((p) => p.user_id === userId);
  const readable = mayRead(me);
  return {
    ...tell.stateOf(call, people, { chatName, recording }),
    // Not "being prepared": a call that is not recorded has no words to wait for.
    transcription_state: call.recording_on ? call.transcription_state || null : "NO_RECORDING",
    my_state: me ? me.state : null,
    may_join: isLive(call) && (!me || me.state !== "REMOVED"),
    // Its transcript and its summary: not for who never came in, or was taken out.
    may_read: readable,
    // Where its summary stands, as the list of two people's calls has it.
    ...(readable && call.draft_status ? {
      draft_status: call.draft_status === "SENDING" ? "PENDING_REVIEW" : call.draft_status,
      summary_update_available: call.summary_update_available === true,
    } : {}),
  };
}

/** GET /calls/:id. */
async function view(client, { id, actor, app }) {
  if (!knowsGroups(app)) throw notFound();
  const { call } = await openTo(client, { id, actor });
  const summary = isLive(call) ? null : await callRepo.getSummary(client, id);
  return one(client, summary ? {
    ...call, draft_status: summary.draft_status, summary_update_available: summary.update_available,
  } : call, actor.user_id);
}

/** The groups on somebody's list of calls. */
async function listFor(client, userId, options) {
  const rows = await repo.listForUser(client, userId, options);
  const people = byCall(await repo.peopleOf(client, rows.map((r) => r.call_id)));
  // One that goes on is recorded while the company records; one that is over was, or was not.
  const records = rows.some((r) => isLive(r) && r.recording_on) && await calls().recordingEnabled(client);
  return rows.map((r) => mine(r, people.get(r.call_id) || [], userId, {
    chatName: r.from_call_id ? null : r.channel_name, recording: r.recording_on === true && (records || !isLive(r)),
  }));
}

/** The group somebody is on; without one, the one that rings them; or null. */
async function current(client, userId) {
  const [on] = await repo.groupsOf(client, { userId, states: ["JOINED"] });
  const row = on || (await repo.groupsOf(client, { userId, states: ["RINGING"] }))[0];
  return row ? one(client, row, userId) : null;
}
const one = async (client, row, userId) => mine(row, await repo.peopleOf(client, row.call_id), userId, {
  chatName: await repo.chatName(client, row), recording: await calls().recordingForCall(client, row),
});

/** The group a one-to-one call is becoming, for the two people on it. */
async function growingFrom(client, callId, userId) {
  const row = await repo.grownFrom(client, callId);
  return row ? one(client, row, userId) : null;
}

/** GET /calls/ringing: the groups that ring this person now, as the event says it. */
async function ringing(client, userId) {
  const out = [];
  for (const row of await repo.groupsOf(client, { userId, states: ["RINGING"] })) {
    const now = await tell.readState(client, row.call_id);
    const me = now && now.people.find((p) => p.user_id === userId && p.state === "RINGING");
    if (!me) continue;
    const ring = tell.ringOf(now, me);
    if (ring.ring_timeout_s > 0) out.push({ ...ring, kind: "GROUP", status: now.call.status, ring_seconds_left: ring.ring_timeout_s });
  }
  return out;
}

/** The group calls among these rows of a conversation, with the people who were on them. */
async function withPeople(client, rows) {
  const people = byCall(await repo.peopleOf(client, rows.filter(isGroup).map((r) => r.call_id)));
  return rows.map((r) => (isGroup(r)
    ? {
      ...r,
      people: (people.get(r.call_id) || []).map((p) => ({
        user_id: p.user_id, name: p.name, avatar_ref: p.avatar_ref || null, seat: p.seat, state: p.state, joined_at: p.joined_at,
      })),
    }
    : r));
}

module.exports = { knowsGroups, openTo, view, listFor, current, growingFrom, ringing, withPeople };
