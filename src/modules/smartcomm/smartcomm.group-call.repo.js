/**
 * Smart Comms group calls: the SQL (16530;
 * doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md §3.4).
 *
 * A group is a comms_call of kind GROUP. Its people are comms_call_participant,
 * and each time one of them comes in is a comms_call_stay. Every change of one
 * group is made under its row's lock (`lockCall`), and nothing here checks that:
 * smartcomm.group-call.turn.js is the one place that writes.
 *
 * Times are the database's (`clock_timestamp()`, not `now()`: a transaction that
 * waited for the lock would otherwise write the moment it began to wait).
 */
"use strict";

const { shownAvatarOfUser } = require("../../shared/people/shown-avatar");

/** The states that keep a place on the call (at most 8, guide §3.5). */
const PLACES = ["JOINED", "RINGING", "WAITING"];

/** NO KEY UPDATE: two changes of one call still go one after the other, and a
 *  recorded part of it, which only points at the row, does not wait. */
async function lockCall(client, callId) {
  const { rows } = await client.query("SELECT * FROM comms_call WHERE call_id = $1 FOR NO KEY UPDATE", [callId]);
  return rows[0] || null;
}

/** The database's clock, in ms, for everything decided under a lock. */
async function clockMs(client) {
  const { rows } = await client.query("SELECT (date_part('epoch', clock_timestamp()) * 1000)::bigint AS ms");
  return Number(rows[0].ms);
}

async function insertGroup(client, {
  callId, groupId, callerId, fromCallId = null, recordingOn = false, callerApp = 0,
}) {
  const { rows } = await client.query(
    `INSERT INTO comms_call (call_id, group_id, caller_id, host_id, kind, media, status, from_call_id, recording_on, caller_app)
     VALUES ($1, $2, $3, $3, 'GROUP', 'ROOM', 'RINGING', $4, $5, $6)
     RETURNING *`,
    [callId, groupId, callerId, fromCallId, recordingOn, callerApp],
  );
  return rows[0];
}

const PERSON = `
  p.call_id, p.user_id, p.seat, p.state, p.state_at, p.invited_by, p.invited_at, p.joined_at, p.app, p.ring_alerts, p.words_erased_at, p.removed_at,
  u.full_name AS name, ${shownAvatarOfUser("u")} AS avatar_ref,
  s.stay, s.in_room_at, s.left_at, s.created_at AS stay_at`;
const LAST_STAY = `
  LEFT JOIN LATERAL (SELECT * FROM comms_call_stay x WHERE x.call_id = p.call_id AND x.user_id = p.user_id
                      ORDER BY x.stay DESC LIMIT 1) s ON true`;

/** Everybody with a row on these calls, by seat, each with their last stay. */
async function peopleOf(client, callIds) {
  const ids = [].concat(callIds);
  if (!ids.length) return [];
  const { rows } = await client.query(
    `SELECT ${PERSON}
       FROM comms_call_participant p
       JOIN app_user u ON u.user_id = p.user_id
       ${LAST_STAY}
      WHERE p.call_id = ANY($1::uuid[])
      ORDER BY p.call_id, p.seat`,
    [ids],
  );
  return rows;
}

/** One person's row on one call, with their last stay and their relay token. */
async function personOn(client, { callId, userId }) {
  const { rows } = await client.query(
    `SELECT ${PERSON}, p.turn_token
       FROM comms_call_participant p
       JOIN app_user u ON u.user_id = p.user_id
       ${LAST_STAY}
      WHERE p.call_id = $1 AND p.user_id = $2`,
    [callId, userId],
  );
  return rows[0] || null;
}

/** A person's first row on a call. The seat is the next one that was never used. */
async function addPerson(client, { callId, userId, state, invitedBy = null, app = 0, turnToken = null }) {
  await client.query(
    `INSERT INTO comms_call_participant (call_id, user_id, seat, state, state_at, invited_by, invited_at, joined_at, app, turn_token)
     SELECT $1, $2, 1 + COALESCE(max(seat), 0), $3, clock_timestamp(), $4, clock_timestamp(),
            CASE WHEN $3 = 'JOINED' THEN clock_timestamp() END, $5, $6
       FROM comms_call_participant WHERE call_id = $1`,
    [callId, userId, state, invitedBy, app, turnToken],
  );
}

/**
 * A person's row changes. `state` starts its own clock (`state_at`); `at` is for
 * somebody who left before anybody noticed. `asked` is being called again: the
 * same row, asked by somebody else, with its alerts counted from the start.
 * Whoever was taken out stays marked as that until they come in again: being
 * called once more and not answering opens nothing to them.
 */
