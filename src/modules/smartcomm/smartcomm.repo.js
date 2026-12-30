/**
 * Smart Comms repository (MOD-64). All SQL for channels, members, messages,
 * reactions, stars, reads, attachments, drafts and quick replies. Corporate
 * WhatsApp-style; no external social routing (PRD §11.5).
 */
"use strict";
const { insertOne, getById, page, updateOne, jsonbFields } = require("../../shared/db/query-helpers");
const { AppError } = require("../../utils/errors");
const { shownAvatarOfUser } = require("../../shared/people/shown-avatar");
const { config } = require("../../config/env");

// ── Channels (comms_group) ──
const insertChannel = (client, data) => insertOne(client, "comms_group", data);
const getChannel = (client, id) => getById(client, "comms_group", "group_id", id);

// The other member's avatar_ref, for DIRECT channels — lets the UI show the
// user's uploaded profile photo instead of a hashed-colour initials chip. NULL
// for every other kind (a group has no single "other" member).
/** The DIRECT partner's identity + presence, in one place. `partner_user_id`
 *  is what the phone icon and the live dot key on; `partner_last_seen_at` is
 *  the honest floor under the dot (guide §4.11 — the dot is the socket, and
 *  when the socket is gone this column says when they were last here). */
const PARTNER_SQL =
  "partner.user_id AS partner_user_id, partner.full_name AS partner_name, " +
  "partner.avatar_ref AS partner_avatar_ref, partner.last_seen_at AS partner_last_seen_at";
/** One lateral join per DIRECT row, not three correlated subqueries (calls
 *  audit D9). A group channel gets no partner (the WHERE is on g.kind). */
/** "Hide my last seen" (PR-6, audit G4) is a live preference: honoured here. */
const HIDDEN_LAST_SEEN =
  "EXISTS (SELECT 1 FROM live.user_preference hp WHERE hp.user_id = pm.user_id " +
  "  AND hp.section = 'calls' AND hp.key = 'hide_last_seen' AND hp.value = 'true'::jsonb)";
const PARTNER_JOIN =
  "LEFT JOIN LATERAL (SELECT u.user_id, u.full_name, " + shownAvatarOfUser("u") + " AS avatar_ref, " +
  "  CASE WHEN " + HIDDEN_LAST_SEEN + " THEN NULL ELSE p.last_seen_at END AS last_seen_at " +
  "  FROM comms_member pm JOIN app_user u ON u.user_id = pm.user_id " +
  "  LEFT JOIN comms_user_presence p ON p.user_id = pm.user_id " +
  "  WHERE g.kind = 'DIRECT' AND pm.group_id = g.group_id AND pm.user_id <> $1 LIMIT 1) partner ON true ";

/**
 * What counts as a MISSED call for the person it rang: the callee of a call
 * nobody picked up (NO_ANSWER), the caller gave up on while it rang
 * (CANCELLED), or that came while they were on another call (BUSY, owner
 * 29/12/2026). The same three the Calls list labels "Missed" on the callee's
 * side (client call-labels.ts). A call they DECLINED is not missed: they saw
 * it and chose. Missed calls count toward the conversation's unread badge
 * (owner decision, 8 Dec 2026), cleared by opening the conversation like a
 * message is.
 */
const MISSED_STATUSES = "('NO_ANSWER','CANCELLED','BUSY')";
/**
 * A group call this person was rung for and never joined counts the same
 * (16530): what became of THEM decides, not of the call, which may well have
 * gone on with the others. One that grew from two people's own call is in no
 * conversation and is not counted here: the bell says it.
 */
const MISSED_CALLS_SQL =
  "((SELECT COUNT(*)::int FROM comms_call c WHERE c.group_id = g.group_id AND c.callee_id = $1 " +
  "   AND c.status IN " + MISSED_STATUSES + " AND (m.last_read_at IS NULL OR c.started_at > m.last_read_at)) " +
  " + (SELECT COUNT(*)::int FROM comms_call c JOIN comms_call_participant cp ON cp.call_id = c.call_id AND cp.user_id = $1 " +
  "   WHERE c.group_id = g.group_id AND c.from_call_id IS NULL AND cp.state = 'MISSED' " +
  "     AND (m.last_read_at IS NULL OR cp.invited_at > m.last_read_at)))";

/**
 * The conversation list, newest ACTIVITY first, pinned chats above the rest.
 *
 * ── WHY NOT `g.updated_at` ──────────────────────────────────────────────────
 *
 * It ordered by `g.updated_at`, which a message was meant to bump. The bump was
 * `updateChannel(id, {})`, and `updateChannel` returns early on an empty field
 * set, so nothing ever moved it: a conversation stayed where it was created,
 * and the person who messaged you a minute ago sat below a group that last
 * spoke three weeks ago (tenant report, 8 Dec 2026). A call never touched it
 * either. Even fixed, `updated_at` also moves on a rename or a member change,
 * which is not activity a reader cares about.
 *
 * So the order is computed from what a person would call activity: the last
 * message, or the last call, whichever is newer, falling back to when the
 * conversation was made. WhatsApp's rule: pinned chats stay on top, and a
 * message or a call moves its chat to the top of the rest.
 */
/*
 * PAGED BY POSITION, NOT BY OFFSET (8 Dec 2026). The list showed the first 50
 * and stopped: a 51st conversation was unreachable, and the search box only
 * filtered the 50 already on screen. It pages now, and an OFFSET would page
 * badly here, because the order is live: a message into a conversation on page
 * three moves it to the top between two reads, every row below it shifts down
 * by one, and the next OFFSET skips the conversation on the boundary.
 *
 * So each row carries `list_cursor`, its place in the order (pinned, last
 * activity at full microsecond precision, id) as one opaque string, and
 * `?after=` that string starts the next page after that row wherever the rows
 * above it have moved. `?q=` matches the conversation's name, the DIRECT
 * partner's name and the topic, folded the way ⌘K folds, so "timothee" finds
 * "Timothée" on a page the reader has not loaded.
 */
const ACTIVITY_SQL = "GREATEST(lmt.created_at, lc.started_at, g.created_at)";
/** The company records its calls: the two switches of `recordingEnabled`. */
const COMPANY_RECORDS_SQL =
  "EXISTS (SELECT 1 FROM feature_state f JOIN setting s ON s.section = 'comms' AND s.key = 'call_recording' " +
  "  WHERE f.feature_key = 'call_recording' AND f.state = 'on' AND s.value ->> 'enabled' = 'true')";
/**
 * The group call going on in a conversation, for its "Call in progress" line and
 * its Join button: live, who is on it, and whether this reader may join (not
 * somebody the call has let go). Null when there is none. `last_call` stays what
 * it was, the last call of two people, which is all an older page can draw.
 */
