// search:none — Smart Comms has its own message search in Comms (smartcomm GET /search).
"use strict";
const service = require("./smartcomm.service");
const calls = require("./smartcomm.call.service");
const groups = require("./smartcomm.group-call.service");
const callRecords = require("./smartcomm.call.pipeline.service");
const schedule = require("./smartcomm.schedule.service");
const cfg = require("./smartcomm.config.service");
const erp = require("./smartcomm.erp.service");
const links = require("./smartcomm.links.service");
const people = require("./smartcomm.people");
const cleanup = require("./smartcomm.cleanup.service");
const { asyncHandler, AppError } = require("../../utils/errors");
const { config } = require("../../config/env");
const { readUpload } = require("../../shared/http/upload.middleware");
const { readPermissions } = require("../../middleware/rbac");
const { commsDb, COMMS_ENV } = require("./smartcomm.env");
const { certificateHandlers } = require("./smartcomm.certificate.controller");
const actor = (req) => req.user || { user_id: null };
const diagnostics = require("./smartcomm.diagnostics.service");
/** Only for a test run of the caller's that is still open. */
const ownOpenRun = (req) => req.identityDb(async (c) => {
  const run = await require("./smartcomm.diagnostics.repo").getRun(c, req.params.id);
  if (!run || run.user_id !== actor(req).user_id || run.status !== "RUNNING") {
    throw new AppError("NOT_FOUND", "Test run not found", 404);
  }
});
/** Where a Test calls run's progress is emitted: the runner's own room. */
const diagMeta = (req) => ({ slug: req.tenant && req.tenant.slug, env: req.env || "live" });

/**
 * The module keys THIS caller may view, as a Set.
 *
 * Every ERP reference in the product resolves against this rather than against
 * the sender who attached it — an ops coordinator and a finance controller sit
 * in the same dossier channel and only one of them is supposed to see what the
 * client is being charged. Resolved once per request and threaded down, because
 * one thread render carries as many references as it has bubbles.
 */
async function erpAllow(req) {
  const modules = erp.ALL_MODULES;
  const results = await readPermissions(req, modules.map((m) => [m, "view"]));
  return new Set(modules.filter((_, i) => results[i]));
}
/**
 * Chat and Calls run on the LIVE schema in both modes (owner decision,
 * 08/12/2026; the full why is in smartcomm.env.js). `A` and `C` are the
 * handlers for them. `ENV_A` is for the few reads and writes that are about the
 * environment itself and so follow the chip: Comms Setup's provider settings.
 */
/** How new the caller's open page is; 0 for one that does not say (16520). */
const pageApp = (req) => (req.body && Number.isInteger(req.body.app) ? req.body.app : 0);
/** The same for a read, where it is in the address: `?app=2`. */
const readerApp = (req) => Number.parseInt(req.query && req.query.app, 10) || 0;
/** Which call, who, and where: what every action on a call is given. */
const onCall = (req) => ({ id: req.params.id, actor: actor(req), tenantMeta: req.tenant, env: COMMS_ENV });
/** The call server as this page opens it: its own address, or `/sfu` on the
 *  page's (nginx passes it on). Plain `ws` only on a developer's machine. */