async function setPerson(client, { callId, userId, state = null, at = null, asked = null, app = null, turnToken = null }) {
  await client.query(
    `UPDATE comms_call_participant SET
       state       = COALESCE($3, state),
       state_at    = CASE WHEN $3::text IS NULL OR $3 = state THEN state_at ELSE COALESCE($4::timestamptz, clock_timestamp()) END,
       joined_at   = CASE WHEN $3 = 'JOINED' THEN COALESCE(joined_at, clock_timestamp()) ELSE joined_at END,
       removed_at  = CASE $3 WHEN 'REMOVED' THEN COALESCE(removed_at, clock_timestamp()) WHEN 'JOINED' THEN NULL ELSE removed_at END,
       invited_by  = CASE WHEN $5::uuid IS NULL THEN invited_by ELSE $5::uuid END,
       invited_at  = CASE WHEN $5::uuid IS NULL THEN invited_at ELSE clock_timestamp() END,
       ring_alerts = CASE WHEN $5::uuid IS NULL THEN ring_alerts END,
       app         = COALESCE($6, app),
       turn_token  = COALESCE(turn_token, $7)
     WHERE call_id = $1 AND user_id = $2`,
    [callId, userId, state, at, asked, app, turnToken],
  );
}

const LAST_POSSIBLE_STAY = 99;

/** Every stay of everybody on this call, in the order they came in. */
async function staysOf(client, callId) {
  const { rows } = await client.query(
    `SELECT user_id, stay, created_at, first_in_room_at, in_room_at, left_at, parts_declared, completed_at
       FROM comms_call_stay WHERE call_id = $1 ORDER BY user_id, stay`,
    [callId],
  );
  return rows;
}

/**
 * One stay's recording is in: how many parts it has. Again with the same number
 * is the same answer; with another one nothing is written, and the first stands.
 */
async function declareStay(client, { callId, userId, stay, parts }) {
  const { rows } = await client.query(
    `UPDATE comms_call_stay SET parts_declared = $4, completed_at = COALESCE(completed_at, clock_timestamp())
      WHERE call_id = $1 AND user_id = $2 AND stay = $3 AND (parts_declared IS NULL OR parts_declared = $4)
      RETURNING *`,
    [callId, userId, stay, parts],
  );
  return rows[0] || null;
}

/** Coming in: the stay before this one is over, and a new one begins. The 99th
 *  is used again, which only a page gone wrong could ever reach. */
async function openStay(client, { callId, userId }) {
  await closeStays(client, { callId, userIds: [userId] });
  const { rows } = await client.query(
    `INSERT INTO comms_call_stay (call_id, user_id, stay)
     SELECT $1, $2, LEAST(1 + COALESCE(max(stay), 0), $3) FROM comms_call_stay WHERE call_id = $1 AND user_id = $2
     ON CONFLICT (call_id, user_id, stay) DO UPDATE SET left_at = NULL, in_room_at = NULL, created_at = clock_timestamp()
     RETURNING stay`,
    [callId, userId, LAST_POSSIBLE_STAY],
  );
  return rows[0].stay;
}

/** The same page comes back into the stay it had: it has to arrive again, and its
 *  recording goes on, so what it had said about the end of it counts no more. When
 *  it first came in stays (`first_in_room_at`): its recording began then. */
async function reopenStay(client, { callId, userId, stay }) {
  await client.query(
    `UPDATE comms_call_stay SET left_at = NULL, in_room_at = NULL, created_at = clock_timestamp(), parts_declared = NULL, completed_at = NULL
      WHERE call_id = $1 AND user_id = $2 AND stay = $3`,
    [callId, userId, stay],
  );
}

/** Their page said, from inside the room, that it is there. */
async function enterStay(client, { callId, userId, stay }) {
  const { rowCount } = await client.query(
    `UPDATE comms_call_stay SET in_room_at = clock_timestamp(), left_at = NULL, first_in_room_at = COALESCE(first_in_room_at, clock_timestamp())
      WHERE call_id = $1 AND user_id = $2 AND stay = $3 AND in_room_at IS NULL`,
    [callId, userId, stay],
  );
  return rowCount > 0;
}

/** These people's open stays are over: everybody's, when nobody is named. */
async function closeStays(client, { callId, userIds = null, at = null }) {
  await client.query(
    `UPDATE comms_call_stay SET left_at = COALESCE($3::timestamptz, clock_timestamp())
      WHERE call_id = $1 AND left_at IS NULL AND ($2::uuid[] IS NULL OR user_id = ANY($2::uuid[]))`,
    [callId, userIds, at],
  );
}