const GROUP_CALL_SQL =
  "CASE WHEN gc.call_id IS NOT NULL THEN json_build_object(" +
  "  'call_id', gc.call_id, 'status', gc.status, 'started_at', gc.started_at, 'recording_enabled', gc.recording_on IS TRUE AND " + COMPANY_RECORDS_SQL + ", " +
  "  'people', (SELECT COUNT(*)::int FROM comms_call_participant cp WHERE cp.call_id = gc.call_id AND cp.state = 'JOINED'), " +
  `  'places_left', GREATEST(0, ${Number(config.GROUP_CALL_MAX_PEOPLE)} - (SELECT COUNT(*)::int FROM comms_call_participant cp ` +
  "     WHERE cp.call_id = gc.call_id AND cp.state IN ('JOINED', 'RINGING', 'WAITING'))), " +
  "  'names', (SELECT COALESCE(json_agg(n.full_name ORDER BY n.seat), '[]'::json) FROM (SELECT u.full_name, cp.seat " +
  "     FROM comms_call_participant cp JOIN app_user u ON u.user_id = cp.user_id " +
  "    WHERE cp.call_id = gc.call_id AND cp.state = 'JOINED' ORDER BY cp.seat LIMIT 2) n), " +
  "  'my_state', (SELECT cp.state FROM comms_call_participant cp WHERE cp.call_id = gc.call_id AND cp.user_id = $1), " +
  "  'may_join', NOT EXISTS (SELECT 1 FROM comms_call_participant cp " +
  "     WHERE cp.call_id = gc.call_id AND cp.user_id = $1 AND cp.state = 'REMOVED')) END";
/**
 * An auditor's conversation (SET-19): whether the auditor's access has ended,
 * which makes it read only, and until when it runs. NULL for any other kind.
 */
const AUDITOR_SQL =
  "(SELECT (NOT pa.is_active OR (pa.expires_at IS NOT NULL AND pa.expires_at <= now())) " +
  "   FROM comms_auditor_thread aut JOIN portal_access pa ON pa.portal_access_id = aut.portal_access_id " +
  "  WHERE aut.group_id = g.group_id) AS auditor_ended, " +
  "(SELECT pa.expires_at FROM comms_auditor_thread aut JOIN portal_access pa ON pa.portal_access_id = aut.portal_access_id " +
  "  WHERE aut.group_id = g.group_id) AS auditor_until";
const LIST_CURSOR_RE = /^([01])\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6})\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const escapeLike = (s) => String(s).replace(/[\\%_]/g, (m) => `\\${m}`);
const firstOf = (v) => (Array.isArray(v) ? v[0] : v);

function channelListFilters(q, params) {
  const where = [];
  const after = firstOf(q.after);
  if (after !== undefined && after !== null && after !== "") {
    const m = LIST_CURSOR_RE.exec(String(after));
    // A cursor this server did not write is a bad request, not "start again":
    // answering page one to it would hand the reader fifty duplicates.
    if (!m) throw new AppError("INVALID_CURSOR", "This list position is not one the server gave out", 400);
    params.push(Number(m[1]), m[2], m[3]);
    const [p, at, id] = [params.length - 2, params.length - 1, params.length];
    const t = `($${at}::timestamp AT TIME ZONE 'UTC')`;
    where.push(`(m.is_pinned::int < $${p} OR (m.is_pinned::int = $${p} AND (${ACTIVITY_SQL} < ${t} ` +
      `OR (${ACTIVITY_SQL} = ${t} AND g.group_id > $${id}::uuid))))`);
  }
  const term = String(firstOf(q.q) ?? "").trim().slice(0, 100);
  if (term) {
    params.push(`%${escapeLike(term)}%`);
    const n = params.length;
    where.push(`(search_fold(g.name) LIKE search_fold($${n}) OR search_fold(partner.full_name) LIKE search_fold($${n}) ` +
      `OR search_fold(g.topic) LIKE search_fold($${n}))`);
  }
  return where.map((w) => " AND " + w).join("");
}

async function listChannelsForUser(client, userId, q = {}) {
  const { limit, offset } = page(q);
  const params = [userId, limit, offset];
  const filters = channelListFilters(q, params);
  const { rows } = await client.query(
    "SELECT g.*, m.is_pinned, m.last_read_at, " +
      "  (SELECT COUNT(*)::int FROM comms_message x WHERE x.group_id = g.group_id AND x.deleted_at IS NULL " +
      "     AND (m.last_read_at IS NULL OR x.created_at > m.last_read_at) " +
      // An auditor's message has no sender_user_id (SET-19): `<> $1` is NULL for
      // it, and it would never count as unread.
      "     AND (x.sender_user_id <> $1 OR x.sender_portal_access_id IS NOT NULL)) " +
      "   + " + MISSED_CALLS_SQL + " AS unread, " +
      // An unread message that names the reader (@them or @all): the list's @
      // marker. Read against the same watermark as `unread`, so reading the
      // conversation clears both together.
      "  EXISTS (SELECT 1 FROM comms_message_mention mm JOIN comms_message x ON x.message_id = mm.message_id " +
      "     WHERE mm.user_id = $1 AND mm.group_id = g.group_id AND x.deleted_at IS NULL " +
      "       AND (m.last_read_at IS NULL OR x.created_at > m.last_read_at)) AS mention_unread, " +
      "  " + MISSED_CALLS_SQL + " AS missed_calls, " +
      "  " + PARTNER_SQL + ", " +
      "  " + ACTIVITY_SQL + " AS last_activity_at, " +
      AUDITOR_SQL + ", " +
      "  m.is_pinned::int::text || '|' || to_char(" + ACTIVITY_SQL + " AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US') " +
      "    || '|' || g.group_id::text AS list_cursor, " +
      "  CASE WHEN dc.call_id IS NULL THEN NULL ELSE json_build_object(" +
      "    'call_id', dc.call_id, 'caller_id', dc.caller_id, 'callee_id', dc.callee_id, 'status', dc.status, " +
      "    'duration_seconds', dc.duration_seconds, 'started_at', dc.started_at, " +
      "    'connected_at', dc.connected_at, 'end_reason', dc.end_reason) END AS last_call, " +
      "  " + GROUP_CALL_SQL + " AS group_call, " +
      // The attachment flags ride on the last-message JSON so the channel list can
      // preview a voice note, a photo or a record card. Without them the client
      // saw only `body`, which is NULL for every media-only message, and the
      // row read "No messages yet" over a channel that had just spoken.
      "  (SELECT row_to_json(lm) FROM (SELECT x.*, " +
      "     (SELECT COUNT(*)::int FROM comms_attachment a WHERE a.message_id = x.message_id) AS attachment_count, " +
      "     (SELECT COALESCE(BOOL_OR(m.is_voice_note), false) FROM comms_attachment a " +
      "        LEFT JOIN comms_media m ON m.media_id = a.media_id WHERE a.message_id = x.message_id) AS has_voice_note, " +
      "     (SELECT COALESCE(BOOL_OR(a.attachment_kind = 'ERP'), false) FROM comms_attachment a " +
      "       WHERE a.message_id = x.message_id) AS has_erp, " +
      "     (SELECT m.kind FROM comms_attachment a JOIN comms_media m ON m.media_id = a.media_id " +
      "       WHERE a.message_id = x.message_id ORDER BY a.created_at LIMIT 1) AS first_media_kind, " +
      // Who said it, for a group row's "Name: preview" (audit K2). From the row
      // itself: the client's colleague list is one page and cannot name
      // everyone who has ever spoken in a group.
      "     (SELECT su.full_name FROM app_user su WHERE su.user_id = x.sender_user_id) AS sender_name " +
      "     FROM comms_message x " +
      "     WHERE x.group_id = g.group_id AND x.deleted_at IS NULL " +
      "     ORDER BY x.created_at DESC LIMIT 1) lm) AS last_message " +
      "FROM comms_group g JOIN comms_member m ON m.group_id = g.group_id AND m.user_id = $1 " +
      PARTNER_JOIN +
      "LEFT JOIN LATERAL (SELECT x.created_at FROM comms_message x WHERE x.group_id = g.group_id AND x.deleted_at IS NULL " +
      "  ORDER BY x.created_at DESC LIMIT 1) lmt ON true " +
      // Any call moves the conversation up; the last one of two people and a group
      // that is on now are each said in a key of their own.
      "LEFT JOIN LATERAL (SELECT c.started_at " +
      "  FROM comms_call c WHERE c.group_id = g.group_id ORDER BY c.started_at DESC LIMIT 1) lc ON true " +
      "LEFT JOIN LATERAL (SELECT c.* FROM comms_call c WHERE c.group_id = g.group_id AND c.kind = 'DIRECT' " +
      "  ORDER BY c.started_at DESC LIMIT 1) dc ON true " +
      "LEFT JOIN LATERAL (SELECT c.* FROM comms_call c WHERE c.group_id = g.group_id AND c.kind = 'GROUP' " +
      "  AND c.from_call_id IS NULL AND c.status IN ('RINGING','IN_CALL') ORDER BY c.started_at DESC LIMIT 1) gc ON true " +
      "WHERE g.status = 'ACTIVE'" + filters + " ORDER BY m.is_pinned DESC, last_activity_at DESC, g.group_id LIMIT $2 OFFSET $3",
    params,
  );
  return rows;
}
/**
 * One channel, with what its header needs. `viewerId` is who is LOOKING.
 *
 * A DIRECT conversation has no name of its own: to each of the two people it
 * is the OTHER one. `comms_group.name` holds what the person who started it
 * saw, so the person who was messaged read their own name on the conversation
 * (and on the call it started), and the photo beside it was whichever member
 * the database returned first. The partner is therefore resolved here against
 * the viewer, by the same join the channel list uses, and the client shows
 * `partner_name` for a DIRECT channel.
 */