const withAddress = (req, entry) => {
  const plain = config.NODE_ENV !== "production" && !req.secure;
  return { ...entry, url: entry.url || `${plain ? "ws" : "wss"}://${req.get("host")}/sfu` };
};
const withWayIn = (req, answer) => (answer.pass ? withAddress(req, answer) : answer);
const A = (fn) => asyncHandler(async (req, res) => res.json({ data: await commsDb(req, (c) => fn(c, req)) }));
const C = (fn) => asyncHandler(async (req, res) => res.status(201).json({ data: await commsDb(req, (c) => fn(c, req)) }));
const ENV_A = (fn) => asyncHandler(async (req, res) => res.json({ data: await req.tenantDb((c) => fn(c, req)) }));
module.exports = {
  scheduled: A((c, req) => schedule.list(c, { groupId: req.params.id, actor: actor(req) })),
  schedule: C((c, req) => schedule.create(c, { groupId: req.params.id, actor: actor(req), data: req.body, env: COMMS_ENV })),
  reschedule: A((c, req) => schedule.change(c, { id: req.params.id, actor: actor(req), data: req.body })),
  cancelScheduled: A((c, req) => schedule.change(c, { id: req.params.id, actor: actor(req), data: { cancel: true } })),
  // ── Channel provider config (WhatsApp / email) ──
  getCommsConfig: ENV_A((c) => cfg.getConfig(c)),
  setWhatsapp: ENV_A((c, req) => cfg.setWhatsapp(c, { ...req.body, actor: actor(req) })),
  setEmail: ENV_A((c, req) => cfg.setEmail(c, { ...req.body, actor: actor(req) })),
  testWhatsapp: ENV_A((c) => cfg.testWhatsapp(c)),
  testEmail: ENV_A((c, req) => cfg.testEmail(c, { purpose: req.body && req.body.purpose })),
  // Mail-setup wizard probes.
  dnsCheck: ENV_A((c, req) => cfg.dnsCheck(c, { domain: req.body.domain })),
  testSend: ENV_A((c, req) => cfg.testSend(c, { to: req.body.to, purpose: req.body.purpose })),
  listChannels: A((c, req) => service.listChannels(c, actor(req), req.query)),
  createChannel: C((c, req) => service.createChannel(c, { data: req.body, actor: actor(req) })),
  getChannel: A((c, req) => service.getChannel(c, { id: req.params.id, actor: actor(req) })),
  archive: A((c, req) => service.setArchived(c, { id: req.params.id, archived: req.body.archived === true, actor: actor(req) })),
  // Group Info's name and description; the menu's Rename sends the name alone.
  rename: A((c, req) => service.updateGroupInfo(c, { id: req.params.id, name: req.body.name, description: req.body.description, actor: actor(req) })),
  setMemberRole: A((c, req) => service.setMemberRole(c, { groupId: req.params.id, userId: req.params.userId, memberRole: req.body.member_role, actor: actor(req) })),
  setPhoto: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    if (!file) throw new AppError("NO_FILE", "No file in this upload", 400);
    const data = await commsDb(req, (c) => service.setGroupPhoto(c, { groupId: req.params.id, file, slug: req.tenant.slug, actor: actor(req) }));
    res.json({ data });
  }),
  removePhoto: A((c, req) => service.removeGroupPhoto(c, { groupId: req.params.id, actor: actor(req) })),
  sharedMedia: A((c, req) => service.sharedMedia(c, { groupId: req.params.id, kind: req.query.kind, limit: req.query.limit, beforeId: req.query.before_id, actor: actor(req) })),
  leave: A((c, req) => service.leaveChannel(c, { groupId: req.params.id, actor: actor(req) })),
  members: A((c, req) => service.listMembers(c, { groupId: req.params.id, actor: req.user })),
  addMember: C((c, req) => service.addMember(c, { groupId: req.params.id, userId: req.body.user_id, memberRole: req.body.member_role, actor: actor(req) })),
  removeMember: A((c, req) => service.removeMember(c, { groupId: req.params.id, userId: req.params.userId, actor: actor(req) })),
  /** The retired Mute (routes: muteSunset): nothing is muted, whatever was asked. */
  muteRetired: (_req, res) => res.json({ data: { muted: false } }),
  pin: A((c, req) => service.setPinned(c, { groupId: req.params.id, pinned: req.body.pinned === true, actor: actor(req) })),
  /**
   * The thread, and the link cards for the page that was just read.
   *
   * Two things are threaded down here that the messages themselves do not need:
   * the reader's ERP module set (`erpAllow`, because a record card resolves
   * against WHO is looking) and the tenant handle + env, which the preview path
   * needs for exactly one reason — to put work on the queue. `thread()` never
   * fetches a URL; it reads the cache and, when a URL is new or past its TTL,
   * marks it and enqueues the fetch. A request that fetched would make opening a
   * chat as slow as the slowest link inside it.
   */
  thread: asyncHandler(async (req, res) => {
    const [allow, [workspace]] = await Promise.all([erpAllow(req), readPermissions(req, [["MOD-00A", "view"]])]);
    const data = await commsDb(req, (c) => service.thread(c, {
      groupId: req.params.id, actor: actor(req),
      // How far this reader sees tasks, for the task cards (LED-09): the reach
      // My Workspace gives them, or their own tasks alone without that page.
      taskReach: workspace
        ? { permission_scope: req.permission_scope || "all", scope_ids: req.scope_ids || null }
        : {},
      limit: req.query.limit, before: req.query.before,
      beforeId: req.query.before_id, throughId: req.query.through_id, erpAllow: allow,
      tenantMeta: req.tenant, env: COMMS_ENV,
      // The thread is live; the records its cards name are business data, so
      // they are looked up in the environment the READER is in. A nested
      // `tenantDb` puts the shared connection back on live when it returns.
      erpDb: (fn) => req.tenantDb(fn),
      app: readerApp(req),
    }));
    res.json({ data });
  }),
  /**
   * Clean Up and Send: the message corrected, in `text` for the composer to
   * send, or in `draft` when it must be looked at first. The request's
   * connection is given back while the model writes (see the service).
   */
  cleanUp: asyncHandler(async (req, res) => {
    const data = await cleanup.cleanUp({
      groupId: req.params.id,
      text: req.body.text,
      actor: actor(req),
      db: (fn) => commsDb(req, fn),
      release: () => req.releaseDb && req.releaseDb(),
    });
    res.json({ data });
  }),
  /**
   * One link's preview, on demand, while the composer still has the keystrokes.
   *
   * `create`, and deliberately NOT `view`, which the shape of the endpoint
   * (a read) would otherwise suggest: it makes an outbound HTTP request from the
   * tenant's server to an address supplied by the caller, which is a side effect
   * with a victim. Every other endpoint in this module that reaches outside the
   * tenant — `config/email/test`, `config/email/test-send`, the WhatsApp test —
   * is gated the same way, for the same reason, and the note above `edit` in
   * routes.js is what makes that a rule rather than a coincidence.
   */
  linkPreview: A((c, req) => links.previewNow(req.body.url)),
  /**
   * The image behind a card, from our own cache.
   *
   * `view` because it is a read of a picture the caller's channel already
   * earned, and it takes no URL: the parameter is the sha256 of a LINK, and the
   * only bytes it can ever return are the ones this tenant's unfurl already
   * stored for it. That is what makes it safe to hand to an `<img>`-adjacent blob
   * fetch, and why there is no allowlist here — the allowlist is the cache.
   */
  linkImage: asyncHandler(async (req, res) => {
    const found = await commsDb(req, (c) => links.imageFor(c, req.query.link, req.query.part === "icon" ? "icon" : "image"));
    if (!found) {
      // A 404 rather than a placeholder: the bubble already knows how to draw a
      // card with no image, and inventing one here would mean a graphic that
      // implies the page HAD an image when the fetch failed or was refused.
      res.status(404).json({ error: { code: "NOT_FOUND", message: "No preview image for that link" } });
      return;
    }
    res.setHeader("Content-Type", found.contentType);
    // Private, and immutable for as long as the cache row lives: the bytes are
    // the same for every reader of this tenant, and re-fetching them on every
    // scroll of a thread is the traffic this proxy exists to avoid. No
    // `default-src` relaxation, no sniffing, and nothing that can script: this is
    // an image response and it is served like one.
    res.setHeader("Cache-Control", "private, max-age=86400, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox; img-src 'self' data:");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.end(found.buffer);
  }),
  post: C((c, req) => service.postMessage(c, {
    groupId: req.params.id, body: req.body.body, mediaVaultId: req.body.media_vault_id,
    replyTo: req.body.reply_to, attachments: req.body.attachments, actor: actor(req),
    // A person's own attachments: each file must be one chat already showed
    // them (see postMessage), because members download files without the Vault.
    fromPerson: true,
    // The sender's id for an optimistic send: a retry returns the stored message.
    clientRef: req.body.client_ref || null,
    // Sent from a person's keystrokes, so the preview work is queued NOW rather
    // than waiting for the first reader of the thread. Every OTHER producer of a
    // message (the task-blockage DM, a mail mention, an import) does not pass
    // this, and nothing is lost by it: their links are found at read time like
    // any other, one page view later.
    tenantMeta: req.tenant, env: COMMS_ENV,
  })),
  edit: A((c, req) => service.editMessage(c, { messageId: req.params.messageId, body: req.body.body, actor: actor(req) })),
  del: A((c, req) => service.deleteMessage(c, { messageId: req.params.messageId, actor: actor(req) })),
  react: A((c, req) => service.react(c, { messageId: req.params.messageId, emoji: req.body.emoji, actor: actor(req) })),
  star: A((c, req) => service.star(c, { messageId: req.params.messageId, actor: actor(req) })),
  ack: A((c, req) => service.acknowledge(c, { messageId: req.params.messageId, actor: actor(req) })),
  starred: A((c, req) => service.starred(c, actor(req))),
  search: A((c, req) => service.search(c, { actor: actor(req), term: req.query.q })),
  markRead: A((c, req) => service.markRead(c, { groupId: req.params.id, actor: actor(req) })),
  messageInfo: A((c, req) => service.messageInfo(c, { messageId: req.params.messageId, actor: actor(req) })),
  unread: A((c, req) => service.unread(c, actor(req))),
  getDraft: A((c, req) => service.getDraft(c, { groupId: req.params.id, actor: actor(req) })),
  saveDraft: A((c, req) => service.saveDraft(c, { groupId: req.params.id, body: req.body.body, actor: actor(req) })),
  clearDraft: A((c, req) => service.clearDraft(c, { groupId: req.params.id, actor: actor(req) })),
  listQuickReplies: A((c, req) => service.listQuickReplies(c, actor(req))),
  createQuickReply: C((c, req) => service.createQuickReply(c, { data: req.body, actor: actor(req) })),
  updateQuickReply: A((c, req) => service.updateQuickReply(c, { id: req.params.id, patch: req.body, actor: actor(req) })),
  deleteQuickReply: A((c, req) => service.deleteQuickReply(c, { id: req.params.id, actor: actor(req) })),
  colleagues: A((c, req) => service.colleagues(c, req.query, actor(req))),
  personCard: A((c, req) => people.personCard(c, { userId: req.params.userId, viewerId: actor(req).user_id || null })),

  // ── Media ──
  /**
   * Upload one attachment into a channel.
   *
   * Accepts either transport — multipart (what the composer sends) or a base64
   * data URL (what the voice recorder's fallback sends) — through `readUpload`,
   * which is the seam that lets both exist without the route caring.
   *
   * NOTHING is transcribed here. A voice note used to fire a provider call the
   * moment it landed, for every clip in every channel, on the guess that
   * somebody would want the words. Most are listened to once by two people. The
   * words are now asked for — see `transcribeMedia` below.
   */
  uploadMedia: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    if (!file) throw new AppError("NO_FILE", "No file in this upload", 400);
    // The validator has already coerced the multipart strings and normalised
    // `waveform` from its JSON-string form into an array — see `mediaUpload`.
    const body = req.body || {};
    const isVoiceNote = body.is_voice_note === true || body.is_voice_note === "true";
    const data = await commsDb(req, (c) => service.uploadMedia(c, {
      groupId: req.params.id,
      file,
      isVoiceNote,
      durationMs: body.duration_ms,
      waveform: body.waveform,
      width: body.width ? Number(body.width) : null,
      height: body.height ? Number(body.height) : null,
      slug: req.tenant.slug,
      actor: actor(req),
    }));
    res.status(201).json({ data });
  }),

  /**
   * Transcribe one voice note, because a member pressed Transcribe.
   *
   * Awaited, unlike the fire-and-forget this replaces: somebody is looking at a
   * spinner, and a request whose whole purpose is to produce a sentence should
   * answer with the sentence. The channel is told over realtime as well, so the
   * words land under the bubble for everyone else with the thread open.
   *
   * `language` is a hint, not a promise — see `transcription.service.js` for
   * what Whisper does with the wrong one.
   */
  transcribeMedia: asyncHandler(async (req, res) => {
    const data = await commsDb(req, (c) => service.transcribeVoiceNote(c, {
      mediaId: req.params.mediaId,
      language: (req.body && req.body.language) || null,
      actor: actor(req),
    }));
    res.json({ data });
  }),

  // ── The call record half ────────────────────────────────────────────────
  /**
   * One recorded part, uploaded as it closes (a complete audio file). Answers
   * the PART at once; its transcription is a job of its own.
   */
  uploadCallRecording: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    const body = req.body || {};
    const data = await commsDb(req, (c) => callRecords.registerPart(c, {
      callId: req.params.id,
      actor: actor(req),
      side: body.side,
      partIndex: body.part_index,
      partCount: body.part_count,
      durationMs: body.duration_ms,
      startedMs: body.started_ms ?? null,
      language: body.language || null,
      file,
      slug: req.tenant.slug,
      tenantMeta: req.tenant,
      env: COMMS_ENV,
    }));
    res.status(201).json({ data });
  }),

  /** A side declares it has finished recording, and how many parts it made. */
  completeCallRecording: A((c, req) => callRecords.completeSide(c, {
    callId: req.params.id,
    actor: actor(req),
    side: req.body.side,
    parts: req.body.parts,
    stay: req.body.stay ?? null,
    tenantMeta: req.tenant,
    env: COMMS_ENV,
  })),

  /** An admin re-runs a part that failed on both providers (never automatic). */
  rerunCallRecordingPart: A((c, req) => callRecords.rerunPart(c, {
    callId: req.params.id,
    actor: actor(req),
    side: req.params.side,
    partIndex: Number(req.params.part),
    tenantMeta: req.tenant,
    env: COMMS_ENV,
  })),

  getCallTranscript: A((c, req) => callRecords.getTranscript(c, {
    callId: req.params.id, actor: actor(req),
  })),
  getCallSummary: A((c, req) => callRecords.getSummary(c, {
    callId: req.params.id, actor: actor(req),
  })),
  sendCallSummary: A((c, req) => callRecords.sendSummary(c, {
    callId: req.params.id,
    actor: actor(req),
    summaryText: req.body.summary_text,
    keyPoints: req.body.key_points,
    followUps: req.body.follow_ups,
    tenantMeta: req.tenant,
    env: COMMS_ENV,
  })),
  discardCallSummary: A((c, req) => callRecords.discardSummary(c, {
    callId: req.params.id, actor: actor(req),
  })),
  putCallSummaryAway: A((c, req) => callRecords.putSummaryAway(c, {
    callId: req.params.id, actor: actor(req),
  })),
  // 202: the rewrite is a job; `call:summary_ready` (redraft) says it is done.
  regenerateCallSummary: asyncHandler(async (req, res) => {
    const data = await commsDb(req, (c) => callRecords.requestRegenerate(c, {
      callId: req.params.id,
      actor: actor(req),
      language: req.body.language,
      tenantMeta: req.tenant,
      env: COMMS_ENV,
    }));
    res.status(202).json({ data });
  }),
  /** The browser live capture was retired in PR-1 and nothing reads it. */
  callLiveLogGone: (_req, _res, next) => next(new AppError("GONE", "The live transcript upload has been retired", 410)),

  /**
   * The bytes of one chat attachment, for a member of its channel.
   *
   * Not served by the `/media/<key>` static mount: that one is unauthenticated
   * with an allow-list of public prefixes (the logo, the login background), and
   * a private conversation's attachments are the opposite of that. Knowing the
   * storage key grants nothing here — membership does.
   *
   * `private, max-age` rather than `no-store`: the same photo is re-fetched
   * every time the thread scrolls past it, and a conversation is read many
   * times. Private keeps it out of any shared cache on the way.
   */
  mediaBytes: asyncHandler(async (req, res) => {
    const { media, buffer } = await commsDb(req, (c) => service.mediaBytes(c, {
      mediaId: req.params.mediaId, actor: actor(req),
    }));
    res.setHeader("Content-Type", media.content_type);
    res.setHeader("Cache-Control", "private, max-age=3600");
    // `inline` for a photo or a clip the bubble plays in place; the filename is
    // still offered so "save as" does not produce a uuid.
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(media.original_name || "attachment")}"`);
    res.send(buffer);
  }),

  /**
   * A document sent in chat, for anyone in the conversation (audit K1, owner
   * decision 09/12/2026), Vault or not. On the chat connection (live in both
   * modes), which is where a chat upload's Vault row was written: the Vault's
   * own download follows the LIVE/TEST chip and could not find it from TEST.
   * The headers are the Vault download's: the type from what is stored, never
   * sniffed, and the name the message showed.
   */
  chatFile: asyncHandler(async (req, res) => {
    const { doc, buffer, filename } = await commsDb(req, (c) => service.chatFile(c, {
      vaultId: req.params.vaultId, actor: actor(req),
    }));
    const vaultHttp = require("../vault/document_vault/document_vault.controller");
    const meta = vaultHttp.fileMeta(doc);
    res.setHeader("Content-Type", meta.contentType);
    res.setHeader("Content-Disposition", vaultHttp.disposition(filename || meta.filename));
    res.setHeader("Cache-Control", "private, max-age=300");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }),

  promoteMedia: A((c, req) => service.promoteMedia(c, {
    mediaId: req.params.mediaId, actor: actor(req), slug: req.tenant.slug,
    docType: req.body && req.body.doc_type, entityRef: req.body && req.body.entity_ref,
  })),

  // ── ERP references ──
  // These two stay on `req.tenantDb`: the composer's record picker and a card
  // are about business records, and those follow the LIVE/TEST chip.
  erpSearch: asyncHandler(async (req, res) => {
    const allow = await erpAllow(req);
    const kinds = req.query.kinds ? String(req.query.kinds).split(",").map((k) => k.trim()).filter(Boolean) : null;
    const data = await req.tenantDb((c) => service.erpSearch(c, {
      term: req.query.q, allow, kinds, limit: req.query.limit,
    }));
    res.json({ data });
  }),

  erpKinds: asyncHandler(async (req, res) => {
    res.json({ data: erp.kindsFor(await erpAllow(req)) });
  }),

  erpCard: asyncHandler(async (req, res) => {
    const allow = await erpAllow(req);
    const data = await req.tenantDb((c) => service.erpCard(c, {
      kind: req.params.kind, id: req.params.id, allow,
    }));
    res.json({ data });
  }),
  messageHistory: A((c, req) => service.messageHistory(c, { messageId: req.params.id, actor: actor(req) })),
  // Print and Authenticate (15800): LIVE, as the chat itself is.
  certificate: certificateHandlers({
    surface: "CHAT",
    run: commsDb,
    env: () => COMMS_ENV,
    sourceFor: (req, c) => service.certificateSource(c, { groupId: req.params.id, actor: actor(req) }),
  }),
  // ── 1:1 voice calls (PR-1) ───────────────────────────────────────────────
  // Membership is asserted in the call service (the channel is the
  // authorisation); the state machine is server-authoritative there too, so
  // the handlers stay thin.
  createCall: C((c, req) => calls.createCall(c, {
    groupId: req.body.group_id, actor: actor(req), tenantMeta: req.tenant, env: COMMS_ENV,
    record: req.body.record !== false, app: pageApp(req),
  })),
  acceptCall: A((c, req) => calls.acceptCall(c, {
    id: req.params.id, actor: actor(req), tenantMeta: req.tenant, env: COMMS_ENV,
    // Only a page opened before 16520 sends this; it is refused where it matters.
    record: !(req.body && req.body.record === false), app: pageApp(req),
    holdFirst: !!(req.body && req.body.hold === true),
  })),
  // The caller decides whether the call is recorded (G0).
  recordCall: A((c, req) => calls.setRecording(c, { ...onCall(req), on: req.body.on })),
  // Coming back, on hold, and going from one call to the other (owner,
  // 29/12/2026; smartcomm.call.hold.js).
  rejoinCall: A((c, req) => calls.rejoin(c, {
    id: req.params.id, actor: actor(req), device: req.body.device, app: pageApp(req), tenantMeta: req.tenant, env: COMMS_ENV,
  })),
  holdCall: A((c, req) => calls.hold(c, {
    id: req.params.id, actor: actor(req), of: (req.body && req.body.of) || "me", tenantMeta: req.tenant, env: COMMS_ENV,
  })),
  resumeCall: A((c, req) => calls.resume(c, { id: req.params.id, actor: actor(req), tenantMeta: req.tenant, env: COMMS_ENV })),
  switchCall: A((c, req) => calls.switchTo(c, { id: req.params.id, actor: actor(req), tenantMeta: req.tenant, env: COMMS_ENV })),
  callView: A((c, req) => calls.view(c, {
    id: req.params.id, actor: actor(req), out: req.body.out, mic: req.body.mic === true, tenantMeta: req.tenant, env: COMMS_ENV,
  })),
  declineCall: A((c, req) => calls.declineCall(c, onCall(req))),
  // The body's `reason` is ignored: the server decides it (audit B9).
  hangupCall: A((c, req) => calls.hangup(c, onCall(req))),
  // The device says WHY (audit 08/12/2026: this was sent with no body, so a
  // failed call was always "ice_failed" whatever actually broke). Logged with
  // the call id; the row's end_reason stays the one value the screens know.
  callFailed: A((c, req) => {
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const clip = (v, n) => (typeof v === "string" ? v.slice(0, n) : undefined);
    const reason = clip(b.reason, 120);
    if (reason) {
      require("../../config/logger").logger.warn(
        { call_id: req.params.id, device_reason: reason, stage: clip(b.stage, 40), detail: clip(b.detail, 300) },
        "call failed on the device",
      );
    }
    return calls.reportFailure(c, {
      id: req.params.id, actor: actor(req), stage: clip(b.stage, 40), tenantMeta: req.tenant, env: COMMS_ENV,
    });
  }),
  // FN-2: "my audio is still up", over HTTP because the socket may not be.
  callAlive: A((c, req) => calls.recordMediaBeat(c, {
    ...onCall(req), app: req.body && req.body.app !== undefined ? req.body.app : null, stay: req.body && req.body.stay,
  })),
  listCalls: A((c, req) => calls.listCalls(c, actor(req), { app: readerApp(req) })),
  currentCall: A((c, req) => calls.currentCall(c, actor(req), { app: readerApp(req) })),
  // By the call's own key (smartcomm.call.key.js), which has just read the row.
  heldCall: A((c, req) => calls.heldCallState(c, req.heldCall, actor(req))),

  // ── Group calls (16530; smartcomm.group-call.service.js) ─────────────────
  startGroupCall: C(async (c, req) => withAddress(req, await groups.start(c, {
    groupId: req.body.group_id, ring: req.body.ring, record: req.body.record, app: req.body.app, actor: actor(req), tenantMeta: req.tenant, env: COMMS_ENV,
  }))),
  joinCall: A(async (c, req) => withAddress(req, await groups.join(c, {
    ...onCall(req), app: req.body.app, stay: req.body.stay ?? null, showing: req.body.showing === true, locked: !!req.heldCall,
    // A locked page holds the key of one call, and may end no other with it.
    leaveCurrent: !req.heldCall && req.body.leave_current === true,
  }))),
  leaveCall: A((c, req) => groups.leave(c, { ...onCall(req), stay: req.body.stay ?? null, closing: req.body.closing === true })),
  addToCall: A((c, req) => groups.add(c, { ...onCall(req), userIds: req.body.user_ids, app: pageApp(req) })),
  removeFromCall: A((c, req) => groups.remove(c, { ...onCall(req), userId: req.params.userId })),
  muteOnCall: A((c, req) => groups.mute(c, { ...onCall(req), userId: req.params.userId })),
  muteAllOnCall: A((c, req) => groups.muteAll(c, onCall(req))),
  lockCall: A((c, req) => groups.lock(c, { ...onCall(req), locked: req.body.locked })),
  setCallHost: A((c, req) => groups.setHost(c, { ...onCall(req), userId: req.body.user_id || null, next: req.body.next })),
  // A call of two answers with the way in to its room as well: it has none before.
  showOnCall: A(async (c, req) => withWayIn(req, await require("./smartcomm.group-call.show").show(c, {
    ...onCall(req), on: req.body.on, userId: req.body.user_id || null, stay: req.body.stay ?? null, locked: !!req.heldCall,
  }))),
  callScreen: A(async (c, req) => withWayIn(req, await require("./smartcomm.call.show").enter(c, { ...onCall(req), locked: !!req.heldCall }))),
  endCallForAll: A((c, req) => groups.endForAll(c, onCall(req))),
  // The outside companies are named to whoever administers settings; everyone
  // else is told that outside services do it (owner, 26/12/2026).
  callProcessing: asyncHandler(async (req, res) => {
    const [settingsAdmin] = await require("../../middleware/rbac").readPermissions(req, [["MOD-70", "edit"]]);
    res.json({ data: await commsDb(req, (c) => calls.processingDisclosure(c, { named: settingsAdmin === true })) });
  }),
  setCallScreen: A((c, req) => calls.setCallScreen(c, { design: req.body.design, actor: actor(req) })),
  // CA-01: the company's stored call settings, the ones calls read: LIVE's,
  // whichever mode is on screen (setting.service.js keeps their writes there).
  callCompanySettings: A((c) => calls.companySettings(c)),
  callCapabilities: asyncHandler(async (req, res) => {
    const [canDial, settingsAdmin, canTest] = await require("../../middleware/rbac").readPermissions(req, [
      ["MOD-64V", "create"], ["MOD-70", "edit"], ["MOD-64V", "test"],
    ]);
    const data = await commsDb(req, async (c) => {
      const { rows } = await c.query("SELECT state FROM feature_state WHERE feature_key = $1", ["calls"]);
      const on = !!rows[0] && rows[0].state === "on";
      return {
        calls: on,
        can_dial: on && canDial === true,
        recording: on && (await calls.recordingEnabled(c)),
        settings_admin: settingsAdmin === true,
        // The company's choice of call screen, the same for everyone.
        call_screen: await calls.callScreen(c),
        // PR-7 (O5): may run Comms → Setup → Test calls.
        can_test: on && canTest === true,
        // Null: this company has no group calls, and the app says nothing of them.
        group: on ? await groups.capability(c) : null,
      };
    });
    res.json({ data });
  }),
  eraseUserCallRecords: A((c, req) => require("./smartcomm.call.pipeline.service").eraseUserCallRecords(c, {
    userId: req.body.user_id, actor: actor(req),
  })),
  getCall: A((c, req) => calls.getCall(c, { id: req.params.id, actor: actor(req), app: readerApp(req) })),
  callTurn: A((c, req) => calls.turnFor(c, onCall(req))),
  // PR-4: what is ringing for me (A13), and a ring to this device only (A15).
  listRingingCalls: A((c, req) => calls.listRinging(c, actor(req), { app: readerApp(req) })),
  testRing: A((c, req) => calls.testRing(c, { actor: actor(req), endpoint: req.body.endpoint })),

  // ── Test calls (PR-7, O5). The run row is in the LIVE schema (identityDb),
  // whatever environment is being tested; `tenantDb` is that environment.
  diagList: asyncHandler(async (req, res) => {
    res.json({ data: await req.identityDb((c) => diagnostics.listRuns(c)) });
  }),
  diagStart: asyncHandler(async (req, res) => {
    const data = await req.identityDb((live) => req.tenantDb((envClient) => diagnostics.startRun(live, envClient, {
      actor: actor(req), env: req.env, tenantMeta: req.tenant,
      userAgent: req.get("user-agent") || null, appVersion: req.body.app_version || null,
    })));
    res.status(201).json({ data });
  }),
  diagGet: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => diagnostics.getRun(c, { runId: req.params.id, meta: diagMeta(req) }));
    res.json({ data });
  }),
  diagSignal: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => diagnostics.ackSignal(c, {
      runId: req.params.id, actor: actor(req), nonce: req.body.nonce, meta: diagMeta(req),
    }));
    res.json({ data });
  }),
  diagRing: asyncHandler(async (req, res) => {
    const data = await req.identityDb((live) => req.tenantDb((envClient) => diagnostics.sendRing(live, envClient, {
      runId: req.params.id, actor: actor(req), endpoint: req.body.endpoint, meta: diagMeta(req),
    })));
    res.json({ data });
  }),
  diagIce: asyncHandler(async (req, res) => {
    await ownOpenRun(req);
    res.json({ data: await diagnostics.iceForRun() });
  }),
  diagRoom: asyncHandler(async (req, res) => {
    await ownOpenRun(req);
    res.json({ data: await diagnostics.groupRoomForRun({ runId: req.params.id, userId: actor(req).user_id }) });
  }),
  diagStep: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => diagnostics.reportStep(c, {
      runId: req.params.id, actor: actor(req), key: req.params.key, result: req.body, meta: diagMeta(req),
    }));
    res.json({ data });
  }),
  diagPart: asyncHandler(async (req, res) => {
    const file = readUpload(req);
    const data = await req.identityDb((c) => diagnostics.uploadPart(c, {
      runId: req.params.id, actor: actor(req), index: req.body.part_index, file,
      slug: req.tenant.slug, meta: diagMeta(req),
    }));
    res.json({ data });
  }),
  diagFinish: asyncHandler(async (req, res) => {
    const data = await req.identityDb((c) => diagnostics.finishRun(c, {
      runId: req.params.id, actor: actor(req), tenantMeta: req.tenant, env: req.env, meta: diagMeta(req),
    }));
    res.json({ data });
  }),
};
