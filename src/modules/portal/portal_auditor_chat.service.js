/**
 * The auditor's conversation in Smart Comms (SET-19, owner decision 10/12/2026).
 *
 * WHAT THE OWNER ASKED FOR, replacing the data room: "every request is routed
 * through [Smart Comms] to every user. And each user just sees (Auditor). It
 * only appears when an auditor requests something from someone."
 *
 *   - The auditor picks ANY active member of staff by name and writes to them.
 *   - That person, and only that person, finds "(Auditor) <name>" in their
 *     ordinary chat list, with the usual notification. It does not exist until
 *     the auditor has asked.
 *   - Staff answer with words, files and voice notes. No record cards and no
 *     calls: a record card opens screens an auditor cannot see, and a call is
 *     not something the portal offers.
 *   - The CEO and the people who manage Portal Access read every auditor
 *     conversation, from the auditor's line on Control > Portal Access, so
 *     nothing said to an auditor is hidden from the company.
 *   - When the auditor's access ends, the conversation stays where it is, and
 *     nobody can write in it any more.
 *
 * WHAT IT IS: a real Smart Comms conversation (kind AUDITOR) with ONE member,
 * the person asked, as MEMBER rather than OWNER, so they cannot rename it or
 * bring anybody else in. The auditor is not a member: they are not an
 * app_user. Their messages carry `sender_portal_access_id` (their grant) and no
 * `sender_user_id`. `comms_auditor_thread` says which grant a conversation
 * belongs to; every auditor-side read is scoped by that grant.
 */
"use strict";

const repo = require("./portal_auditor_chat.repo");
const smartRepo = require("../smartcomm/smartcomm.repo");
const media = require("../smartcomm/smartcomm.media.service");
const storage = require("../../services/storage.service");
const requestContext = require("../../config/request-context");
const events = require("../smartcomm/smartcomm.events");
const { emitEvent } = require("../../shared/events/emit");
const { atomically } = require("../../shared/db/tx");
const { AppError } = require("../../utils/errors");

/** The prefix every person on the staff side reads. Data, not copy: it is the
 *  conversation's stored name, and the staff app translates it at display. */
const PREFIX = "(Auditor)";

/** What an auditor may send: words, a PDF, a photo, a voice note. */
const AUDITOR_TYPES = new Set([
  "application/pdf", "image/jpeg", "image/png", "image/webp",
  "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac",
]);
/** What staff may attach in an auditor conversation: a file or a voice note. */
const STAFF_KINDS = new Set(["VAULT", "MEDIA"]);

const bare = (t) => String(t || "").split(";")[0].trim().toLowerCase();
const grantId = (grant) => (grant && grant.portal_access_id) || null;

/** Whether the grant behind a conversation still lets anybody write in it. */
function hasEnded(row, now = new Date()) {
  if (!row) return true;
  if (row.is_active === false) return true;
  return !!(row.expires_at && new Date(row.expires_at) <= now);
}

function auditorName(user) {
  const name = user && (user.full_name || user.display_name || user.email);
  return String(name || "Auditor").slice(0, 120);
}

async function ownThread(client, grant, groupId) {
  const t = await repo.threadFor(client, grantId(grant), groupId);
  // The same answer for "not yours" and "does not exist", so an id is never confirmed.
  if (!t) throw new AppError("NOT_FOUND", "That conversation was not found.", 404);
  return t;
}

// ── The auditor's side ──────────────────────────────────────────────────────

const people = (client, { q } = {}) => repo.people(client, { q });

async function conversations(client, { grant }) {
  const rows = await repo.listThreads(client, grantId(grant));
  return rows.map((r) => ({
    group_id: r.group_id,
    staff: { user_id: r.staff_user_id, name: r.staff_name },
    last: r.last_at
      ? { body: r.last_body || null, at: r.last_at, mine: r.last_mine === true, attachments: Number(r.last_attachments) || 0 }
      : null,
    unread: Number(r.unread) || 0,
  }));
}

/**
 * Open (or reopen) the conversation with one member of staff. Nothing reaches
 * that person until the auditor sends something: an empty conversation would
 * otherwise sit in their list asking nothing.
 */