async function getChannelEnriched(client, id, viewerId = null) {
  const g = await getChannel(client, id);
  if (!g) return null;
  const [{ members }] = (await client.query("SELECT COUNT(*)::int AS members FROM comms_member WHERE group_id = $1", [id])).rows;
  const [{ messages }] = (await client.query("SELECT COUNT(*)::int AS messages FROM comms_message WHERE group_id = $1 AND deleted_at IS NULL", [id])).rows;
  const last = (await client.query("SELECT * FROM comms_message WHERE group_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", [id])).rows[0] || null;
  let partner = { partner_user_id: null, partner_name: null, partner_avatar_ref: null, partner_last_seen_at: null };
  if (g.kind === "DIRECT" && viewerId) {
    const { rows } = await client.query(
      "SELECT " + PARTNER_SQL + " FROM comms_group g " + PARTNER_JOIN + "WHERE g.group_id = $2",
      [viewerId, id],
    );
    if (rows[0]) partner = rows[0];
  }
  // The viewer's own row: their pin and mute for the conversation menu, and
  // whether they may manage the group (audit K4). `can_manage` is worked out
  // here by the rule the writes enforce, so the menu and the server cannot
  // disagree about who may rename a group or change who is in it.
  const mine = viewerId ? await findMember(client, id, viewerId) : null;
  const own = {
    is_pinned: !!(mine && mine.is_pinned),
    my_role: mine ? mine.member_role : null,
    can_manage: !!mine && g.kind !== "DIRECT" && isManager(g, mine),
    // Making and unmaking admins is the owner's alone (owner, 16 Dec 2026).
    can_manage_admins: !!mine && g.kind !== "DIRECT" && isOwner(g, mine),
    // What was new when the reader opened it: the thread's jump-to-mention
    // reads it for a conversation reached by a link, not from the list.
    last_read_at: mine ? mine.last_read_at : null,
  };
  let auditor = { auditor_ended: null, auditor_until: null };
  if (g.kind === "AUDITOR") {
    const { rows } = await client.query("SELECT " + AUDITOR_SQL + " FROM comms_group g WHERE g.group_id = $1", [id]);
    if (rows[0]) auditor = rows[0];
  }
  // Group Info's "Created by X on 16/12/2026": the creator by name, kept when
  // they have since left the group.
  let creator = { created_by_name: null };
  if (g.created_by) {
    const { rows } = await client.query("SELECT full_name FROM app_user WHERE user_id = $1", [g.created_by]);
    if (rows[0]) creator = { created_by_name: rows[0].full_name || null };
  }
  return { ...g, member_count: members, message_count: messages, last_message: last, ...partner, ...own, ...auditor, ...creator };
}
/**
 * The group's owner: the person who made it (owner decision, 09/12/2026).
 * `created_by` names them; `member_role` OWNER is the same fact for a group
 * whose creator could not be recorded (a group the system opened on someone's
 * behalf adds that person as OWNER), and for the member the group was handed
 * to when its owner left (`handOverOwner`).
 */
function isOwner(group, member) {
  if (!group || !member) return false;
  if (group.created_by && group.created_by === member.user_id) return true;
  return member.member_role === "OWNER";
}
/**
 * Who may change a group (its photo, name and description, and who is in it):
 * the owner and the admins they made (owner decision, 16 Dec 2026, which
 * widened the creator-only rule of 09/12/2026).
 */
function isManager(group, member) {
  if (!group || !member) return false;
  return isOwner(group, member) || member.member_role === "ADMIN";
}
async function findDirectChannel(client, userA, userB) {
  const { rows } = await client.query(
    "SELECT g.group_id FROM comms_group g " +
      "JOIN comms_member a ON a.group_id = g.group_id AND a.user_id = $1 " +
      "JOIN comms_member b ON b.group_id = g.group_id AND b.user_id = $2 " +
      "WHERE g.kind = 'DIRECT' AND (SELECT COUNT(*) FROM comms_member m WHERE m.group_id = g.group_id) = 2 LIMIT 1",
    [userA, userB],
  );
  return rows[0] ? getChannel(client, rows[0].group_id) : null;
}
async function findCustomerThread(client, clientId) {
  const { rows } = await client.query("SELECT * FROM comms_group WHERE kind = 'CLIENT' AND client_id = $1 AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1", [clientId]);
  return rows[0] || null;
}
// The dossier channel (statement send, Q19) — ONE active thread per file, the
// newest set so a reopened conversation wins over a stale one.
async function findDossierChannel(client, dossierId) {
  const { rows } = await client.query("SELECT * FROM comms_group WHERE kind = 'DOSSIER' AND dossier_id = $1 AND status = 'ACTIVE' ORDER BY created_at DESC LIMIT 1", [dossierId]);
  return rows[0] || null;
}
async function updateChannel(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and allow-list in query-helpers.
  //
  // An empty field set is a TOUCH (bump updated_at), and it used to return here
  // before reaching updateOne, so `updateChannel(id, {})` changed nothing at all.
  return updateOne(client, "comms_group", "group_id", id, fields, "*", null, { touch: "updated_at" });
}

