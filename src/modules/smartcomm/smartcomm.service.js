/**
 * Smart Comms (MOD-64) — corporate WhatsApp-style messaging (PRD §11.5): channels
 * (department/project/dossier/direct/client) with members, presence, read
 * receipts, reactions, stars, drafts, quick replies and search. Printing a
 * conversation as evidence is smartcomm.certificate.service.js. No social
 * APIs — phone/email are wa.me/tel:/mailto links on the client. Membership is the
 * authorization boundary: you can only read/post in a channel you belong to. All
 * SQL is in the repo.
 */
"use strict";

const crypto = require("crypto");
const { logger } = require("../../config/logger");
const repo = require("./smartcomm.repo");
const scheduled = require("./smartcomm.schedule.repo");
const media = require("./smartcomm.media.service");
const erp = require("./smartcomm.erp.service");
const certificate = require("./smartcomm.certificate.service");
// The call record half (PR-2). Required at the top for the card resolution
// below; the pipeline requires THIS file lazily inside sendSummary, which is
// what keeps the pair from being a load-time cycle.
const pipeline = require("./smartcomm.call.pipeline.service");
const groupCalls = require("./smartcomm.group-call.reads");
const links = require("./smartcomm.links.service");
const receipts = require("./smartcomm.receipts");
const events = require("./smartcomm.events");
const { emitEvent, audit, resolveActorId } = require("../../shared/events/emit");
const { AppError } = require("../../utils/errors");
const companyWall = require("../../services/tenant/company-wall.service");
const realtime = require("../../realtime");
const requestContext = require("../../config/request-context");
const { COMMS_ENV, assertNotSandbox, isSandboxClient } = require("./smartcomm.env");
const { mentionDetect } = require("@praxis/shared");
const { guarded } = require("../../shared/notifications/record-label");

const gref = (id) => "comms_group:" + id;
/** Where an alert about a conversation opens; its messages add `&message=`. */
const conversationLink = (id) => `/comms?channel=${id}`;

/** Push a live event to a channel's subscribers (best-effort; no-op if the
 *  socket server isn't running). Scoped to the ambient request's tenant. It is
 *  kept from members who may not see somebody the payload names, or `by` (one id, or several). */
function rtPublish(groupId, event, payload, by = null) {
  const slug = requestContext.getTenant();
  // Always the live room: a channel is the same channel in both modes, and the
  // sockets of people in TEST join it there too (realtime/index.js).
  if (slug) realtime.publish(slug, COMMS_ENV, groupId, event, payload, ...(by ? [by] : []));
}

async function assertMember(client, groupId, userId) {
  const m = await repo.findMember(client, groupId, userId);
  if (!m) throw new AppError("NOT_A_MEMBER", NOT_IN_IT, 403);
  return m;
}
/** What a person reads when a conversation is not theirs (audit K18). */
const NOT_IN_IT = "You are not in this conversation.";

/**
 * An auditor's conversation (SET-19) takes words, files and voice notes, and
 * nothing once the auditor's access has ended. Any other conversation has no
 * row in comms_auditor_thread, so the check is one lookup by key that finds
 * nothing. Required lazily: the portal module announces through this one.
 */
const auditorRules = (client, groupId, attachments) =>
  require("../portal/portal_auditor_chat.service").assertStaffMayWrite(client, groupId, attachments);

/** The workspace writes to chat, and chat draws its tasks: reached lazily so neither loads the other. */
const taskCard = () => require("../dashboard/workspace/task-card");