async function start(client, { grant, auditor, userId }) {
  const staff = await repo.activeStaff(client, userId);
  if (!staff) throw new AppError("NOT_FOUND", "That person was not found.", 404);
  const existing = await repo.findThread(client, grantId(grant), userId);
  if (existing) return { group_id: existing.group_id, staff: { user_id: staff.user_id, name: staff.full_name } };
  const name = auditorName(auditor);
  const groupId = await atomically(client, async () => {
    const g = (await client.query(
      "INSERT INTO comms_group (name, kind, status) VALUES ($1, 'AUDITOR', 'ACTIVE') RETURNING group_id",
      [`${PREFIX} ${name}`],
    )).rows[0];
    const t = await repo.insertThread(client, { groupId: g.group_id, portalAccessId: grantId(grant), staffUserId: userId, auditorName: name });
    if (!t) {
      // Two tabs asked at once and the other one won: use its conversation.
      await client.query("DELETE FROM comms_group WHERE group_id = $1", [g.group_id]);
      return (await repo.findThread(client, grantId(grant), userId)).group_id;
    }
    await client.query(
      "INSERT INTO comms_member (group_id, user_id, member_role) VALUES ($1, $2, 'MEMBER') ON CONFLICT DO NOTHING",
      [g.group_id, userId],
    );
    return g.group_id;
  });
  return { group_id: groupId, staff: { user_id: staff.user_id, name: staff.full_name } };
}

/** How one attachment reads on the auditor's screen. */
function attachmentView(a) {
  const voice = a.attachment_kind === "MEDIA" && a.is_voice_note === true;
  const image = a.attachment_kind === "MEDIA" && a.media_kind === "IMAGE";
  return {
    attachment_id: a.attachment_id,
    kind: voice ? "VOICE" : image ? "IMAGE" : "FILE",
    file_name: a.filename || null,
    mime_type: a.content_type || null,
    byte_size: a.size_bytes === null || a.size_bytes === undefined ? null : Number(a.size_bytes),
    width: a.width ?? null,
    height: a.height ?? null,
    duration_ms: a.duration_ms ?? null,
  };
}

/** A page of one conversation, as `viewerGrant` reads it (mine = the auditor wrote it). */
async function page(client, { groupId, before, viewerGrant = null }) {
  const rows = await repo.messagesPage(client, groupId, { before: before || null });
  const atts = await repo.attachmentsFor(client, rows.map((r) => r.message_id));
  const byMessage = new Map();
  for (const a of atts) {
    // A record card or a call card cannot reach an auditor conversation (the
    // send refuses them); one that predates that rule is simply not shown.
    if (!STAFF_KINDS.has(a.attachment_kind || "VAULT")) continue;
    const list = byMessage.get(a.message_id) || [];
    list.push(attachmentView(a));
    byMessage.set(a.message_id, list);
  }
  return rows.map((r) => ({
    message_id: r.message_id,
    body: r.body || null,
    created_at: r.created_at,
    from_auditor: !!r.sender_portal_access_id,
    mine: !!viewerGrant && r.sender_portal_access_id === viewerGrant,
    sender_name: r.sender_portal_access_id ? null : r.sender_name || null,
    attachments: byMessage.get(r.message_id) || [],
  }));
}

async function messages(client, { grant, groupId, before }) {
  const t = await ownThread(client, grant, groupId);
  return {
    group_id: t.group_id,
    messages: await page(client, { groupId: t.group_id, before, viewerGrant: grantId(grant) }),
  };
}

/**
 * The auditor writes: words, and at most one file or voice note per message.
 * Stored the way a staff member's would be (the vault for a document, chat
 * media for a photo or a clip), then announced through Smart Comms itself, so
 * the person asked gets the same notification a colleague's message raises.
 */
async function send(client, { grant, groupId, body, file: upload, isVoiceNote = false, durationMs = null, waveform = null }) {
  const t = await ownThread(client, grant, groupId);
  const text = body === null || body === undefined ? null : String(body).trim().slice(0, 4000) || null;
  if (!text && !upload) throw new AppError("EMPTY_MESSAGE", "Write a message or attach a file.", 422);
  let descriptor = null;
  if (upload) {
    if (!AUDITOR_TYPES.has(bare(upload.mimetype))) {
      throw new AppError("FILE_TYPE_NOT_ALLOWED", "Send a PDF, a photo or a voice note.", 415);
    }
    descriptor = await media.store(client, {
      groupId: t.group_id,
      file: upload,
      isVoiceNote: isVoiceNote === true || String(isVoiceNote) === "true",
      durationMs,
      waveform,
      slug: requestContext.getTenant(),
      actor: {},
    });
  }
  const m = await atomically(client, async () => {
    const row = await smartRepo.insertMessage(client, {
      group_id: t.group_id,
      sender_user_id: null,
      sender_portal_access_id: grantId(grant),
      body: text,
    });
    if (descriptor) {
      await smartRepo.addAttachment(client, descriptor.attachment_kind === "MEDIA"
        ? { message_id: row.message_id, attachment_kind: "MEDIA", media_id: descriptor.media_id, filename: descriptor.filename || null, content_type: descriptor.content_type || null, size_bytes: descriptor.size_bytes || null }
        : { message_id: row.message_id, attachment_kind: "VAULT", vault_id: descriptor.vault_id, filename: descriptor.filename || null, content_type: descriptor.content_type || null, size_bytes: descriptor.size_bytes || null });
    }
    await smartRepo.updateChannel(client, t.group_id, {});
    await repo.markRead(client, t.group_id, grantId(grant));
    await emitEvent(client, { eventTypeKey: events.MESSAGE_POSTED, moduleKey: events.MODULE, entityRef: "comms_message:" + row.message_id, actorUserId: null });
    return row;
  });
  // After the commit: the realtime bubble and the staff member's notification.
  await require("../smartcomm/smartcomm.service").announceMessage(client, {
    groupId: t.group_id,
    body: text,
    attachments: descriptor ? [descriptor] : [],
    m,
    actor: { user_id: null, display_name: `${PREFIX} ${t.auditor_name}` },
  });
  return { message_id: m.message_id, created_at: m.created_at };
}