// ── Members ──
async function addMember(client, { groupId, userId, memberRole = "MEMBER" }) {
  const { rows } = await client.query(
    "INSERT INTO comms_member (group_id, user_id, member_role) VALUES ($1,$2,$3) " +
      "ON CONFLICT (group_id, user_id) DO UPDATE SET member_role = EXCLUDED.member_role RETURNING *",
    [groupId, userId, memberRole],
  );
  return rows[0];
}
async function removeMember(client, groupId, userId) {
  const { rowCount } = await client.query("DELETE FROM comms_member WHERE group_id = $1 AND user_id = $2", [groupId, userId]);
  return rowCount > 0;
}
async function listMembers(client, groupId) {
  return (await client.query(
    "SELECT m.*, u.full_name, u.email, " + shownAvatarOfUser("u") + " AS avatar_ref, " +
      "(g.created_by IS NOT NULL AND g.created_by = m.user_id) AS is_creator " +
      "FROM comms_member m JOIN app_user u ON u.user_id = m.user_id JOIN comms_group g ON g.group_id = m.group_id " +
      "WHERE m.group_id = $1 " +
      // The owner, then the admins, then everyone else, each by name: the order
      // Group Info lists them in.
      "ORDER BY CASE WHEN g.created_by = m.user_id OR m.member_role = 'OWNER' THEN 0 " +
      "WHEN m.member_role = 'ADMIN' THEN 1 ELSE 2 END, u.full_name", [groupId])).rows;
}
async function setMemberRole(client, groupId, userId, memberRole) {
  const { rows } = await client.query(
    "UPDATE comms_member SET member_role = $3 WHERE group_id = $1 AND user_id = $2 RETURNING *", [groupId, userId, memberRole]);
  return rows[0] || null;
}
/**
 * Who takes a group over when its owner leaves it: the longest-standing admin,
 * else the longest-standing member. Null when nobody is left.
 */
async function successorFor(client, groupId) {
  const { rows } = await client.query(
    "SELECT user_id FROM comms_member WHERE group_id = $1 " +
      "ORDER BY CASE WHEN member_role = 'ADMIN' THEN 0 ELSE 1 END, joined_at, user_id LIMIT 1", [groupId]);
  return rows[0] ? rows[0].user_id : null;
}

// ── Group change lines (15400) ──
const GROUP_EVENT_KINDS = new Set([
  "CREATED", "MEMBER_ADDED", "MEMBER_REMOVED", "MEMBER_LEFT", "ADMIN_GRANTED", "ADMIN_REVOKED",
  "OWNER_HANDED", "RENAMED", "DESCRIPTION_CHANGED", "PHOTO_CHANGED", "PHOTO_REMOVED",
]);
async function insertGroupEvent(client, { groupId, kind, actorUserId = null, subjectUserId = null, detail = null }) {
  if (!GROUP_EVENT_KINDS.has(kind)) throw new Error("Unknown group event kind: " + kind);
  const { rows } = await client.query(
    "INSERT INTO comms_group_event (group_id, kind, actor_user_id, subject_user_id, detail) VALUES ($1,$2,$3,$4,$5) RETURNING *",
    [groupId, kind, actorUserId, subjectUserId, detail ? JSON.stringify(detail) : null]);
  return rows[0];
}
/** One event with the names the line reads ("Tom added Joel"). */
const GROUP_EVENT_SQL =
  "SELECT e.event_id, e.group_id, e.kind, e.actor_user_id, e.subject_user_id, e.detail, e.created_at, " +
  "a.full_name AS actor_name, s.full_name AS subject_name " +
  "FROM comms_group_event e " +
  "LEFT JOIN app_user a ON a.user_id = e.actor_user_id " +
  "LEFT JOIN app_user s ON s.user_id = e.subject_user_id ";
async function getGroupEvent(client, eventId) {
  return (await client.query(GROUP_EVENT_SQL + "WHERE e.event_id = $1", [eventId])).rows[0] || null;
}
/** The change lines of the window a thread page covers, the same window as its calls. */
async function listGroupEventsForThread(client, groupId, { since = null, until = null, limit = 200 } = {}) {
  const params = [groupId, limit];
  let where = "e.group_id = $1";
  if (since) { params.push(since); where += " AND e.created_at >= $" + params.length; }
  if (until) { params.push(until); where += " AND e.created_at < $" + params.length; }
  return (await client.query(
    GROUP_EVENT_SQL + "WHERE " + where + " ORDER BY e.created_at DESC LIMIT $2", params)).rows.reverse();
}

/**
 * The photos and files of one conversation, newest first, each with the
 * message it came in so the screen can open that message (owner, 16 Dec 2026:
 * "clicking an image does not link to the exact message").
 *
 * `kind` PHOTOS is image media; FILES is a document (a Vault file), the same
 * split the person card has always counted. Paged on the message's time and
 * id, the order the thread uses.
 */
async function listSharedMedia(client, groupId, { kind = "PHOTOS", limit = 60, beforeId = null } = {}) {
  const n = Math.min(Math.max(Number(limit) || 60, 1), 200);
  const params = [groupId, n + 1];
  const which = kind === "FILES" ? "(a.media_id IS NULL AND a.vault_id IS NOT NULL)" : "md.kind = 'IMAGE'";
  let where = "msg.group_id = $1 AND msg.deleted_at IS NULL AND " + which;
  if (beforeId) {
    params.push(beforeId);
    where += " AND (msg.created_at, msg.message_id) < (SELECT c.created_at, c.message_id FROM comms_message c " +
      "WHERE c.message_id = $3 AND c.group_id = $1)";
  }
  const { rows } = await client.query(
    "SELECT msg.message_id, msg.created_at, msg.sender_user_id, u.full_name AS sender_name, " +
      "a.media_id, a.vault_id, md.kind AS media_kind, md.width, md.height, " +
      "COALESCE(a.filename, md.original_name) AS filename, COALESCE(a.content_type, md.content_type) AS content_type, " +
      "COALESCE(a.size_bytes, md.size_bytes) AS size_bytes " +
      "FROM comms_attachment a " +
      "JOIN comms_message msg ON msg.message_id = a.message_id " +
      "LEFT JOIN comms_media md ON md.media_id = a.media_id " +
      "LEFT JOIN app_user u ON u.user_id = msg.sender_user_id " +
      "WHERE " + where + " ORDER BY msg.created_at DESC, msg.message_id DESC LIMIT $2", params);
  return { items: rows.slice(0, n), hasMore: rows.length > n };
}
async function countSharedMedia(client, groupId) {
  const { rows } = await client.query(
    "SELECT count(*) FILTER (WHERE md.kind = 'IMAGE')::int AS photos, " +
      "count(*) FILTER (WHERE a.media_id IS NULL AND a.vault_id IS NOT NULL)::int AS files " +
      "FROM comms_attachment a JOIN comms_message msg ON msg.message_id = a.message_id " +
      "LEFT JOIN comms_media md ON md.media_id = a.media_id " +
      "WHERE msg.group_id = $1 AND msg.deleted_at IS NULL", [groupId]);
  return { photos: (rows[0] && rows[0].photos) || 0, files: (rows[0] && rows[0].files) || 0 };
}

/**
 * What a reply quotes, for the messages it quotes. The thread draws the quote
 * from this when the quoted message is older than the pages the reader holds,
 * and a tap on it opens that message (owner, 16 Dec 2026).
 */