// ── Channels ──
const listChannels = (client, actor, q) => repo.listChannelsForUser(client, actor.user_id, q);
async function getChannel(client, { id, actor }) {
  await assertMember(client, id, actor.user_id);
  await repo.touchPresence(client, id, actor.user_id);
  return repo.getChannelEnriched(client, id, actor.user_id);
}
async function createChannel(client, { data, actor = {} }) {
  assertNotSandbox(client);
  if (data.kind !== "DIRECT" && data.kind) await companyWall.assertOneSide(client, [actor.user_id, ...(data.member_ids || [])].filter(Boolean));
  await client.query("BEGIN");
  try {
    // Direct-channel dedupe: reuse an existing DM instead of making duplicates.
    if (data.kind === "DIRECT" && Array.isArray(data.member_ids) && data.member_ids.length === 1) {
      const existing = await repo.findDirectChannel(client, actor.user_id, data.member_ids[0]);
      if (existing) { await client.query("COMMIT"); return existing; }
    }
    const g = await repo.insertChannel(client, { name: data.name, kind: data.kind || "DIRECT", dossier_id: data.dossier_id || null, client_id: data.client_id || null, topic: data.topic || null, created_by: await resolveActorId(client, actor.user_id) });
    await repo.addMember(client, { groupId: g.group_id, userId: actor.user_id, memberRole: "OWNER" });
    for (const uid of data.member_ids || []) {
      if (uid === actor.user_id) continue;
      /// eslint-disable-next-line no-await-in-loop
      await repo.addMember(client, { groupId: g.group_id, userId: uid, memberRole: "MEMBER" });
    }
    // A group opens on its "X created the group" line; a direct conversation has none.
    if (g.kind !== "DIRECT") {
      await repo.insertGroupEvent(client, { groupId: g.group_id, kind: "CREATED", actorUserId: actor.user_id || null, detail: { name: g.name } });
    }
    await emitEvent(client, { eventTypeKey: events.GROUP_CREATED, moduleKey: events.MODULE, entityRef: gref(g.group_id), actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.GROUP_CREATED, moduleKey: events.MODULE, entityRef: gref(g.group_id), after: g });
    await client.query("COMMIT");
    if (g.kind === "DIRECT") await forgetContacts([actor.user_id, ...(data.member_ids || [])]);
    return g;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}

/** A new DIRECT channel changes who hears whose presence: drop the cached
 *  contact lists (smartcomm.presence.js). Best-effort; they expire in 5 min. */
async function forgetContacts(userIds) {
  const slug = requestContext.getTenant();
  if (!slug) return;
  try {
    await require("./smartcomm.presence").dropContacts(require("../../config/redis").getClient(), {
      slug, env: COMMS_ENV, userIds,
    });
  } catch {
    /* @silent:storage — the cached lists expire within 5 minutes. */
  }
}
/**
 * The group, for a change only the person who made it may make (owner
 * decision, 09/12/2026, audit K4): rename it, add or remove people, archive it.
 *
 * Asserted here and not only in the menu, because a hidden button is not a
 * permission. These routes used to check membership alone, so any member could
 * archive a group for everyone or remove anyone from it.
 *
 * A DIRECT conversation is two people and nothing else: it has no name of its
 * own (each side sees the other's) and adding a third would turn it into a
 * group that the "reuse the existing DM" lookup would then stop finding.
 */
async function assertManager(client, groupId, actor) {
  const me = await assertMember(client, groupId, actor.user_id);
  const g = await repo.getChannel(client, groupId);
  if (!g) throw new AppError("NOT_A_MEMBER", NOT_IN_IT, 403);
  if (g.kind === "DIRECT") throw new AppError("DIRECT_CONVERSATION", "A direct conversation has only its two people and no name of its own.", 422);
  if (!repo.isManager(g, me)) throw new AppError("NOT_GROUP_ADMIN", "Only the group's admins can change it.", 403);
  return { group: g, me };
}
/**
 * One change to a group, kept as its grey line in the thread (owner, 16 Dec
 * 2026) and told to everyone with the conversation open. Inside the caller's
 * transaction when it has one: the line and the change land together.
 */
async function groupEvent(client, { groupId, kind, actor = {}, subjectUserId = null, detail = null }) {
  const row = await repo.insertGroupEvent(client, { groupId, kind, actorUserId: actor.user_id || null, subjectUserId, detail });
  rtPublish(groupId, "comms:channel_updated", { group_id: groupId, event_id: (row && row.event_id) || null }, [actor.user_id, subjectUserId]);
  return row;
}
async function membershipAudit(client, { groupId, actor, action, after }) {
  await audit(client, { actorUserId: actor.user_id || null, action, moduleKey: events.MODULE, entityRef: gref(groupId), after });
}

async function setArchived(client, { id, archived, actor }) {
  await assertManager(client, id, actor);
  return repo.updateChannel(client, id, { status: archived ? "ARCHIVED" : "ACTIVE" });
}
/**
 * Group Info's name and description (owner, 16 Dec 2026). Either or both; a
 * field that does not change writes nothing and draws no line. The
 * description is `topic` (migration 15400 says why), and an empty one clears it.
 */
async function updateGroupInfo(client, { id, name, description, actor }) {
  const { group } = await assertManager(client, id, actor);
  const fields = {};
  if (name !== undefined) {
    const clean = String(name || "").trim();
    if (!clean) throw new AppError("VALIDATION_ERROR", "Give the group a name.", 422);
    if (clean.slice(0, 120) !== group.name) fields.name = clean.slice(0, 120);
  }
  if (description !== undefined) {
    const clean = String(description || "").trim().slice(0, 500) || null;
    if (clean !== (group.topic || null)) fields.topic = clean;
  }
  if (!Object.keys(fields).length) return group;
  const g = await repo.updateChannel(client, id, fields);
  if (fields.name !== undefined) {
    await membershipAudit(client, { groupId: id, actor, action: "comms.channel_renamed", after: { name: g.name } });
    await groupEvent(client, { groupId: id, kind: "RENAMED", actor, detail: { name: g.name, from: group.name } });
  }
  if (fields.topic !== undefined) {
    await membershipAudit(client, { groupId: id, actor, action: "comms.description_changed", after: { description: g.topic } });
    await groupEvent(client, { groupId: id, kind: "DESCRIPTION_CHANGED", actor, detail: { cleared: !g.topic } });
  }
  return g;
}
/** The rename the conversation menu has always sent. */
const renameChannel = (client, { id, name, actor }) => updateGroupInfo(client, { id, name, actor });

const PHOTO_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/gif": "gif" };
/** 5 MB, the ceiling a profile picture has (app_user.service MAX_AVATAR_BYTES). */
const MAX_GROUP_PHOTO_BYTES = 5 * 1024 * 1024;

/**
 * The group photo (owner, 16 Dec 2026). Through the image pipeline's `avatar`
 * profile, the one a person's profile picture takes: a square attention crop,
 * small, enhanced. Kept under the public `avatars` segment with a random name,
 * like a person's (media-guard.js), so the chat list draws it as a plain <img>.
 */
async function setGroupPhoto(client, { groupId, file, slug, actor }) {
  await assertManager(client, groupId, actor);
  if (!file || !file.buffer) throw new AppError("NO_FILE", "No file in this upload", 400);
  const contentType = String(file.mimetype || "").toLowerCase();
  const ext = PHOTO_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", "Choose a PNG, JPG, WEBP or GIF picture.", 415);
  if (file.buffer.length > MAX_GROUP_PHOTO_BYTES) throw new AppError("IMAGE_TOO_LARGE", "The picture must be 5 MB or smaller.", 413);
  const key = `tenant_${slug || "t"}/avatars/group_${groupId}_${crypto.randomBytes(5).toString("hex")}.${ext}`;
  const stored = await require("../../services/image-pipeline.service").storeImage(
    { buffer: file.buffer, mimetype: contentType, originalname: `group.${ext}` },
    { key, profile: "avatar" },
  );
  const g = await repo.updateChannel(client, groupId, { avatar_ref: stored.public_url });
  await membershipAudit(client, { groupId, actor, action: "comms.photo_changed", after: { avatar_ref: g.avatar_ref } });
  await groupEvent(client, { groupId, kind: "PHOTO_CHANGED", actor });
  return { group_id: groupId, avatar_ref: g.avatar_ref };
}
async function removeGroupPhoto(client, { groupId, actor }) {
  const { group } = await assertManager(client, groupId, actor);
  if (!group.avatar_ref) return { group_id: groupId, avatar_ref: null };
  await repo.updateChannel(client, groupId, { avatar_ref: null });
  await membershipAudit(client, { groupId, actor, action: "comms.photo_removed", after: { avatar_ref: null } });
  await groupEvent(client, { groupId, kind: "PHOTO_REMOVED", actor });
  return { group_id: groupId, avatar_ref: null };
}

// ── Members ──
async function addMember(client, { groupId, userId, memberRole, actor }) {
  const { group, me } = await assertManager(client, groupId, actor);
  // Adding someone who is already here changes nothing: a role is changed
  // through `setMemberRole`, which holds the owner-only rule.
  const already = await repo.findMember(client, groupId, userId);
  if (already) return already;
  await companyWall.assertOneSide(client, [userId], (await repo.listMembers(client, groupId)).map((m) => m.user_id));
  // Joining as an admin is making an admin, which only the owner does. No one
  // joins as OWNER: a group has one, and it changes hands only when they leave.
  const role = memberRole === "ADMIN" && repo.isOwner(group, me) ? "ADMIN" : "MEMBER";
  const row = await repo.addMember(client, { groupId, userId, memberRole: role });
  await membershipAudit(client, { groupId, actor, action: "comms.member_added", after: { user_id: userId } });
  await groupEvent(client, { groupId, kind: "MEMBER_ADDED", actor, subjectUserId: userId });
  return row;
}
/**
 * Make a member an admin, or an admin a member again (owner, 16 Dec 2026):
 * the group's owner alone, and never on the owner themself.
 */
async function setMemberRole(client, { groupId, userId, memberRole, actor }) {
  const { group, me } = await assertManager(client, groupId, actor);
  if (!repo.isOwner(group, me)) throw new AppError("NOT_GROUP_OWNER", "Only the person who owns this group can make or remove admins.", 403);
  if (memberRole !== "ADMIN" && memberRole !== "MEMBER") throw new AppError("VALIDATION_ERROR", "A member is an admin or a member.", 422);
  const target = await repo.findMember(client, groupId, userId);
  if (!target) throw new AppError("NOT_FOUND", "That person is not in this group.", 404);
  if (repo.isOwner(group, target)) throw new AppError("GROUP_OWNER", "The group's owner is always its admin.", 422);
  if (target.member_role === memberRole) return target;
  const row = await repo.setMemberRole(client, groupId, userId, memberRole);
  await membershipAudit(client, { groupId, actor, action: "comms.member_role_changed", after: { user_id: userId, member_role: memberRole } });
  await groupEvent(client, { groupId, kind: memberRole === "ADMIN" ? "ADMIN_GRANTED" : "ADMIN_REVOKED", actor, subjectUserId: userId });
  return row;
}
async function removeMember(client, { groupId, userId, actor }) {
  // Taking yourself out is leaving, which anyone may do (see `leaveChannel`).
  if (userId === actor.user_id) return leaveChannel(client, { groupId, actor });
  const { group, me } = await assertManager(client, groupId, actor);
  const target = await repo.findMember(client, groupId, userId);
  if (!target) return { removed: false };
  // An admin removes members. The owner is removed by nobody, and an admin
  // only by the owner (owner, 16 Dec 2026).
  if (repo.isOwner(group, target)) throw new AppError("GROUP_OWNER", "The group's owner cannot be removed.", 422);
  if (repo.isManager(group, target) && !repo.isOwner(group, me)) {
    throw new AppError("NOT_GROUP_OWNER", "Only the person who owns this group can remove an admin.", 403);
  }
  const removed = await repo.removeMember(client, groupId, userId);
  if (removed) {
    await membershipAudit(client, { groupId, actor, action: "comms.member_removed", after: { user_id: userId } });
    await groupEvent(client, { groupId, kind: "MEMBER_REMOVED", actor, subjectUserId: userId });
  }
  return { removed };
}
/** Anyone may leave a group (owner decision, 09/12/2026). Not a direct one:
 *  the other person would be left talking to nobody, in a conversation that
 *  "message them" would then open again. */
async function leaveChannel(client, { groupId, actor }) {
  await assertMember(client, groupId, actor.user_id);
  const g = await repo.getChannel(client, groupId);
  if (g && g.kind === "DIRECT") throw new AppError("DIRECT_CONVERSATION", "A direct conversation cannot be left.", 422);
  // The person an auditor asked is the conversation's only member: leaving
  // would leave the auditor's question with nobody (SET-19).
  if (g && g.kind === "AUDITOR") throw new AppError("AUDITOR_CONVERSATION", "An auditor's conversation cannot be left.", 422);
  const me = await repo.findMember(client, groupId, actor.user_id);
  const wasOwner = repo.isOwner(g, me);
  const removed = await repo.removeMember(client, groupId, actor.user_id);
  if (removed) {
    await membershipAudit(client, { groupId, actor, action: "comms.member_left", after: { user_id: actor.user_id } });
    await groupEvent(client, { groupId, kind: "MEMBER_LEFT", actor, subjectUserId: actor.user_id });
    // The owner left: the group passes to its longest-standing admin, else its
    // longest-standing member, so it always has someone who can make admins.
    if (wasOwner) await handOverOwner(client, { groupId, from: actor });
  }
  return { left: removed };
}
/** The group's owner has left it: the next in line becomes its owner. */
async function handOverOwner(client, { groupId, from }) {
  const g = await repo.getChannel(client, groupId);
  if (!g || g.kind === "DIRECT") return;
  // Still owned by someone who is here (a second OWNER row): nothing to hand.
  const members = await repo.listMembers(client, groupId);
  if (members.some((m) => repo.isOwner(g, m))) return;
  const next = await repo.successorFor(client, groupId);
  if (!next) return;
  await repo.setMemberRole(client, groupId, next, "OWNER");
  await groupEvent(client, { groupId, kind: "OWNER_HANDED", actor: from, subjectUserId: next });
}
/**
 * API F-22: this had no membership assert, so `GET /channels/:id/members`
 * disclosed the roster of ANY channel to anyone holding MOD-64 `view` — who is
 * in a private conversation is itself the sensitive part.
 */
async function listMembers(client, { groupId, actor }) {
  await assertMember(client, groupId, actor.user_id);
  return repo.listMembers(client, groupId);
}
async function setPinned(client, { groupId, actor, pinned }) { await assertMember(client, groupId, actor.user_id); return repo.setMemberFlag(client, groupId, actor.user_id, "is_pinned", pinned === true); }
/**
 * The photos and files of a conversation, each with the message it came in,
 * for Group Info, the person card and their "see all" grid (owner, 16 Dec
 * 2026). Membership-gated like every read here.
 */
async function sharedMedia(client, { groupId, kind, limit, beforeId, actor }) {
  await assertMember(client, groupId, actor.user_id);
  const k = String(kind || "PHOTOS").toUpperCase() === "FILES" ? "FILES" : "PHOTOS";
  const cursor = (Array.isArray(beforeId) ? beforeId[0] : beforeId) || null;
  if (cursor && !UUID_RE.test(String(cursor))) throw new AppError("INVALID_CURSOR", "That message is not in this conversation", 400);
  const [page, counts] = await Promise.all([
    repo.listSharedMedia(client, groupId, { kind: k, limit, beforeId: cursor }),
    cursor ? Promise.resolve(null) : repo.countSharedMedia(client, groupId),
  ]);
  return { group_id: groupId, kind: k, items: page.items, has_more: page.hasMore, counts };
}

// ── Messages ──
/**
 * One posted attachment → one `comms_attachment` row.
 *
 * Three kinds now share the table, and the kind decides which column carries
 * the pointer. It is normalised HERE rather than trusted from the request
 * because the client sends back exactly what `store()` handed it, and a body
 * that claimed `attachment_kind: "ERP"` while carrying a `vault_id` would
 * otherwise produce a row that renders as a record card pointing at a file.
 *
 * A descriptor whose kind is unrecognised falls back to VAULT, which is what
 * every row written before migration 13794 is.
 */
function attachmentRow(messageId, a) {
  const kind = a && a.attachment_kind;
  const base = {
    message_id: messageId,
    filename: (a && a.filename) || null,
    content_type: (a && a.content_type) || null,
    size_bytes: (a && a.size_bytes) || null,
  };
  if (kind === "MEDIA") {
    return { ...base, attachment_kind: "MEDIA", media_id: a.media_id || null };
  }
  if (kind === "CALL") {
    // A call summary card (PR-2). The card RESOLVES at read time, exactly like
    // an ERP reference: the summary can be regenerated in the other language,
    // and a reader must see the current draft, not the bytes that were frozen
    // into the message. The message itself carries only the pointer.
    return {
      ...base,
      attachment_kind: "CALL",
      call_id: (a && a.call_id) || null,
    };
  }
  if (kind === "ERP") {
    return {
      ...base,
      attachment_kind: "ERP",
      erp_kind: a.erp_kind || null,
      erp_id: a.erp_id || null,
      // The sender's view of the reference, cached ONLY as the fallback
      // caption for a reader without rights on the record. Never a figure —
      // see smartcomm.erp.service.js.
      erp_label: a.erp_label ? String(a.erp_label).slice(0, 120) : null,
    };
  }
  if (kind === "TASK") {
    // The live card of a task the message is about (LED-09). Resolved at each
    // read like the two above; the label is the title as the receiver was told
    // it, for a reader who can no longer open the task.
    return {
      ...base,
      attachment_kind: "TASK",
      task_id: a.task_id || null,
      erp_label: a.erp_label ? String(a.erp_label).slice(0, 300) : null,
    };
  }
  return { ...base, attachment_kind: "VAULT", vault_id: (a && a.vault_id) || null };
}

/** What the notification says when the message is attachments and no words. */
function attachmentSummary(attachments) {
  const list = attachments || [];
  if (!list.length) return "Sent an attachment";
  if (list.some((a) => a && a.is_voice_note)) return "Sent a voice note";
  if (list.some((a) => a && a.attachment_kind === "ERP")) return "Shared a record";
  if (list.some((a) => a && a.attachment_kind === "CALL")) return "Shared a call summary";
  if (list.some((a) => a && a.attachment_kind === "TASK")) return "Shared a task";
  const first = list[0] || {};
  if (first.kind === "IMAGE") return list.length > 1 ? `Sent ${list.length} photos` : "Sent a photo";
  if (first.kind === "VIDEO") return "Sent a video";
  return list.length > 1 ? `Sent ${list.length} files` : "Sent a file";
}

/** What was sent, in both languages, for somebody who reads French. */
function attachmentWords(attachments) {
  const list = attachments || [];
  const n = list.length;
  if (list.some((a) => a && a.is_voice_note)) return ["A voice note", "Une note vocale"];
  if (list.some((a) => a && a.attachment_kind === "ERP")) return ["A record", "Une fiche"];
  if (list.some((a) => a && a.attachment_kind === "CALL")) return ["A call summary", "Un résumé d'appel"];
  if (list.some((a) => a && a.attachment_kind === "TASK")) return ["A task", "Une tâche"];
  const first = list[0] || {};
  if (first.kind === "IMAGE") return n > 1 ? [`${n} photos`, `${n} photos`] : ["A photo", "Une photo"];
  if (first.kind === "VIDEO") return ["A video", "Une vidéo"];
  return n > 1 ? [`${n} files`, `${n} fichiers`] : ["A file", "Un fichier"];
}

/**
 * `notifyMembers: false` posts the message without raising its own notification.
 *
 * For callers that have ALREADY notified the same people about the same logical
 * event — the mail mention fan-out is the first (§7.4, addition f: "one logical
 * event produces at most one notification per user per channel"). Without it,
 * being mentioned on a mail thread arrives twice: once as the mention, once as
 * "new message in Smart Comms". The chat card is still posted and still shows
 * up in the channel; only the duplicate notification is skipped.
 */
async function postMessage(client, { groupId, body = null, mediaVaultId = null, replyTo = null, attachments = [], actor = {}, notifyMembers = true, scheduleId = null, tenantMeta = null, env = "live", clientRef = null, fromPerson = false, auto = null }) {
  assertNotSandbox(client);
  // A file a PERSON attaches must be one chat already showed them (audit K1).
  // Members download a conversation's files without the Vault, so a message
  // naming any document id would otherwise be a way to read any document in
  // the Vault: post it, then download it. System producers (the reconciliation
  // statement) attach their own documents and do not come through here.
  if (fromPerson) {
    const files = [
      ...(attachments || []).filter((a) => a && (!a.attachment_kind || a.attachment_kind === "VAULT")).map((a) => a.vault_id),
      ...(mediaVaultId ? [mediaVaultId] : []),
    ];
    for (const id of files) {
      if (!id || !(await repo.chatFileFor(client, id, actor.user_id))) {
        throw new AppError("VALIDATION_ERROR", "That file is not in a conversation you are in.", 422);
      }
    }
  }
  // An optimistic send retried after its answer was lost (15030): the bubble
  // already exists on the sender's screen, and a second row would be the same
  // message twice for everyone else. The stored message is the answer.
  if (clientRef && !scheduleId) {
    const already = await repo.findMessageByClientRef(client, actor.user_id, clientRef);
    if (already) {
      if (already.group_id !== groupId) throw new AppError("VALIDATION_ERROR", "client_ref belongs to another conversation", 422);
      return already;
    }
  }
  let m;
  await client.query("BEGIN");
  try {
    if (scheduleId) {
      const queued = await scheduled.claim(client, scheduleId);
      if (!queued) { await client.query("COMMIT"); return null; }
      groupId = queued.group_id;
      actor = await scheduled.sender(client, queued.sender_user_id, groupId);
      if (!actor) throw new AppError("NOT_A_MEMBER", "The sender can no longer post in this conversation.", 403);
      body = queued.body; attachments = queued.attachments; replyTo = queued.reply_to;
      await require("./smartcomm.schedule.service").validateAttachments(client, groupId, attachments, replyTo);
    }
    m = await writeMessage(client, { groupId, body, mediaVaultId, replyTo, attachments, actor, clientRef: scheduleId ? null : clientRef, auto });
    if (scheduleId) await scheduled.sent(client, scheduleId, m.message_id);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    // Two copies of the same retry racing: the unique index let one in, and
    // that one is the answer to both.
    if (clientRef && err && err.code === "23505") {
      const won = await repo.findMessageByClientRef(client, actor.user_id, clientRef);
      if (won && won.group_id === groupId) return won;
    }
    throw err;
  }
  await announceMessage(client, { groupId, body, attachments, m, actor, notifyMembers, tenantMeta, env });
  return m;
}

/**
 * The message's rows: the message, its attachments, the channel bump and the
 * event. No transaction of its own, so a caller can make it part of a larger
 * one (the call summary's send, audit B7); nothing here reaches outside the
 * database. `announceMessage` does that, after the commit.
 *
 * `auto` is a message the app writes in this person's name (`{ kind, facts }`,
 * 15780): each reader is shown it in their own language, and `body` is what the
 * receiver was sent.
 */
async function writeMessage(client, { groupId, body = null, mediaVaultId = null, replyTo = null, attachments = [], actor = {}, clientRef = null, auto = null }) {
  assertNotSandbox(client);
  await assertMember(client, groupId, actor.user_id);
  if (!body && !mediaVaultId && (!attachments || !attachments.length)) throw new AppError("EMPTY_MESSAGE", "Write a message or attach a file.", 422);
  await auditorRules(client, groupId, attachments);
  const row = { group_id: groupId, sender_user_id: actor.user_id || null, body, media_vault_id: mediaVaultId, reply_to_message_id: replyTo };
  if (clientRef) row.client_ref = clientRef;
  if (auto) row.auto = JSON.stringify(auto);
  const m = await repo.insertMessage(client, row);
  await recordMentions(client, { messageId: m.message_id, groupId, body, senderId: actor.user_id || null });
  for (const a of attachments || []) {
    /// eslint-disable-next-line no-await-in-loop
    await repo.addAttachment(client, attachmentRow(m.message_id, a));
  }
  await repo.updateChannel(client, groupId, {}); // bump updated_at (a touch; see the repo)
  await emitEvent(client, { eventTypeKey: events.MESSAGE_POSTED, moduleKey: events.MODULE, entityRef: "comms_message:" + m.message_id, actorUserId: actor.user_id || null });
  return m;
}

/**
 * Who `body` names with an @, written as rows (`@all` expanded to every member
 * but the writer). Inside the caller's transaction, so a message and the
 * mentions it carries land together.
 *
 * `replace` is an edit: what the message named before is dropped even when the
 * new words name nobody. A new message with no `@` in it costs no query at all.
 */
async function recordMentions(client, { messageId, groupId, body, senderId, replace = false }) {
  if (!body || !String(body).includes("@")) {
    if (replace) await repo.replaceMentions(client, { messageId, groupId, rows: [] });
    return [];
  }
  const people = await repo.mentionPeople(client, groupId);
  const named = mentionDetect.mentionTargets(body, people);
  const direct = new Set(named.user_ids.filter((id) => id !== senderId));
  const rows = [...direct].map((user_id) => ({ user_id, via_all: false }));
  if (named.all) {
    for (const p of people) {
      if (p.user_id !== senderId && !direct.has(p.user_id)) rows.push({ user_id: p.user_id, via_all: true });
    }
  }
  if (rows.length || replace) await repo.replaceMentions(client, { messageId, groupId, rows });
  return rows;
}

/** As much of a message as its alert shows. */
const alertText = (body) => String(body).slice(0, 500);
/** The alerts a message already raised, reworded with it (edited or deleted). */
const rewordAlerts = (client, words) => require("../notification/notification.service").rewordMessageAlerts(client, words);

/**
 * The notification a chat message raises, in the shape both kinds share: the
 * plain "new message" one and the "mentioned you" one differ in headline, key,
 * push tag and priority, and in nothing a recipient's device does with them.
 */
function messageNotification({ groupId, m, body, attachments, title, titleFr, eventTypeKey, pushTag, priority = "NORMAL", about = null }) {
  return {
    eventTypeKey,
    priority,
    title: String(title).slice(0, 90),
    // The message is whoever wrote it's, in whatever language they wrote it.
    fr: { title: String(titleFr || title).slice(0, 90), body: body ? alertText(body) : attachmentWords(attachments)[1] },
    // A lock screen that says "Sent an attachment" for a voice note tells
    // the reader nothing about whether to pick up the phone. Naming the
    // format costs nothing and is the difference between acting now and
    // opening the app to find out.
    body: body ? alertText(body) : attachmentSummary(attachments),
    about: {
      ...about, text: body ? String(body).slice(0, 900) : null,
      facts: body || !attachments || !attachments.length ? [] : [[["Sent", "Envoi"], { say: attachmentWords(attachments) }]],
    },
    entityRef: "comms_message:" + m.message_id,
    category: "comms",
    // Straight to the message, in the channel it was posted in: the chat page
    // reads `?channel=` and `&message=` (features/comms/team-chat.tsx) and
    // opens the thread on that message, however far back it is.
    url: `${conversationLink(groupId)}&message=${m.message_id}`,
    // Collapse per CHANNEL: a fast back-and-forth in one channel becomes
    // one notification showing the latest message, while a message in a
    // different channel stays its own. `renotify` keeps the replacement
    // audible rather than silently swapping the text.
    pushTag,
    renotify: true,
    // Somebody in the company is talking to this person right now.
    urgency: "high",
    // Same reliability promise mail has made since it was written: a
    // notification that reaches NO device must reach the person some
    // other way. Chat was the one conversational channel without it, so
    // a colleague messaging someone with no registered device produced
    // an in-app row they would see whenever they next happened to open
    // the app — which, for the channel people use when they need an
    // answer now, is indistinguishable from not being told.
    //
    // It is not an email per message. `deliverOutbound` sends it only
    // when push reached ZERO devices, and two carve-outs there already
    // hold: nothing is sent to someone who SILENCED this category (that
    // would route around an opt-out they made on purpose), and nothing
    // is sent when the deploy has no VAPID keypair at all (an operations
    // problem an email per notification would bury while flooding every
    // inbox).
    //
    // What it does not bound is VOLUME for a recipient who has push
    // available and has simply never opted a device in: `pushTag`
    // collapses a fast exchange into one BANNER, but the email leg has
    // no equivalent, so twenty messages in one channel are twenty
    // emails. Mail lives with the same shape and its volume is bounded
    // by real mail arriving; chat's is not. If that bites, the fix is a
    // per-(user, channel) cooldown on the fallback leg rather than
    // removing it — see the note on this in doc/PUSH_NOTIFICATIONS.md.
    emailFallback: true,
    pushData: { kind: "comms", group_id: groupId, message_id: m.message_id },
  };
}

/** A group's name; a conversation between two people has none worth printing. */
const groupNameOf = (group) => (group && group.kind !== "DIRECT" && group.name) || null;

/** The group's name for an email's facts, or null: a name that cannot be read must not cost the message its notification. */
const groupNameFor = (client, groupId) => guarded(client, async () => groupNameOf(await repo.getChannel(client, groupId)));

/**
 * Tell the people a message names (owner decisions, 16 Dec 2026).
 *
 * There is no Mute (owner decision, 16 Dec 2026): everyone a message names,
 * one by one or through `@all`, is told that it names them.
 *
 * The headline names the writer and the conversation, which is what decides
 * whether to pick up the phone; the push tag is its own, so a mention is never
 * collapsed into, and replaced by, the next plain message in the same chat.
 *
 * Returns the people told, so the caller does not tell them twice.
 */
async function notifyMentioned(client, { groupId, rows, m, body, attachments, actor = {} }) {
  if (!rows.length) return new Set();
  const named = rows.filter((r) => !r.via_all).map((r) => r.user_id);
  const named1 = new Set(named);
  const everyone = rows.filter((r) => r.via_all && !named1.has(r.user_id)).map((r) => r.user_id);
  const group = await repo.getChannel(client, groupId);
  const who = (actor && (actor.display_name || actor.email)) || "Someone";
  const where = groupNameOf(group) ? ` in ${group.name}` : "";
  const whoFr = who === "Someone" ? "Quelqu'un" : who;
  const whereFr = groupNameOf(group) ? ` dans ${group.name}` : "";
  const notifier = require("../notification/notification.service");
  const base = { groupId, m, body, attachments, eventTypeKey: "comms.mentioned", pushTag: `comms-mention:${groupId}`, priority: "HIGH", about: { actor: who === "Someone" ? null : who, group: groupNameOf(group) } };
  if (named.length) await notifier.notifyMany(client, named, messageNotification({ ...base, title: `${who} mentioned you${where}`, titleFr: `${whoFr} vous mentionne${whereFr}` }));
  if (everyone.length) await notifier.notifyMany(client, everyone, messageNotification({ ...base, title: `${who} mentioned everyone${where}`, titleFr: `${whoFr} mentionne tout le monde${whereFr}` }));
  return new Set([...named, ...everyone]);
}

/**
 * A task changed: every conversation it was sent to draws its card again. The
 * card is read live (workspace/task-card.js), so all it needs is a nudge.
 * Best-effort, and nothing in TEST, whose tasks are in no chat.
 */
async function taskChanged(client, taskId) {
  if (isSandboxClient(client)) return;
  for (const groupId of await repo.groupsWithTask(client, taskId)) rtPublish(groupId, "comms:message_edited", { group_id: groupId });
}

/** After the commit: link previews, the realtime broadcast and the members'
 *  notifications. Best-effort throughout; the message is already sent. */
async function announceMessage(client, { groupId, body = null, attachments = [], m, actor = {}, notifyMembers = true, tenantMeta = null, env = "live" }) {
  // The preview rows for a message a person just sent, written OUTSIDE the
  // transaction on purpose. A link preview is bookkeeping about somebody
  // else's web page: it must never be able to fail a send, hold the message's
  // row locks while a third party is slow, or — worst — make a message
  // undeliverable because a tenant's Redis is down. Everything here is wrapped,
  // and the only consequence of any of it failing is that the card shows up on
  // the first read instead of before it.
  try {
    await links.recordSentLinks(client, { body, m, tenantMeta, env });
  } catch {
    /* @silent:storage|parse|teardown */
  }
  rtPublish(groupId, "comms:message", { group_id: groupId, message: m });
  // The second tick, for every recipient whose device is reachable right now.
  // Everyone else gets it when they next connect (realtime attachPresence).
  try {
    const slug = requestContext.getTenant();
    const recipients = await repo.memberUserIds(client, groupId, actor.user_id || null);
    await receipts.deliverToOnline(client, {
      groupId, recipients, slug, env: requestContext.getEnv() || env, publish: rtPublish,
    });
  } catch {
    /* @silent:storage — a delivered tick that waits for the next connect, never the message */
  }
  // G22 — a posted message notifies the OTHER members through the same
  // preference-honouring channel every other module uses (IN_APP + optional
  // EMAIL/PUSH per user preference). Best-effort and AFTER commit: a notify
  // failure must never fail the message itself. The sender is excluded — you
  // already know you wrote it.
  try {
    // Every other member, always: there is no Mute (owner, 16 Dec 2026).
    const others = notifyMembers
      ? await repo.memberUserIds(client, groupId, actor.user_id || null)
      : [];
    // The people this message names are told that, once, in place of the
    // plain "new message" (one logical event, one notification).
    const mentioned = notifyMembers && body && String(body).includes("@")
      ? (await repo.listMentions(client, m.message_id)).filter((r) => others.includes(r.user_id))
      : [];
    const told = await notifyMentioned(client, { groupId, rows: mentioned, m, body, attachments, actor });
    const plain = others.filter((u) => !told.has(u));
    if (plain.length) {
      // `../notification/…`, NOT `../../`. This file sits at
      // src/modules/smartcomm/ — one level shallower than every OTHER
      // notification caller (src/modules/<area>/<sub>/), which is where the
      // `../../` was copied from. From here it resolved to
      // src/notification/notification.service, a directory that has never
      // existed, so this line threw MODULE_NOT_FOUND into the best-effort
      // catch below and Smart Comms notified NOBODY — no in-app row, no
      // push, no email — silently, for every message ever posted.
      //
      // The catch is right to be there (a notify failure must not fail the
      // message) and is exactly what hid this: a require error and a push
      // service being briefly unreachable are indistinguishable to it.
      await require("../notification/notification.service").notifyMany(client, plain, messageNotification({
        groupId, m, body, attachments,
        about: { actor: (actor && (actor.display_name || actor.email)) || null, group: await groupNameFor(client, groupId) },
        eventTypeKey: "comms.message_posted",
        // The SENDER is the headline and the message is the body — the shape
        // every messaging app uses, and the one that reads correctly on a
        // lock screen. It used to put the message text in BOTH, so a
        // notification showed the same sentence twice and never said who
        // wrote it.
        // `req.user` carries `display_name`, not `full_name` (middleware/auth.js).
        // Falling back to the message text keeps this no worse than what it
        // replaced for a caller that passes neither — a system-posted card,
        // say, which has no human sender to name.
        title: (actor && (actor.display_name || actor.email)) || body || "New message in Smart Comms",
        titleFr: (actor && (actor.display_name || actor.email)) || body || "Nouveau message dans Communications",
        pushTag: `comms:${groupId}`,
      }));
    }
  } catch (err) {
    // Notify is best-effort: never mask the message that succeeded. But it
    // failed with no log at all (audit 08/12), so a chat whose notifications
    // never reached anyone was invisible. Our code failing is a fault.
    logger.warn({ err, group_id: groupId }, "[comms] message notifications failed");
    require("../../shared/observability/capture").captureIfOurs(err, { route: "comms/notify" });
  }
}

/**
 * G22 — acknowledge a message (the legacy's read-receipt-on-a-directive).
 * Only a channel member may acknowledge; idempotent per user (the first stamp
 * sticks). The sender can see who acknowledged via the message row's
 * acknowledged_by/acknowledged_at columns.
 */
async function acknowledge(client, { messageId, actor }) {
  const m = await repo.getMessage(client, messageId);
  if (!m) throw new AppError("NOT_FOUND", "Message not found", 404);
  await assertMember(client, m.group_id, actor.user_id);
  const row = await repo.acknowledgeMessage(client, messageId, actor.user_id);
  return { acknowledged: true, message_id: messageId, acknowledged_by: row.acknowledged_by, acknowledged_at: row.acknowledged_at };
}
async function editMessage(client, { messageId, body, actor }) {
  const m = await repo.getMessage(client, messageId);
  if (!m) throw new AppError("NOT_FOUND", "Message not found", 404);
  if (m.sender_user_id !== actor.user_id) throw new AppError("NOT_YOURS", "You can only edit your own message", 403);
  await assertMember(client, m.group_id, actor.user_id);
  if (m.deleted_at) throw new AppError("NOT_FOUND", "Message was deleted", 404);
  await auditorRules(client, m.group_id, []);
  const before = await repo.listMentions(client, messageId);
  let updated;
  let rows;
  await client.query("BEGIN");
  try {
    updated = await repo.editMessage(client, messageId, body);
    if (!updated) throw new AppError("NOT_FOUND", "Message was deleted", 404);
    rows = await recordMentions(client, { messageId, groupId: m.group_id, body, senderId: actor.user_id, replace: true });
    await rewordAlerts(client, { messageId, body: alertText(body), bodyFr: alertText(body) });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
  rtPublish(m.group_id, "comms:message_edited", { group_id: m.group_id, message: updated });
  // An edit that ADDS a name tells that person, as a message naming them
  // would have; nobody already named is told again for a corrected typo.
  const had = new Set(before.map((r) => r.user_id));
  const added = rows.filter((r) => !had.has(r.user_id));
  if (added.length) {
    try {
      await notifyMentioned(client, { groupId: m.group_id, rows: added, m: updated, body, attachments: [], actor });
    } catch (err) {
      logger.warn({ err, group_id: m.group_id }, "[comms] mention notifications failed");
      require("../../shared/observability/capture").captureIfOurs(err, { route: "comms/notify" });
    }
  }
  return updated;
}
async function deleteMessage(client, { messageId, actor }) {
  const m = await repo.getMessage(client, messageId);
  if (!m) throw new AppError("NOT_FOUND", "Message not found", 404);
  if (m.sender_user_id !== actor.user_id) throw new AppError("NOT_YOURS", "You can only delete your own message", 403);
  await auditorRules(client, m.group_id, []);
  let deleted;
  await client.query("BEGIN");
  try {
    deleted = Boolean(await repo.softDeleteMessage(client, messageId));
    if (deleted) await rewordAlerts(client, { messageId, body: "This message was deleted", bodyFr: "Ce message a été supprimé" });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
  if (deleted) rtPublish(m.group_id, "comms:message_deleted", { group_id: m.group_id, message_id: messageId }, m.sender_user_id);
  return { deleted };
}
/**
 * A page of messages, with everything the bubble needs to render attached.
 *
 * `erpAllow` is the set of module keys THIS READER holds `view` on, resolved
 * per-request by the controller. It is threaded down here rather than looked up
 * in the service because permissions live on the request, and because passing
 * it explicitly makes it impossible to forget: an ERP card resolved without it
 * is a card with `redacted: true`, which fails safe.
 *
 * Three fan-out queries for the whole page, not three per message. Fifty
 * bubbles used to be one query because a bubble was a line of text; the cost of
 * making them rich is paid once per page, not once per bubble.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Messages drawn before the one a `through_id` opens, and the most one read returns. */
const THROUGH_CONTEXT = 10;
const THROUGH_MAX = 2000;

async function thread(client, { groupId, actor, limit, before, beforeId, throughId, erpAllow = new Set(), tenantMeta = null, env = "live", erpDb = null, taskReach = {}, app = 0 }) {
  await assertMember(client, groupId, actor.user_id);
  await repo.touchPresence(client, groupId, actor.user_id);
  // `before` is a query-string value and can arrive as an array (`?before=x&
  // before=y`), which node-postgres would serialise as a Postgres array literal
  // against a timestamptz comparison — a 500 rather than a page of messages.
  // The first value is the right reading here: a cursor has one position.
  const timeCursor = (Array.isArray(before) ? before[0] : before) || null;
  /* `before_id` is the cursor the thread pages on (8 Dec 2026): the oldest
   * message the reader holds. Why a message and not its time is on
   * `listMessagesPage`. It must be a message OF THIS conversation: a cursor
   * from another one is refused rather than answered with an empty page, which
   * would read on screen as "this is where the conversation starts". */
  const idCursor = (Array.isArray(beforeId) ? beforeId[0] : beforeId) || null;
  let cursorAt = timeCursor;
  if (idCursor) {
    const at = UUID_RE.test(String(idCursor)) ? await repo.getMessage(client, String(idCursor)) : null;
    if (!at || at.group_id !== groupId) {
      throw new AppError("INVALID_CURSOR", "That message is not in this conversation", 400);
    }
    cursorAt = at.created_at;
  }
  const cursor = idCursor || timeCursor;
  let pageLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  /* `through_id` (16 Dec 2026): open the thread on one message, however far
   * back (a shared photo, a reply's quote, a notification). The page is made
   * long enough to reach it, plus a few before it for context, in ONE read, so
   * it joins the pages the reader holds with no gap (thread-pages.ts). A
   * message that is not in this conversation is refused, as a cursor is. */
  const through = (Array.isArray(throughId) ? throughId[0] : throughId) || null;
  if (through) {
    const at = UUID_RE.test(String(through)) ? await repo.getMessage(client, String(through)) : null;
    if (!at || at.group_id !== groupId) {
      throw new AppError("MESSAGE_NOT_FOUND", "That message is not in this conversation", 404);
    }
    const reach = await repo.countMessagesThrough(client, groupId, at.message_id, idCursor);
    pageLimit = Math.min(Math.max(pageLimit, reach + THROUGH_CONTEXT), THROUGH_MAX);
  }
  const page = await repo.listMessagesPage(client, groupId, {
    limit: pageLimit, before: idCursor ? null : timeCursor, beforeId: idCursor, max: THROUGH_MAX,
  });
  const { messages } = page;
  const ids = messages.map((m) => m.message_id);

  const [attachments, reactions, starred, mentioned] = await Promise.all([
    repo.listAttachmentsForMessages(client, ids),
    repo.listReactionsForMessages(client, ids),
    repo.listStarsForMessages(client, ids, actor.user_id),
    repo.mentionsOfUser(client, ids, actor.user_id),
  ]);
  const mentionSet = new Set(mentioned);

  // Resolve every ERP reference on the page against the reader, once per
  // distinct record rather than once per bubble — the same invoice quoted
  // three times in a conversation is one lookup.
  const erpRefs = attachments.filter((a) => a.attachment_kind === "ERP" && a.erp_id);
  const seen = new Map();
  for (const r of erpRefs) {
    const key = `${r.erp_kind}:${r.erp_id}`;
    if (!seen.has(key)) seen.set(key, r);
  }
  // `erpDb` is the reader's environment (the controller passes `tenantDb`): a
  // chat is live, a record is business data. A record the reader's side does not
  // hold resolves to the redacted card, never an error, so a message that names
  // a TEST-only file still renders in LIVE. Awaited on its own, before anything
  // else reads `client`: the nested call moves the shared connection while it runs.
  const refList = [...seen.values()];
  const cards = !refList.length
    ? []
    : erpDb
      ? await erpDb((envClient) => erp.resolveMany(envClient, refList, erpAllow))
      : await erp.resolveMany(client, refList, erpAllow);
  const cardByKey = new Map([...seen.keys()].map((k, i) => [k, cards[i]]));

  // Call summary cards (PR-2), resolved the same way and for the same reason:
  // one lookup per distinct CALL on the page, and the card the reader sees is
  // the CURRENT draft/record rather than what was frozen into the message —
  // a summary can be regenerated in the other language after it was posted, and
  // a reader must see the same thing the transcript link will show them.
  const callRefs = attachments
    .filter((a) => a.attachment_kind === "CALL" && a.call_id)
    .map((a) => ({ call_id: a.call_id, message_id: a.message_id }));
  const callCards = await pipeline.cardsForCallIds(client, callRefs, { userId: actor.user_id });

  // Tasks (LED-09), on the same terms: one read per page, for this reader.
  const taskRefs = attachments.filter((a) => a.attachment_kind === "TASK" && a.task_id).map((a) => ({ task_id: a.task_id, label: a.erp_label }));
  const taskCards = !taskRefs.length ? new Map() : await taskCard().cardsFor(client, taskRefs, { user_id: actor.user_id, ...taskReach });

  const starSet = new Set(starred);
  const byMessage = new Map(ids.map((id) => [id, { attachments: [], reactions: [] }]));
  for (const a of attachments) {
    const bucket = byMessage.get(a.message_id);
    if (!bucket) continue;
    bucket.attachments.push(
      a.attachment_kind === "ERP"
        ? { ...a, erp_card: cardByKey.get(`${a.erp_kind}:${a.erp_id}`) || null }
        : a.attachment_kind === "CALL"
          ? { ...a, call_card: callCards.get(`${a.message_id}:${a.call_id}`) || null }
          : a.attachment_kind === "TASK"
            ? { ...a, task_card: taskCards.get(a.task_id) || null }
            : a,
    );
  }
  for (const r of reactions) {
    const bucket = byMessage.get(r.message_id);
    if (bucket) bucket.reactions.push({ emoji: r.emoji, count: r.count, users: r.users });
  }

  // Link previews, resolved for THIS page, after the messages are in hand.
  //
  // A separate call rather than a JOIN, and never a fetch: a thread read is the
  // hot path of the most-used screen in the product, and a card is worth at most
  // one indexed lookup per distinct URL. Where a URL has no row yet — a message
  // older than this feature, a link pasted by a producer that never queued a
  // fetch — `previewsFor` creates the row and enqueues the work, so the reader
  // sees nothing and the NEXT reader sees a card. A slow third-party site is
  // therefore never able to make opening a chat slow, which is the property the
  // split exists to buy.
  const previews = await links.previewsFor(client, messages, { tenantMeta, env });
  // The caller's call-summary drafts for this conversation, pinned above the
  // composer (owner decision O3). First page only: an older page is history.
  const pendingCallSummaries = cursor ? [] : await pipeline.pendingDrafts(client, { groupId, actor });

  // The ticks on the reader's own messages (15030), from the members' delivered
  // and read watermarks, and the calls that fall inside this page so the thread
  // can say "Missed voice call" at the moment it happened. A page with an
  // older page behind it starts at its oldest message; older calls belong to
  // the older page. The last page has no floor, so the calls placed before the
  // first message are on it.
  // The group's change lines ("Tom added Joel", 15400) take the same window.
  const windowOf = { since: page.hasMore && messages[0] ? messages[0].created_at : null, until: cursorAt || null };
  const [members, calls, groupEvents, quoted] = await Promise.all([
    repo.receiptMembers(client, groupId),
    // The group calls among them only for a page that can draw one (`app`).
    repo.listCallsForThread(client, groupId, { ...windowOf, groups: groupCalls.knowsGroups(app) })
      .then((rows) => groupCalls.withPeople(client, rows)),
    repo.listGroupEventsForThread(client, groupId, windowOf),
    // What each reply quotes, so the quote is drawn and opens its message even
    // when that message is older than every page the reader holds.
    repo.replyPreviews(client, groupId, messages.map((m) => m.reply_to_message_id)),
  ]);
  const withTicks = receipts.deriveDelivery(messages, members, actor.user_id);
  // Every sender on the page, named from the payload (audit K2): the client's
  // colleague list is one page of fifty and read "Someone" past it.
  const names = await repo.namesFor(client, messages.map((m) => m.sender_user_id));
  // An auditor is not an app_user: their messages carry the grant, and the
  // name they had when they asked is on the conversation's auditor row (SET-19).
  const auditorLabel = messages.some((m) => m.sender_portal_access_id)
    ? ((await client.query("SELECT auditor_name FROM comms_auditor_thread WHERE group_id = $1", [groupId])).rows[0] || {}).auditor_name || null
    : null;

  return {
    group_id: groupId,
    // Whether there is an older page: the thread loads it as the reader nears
    // the top, and stops offering it when this is false.
    has_more: page.hasMore,
    pending_call_summaries: pendingCallSummaries,
    calls,
    events: groupEvents,
    messages: withTicks.map((m) => ({
      ...m,
      reply_to: m.reply_to_message_id ? quoted.get(m.reply_to_message_id) || null : null,
      sender_name: m.sender_user_id
        ? names.get(m.sender_user_id) || null
        : m.sender_portal_access_id ? `(Auditor) ${auditorLabel || "Auditor"}` : null,
      attachments: byMessage.get(m.message_id)?.attachments || [],
      reactions: byMessage.get(m.message_id)?.reactions || [],
      starred_by_me: starSet.has(m.message_id),
      // This message names the reader (@them or @all): the bubble's highlight
      // and the thread's jump-to-mention. Deleted words name nobody.
      mentions_me: !m.deleted_at && mentionSet.has(m.message_id),
      // The URLs in this bubble, in reading order. The CARD is not here: it lives
      // once in `links.by_url`, because a link quoted nine times in one thread is
      // nine references to one preview and not nine copies of a description.
      link_urls: previews.byMessage[m.message_id] || [],
    })),
    links: previews.byUrl,
  };
}

// ── Reactions / stars / search ──

/**
 * Membership check for an operation addressed by MESSAGE id rather than channel
 * id (API F-22).
 *
 * `react` and `star` took a bare `messageId` and never checked anything, so any
 * user holding MOD-64 `view` could react to or star ANY message in ANY channel
 * — including channels they are not a member of and cannot otherwise see. A
 * reaction is broadcast over the realtime channel, so it was also a way to
 * announce your presence in a private conversation.
 *
 * Resolving the message to its channel first is what makes the existing
 * `assertMember` reachable from these two.
 *
 * Returns the message, since both callers need it anyway.
 */
async function assertMessageMember(client, messageId, userId) {
  const msg = await repo.getMessage(client, messageId);
  // Same error as a non-member on a channel: not disclosing whether the message
  // id exists is the point.
  if (!msg) throw new AppError("NOT_A_MEMBER", NOT_IN_IT, 403);
  await assertMember(client, msg.group_id, userId);
  return msg;
}

async function react(client, { messageId, emoji, actor }) {
  const msg = await assertMessageMember(client, messageId, actor.user_id);
  const r = await repo.toggleReaction(client, { messageId, userId: actor.user_id, emoji });
  const reactions = await repo.listReactions(client, messageId);
  rtPublish(msg.group_id, "comms:reaction", { group_id: msg.group_id, message_id: messageId, reactions });
  return { ...r, reactions };
}

async function star(client, { messageId, actor }) {
  await assertMessageMember(client, messageId, actor.user_id);
  return repo.toggleStar(client, { messageId, userId: actor.user_id });
}
const starred = (client, actor) => repo.listStarredForUser(client, actor.user_id);
/**
 * Cross-channel message search.
 *
 * `term` is coerced to a string before anything reads its length, because
 * `?q=a&q=b` hands Express an ARRAY. `["a","b"].length` is 2, which sails past
 * a `< 2` guard meant to reject one-character searches, and the value then
 * string-concatenates into the ILIKE pattern as "a,b" — so the guard measured
 * the number of parameters while the query searched for something the user
 * never typed. CodeQL calls this type confusion through parameter tampering.
 *
 * Joining rather than taking the first is deliberate: somebody who sent two
 * values meant both, and a search for "a,b" finding nothing is a truthful
 * answer where silently searching for "a" is not.
 */
async function search(client, { actor, term }) {
  const q = (Array.isArray(term) ? term.join(",") : String(term ?? "")).trim();
  if (q.length < 2) throw new AppError("BAD_SEARCH", "Type at least two letters to search.", 422);
  return repo.searchMessages(client, actor.user_id, q);
}

// ── Reads / presence ──
/**
 * The reader has SEEN the conversation. The client calls this only when the
 * thread is open, the tab is in front and the reader is at the bottom (owner
 * decision, 8 Dec 2026): calling it is the claim that they saw it.
 *
 * So their own alerts about it leave the bell as well (owner, 31/12/2026;
 * `alerts`: how many did). A call summary they still have to review is not one
 * of them: seeing the conversation does not send it.
 */
async function markRead(client, { groupId, actor }) {
  await assertMember(client, groupId, actor.user_id);
  const advanced = await repo.markChannelRead(client, groupId, actor.user_id);
  rtPublish(groupId, "comms:read", { group_id: groupId, user_id: actor.user_id });
  // The senders' ticks turn, only when something they sent was actually unread.
  if (advanced) rtPublish(groupId, receipts.RECEIPT_EVENT, { group_id: groupId, user_id: actor.user_id, kind: "READ" });
  const alerts = await require("../notification/notification.service").markConversationRead(client, {
    userId: actor.user_id, link: conversationLink(groupId),
  });
  return { ok: true, alerts };
}

/**
 * Message Info: who has the message and who has read it, with the time. Only
 * for the sender, as in WhatsApp: the receipts are about what YOU sent.
 */
async function messageInfo(client, { messageId, actor }) {
  const m = await assertMessageMember(client, messageId, actor.user_id);
  if (m.sender_user_id !== actor.user_id) throw new AppError("NOT_YOURS", "Message info is for messages you sent", 403);
  const rows = await repo.messageReceipts(client, m);
  return {
    message_id: m.message_id,
    created_at: m.created_at,
    members: rows.map((r) => ({
      user_id: r.user_id,
      full_name: r.full_name,
      avatar_ref: r.avatar_ref,
      delivered: !!r.is_delivered,
      read: !!r.is_read,
      delivered_at: r.is_delivered ? r.delivered_at || null : null,
      read_at: r.is_read ? r.read_at || null : null,
    })),
  };
}
const unread = (client, actor) => repo.unreadCountForUser(client, actor.user_id);

// ── Drafts ──
const getDraft = (client, { groupId, actor }) => repo.getDraft(client, groupId, actor.user_id);
const saveDraft = (client, { groupId, body, actor }) => repo.upsertDraft(client, { groupId, userId: actor.user_id, body });
async function clearDraft(client, { groupId, actor }) { await repo.deleteDraft(client, groupId, actor.user_id); return { ok: true }; }

// ── Quick replies ──
const listQuickReplies = (client, actor) => repo.listQuickReplies(client, actor.user_id);
const createQuickReply = (client, { data, actor }) => repo.createQuickReply(client, { owner_user_id: actor.user_id, label: data.label, body: data.body });
async function updateQuickReply(client, { id, patch, actor }) {
  const row = await repo.updateQuickReply(client, id, patch, actor.user_id);
  if (!row) throw new AppError("NOT_FOUND", "Quick phrase not found", 404);
  return row;
}
async function deleteQuickReply(client, { id, actor }) {
  const row = await repo.deleteQuickReply(client, id, actor.user_id);
  if (!row) throw new AppError("NOT_FOUND", "Quick phrase not found", 404);
  return { deleted: true };
}

// ── Media + ERP references ──
/**
 * Upload one file into a channel and hand back an attachment descriptor.
 *
 * Membership is asserted HERE and not in the media service, so the media
 * service stays a store rather than a second place authorisation is decided —
 * `assertMember` is passed down to the reads that need it for the same reason.
 *
 * The message is NOT posted by this call. The composer uploads while the person
 * is still typing and posts one message carrying the descriptors afterwards,
 * which is what lets a picture appear in the bubble the instant it is sent
 * rather than a beat later.
 */
async function uploadMedia(client, { groupId, file, isVoiceNote, durationMs, waveform, width, height, slug, actor }) {
  await assertMember(client, groupId, actor.user_id);
  return media.store(client, { groupId, file, isVoiceNote, durationMs, waveform, width, height, slug, actor });
}

/**
 * Transcribe a voice note because a member asked, and tell the channel.
 *
 * Reader-initiated, not upload-initiated — see the long note in
 * `smartcomm.media.service.js` for why the provider is no longer called for
 * every clip anybody records.
 *
 * The realtime publish stays, and now earns more than it did: one person
 * pressing Transcribe puts the words under the bubble for everyone else who
 * has the thread open, so the second and third member of a channel do not each
 * pay for the same clip to learn the same sentence.
 *
 * `groupId` comes off the media row rather than the URL: the caller addresses a
 * media id, and taking the channel from anywhere but the row it belongs to
 * would let a member of channel A publish into channel B.
 */
async function transcribeVoiceNote(client, { mediaId, language, actor }) {
  const row = await media.transcribeVoiceNote(client, { mediaId, language, assertMember, actor });
  if (row) {
    rtPublish(row.group_id, "comms:transcript", {
      group_id: row.group_id,
      media_id: mediaId,
      transcript: row.transcript,
      transcript_status: row.transcript_status,
    }, row.uploaded_by);
  }
  return {
    media_id: mediaId,
    transcript: (row && row.transcript) || null,
    transcript_status: (row && row.transcript_status) || "FAILED",
  };
}

const mediaBytes = (client, { mediaId, actor }) => media.bytes(client, { mediaId, assertMember, actor });
/**
 * A document sent in chat, for anyone in a conversation that carries it,
 * whether or not they hold the Vault (audit K1, owner decision 09/12/2026).
 * The same "not yours" answer for a file that does not exist and one that is
 * not reachable, so an id's existence is not disclosed.
 */
async function chatFile(client, { vaultId, actor }) {
  const reach = await repo.chatFileFor(client, vaultId, actor.user_id);
  if (!reach) throw new AppError("NOT_FOUND", "That file is not in a conversation you are in.", 404);
  const { doc, buffer } = await require("../vault/document_vault/document_vault.service").fetchBytes(client, vaultId);
  return { doc, buffer, filename: reach.filename || doc.original_name || null };
}
const promoteMedia = (client, { mediaId, actor, slug, docType, entityRef }) =>
  media.promote(client, { mediaId, assertMember, actor, slug, docType, entityRef });

const erpSearch = (client, { term, allow, kinds, limit }) => erp.search(client, { term, allow, kinds, limit });
const erpCard = (client, { kind, id, allow }) => erp.resolve(client, { kind, id, allow });

// ── Directory + what a certificate reads (smartcomm.certificate.service) ──
const colleagues = (client, q, actor = {}) => repo.listColleagues(client, q, { excludeUserId: actor.user_id || null });
/**
 * The conversation a certificate is asked for, for somebody who is in it: the
 * rule every read of a thread has, and the whole of the rule here (owner
 * decision, 24/12/2026: only the people in a chat, not even the CEO).
 */
async function certificateSource(client, { groupId, actor = {} }) {
  await assertMember(client, groupId, actor.user_id);
  return certificate.chatSource(groupId);
}
/** What a message said before it was edited or deleted: somebody in the chat, and the route asks for Approve. */
async function messageHistory(client, { messageId, actor = {} }) {
  const message = await assertMessageMember(client, messageId, actor.user_id);
  return certificate.originals(client, { message, actor });
}

// The reconciliation statement (MOD-76/Q19) posts into the file's own thread.
const findDossierChannel = (client, { dossierId }) => repo.findDossierChannel(client, dossierId);

module.exports = {
  assertMember,
  listChannels, getChannel, createChannel, setArchived, findDossierChannel,
  addMember, removeMember, leaveChannel, renameChannel, updateGroupInfo, listMembers, setPinned,
  setMemberRole, setGroupPhoto, removeGroupPhoto, sharedMedia,
  postMessage, writeMessage, announceMessage, taskChanged, editMessage, deleteMessage, thread,
  react, star, starred, search, markRead, messageInfo, unread,
  getDraft, saveDraft, clearDraft,
  listQuickReplies, createQuickReply, updateQuickReply, deleteQuickReply,
  colleagues, certificateSource, messageHistory, acknowledge,
  uploadMedia, mediaBytes, chatFile, promoteMedia, transcribeVoiceNote,
  erpSearch, erpCard,
};