async function markRead(client, { grant, groupId }) {
  const t = await ownThread(client, grant, groupId);
  await repo.markRead(client, t.group_id, grantId(grant));
  return { ok: true };
}

/** The bytes of one attachment of one conversation, whoever is reading it. */
async function bytesOf(client, groupId, attachmentId) {
  const a = await repo.attachmentIn(client, groupId, attachmentId);
  if (!a || !STAFF_KINDS.has(a.attachment_kind || "VAULT")) {
    throw new AppError("NOT_FOUND", "That file was not found.", 404);
  }
  if (a.attachment_kind === "MEDIA") {
    const buffer = await storage.get(a.storage_path);
    return { buffer, contentType: a.media_type || a.content_type || "application/octet-stream", filename: a.filename || a.media_name || "file" };
  }
  const { doc, buffer } = await require("../vault/document_vault/document_vault.service").fetchBytes(client, a.vault_id);
  return { buffer, contentType: doc.mime_type || a.content_type || "application/octet-stream", filename: a.filename || doc.original_name || "file" };
}

async function file(client, { grant, groupId, attachmentId }) {
  const t = await ownThread(client, grant, groupId);
  return bytesOf(client, t.group_id, attachmentId);
}

// ── The staff side ─────────────────────────────────────────────────────────

/**
 * Called by Smart Comms for every write into a conversation: nothing for an
 * ordinary one; for an auditor's, refuses once the access has ended, and
 * refuses anything but words, files and voice notes.
 */
/** Called by Smart Comms before every staff write. A conversation that is not an auditor's has no thread row. */
async function assertStaffMayWrite(client, groupId, attachments = []) {
  const t = await repo.threadByGroup(client, groupId);
  if (!t) return;
  if (hasEnded(t)) {
    throw new AppError("AUDITOR_ACCESS_ENDED", "This auditor's access has ended. The conversation is kept, read only.", 409);
  }
  for (const a of attachments || []) {
    if (!STAFF_KINDS.has((a && a.attachment_kind) || "VAULT")) {
      throw new AppError("AUDITOR_CHAT_LIMITED", "An auditor conversation takes words, files and voice notes only.", 422);
    }
  }
}

/** Every conversation of one auditor grant, for the CEO and Portal Access managers. */
async function oversight(client, { portalAccessId }) {
  const rows = await repo.listThreadsForGrant(client, portalAccessId);
  return rows.map((r) => ({
    group_id: r.group_id,
    staff: { user_id: r.staff_user_id, name: r.staff_name },
    auditor_name: r.auditor_name,
    messages: Number(r.messages) || 0,
    last_at: r.last_at || null,
    created_at: r.created_at,
  }));
}

async function oversightMessages(client, { portalAccessId, groupId, before }) {
  const t = await repo.threadFor(client, portalAccessId, groupId);
  if (!t) throw new AppError("NOT_FOUND", "That conversation was not found.", 404);
  return { group_id: t.group_id, messages: await page(client, { groupId: t.group_id, before }) };
}

async function oversightFile(client, { portalAccessId, groupId, attachmentId }) {
  const t = await repo.threadFor(client, portalAccessId, groupId);
  if (!t) throw new AppError("NOT_FOUND", "That file was not found.", 404);
  return bytesOf(client, t.group_id, attachmentId);
}

module.exports = {
  PREFIX, hasEnded,
  people, conversations, start, messages, send, markRead, file,
  assertStaffMayWrite, oversight, oversightMessages, oversightFile,
};