async function replyPreviews(client, groupId, messageIds) {
  const ids = [...new Set((messageIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    "SELECT m.message_id, left(m.body, 280) AS body, m.auto, m.deleted_at, m.sender_user_id, u.full_name AS sender_name, " +
      "(SELECT md.kind FROM comms_attachment a LEFT JOIN comms_media md ON md.media_id = a.media_id " +
      "  WHERE a.message_id = m.message_id ORDER BY a.created_at, a.attachment_id LIMIT 1) AS attachment_kind, " +
      "EXISTS (SELECT 1 FROM comms_attachment a WHERE a.message_id = m.message_id) AS has_attachment " +
      "FROM comms_message m LEFT JOIN app_user u ON u.user_id = m.sender_user_id " +
      "WHERE m.group_id = $1 AND m.message_id = ANY($2::uuid[])", [groupId, ids]);
  return new Map(rows.map((r) => [r.message_id, {
    message_id: r.message_id,
    body: r.deleted_at ? null : r.body,
    auto: r.deleted_at ? null : r.auto,
    deleted: !!r.deleted_at,
    sender_user_id: r.sender_user_id,
    sender_name: r.sender_name || null,
    has_attachment: !!r.has_attachment,
    attachment_kind: r.attachment_kind || null,
  }]));
}

/**
 * How many messages lie from `throughId` (inclusive) up to `cursorId`
 * (exclusive), or to the newest when there is no cursor. What an older page
 * must hold to reach a message the reader asked to open.
 */
async function countMessagesThrough(client, groupId, throughId, cursorId = null) {
  const params = [groupId, throughId];
  let upper = "";
  if (cursorId) {
    params.push(cursorId);
    upper = " AND (m.created_at, m.message_id) < (SELECT c.created_at, c.message_id FROM comms_message c WHERE c.message_id = $3 AND c.group_id = $1)";
  }
  const { rows } = await client.query(
    "SELECT count(*)::int AS n FROM comms_message m WHERE m.group_id = $1 " +
      "AND (m.created_at, m.message_id) >= (SELECT t.created_at, t.message_id FROM comms_message t WHERE t.message_id = $2 AND t.group_id = $1)" +
      upper, params);
  return (rows[0] && rows[0].n) || 0;
}
async function findMember(client, groupId, userId) {
  return (await client.query("SELECT * FROM comms_member WHERE group_id = $1 AND user_id = $2", [groupId, userId])).rows[0] || null;
}
async function setMemberFlag(client, groupId, userId, field, value) {
  const { rows } = await client.query("UPDATE comms_member SET " + field + " = $3 WHERE group_id = $1 AND user_id = $2 RETURNING *", [groupId, userId, value]);
  return rows[0] || null;
}
async function touchPresence(client, groupId, userId) {
  await client.query("UPDATE comms_member SET last_seen_at = now() WHERE group_id = $1 AND user_id = $2", [groupId, userId]);
}

// ── Messages ──
const insertMessage = (client, data) => insertOne(client, "comms_message", data);
const getMessage = (client, id) => getById(client, "comms_message", "message_id", id);

/** G22 — the user_ids of every member of a group except `excludeUserId`. */
async function memberUserIds(client, groupId, excludeUserId) {
  // Everyone is told, always: there is no Mute (owner decision, 16 Dec 2026,
  // "it is very important that everyone gets the notifications"). The
  // `comms_member.is_muted` column is left in place and read by nothing.
  const { rows } = await client.query(
    // Nor, behind a company wall, anybody who may not see whoever wrote it.
    "SELECT user_id FROM comms_member WHERE group_id = $1 AND user_id <> $2 AND NOT user_id = ANY (live.company_wall_strangers($2))",
    [groupId, excludeUserId],
  );
  return rows.map((r) => r.user_id);
}

/** G22 — stamp a read receipt on a message. Idempotent per user: a second
 *  acknowledge is a no-op that returns the existing stamp. */
async function acknowledgeMessage(client, messageId, userId) {
  const { rows } = await client.query(
    `UPDATE comms_message
        SET acknowledged_at = COALESCE(acknowledged_at, now()),
            acknowledged_by = COALESCE(acknowledged_by, $2)
      WHERE message_id = $1
      RETURNING *`,
    [messageId, userId],
  );
  return rows[0] || null;
}
// Once a person has edited it, a message the app wrote for them is theirs, in the words they chose.
async function editMessage(client, id, body) {
  const { rows } = await client.query("UPDATE comms_message SET body = $2, auto = NULL, edited_at = now() WHERE message_id = $1 AND deleted_at IS NULL RETURNING *", [id, body]);
  return rows[0] || null;
}
async function softDeleteMessage(client, id) {
  // Once. A second Delete (a double tap, a retry) would move the time it was
  // deleted at, which the locked history (15800) rightly reads as a change
  // nobody made, and the period could never be certified.
  const { rows } = await client.query("UPDATE comms_message SET deleted_at = now(), body = NULL WHERE message_id = $1 AND deleted_at IS NULL RETURNING message_id", [id]);
  return rows[0] || null;
}
async function setDelivery(client, id, delivery) {
  const { rows } = await client.query("UPDATE comms_message SET delivery = $2 WHERE message_id = $1 RETURNING *", [id, delivery]);
  return rows[0] || null;
}
/**
 * One page of a conversation, newest page first, each page chronological.
 *
 * THE CURSOR IS A MESSAGE, NOT A TIME. The thread used to page on
 * `created_at < $before`, with `before` read off the oldest bubble on screen.
 * That value has been through JSON, which keeps milliseconds while the column
 * keeps microseconds, so a message a few hundred microseconds older than the
 * cursor compared as NEWER and was never on any page. And a forward to several
 * people writes its rows in one transaction, which gives them one `now()`: a
 * strict `<` on the time alone skipped every one of them that fell on a page
 * boundary. `beforeId` names the oldest message the reader holds and the
 * comparison is on (created_at, message_id), read in SQL at full precision, so
 * no message falls between two pages and none is on both.
 *
 * One row past the limit is read to say whether an older page exists, so the
 * thread never offers to load a page that turns out to be empty.
 */
async function listMessagesPage(client, groupId, { limit = 50, before = null, beforeId = null, max = 200 } = {}) {
  // `max` is raised only by a page that must reach one message (service
  // `thread`, `through_id`); every other read stays at 200.
  const n = Math.min(Math.max(Number(limit) || 50, 1), Math.max(200, Number(max) || 200));
  const params = [groupId, n + 1];
  let where = "group_id = $1";
  if (beforeId) {
    params.push(beforeId);
    where += " AND (created_at, message_id) < (SELECT c.created_at, c.message_id FROM comms_message c " +
      "WHERE c.message_id = $3 AND c.group_id = $1)";
  } else if (before) {
    params.push(before);
    where += " AND created_at < $3";
  }
  const { rows } = await client.query(
    "SELECT * FROM comms_message WHERE " + where + " ORDER BY created_at DESC, message_id DESC LIMIT $2", params);
  return { messages: rows.slice(0, n).reverse(), hasMore: rows.length > n }; // chronological
}
async function listMessages(client, groupId, opts = {}) {
  return (await listMessagesPage(client, groupId, opts)).messages;
}

// ── Reactions / stars / search ──
async function toggleReaction(client, { messageId, userId, emoji }) {
  const existing = await client.query("SELECT 1 FROM comms_reaction WHERE message_id = $1 AND user_id = $2 AND emoji = $3", [messageId, userId, emoji]);
  if (existing.rowCount) { await client.query("DELETE FROM comms_reaction WHERE message_id = $1 AND user_id = $2 AND emoji = $3", [messageId, userId, emoji]); return { added: false }; }
  await client.query("INSERT INTO comms_reaction (message_id, user_id, emoji) VALUES ($1,$2,$3)", [messageId, userId, emoji]);
  return { added: true };
}
async function listReactions(client, messageId) {
  return (await client.query("SELECT emoji, COUNT(*)::int AS count, array_agg(user_id) AS users FROM comms_reaction WHERE message_id = $1 GROUP BY emoji", [messageId])).rows;
}
async function toggleStar(client, { messageId, userId }) {
  const existing = await client.query("SELECT 1 FROM comms_star WHERE message_id = $1 AND user_id = $2", [messageId, userId]);
  if (existing.rowCount) { await client.query("DELETE FROM comms_star WHERE message_id = $1 AND user_id = $2", [messageId, userId]); return { starred: false }; }
  await client.query("INSERT INTO comms_star (message_id, user_id) VALUES ($1,$2)", [messageId, userId]);
  return { starred: true };
}
async function listStarredForUser(client, userId) {
  return (await client.query("SELECT m.* FROM comms_star s JOIN comms_message m ON m.message_id = s.message_id WHERE s.user_id = $1 AND m.deleted_at IS NULL ORDER BY s.created_at DESC LIMIT 100", [userId])).rows;
}
async function searchMessages(client, userId, term, { limit = 50 } = {}) {
  return (await client.query(
    "SELECT m.* FROM comms_message m JOIN comms_member mem ON mem.group_id = m.group_id AND mem.user_id = $1 " +
      "WHERE m.deleted_at IS NULL AND m.body ILIKE $2 ORDER BY m.created_at DESC LIMIT $3",
    [userId, "%" + term + "%", Math.min(Math.max(limit, 1), 200)])).rows;
}

// ── Reads and deliveries (15030) ──
//
// Two watermarks per member, and a mark row each time one moves PAST a message
// from somebody else. The why is in migrations/tenant/15030_comms_chat_receipts.sql.

/** Newer than the watermark: a message from someone else the member has not
 *  yet had. `col` is a literal from this file, never from a request. */
const PAST_SQL = (col) =>
  "EXISTS (SELECT 1 FROM comms_message x WHERE x.group_id = m.group_id AND x.deleted_at IS NULL " +
  "  AND x.sender_user_id IS DISTINCT FROM m.user_id AND (" + col + " IS NULL OR x.created_at > " + col + "))";

/**
 * Mark a conversation read by `userId`. Returns true when this moved the
 * watermark past at least one message from somebody else, which is when a
 * sender's ticks change and the only time a mark is logged.
 */
async function markChannelRead(client, groupId, userId) {
  // Whether this read moves past anything, asked BEFORE the watermark moves.
  // A race with a message landing between the two statements is harmless: that
  // message is newer than the new watermark and stays unread.
  const prior = await client.query(
    "SELECT " + PAST_SQL("m.last_read_at") + " AS advanced FROM comms_member m WHERE m.group_id = $1 AND m.user_id = $2",
    [groupId, userId],
  );
  const advanced = !!(prior.rows[0] && prior.rows[0].advanced);
  await client.query(
    "UPDATE comms_member SET last_read_at = now(), last_delivered_at = GREATEST(last_delivered_at, now()) " +
      "WHERE group_id = $1 AND user_id = $2",
    [groupId, userId],
  );
  if (advanced) {
    await client.query(
      "INSERT INTO comms_receipt_mark (group_id, user_id, kind) VALUES ($1, $2, 'READ') ON CONFLICT DO NOTHING",
      [groupId, userId],
    );
  }
  return advanced;
}

/**
 * Mark everything waiting for `userId` as delivered: their device is
 * reachable. `groupId` narrows it to one conversation (a message just posted
 * there); without it, every conversation they are in (they just came online).
 * Only conversations where the watermark actually moved past a message from
 * somebody else are touched and logged, and their ids are returned so the
 * senders' ticks can be told.
 */
async function markDelivered(client, userId, groupId = null) {
  const params = [userId];
  let scope = "";
  if (groupId) { params.push(groupId); scope = " AND m.group_id = $2"; }
  const { rows } = await client.query(
    "UPDATE comms_member m SET last_delivered_at = now() " +
      "WHERE m.user_id = $1" + scope + " AND " +
      PAST_SQL("GREATEST(m.last_delivered_at, m.last_read_at)") + " RETURNING m.group_id",
    params,
  );
  const ids = rows.map((r) => r.group_id);
  if (ids.length) {
    await client.query(
      "INSERT INTO comms_receipt_mark (group_id, user_id, kind) " +
        "SELECT unnest($2::uuid[]), $1, 'DELIVERED' ON CONFLICT DO NOTHING",
      [userId, ids],
    );
  }
  return ids;
}

/** Every member's watermarks, for deriving the ticks on a page of messages. */
async function receiptMembers(client, groupId) {
  return (await client.query(
    "SELECT user_id, joined_at, last_delivered_at, last_read_at FROM comms_member WHERE group_id = $1",
    [groupId],
  )).rows;
}

/**
 * Message Info: for each member who was in the conversation when the message
 * was sent (the sender excepted), when it reached them and when they read it.
 * The first mark at or after the message is the moment; a watermark that is
 * past the message with no mark (rows from before 15030) says yes without a
 * time, so the time is null and the state still true.
 */
async function messageReceipts(client, message) {
  return (await client.query(
    "SELECT u.user_id, u.full_name, " + shownAvatarOfUser("u") + " AS avatar_ref, " +
      "  (m.last_read_at >= $2) AS is_read, " +
      "  (GREATEST(m.last_delivered_at, m.last_read_at) >= $2) AS is_delivered, " +
      "  (SELECT MIN(r.at) FROM comms_receipt_mark r WHERE r.group_id = m.group_id AND r.user_id = m.user_id " +
      "     AND r.kind = 'READ' AND r.at >= $2) AS read_at, " +
      "  (SELECT MIN(r.at) FROM comms_receipt_mark r WHERE r.group_id = m.group_id AND r.user_id = m.user_id " +
      "     AND r.at >= $2) AS delivered_at " +
      "FROM comms_member m JOIN app_user u ON u.user_id = m.user_id " +
      "WHERE m.group_id = $1 AND m.user_id IS DISTINCT FROM $3 AND m.joined_at <= $2 " +
      "ORDER BY u.full_name",
    [message.group_id, message.created_at, message.sender_user_id],
  )).rows;
}

/** The message a sender already stored under this ref, if any (idempotent send). */
async function findMessageByClientRef(client, senderId, clientRef) {
  if (!senderId || !clientRef) return null;
  return (await client.query(
    "SELECT * FROM comms_message WHERE sender_user_id = $1 AND client_ref = $2",
    [senderId, clientRef],
  )).rows[0] || null;
}

/**
 * The calls of a conversation that fall in a page of its thread, oldest
 * first, so the client can lay them between the messages at the moment they
 * happened. `since` is the page's oldest message when the page is full (older
 * calls belong to an older page); null takes every call up to `until`.
 * `groups`: also the group calls started from this conversation, for a reader
 * that can draw one.
 */
async function listCallsForThread(client, groupId, { since = null, until = null, limit = 100, groups = false } = {}) {
  const params = [groupId, limit];
  let where = "c.group_id = $1 AND " + (groups ? "c.from_call_id IS NULL" : "c.kind = 'DIRECT'");
  if (since) { params.push(since); where += " AND c.started_at >= $" + params.length; }
  if (until) { params.push(until); where += " AND c.started_at < $" + params.length; }
  return (await client.query(
    "SELECT c.call_id, c.caller_id, c.callee_id, c.kind, c.status, c.duration_seconds, c.started_at, c.connected_at, c.ended_at, c.end_reason " +
      "FROM comms_call c WHERE " + where + " ORDER BY c.started_at DESC LIMIT $2",
    params,
  )).rows.reverse();
}

async function unreadCountForUser(client, userId) {
  return (await client.query(
    "SELECT g.group_id, (COUNT(x.message_id)::int + " + MISSED_CALLS_SQL + ") AS unread " +
      "FROM comms_member m JOIN comms_group g ON g.group_id = m.group_id " +
      "LEFT JOIN comms_message x ON x.group_id = g.group_id AND x.deleted_at IS NULL " +
      "  AND (x.sender_user_id <> $1 OR x.sender_portal_access_id IS NOT NULL) " +
      "  AND (m.last_read_at IS NULL OR x.created_at > m.last_read_at) " +
      "WHERE m.user_id = $1 GROUP BY g.group_id, m.last_read_at", [userId])).rows;
}

// ── Mentions ──
/**
 * The people a message's @ can name: the conversation's members, by the name
 * the picker shows. `name` is what `mentionDetect` reads.
 */
async function mentionPeople(client, groupId) {
  return (await client.query(
    "SELECT m.user_id, u.full_name AS name FROM comms_member m JOIN app_user u ON u.user_id = m.user_id WHERE m.group_id = $1",
    [groupId])).rows;
}
/** Who a message names, replacing whatever it named before (an edit). */
async function replaceMentions(client, { messageId, groupId, rows }) {
  await client.query("DELETE FROM comms_message_mention WHERE message_id = $1", [messageId]);
  if (!rows.length) return;
  await client.query(
    "INSERT INTO comms_message_mention (message_id, group_id, user_id, via_all) " +
      "SELECT $1, $2, u.user_id, u.via_all FROM unnest($3::uuid[], $4::boolean[]) AS u(user_id, via_all) " +
      "ON CONFLICT DO NOTHING",
    [messageId, groupId, rows.map((r) => r.user_id), rows.map((r) => !!r.via_all)]);
}
async function listMentions(client, messageId) {
  return (await client.query(
    "SELECT user_id, via_all FROM comms_message_mention WHERE message_id = $1", [messageId])).rows;
}
/** Which of these messages name `userId`: the bubble's highlight. */
async function mentionsOfUser(client, messageIds, userId) {
  if (!messageIds.length || !userId) return [];
  return (await client.query(
    "SELECT message_id FROM comms_message_mention WHERE message_id = ANY($1::uuid[]) AND user_id = $2",
    [messageIds, userId])).rows.map((r) => r.message_id);
}

// ── Attachments ──
const addAttachment = (client, data) => insertOne(client, "comms_attachment", data);
async function listAttachments(client, messageId) {
  return (await client.query("SELECT * FROM comms_attachment WHERE message_id = $1 ORDER BY created_at", [messageId])).rows;
}

/**
 * Every attachment on a PAGE of messages, in one query.
 *
 * The thread read used to be `SELECT * FROM comms_message` and nothing else.
 * Now each bubble can carry images, a voice note with its transcript, a vault
 * document and a live ERP reference — and doing that per message is fifty
 * round-trips to draw one screen, on a connection where the round-trip is the
 * expensive part.
 *
 * The LEFT JOIN on comms_media is what lets a voice note arrive with its
 * duration, peaks and transcript already attached: the renderer needs all three
 * before it can draw the bar, and a second fetch per clip is a bar that pops in
 * after the bubble.
 */
async function listAttachmentsForMessages(client, messageIds) {
  if (!messageIds || !messageIds.length) return [];
  const { rows } = await client.query(
    `SELECT a.attachment_id, a.message_id, a.attachment_kind, a.vault_id, a.media_id,
            a.erp_kind, a.erp_id, a.erp_label, a.call_id, a.task_id,
            a.filename, a.content_type, a.size_bytes,
            a.created_at,
            m.kind AS media_kind, m.width, m.height, m.duration_ms, m.waveform,
            m.is_voice_note, m.transcript, m.transcript_status, m.original_name,
            m.promoted_vault_id
       FROM comms_attachment a
       LEFT JOIN comms_media m ON m.media_id = a.media_id
      WHERE a.message_id = ANY($1::uuid[])
      ORDER BY a.created_at`,
    [messageIds],
  );
  return rows;
}

/** The conversations a task's card was sent to. */
async function groupsWithTask(client, taskId) {
  const { rows } = await client.query(
    "SELECT DISTINCT m.group_id FROM comms_attachment a JOIN comms_message m ON m.message_id = a.message_id " +
      "WHERE a.task_id = $1 AND m.deleted_at IS NULL", [taskId]);
  return rows.map((r) => r.group_id);
}

/** Reactions for a page of messages, grouped the same way listReactions groups
 *  one — so the renderer takes the same shape from both paths. */
async function listReactionsForMessages(client, messageIds) {
  if (!messageIds || !messageIds.length) return [];
  const { rows } = await client.query(
    `SELECT message_id, emoji, COUNT(*)::int AS count, array_agg(user_id) AS users
       FROM comms_reaction
      WHERE message_id = ANY($1::uuid[])
      GROUP BY message_id, emoji`,
    [messageIds],
  );
  return rows;
}

/** Which of these messages the caller has starred. Per-user, so it cannot ride
 *  on the grouped reaction query. */
async function listStarsForMessages(client, messageIds, userId) {
  if (!messageIds || !messageIds.length) return [];
  const { rows } = await client.query(
    "SELECT message_id FROM comms_star WHERE user_id = $1 AND message_id = ANY($2::uuid[])",
    [userId, messageIds],
  );
  return rows.map((r) => r.message_id);
}

// ── Chat media (comms_media) ──
// The store for images, video and voice notes. NOT document_vault — see the
// header of smartcomm.media.service.js and migration 13794.

/**
 * `comms_media.waveform` is jsonb, and the peaks arrive as a JS ARRAY.
 *
 * node-postgres serialises a JS object to JSON but a JS ARRAY to a POSTGRES
 * ARRAY LITERAL — `{12,34,56}` — which is not JSON. Bound to a jsonb column
 * that raises 22P02, which the error handler turns into 400 INVALID_VALUE,
 * "One of the values is in the wrong format": no column named, no field named.
 *
 * That made EVERY voice note fail to send, and fail invisibly: the recorder
 * captured the clip, the analyser produced the peaks, the upload ran, and the
 * only thing the sender saw was a sentence about a format they never typed.
 * An image or a video went through untouched, because neither carries a
 * waveform — so the one attachment kind with a jsonb column was the one
 * attachment kind that was broken.
 *
 * `jsonbFields` is the shared encoder for exactly this; see its header in
 * `shared/db/query-helpers.js` for the two earlier times this shipped.
 */
const MEDIA_JSONB = ["waveform"];
const insertMedia = (client, data) =>
  insertOne(client, "comms_media", jsonbFields(data, MEDIA_JSONB));
const getMedia = (client, id) => getById(client, "comms_media", "media_id", id);

async function setMediaTranscript(client, mediaId, { transcript, status }) {
  const { rows } = await client.query(
    "UPDATE comms_media SET transcript = $2, transcript_status = $3 WHERE media_id = $1 RETURNING *",
    [mediaId, transcript || null, status],
  );
  return rows[0] || null;
}

async function setMediaPromoted(client, mediaId, vaultId) {
  const { rows } = await client.query(
    "UPDATE comms_media SET promoted_vault_id = $2 WHERE media_id = $1 RETURNING *",
    [mediaId, vaultId],
  );
  return rows[0] || null;
}

// ── Drafts ──
async function getDraft(client, groupId, userId) {
  return (await client.query("SELECT * FROM comms_draft WHERE group_id = $1 AND user_id = $2", [groupId, userId])).rows[0] || null;
}
async function upsertDraft(client, { groupId, userId, body }) {
  const { rows } = await client.query(
    "INSERT INTO comms_draft (group_id, user_id, body) VALUES ($1,$2,$3) " +
      "ON CONFLICT (group_id, user_id) DO UPDATE SET body = EXCLUDED.body, updated_at = now() RETURNING *",
    [groupId, userId, body]);
  return rows[0];
}
async function deleteDraft(client, groupId, userId) {
  await client.query("DELETE FROM comms_draft WHERE group_id = $1 AND user_id = $2", [groupId, userId]);
}

// ── Quick replies ──
async function listQuickReplies(client, userId) {
  return (await client.query("SELECT * FROM comms_quick_reply WHERE owner_user_id = $1 ORDER BY label", [userId])).rows;
}
const createQuickReply = (client, data) => insertOne(client, "comms_quick_reply", data);
async function updateQuickReply(client, id, fields, userId) {
  return (await client.query("UPDATE comms_quick_reply SET label = COALESCE($3, label), body = COALESCE($4, body), updated_at = now() WHERE quick_reply_id = $1 AND owner_user_id = $2 RETURNING *", [id, userId, fields.label ?? null, fields.body ?? null])).rows[0] || null;
}
async function deleteQuickReply(client, id, userId) {
  return (await client.query("DELETE FROM comms_quick_reply WHERE quick_reply_id = $1 AND owner_user_id = $2 RETURNING quick_reply_id", [id, userId])).rows[0] || null;
}

// ── Colleague directory ──
/** Colleagues for the directory + the chat's "last seen" text. `last_seen_at`
 *  is the presence table's honest floor (guide §4.11): the LIVE dot is the
 *  socket, and when the socket is gone this column says when they were last
 *  here — day-first in the client, never invented. */
async function listColleagues(client, q = {}, { excludeUserId = null } = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset];
  let where = "u.status = 'ACTIVE'";
  // The reader is not in their own People list (audit K3): a chat with
  // yourself is not a conversation.
  if (excludeUserId) {
    params.push(excludeUserId);
    where += ` AND u.user_id <> $${params.length}`;
  }
  // Searched here, across everyone (audit K2). The list is a page, and a
  // filter in the browser over the first fifty cannot find the fifty-first.
  const term = String(firstOf(q.q) ?? "").trim().slice(0, 100);
  if (term) {
    params.push(`%${escapeLike(term)}%`);
    const n = params.length;
    where += ` AND (search_fold(u.full_name) LIKE search_fold($${n}) OR search_fold(u.email) LIKE search_fold($${n}))`;
  }
  return (await client.query(
    `SELECT u.user_id, u.full_name, u.email, u.status, ${shownAvatarOfUser("u")} AS avatar_ref,
            CASE WHEN EXISTS (SELECT 1 FROM live.user_preference hp WHERE hp.user_id = u.user_id
                               AND hp.section = 'calls' AND hp.key = 'hide_last_seen'
                               AND hp.value = 'true'::jsonb)
                 THEN NULL ELSE p.last_seen_at END AS last_seen_at
       FROM app_user u
       LEFT JOIN comms_user_presence p ON p.user_id = u.user_id
      WHERE ${where}
      ORDER BY u.full_name, u.user_id LIMIT $1 OFFSET $2`,
    params,
  )).rows;
}

/** Display names for a set of users, keyed by id: the senders on one page of a
 *  thread (audit K2). One query for the page, not one per bubble. */
async function namesFor(client, userIds) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await client.query(
    "SELECT user_id, full_name, email FROM app_user WHERE user_id = ANY($1::uuid[])", [ids]);
  return new Map(rows.map((r) => [r.user_id, r.full_name || r.email || null]));
}

