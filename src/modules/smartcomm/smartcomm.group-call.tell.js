/**
 * Smart Comms group calls: what people read about one, and who is told
 * (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.9).
 *
 * `call:group_state` always carries the whole call, never a change of it: a
 * page that missed one is right again with the next, and one that arrives late
 * is dropped by its `rev`. Everything goes to one person at a time, on all
 * their devices, and never to the room of a conversation: whoever is asked from
 * outside it must hear, and whoever may not see somebody on the call must not.
 *
 * What is sent is read after the change was saved, not handed over by it.
 */
"use strict";

const callRepo = require("./smartcomm.call.repo");
const repo = require("./smartcomm.group-call.repo");
const rules = require("./smartcomm.group-call.rules");
const { isLive, APP_LEVELS } = require("./smartcomm.call.vocab");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const viewers = require("../../shared/db/viewer");
const { config } = require("../../config/env");
const { logger } = require("../../config/logger");

const { inState, isIn, inRoom, endsAt } = rules;

const slugOf = (where) => (where.tenantMeta && where.tenantMeta.slug) || requestContext.getTenant();
const iso = (v) => (v ? new Date(v).toISOString() : null);

function send(where, userIds, event, payload) {
  const slug = slugOf(where);
  if (!slug) return;
  for (const userId of new Set(userIds)) realtime.publishToCommsUser(slug, userId, event, payload);
}

/** The whole of a call, as everybody on it reads it. `recording`: is it recorded
 *  (smartcomm.call.service.js recordingForCall). */
function stateOf(call, people, { chatName = null, recording = false, now = Date.now() } = {}) {
  return {
    call_id: call.call_id,
    kind: call.kind,
    rev: Number(call.people_rev),
    status: call.status,
    end_reason: call.end_reason || null,
    group_id: call.from_call_id ? null : call.group_id,
    channel_name: chatName,
    from_call_id: call.from_call_id || null,
    caller_id: call.caller_id,
    host_id: call.host_id,
    next_host_id: call.next_host_id || null,
    presenter_id: call.presenter_id || null,
    mics_locked: call.mics_locked === true,
    started_at: iso(call.started_at),
    connected_at: iso(call.connected_at),
    ends_at: isLive(call) ? iso(endsAt(call)) : null,
    ended_at: iso(call.ended_at),
    duration_seconds: call.duration_seconds === null || call.duration_seconds === undefined ? null : Number(call.duration_seconds),
    recording_enabled: recording,
    recording_on_at: recording ? iso(call.recording_on_at) : null,
    max_people: config.GROUP_CALL_MAX_PEOPLE,
    people: people.map((p) => ({
      user_id: p.user_id,
      name: p.name,
      avatar_ref: p.avatar_ref || null,
      seat: p.seat,
      state: p.state,
      in_room: inRoom(p),
      sees_screen: Number(p.app || 0) >= APP_LEVELS.screen,
      invited_by: p.invited_by || null,
      ...(p.state === "RINGING" ? { ring_ends_at: iso(rules.ringEndsAt(p)) } : {}),
    })),
    server_now: iso(now),
  };
}

/** One call and its people, read in that order: people newer than the counter
 *  are corrected by the next state, a counter newer than its people would not be. */
async function readState(client, callId) {
  const call = await callRepo.findCall(client, callId);
  if (!call) return null;
  const people = await repo.peopleOf(client, callId);
  const recording = await require("./smartcomm.call.service").recordingForCall(client, call);
  return { call, people, state: stateOf(call, people, { chatName: await repo.chatName(client, call), recording }) };
}

/** What ended, for everybody who has a place in it, DND included: their list of
 *  calls does not have it, but another screen of theirs may show the call. */
const endedOf = (s) => ({
  call_id: s.call_id, rev: s.rev, group_id: s.group_id, from_call_id: s.from_call_id,
  status: s.status, reason: s.end_reason, duration_seconds: s.duration_seconds, ended_at: s.ended_at,
});

/**
 * Tell everybody the call as it now stands: those on it, those being asked, and
 * once more whoever has just gone (`also`). A call that is over is said once, to
 * everyone who was ever part of it.
 */
async function state(client, callId, { also = [], ...where }) {
  const now = await readState(client, callId);
  if (!now) return null;
  if (!isLive(now.call)) {
    send(where, now.people.map((p) => p.user_id), "call:group_ended", endedOf(now.state));
  } else {
    const live = inState(now.people, "WAITING", "RINGING", "BUSY", "JOINED").map((p) => p.user_id);
    send(where, [...live, ...also], "call:group_state", now.state);
  }
  return now;
}