/** The call is over for everybody on it: who was on it left, and who was still
 *  being asked missed it. */
async function closePeople(client, callId) {
  await closeStays(client, { callId });
  await client.query(
    `UPDATE comms_call_participant
        SET state = CASE WHEN state IN ('RINGING','BUSY') THEN 'MISSED' ELSE 'LEFT' END, state_at = clock_timestamp()
      WHERE call_id = $1 AND state IN ('RINGING','BUSY','JOINED','WAITING')`,
    [callId],
  );
}

/** What changes on the call's own row, and one more on its counter. */
const CALL_COLUMNS = new Set([
  "host_id", "next_host_id", "presenter_id", "mics_locked", "connected_at", "status", "recording_on", "recording_on_at", "recording_on_by",
]);
async function changeCall(client, { callId, fields = {} }) {
  const set = [];
  const params = [callId];
  for (const [column, value] of Object.entries(fields)) {
    if (!CALL_COLUMNS.has(column)) throw new Error(`not a column a group call changes: ${column}`);
    params.push(value);
    set.push(`${column} = $${params.length}`);
  }
  const { rows } = await client.query(
    `UPDATE comms_call SET ${[...set, "people_rev = people_rev + 1"].join(", ")} WHERE call_id = $1 RETURNING *`,
    params,
  );
  return rows[0];
}

/** The live group that grew from a one-to-one call, or null. */
async function grownFrom(client, callId) {
  const { rows } = await client.query(
    "SELECT * FROM comms_call WHERE from_call_id = $1 AND status IN ('RINGING','IN_CALL')",
    [callId],
  );
  return rows[0] || null;
}

/** The live group of a conversation that everybody in it may join, or null. */
async function liveInChat(client, groupId) {
  const { rows } = await client.query(
    `SELECT * FROM comms_call
      WHERE group_id = $1 AND kind = 'GROUP' AND from_call_id IS NULL AND status IN ('RINGING','IN_CALL')
      ORDER BY started_at DESC LIMIT 1`,
    [groupId],
  );
  return rows[0] || null;
}

/** The conversation a call would start from. Locked, so two people who press at
 *  the same moment make one call; a message, which only points at it, does not
 *  wait. */
async function lockChat(client, groupId) {
  const { rows } = await client.query(
    "SELECT group_id, kind, name, status FROM comms_group WHERE group_id = $1 FOR NO KEY UPDATE",
    [groupId],
  );
  return rows[0] || null;
}

/** The members of a conversation the reader may see, and whether they still work here. */
async function chatMembers(client, groupId) {
  const { rows } = await client.query(
    `SELECT m.user_id, u.status = 'ACTIVE' AS active
       FROM comms_member m JOIN live.app_user u ON u.user_id = m.user_id
      WHERE m.group_id = $1`,
    [groupId],
  );
  return rows;
}

/** These colleagues, as the reader sees them: somebody they may not see is not here. */
async function colleagues(client, userIds) {
  const { rows } = await client.query(
    `SELECT user_id, full_name AS name, status = 'ACTIVE' AS active FROM live.app_user
      WHERE user_id = ANY($1::uuid[]) ORDER BY array_position($1::uuid[], user_id)`,
    [userIds],
  );
  return rows;
}

/**
 * Who of these people is on something already, or being rung for it: a
 * one-to-one call, or another group. Ids only, and asked as the system: their
 * call may be with somebody the reader does not see (the company wall).
 */
async function busyPeople(client, { userIds, exceptCallIds = [] }) {
  const { rows } = await client.query(
    `SELECT w.user_id FROM unnest($1::uuid[]) AS w(user_id)
      WHERE EXISTS (SELECT 1 FROM comms_call c
                     WHERE (c.caller_id = w.user_id OR c.callee_id = w.user_id) AND c.kind = 'DIRECT'
                       AND c.status IN ('RINGING','IN_CALL') AND NOT c.call_id = ANY($2::uuid[]))
         OR EXISTS (SELECT 1 FROM comms_call_participant p
                     WHERE p.user_id = w.user_id AND p.state IN ('JOINED','RINGING','WAITING') AND NOT p.call_id = ANY($2::uuid[]))`,
    [userIds, exceptCallIds],
  );
  return rows.map((r) => r.user_id);
}

/** This person's one-to-one calls that are not over, oldest first. */
async function openDirect(client, userId) {
  const { rows } = await client.query(
    `SELECT * FROM comms_call
      WHERE (caller_id = $1 OR callee_id = $1) AND kind = 'DIRECT' AND status IN ('RINGING','IN_CALL')
      ORDER BY call_id`,
    [userId],
  );
  return rows;
}