/**
 * A chat FILE (a document in the Vault) as one person may reach it from chat,
 * or null (audit K1; owner decision 09/12/2026: anyone in the conversation can
 * download its files, whether or not they hold the Vault).
 *
 * Reachable means one of two things, and nothing else:
 *   - a message that is not deleted carries it, in a conversation the person
 *     is in (the one it was sent to, or one it was forwarded to);
 *   - it was uploaded INTO a conversation the person is in
 *     (`entity_ref = comms_group:<id>`): a file uploaded and not yet sent. A
 *     certified copy of the conversation is not one of them: it is filed as
 *     `comms_certificate:<id>`, for the person who asked for it alone.
 *
 * The Vault's own rules are not loosened: this answers only for a file a
 * conversation already showed this person.
 */
async function chatFileFor(client, vaultId, userId) {
  if (!vaultId || !userId) return null;
  const { rows } = await client.query(
    `SELECT d.doc_id,
            (SELECT a.filename FROM comms_attachment a
               JOIN comms_message m ON m.message_id = a.message_id AND m.deleted_at IS NULL
               JOIN comms_member cm ON cm.group_id = m.group_id AND cm.user_id = $2
              WHERE a.vault_id = d.doc_id AND a.filename IS NOT NULL
              ORDER BY a.created_at LIMIT 1) AS filename
       FROM document_vault d
      WHERE d.doc_id = $1
        AND (
          EXISTS (SELECT 1 FROM comms_attachment a
                    JOIN comms_message m ON m.message_id = a.message_id AND m.deleted_at IS NULL
                    JOIN comms_member cm ON cm.group_id = m.group_id AND cm.user_id = $2
                   WHERE a.vault_id = d.doc_id)
          OR EXISTS (SELECT 1 FROM comms_message m
                       JOIN comms_member cm ON cm.group_id = m.group_id AND cm.user_id = $2
                      WHERE m.media_vault_id = d.doc_id AND m.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM comms_member cm
                      WHERE cm.user_id = $2 AND d.entity_ref = 'comms_group:' || cm.group_id::text)
        )`,
    [vaultId, userId],
  );
  return rows[0] || null;
}