/** The ring, on every screen of the people being called. */
async function ringing(client, callId, { userIds, ...where }) {
  const now = await readState(client, callId);
  if (!now || !isLive(now.call)) return;
  for (const p of inState(now.people, "RINGING").filter((x) => userIds.includes(x.user_id))) {
    send(where, [p.user_id], "call:group_ringing", ringOf(now, p));
  }
}

/** Who calls (whoever asked this person), the group's name, how many are on it
 *  or being called, and whether it is recorded: the whole of it before the answer. */
function ringOf({ call, people, state: s }, person, now = Date.now()) {
  const from = people.find((p) => p.user_id === person.invited_by) || people.find((p) => p.user_id === call.caller_id);
  return {
    call_id: call.call_id,
    group_id: s.group_id,
    channel_name: s.channel_name,
    from: { user_id: from ? from.user_id : call.caller_id, name: (from && from.name) || null },
    people: inState(people, "JOINED", "RINGING", "WAITING").filter((p) => p.user_id !== person.user_id).length,
    recording_enabled: s.recording_enabled,
    ring_timeout_s: Math.max(0, Math.ceil((rules.ringEndsAt(person) - now) / 1000)),
  };
}

/**
 * One line for the people on the call: who added, removed or muted whom, locked
 * the microphones or leads now. `what` is a word the page turns into a sentence.
 */
async function notice(client, callId, { what, by = null, who = null, ...where }) {
  const people = await repo.peopleOf(client, callId);
  const one = (id) => {
    const p = id && people.find((x) => x.user_id === id);
    return p ? { user_id: p.user_id, name: p.name } : null;
  };
  // Somebody just removed reads that too, and by whom.
  const to = people.filter((p) => isIn(p) || (what === "removed" && p.user_id === who)).map((p) => p.user_id);
  send(where, to, "call:group_notice", { call_id: callId, what, by: one(by), who: one(who), at: Date.now() });
}

/** The two of a one-to-one call: come into the group now. */
const move = ({ callId, fromCallId, userIds, ...where }) => send(where, userIds, "call:group_move", {
  call_id: callId, from_call_id: fromCallId,
});

/* ── The line in the conversation ───────────────────────────────────────── */

const PROGRESS_MS = 2000;

/** "Call in progress, 4 people": what every member of the conversation reads. */
function progressOf({ call, people, state: s }) {
  const here = inState(people, "JOINED").sort((a, b) => a.seat - b.seat);
  return {
    call_id: call.call_id,
    group_id: call.group_id,
    live: isLive(call),
    status: call.status,
    recording_enabled: s.recording_enabled,
    started_at: s.started_at,
    people: here.length,
    // Not the same as eight less those on it: whoever is being called keeps one.
    places_left: rules.placesLeft(people, config.GROUP_CALL_MAX_PEOPLE),
    names: here.slice(0, 2).map((p) => p.name),
  };
}

/** Members who may see everybody on the call: the company wall hides a call with
 *  somebody hidden on it from the lists, so it must not be announced either. */
async function membersToTell(client, call, people) {
  const { rows } = await client.query(
    `SELECT m.user_id FROM comms_member m
      WHERE m.group_id = $1
        AND NOT (NOT m.user_id = ANY($2::uuid[]) AND live.company_wall_strangers(m.user_id) && $2::uuid[])`,
    [call.group_id, people.map((p) => p.user_id)],
  );
  return rows.map((r) => r.user_id);
}

async function sayProgress(client, callId, where) {
  await viewers.asSystem(client, async (c) => {
    const now = await readState(c, callId);
    // A call that grew from two people's own belongs to no conversation.
    if (!now || now.call.from_call_id) return;
    send(where, await membersToTell(c, now.call, now.people), "call:group_progress", progressOf(now));
  });
}

/**
 * At most one line per call every two seconds, and always the last one: eight
 * people arriving together are one line, not eight, on every member's phone.
 */
async function progress(client, callId, where) {
  try {
    const first = await require("../../config/redis").getClient()
      .set(`praxis:comms:group-progress:${callId}`, "1", "PX", PROGRESS_MS, "NX");
    if (first !== "OK") {
      const bucket = Math.floor(Date.now() / PROGRESS_MS);
      await require("./smartcomm.call.clock").schedule("group-progress", {
        callId, ...where, delayMs: PROGRESS_MS, jobId: `callclock-gprogress-${callId}-${bucket}`,
      });
      return;
    }
  } catch (err) {
    logger.debug({ err, callId }, "group call: the line in the conversation is sent without waiting");
  }
  await sayProgress(client, callId, where);
}

module.exports = { stateOf, readState, endedOf, ringOf, progressOf, state, ringing, notice, move, progress, sayProgress, slugOf, PROGRESS_MS };