/** The live groups this person has a row on, in one of these states. */
async function groupsOf(client, { userId, states, exceptId = null }) {
  const { rows } = await client.query(
    `SELECT c.*, p.state AS my_state, p.invited_at AS my_invited_at
       FROM comms_call_participant p JOIN comms_call c ON c.call_id = p.call_id
      WHERE p.user_id = $1 AND p.state = ANY($2::text[]) AND c.status IN ('RINGING','IN_CALL')
        AND ($3::uuid IS NULL OR c.call_id <> $3)
      ORDER BY p.invited_at DESC`,
    [userId, states, exceptId],
  );
  return rows;
}

/** Is this person on this live group, with nobody having taken them out? For the
 *  connection of a page that holds only the call's key. */
async function onLiveGroup(client, { callId, userId }) {
  const { rows } = await client.query(
    `SELECT 1 FROM comms_call_participant p JOIN comms_call c ON c.call_id = p.call_id
      WHERE p.call_id = $1 AND p.user_id = $2 AND p.joined_at IS NOT NULL AND p.state <> 'REMOVED'
        AND c.status IN ('RINGING','IN_CALL')`,
    [callId, userId],
  );
  return rows.length > 0;
}

/** The groups on somebody's list of calls: those they were on or were asked to.
 *  Not one they were never rung for (do not disturb), as with two people. */
async function listForUser(client, userId, { limit = 50 } = {}) {
  const { rows } = await client.query(
    `SELECT c.*, CASE WHEN g.kind <> 'DIRECT' THEN g.name END AS channel_name, p.state AS my_state, p.joined_at AS my_joined_at,
            s.draft_status, s.update_available AS summary_update_available
       FROM comms_call_participant p
       JOIN comms_call c ON c.call_id = p.call_id
       JOIN comms_group g ON g.group_id = c.group_id
       LEFT JOIN comms_call_summary s ON s.call_id = c.call_id
      WHERE p.user_id = $1 AND NOT (p.state = 'DND' AND p.joined_at IS NULL)
      ORDER BY c.started_at DESC
      LIMIT $2`,
    [userId, Math.max(1, Math.min(200, limit))],
  );
  return rows;
}

/** What a group is called: the conversation it started from, or nothing when it
 *  grew from a one-to-one call (that conversation is the two people's own). */
async function chatName(client, call) {
  if (!call || call.from_call_id) return null;
  const { rows } = await client.query("SELECT name FROM comms_group WHERE group_id = $1", [call.group_id]);
  return (rows[0] && rows[0].name) || null;
}

/** Ring push number `alert` for one person, while they are still being rung by
 *  the same invitation: only the run that finds the counter there sends it. */
async function claimRing(client, { callId, userId, invitedAt, alert }) {
  const { rows } = await client.query(
    `UPDATE comms_call_participant p SET ring_alerts = $4 + 1
      WHERE p.call_id = $1 AND p.user_id = $2 AND p.state = 'RINGING'
        AND date_trunc('milliseconds', p.invited_at) = $3::timestamptz AND COALESCE(p.ring_alerts, 0) = $4
        AND EXISTS (SELECT 1 FROM comms_call c WHERE c.call_id = p.call_id AND c.status IN ('RINGING','IN_CALL'))
      RETURNING p.*`,
    [callId, userId, invitedAt, alert],
  );
  return rows[0] || null;
}

/** Of these calls, the ones that are still on: what the sweep compares the open
 *  rooms with. */
async function liveAmong(client, callIds) {
  if (!callIds.length) return { known: [], live: [] };
  const { rows } = await client.query(
    "SELECT call_id, status IN ('RINGING','IN_CALL') AS live FROM comms_call WHERE call_id = ANY($1::uuid[])", [callIds]);
  return { known: rows.map((r) => r.call_id), live: rows.filter((r) => r.live).map((r) => r.call_id) };
}

/** The group calls this person came in to, and the side they have there. */
async function sidesOfUser(client, userId) {
  const { rows } = await client.query(
    `SELECT p.call_id, 'p' || p.seat AS side
       FROM comms_call_participant p
      WHERE p.user_id = $1 AND p.joined_at IS NOT NULL`,
    [userId],
  );
  return rows;
}

module.exports = {
  sidesOfUser,
  PLACES,
  lockCall, clockMs, insertGroup, peopleOf, personOn, addPerson, setPerson,
  openStay, reopenStay, enterStay, closeStays, closePeople, staysOf, declareStay, changeCall,
  grownFrom, liveInChat, lockChat, chatMembers, colleagues, busyPeople, openDirect, groupsOf, onLiveGroup, listForUser, chatName,
  claimRing, liveAmong,
};