module.exports = {
  insertChannel, getChannel, getChannelEnriched, listChannelsForUser, findDirectChannel, findCustomerThread, findDossierChannel, updateChannel,
  addMember, removeMember, listMembers, findMember, setMemberFlag, touchPresence,
  setMemberRole, successorFor, isOwner,
  insertGroupEvent, getGroupEvent, listGroupEventsForThread,
  listSharedMedia, countSharedMedia, replyPreviews, countMessagesThrough,
  insertMessage, getMessage, editMessage, softDeleteMessage, setDelivery, listMessages, listMessagesPage,
  toggleReaction, listReactions, toggleStar, listStarredForUser, searchMessages,
  markChannelRead, unreadCountForUser,
  mentionPeople, replaceMentions, listMentions, mentionsOfUser,
  markDelivered, receiptMembers, messageReceipts, findMessageByClientRef, listCallsForThread,
  addAttachment, listAttachments, groupsWithTask, listAttachmentsForMessages,
  listReactionsForMessages, listStarsForMessages,
  insertMedia, getMedia, setMediaTranscript, setMediaPromoted,
  getDraft, upsertDraft, deleteDraft,
  listQuickReplies, createQuickReply, updateQuickReply, deleteQuickReply,
  listColleagues, namesFor, chatFileFor, isManager,

  // ── G22: notifications + acknowledgements ────────────────────────────────

  /** The user_ids of everyone in a group except the caller (notify targets). */
  memberUserIds,
  /** Stamp a message acknowledged by a member; returns the updated row or null
   *  if the message does not exist. */
  acknowledgeMessage,
};
