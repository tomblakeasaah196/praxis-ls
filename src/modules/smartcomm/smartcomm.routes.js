/** Smart Comms: corporate WhatsApp-style. Gated; feature comms.
 *  Membership is enforced in the service (you only see channels you belong to).
 *
 *  ONE PERMISSION PER TAB (owner, 08/12/2026). Each route is guarded by the
 *  tab a person uses it from, so taking a tab away takes away exactly that tab:
 *
 *    MOD-64T  Chat          channels, messages, media, links, quick replies
 *    MOD-64V  Calls         every /calls route and the test calls
 *    MOD-64S  Email Setup   /config: the outbound provider and system email
 *
 *  Mail (MOD-72) and the Client Inbox (MOD-64C) live in their own modules.
 *  All three were MOD-64 until then, which also opened the Vault; seed 909990
 *  copied every MOD-64 grant onto them, so nobody gained or lost anything. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../middleware/auth");
const { requirePermission } = require("../../middleware/rbac");
const { readerSteps } = require("../../middleware/reader-steps");
const { deprecate } = require("../../middleware/api-version");
const { body, query } = require("../../shared/http/validate");
const { conversationCertificate } = require("@praxis/shared");
const c = require("./smartcomm.controller");
const v = require("./smartcomm.validator");
const { singleFile } = require("../../shared/http/upload.middleware");
const { makeLimiter } = require("../../shared/http/rate-limit");
const { requireFeature } = require("../../middleware/feature-gate");
const { callKeyAuth } = require("./smartcomm.call.key");

const M = "MOD-64T";
const view = requirePermission(M, "view");
const create = requirePermission(M, "create");
const SETUP = "MOD-64S";
const setupView = requirePermission(SETUP, "view");
const setupCreate = requirePermission(SETUP, "create");
const router = express.Router();

/** Rate limits here are per person, in their company. */
const byUser = (name) => (req) => `${name}:${(req.tenant && req.tenant.slug) || "-"}:${(req.user && req.user.user_id) || req.ip}`;
const MINUTE = 60 * 1000;
/** Postgres reads a uuid written upper-case, without hyphens or in braces as the
 *  same id; a limit counted per record must too, or each spelling gets its own. */
const plainId = (id) => String(id).toLowerCase().replace(/[^0-9a-f]/g, "");
// The in-call media beat (FN-2): one every 20 s per participant, so 3/min is
// the honest rate. 12 leaves room for a retry and a second device without
// letting a loop hammer Redis.
const aliveLimiter = makeLimiter({ name: "call-alive", max: 12, windowMs: MINUTE, keyGenerator: byUser("alive") });

// ── The call a page holds, by the call's own key (owner, 29/12/2026) ───────
//
// ABOVE the sign-in, on purpose: a locked page has no session, and it still
// has to end its call, say it is alive and send its recording. Each route is
// opened by a signed key for ONE call (smartcomm.call.key.js), which is given
// out by dial and answer, both behind sign-in and the Calls rights. The call is
// the key's: there is no id in these addresses. Ending a call is not behind the
// `calls` feature: switching calls off must not take End Call away.
const heldCall = express.Router();
const heldLimiter = makeLimiter({ name: "call-held", max: 60, windowMs: MINUTE, keyGenerator: byUser("held") });
heldCall.get("/", callKeyAuth, heldLimiter, c.heldCall);
heldCall.post("/alive", callKeyAuth, aliveLimiter, v.callAlive, c.callAlive);
heldCall.post("/hangup", callKeyAuth, v.callHangup, c.hangupCall);
// A group call: leave it, and come back into it after a refresh. The key opens
// `join` only to somebody who is still on the call.
heldCall.post("/leave", callKeyAuth, v.groupLeave, c.leaveCall);
heldCall.post("/join", callKeyAuth, heldLimiter, v.groupJoin, c.joinCall);
// A window goes on being shown while Praxis is locked, and is stopped from there.
heldCall.post("/show", callKeyAuth, heldLimiter, v.groupShow, c.showOnCall);
heldCall.post("/screen", callKeyAuth, heldLimiter, c.callScreen);
// A locked phone loses its microphone too, and a locked page can be refreshed.
heldCall.post("/hold", callKeyAuth, heldLimiter, v.callHold, c.holdCall);
heldCall.post("/resume", callKeyAuth, heldLimiter, c.resumeCall);
heldCall.post("/view", callKeyAuth, heldLimiter, v.callView, c.callView);
heldCall.post("/rejoin", callKeyAuth, heldLimiter, v.callRejoin, c.rejoinCall);
heldCall.post("/fail", callKeyAuth, v.callFailed, c.callFailed);
heldCall.post("/recording", callKeyAuth, requireFeature("call_recording"), singleFile("file"), v.callRecording, c.uploadCallRecording);
heldCall.post("/recording/complete", callKeyAuth, requireFeature("call_recording"), v.callRecordingComplete, c.completeCallRecording);
router.use("/held-call", heldCall);

router.use(authMiddleware);
// A message the app wrote for its sender, and a task's own title on its card, are said in the reader's language.
router.use(readerSteps);

const cleanUpLimiter = makeLimiter({ name: "chat-clean-up", max: 12, windowMs: MINUTE, keyGenerator: byUser("cleanup") });

// outbound provider config (WhatsApp / email) — set + live test. Writes/tests
// decrypt + call out, so they are gated on create; the read is redacted.
router.get("/config", setupView, c.getCommsConfig);
router.put("/config/whatsapp", setupCreate, v.whatsappConfig, c.setWhatsapp);
router.put("/config/email", setupCreate, v.emailConfig, c.setEmail);
router.post("/config/whatsapp/test", setupCreate, c.testWhatsapp);
router.post("/config/email/test", setupCreate, v.emailTest, c.testEmail);
// Mail-setup wizard (Comms → Setup guide). dns-check reads PUBLIC DNS — a
// read, gated `view`; test-send sends a real message through the tenant's
// transport — a write with side effects, gated `create` like the other tests.
router.post("/config/email/dns-check", setupView, v.emailDnsCheck, c.dnsCheck);
router.post("/config/email/test-send", setupCreate, v.emailTestSend, c.testSend);

// directory + cross-channel reads
router.get("/colleagues", view, c.colleagues);
// The person card a tapped avatar opens (smartcomm.people.js). Same gate as the
// directory, which already lists everyone this card can be asked about.
router.get("/people/:userId", view, c.personCard);
router.get("/unread", view, c.unread);
router.get("/starred", view, c.starred);
router.get("/search", view, c.search);
router.get("/quick-replies", view, c.listQuickReplies);
router.post("/quick-replies", create, v.quickReply, c.createQuickReply);
router.patch("/quick-replies/:id", create, v.quickReplyPatch, c.updateQuickReply);
router.delete("/quick-replies/:id", create, c.deleteQuickReply);

/**
 * API F-22 — the declared RBAC action must describe what the endpoint DOES.
 *
 * Eight write endpoints were gated on `view`, so granting a role "Chat: view"
 * also granted "add and remove channel members" and "archive a channel". An
 * administrator configuring the permission matrix had no way to know that; the
 * matrix said read and the routes meant write.
 *
 * Two kinds of write are distinguished here, because they are genuinely
 * different rights and collapsing them would be its own inaccuracy:
 *
 *   `edit`   — changes something OTHER PEOPLE see: channel membership, the
 *              archived flag, another message's content or existence.
 *   `view`   — changes only the CALLER'S OWN relationship to a channel: their
 *              pin, their read marker, their draft, their star,
 *              their reaction. These are per-user rows keyed on the caller and
 *              are meaningless to anyone else, so requiring a write grant to
 *              pin a channel you can already read would be the opposite
 *              mistake. They keep `view`, now deliberately and in writing.
 *
 * Membership remains the real authorisation in every case — `assertMember` in
 * the service — and that is unchanged. This is about the permission matrix
 * telling the truth.
 */
const edit = requirePermission(M, "edit");

// channels
router.get("/channels", view, c.listChannels);
router.post("/channels", create, v.channel, c.createChannel);
router.get("/channels/:id", view, c.getChannel);
// Changing a group is `edit` AND, in the service, being its owner or one of the
// admins they made (owner decisions, 09/12/2026 and 16/12/2026): the name,
// description and photo, archiving it, adding and removing people. Making and
// unmaking admins is the owner's alone, also held in the service.
router.patch("/channels/:id", edit, v.rename, c.rename);
router.post("/channels/:id/archive", edit, v.flag, c.archive);
router.post("/channels/:id/photo", edit, singleFile("file"), c.setPhoto);
router.delete("/channels/:id/photo", edit, c.removePhoto);
router.get("/channels/:id/members", view, c.members);
router.post("/channels/:id/members", edit, v.member, c.addMember);
router.put("/channels/:id/members/:userId/role", edit, v.memberRole, c.setMemberRole);
router.delete("/channels/:id/members/:userId", edit, c.removeMember);
// The photos and files of a conversation, each with its message (Group Info,
// the person card, and their "see all" grid).
router.get("/channels/:id/shared", view, c.sharedMedia);
// Leaving is `view`, like the pin below: it ends only the
// caller's OWN place in the group, and anyone may leave (owner decision,
// 09/12/2026). Asking for a write grant would keep a read-only role in a group
// it wants out of.
router.post("/channels/:id/leave", view, c.leave);
// Own-preference writes: per-user rows keyed on the caller. See the note above.
router.post("/channels/:id/pin", view, v.flag, c.pin);
// Mute is gone (16/12/2026): everyone is told of every message. An app opened
// before the update may still send it, so for one window it answers that
// nothing is muted instead of a 404, and the headers say it is going.
const muteSunset = deprecate({
  sunset: "2027-03-31",
  reason: "Chat no longer has Mute: everyone is told of every message.",
});
router.post("/channels/:id/mute", muteSunset, view, c.muteRetired);
router.post("/channels/:id/read", view, c.markRead);
router.get("/channels/:id/draft", view, c.getDraft);
router.put("/channels/:id/draft", view, v.draft, c.saveDraft);
router.delete("/channels/:id/draft", view, c.clearDraft);
/*
 * Print and Authenticate (15800): the messages of a day to pick the two ends
 * from, what is between them, the certificate, the ones this person has
 * already made, and its PDF. Anybody who may read a chat may certify it, and
 * the service asks that they are in it; the PDF is read back by whoever asked
 * for it and nobody else.
 *
 * What a message said before it was edited or deleted needs Approve on Chat as
 * well as being in the conversation. No role is given it to start with.
 */
router.get("/channels/:id/certificate/messages", view, query(conversationCertificate.dayQuery), c.certificate.messages);
router.get("/channels/:id/certificate/summary", view, query(conversationCertificate.ends), c.certificate.summary);
router.get("/channels/:id/certificates", view, c.certificate.mine);
router.post("/channels/:id/certificates", view, body(conversationCertificate.issue), c.certificate.issue);
router.get("/certificates/:id/file", view, c.certificate.file);
router.get("/messages/:id/history", requirePermission(M, "approve"), c.messageHistory);

/**
 * Attachments, chat media and ERP references.
 *
 * `create`, not `view`: an upload writes bytes into tenant storage and a row
 * into the database, and the gate must say so. Membership is still the real
 * authorisation — `assertMember` in the service — for the same reason it is
 * everywhere else in this module.
 *
 * `singleFile` must run BEFORE the validator: a multipart body is parsed by
 * multer, so without it `req.body` is empty and every field 422s.
 */
router.post("/channels/:id/media", create, singleFile("file"), v.mediaUpload, c.uploadMedia);
// Reading one attachment is a read of the conversation it belongs to. NOT the
// unauthenticated /media/<key> static mount — see the controller.
router.get("/media/:mediaId", view, c.mediaBytes);
// A document sent in chat (a PDF, a spreadsheet: they are kept in the Vault).
// Anyone in a conversation that carries it may download it, Vault or not
// (owner decision, 09/12/2026, audit K1); the service checks the conversation.
// The Vault stays closed to them otherwise.
router.get("/files/:vaultId", view, c.chatFile);
// "Save to vault" files a chat image as a real document, which is a write other
// people see: it appears in the document register for everyone with vault
// rights, and it is meant to.
router.post("/media/:mediaId/promote", edit, v.promote, c.promoteMedia);
/**
 * "Transcribe this voice note" — `view`, deliberately, and here is why.
 *
 * It writes a row other people see, which by the rule stated above reads like
 * `edit`. It is gated on `view` anyway, because what it produces is not new
 * content: it is the words that are ALREADY in a message the caller is allowed
 * to play, in a form they can read. Requiring a write grant would mean a
 * warehouse role with read access can hear every voice note in its channel and
 * is the one kind of member who can never read one — which is the accessibility
 * hole the transcript exists to close, reinstated by the permission matrix.
 *
 * Membership is the real authorisation, asserted in the media service, and it
 * matters more here than on most reads: this endpoint spends money on the
 * tenant's provider account.
 */
router.post("/media/:mediaId/transcribe", view, v.transcribe, c.transcribeMedia);
// All reads, and all resolve against the CALLER's permissions rather than the
// sender's — a member without MOD-51 gets the reference and no figure. Chat
// `view` is the gate to reach them at all; the per-record rights are applied
// inside. See smartcomm.erp.service.js.
router.get("/erp/kinds", view, c.erpKinds);
router.get("/erp/search", view, c.erpSearch);
router.get("/erp/:kind/:id", view, c.erpCard);

/**
 * Link previews.
 *
 * `links/image` is the only file route in this module that answers with bytes
 * rather than a JSON descriptor, and it is not an open proxy: it takes the hash
 * of a LINK, not a URL, and can only return the image this tenant's own unfurl
 * already recorded for it (see the controller). The two are on different
 * permissions for the reason spelled out on every other route here — reading a
 * cached picture is a read; making the server go and fetch a page is not.
 */
router.post("/links/preview", create, v.linkPreview, c.linkPreview);
router.get("/links/image", view, c.linkImage);

// Durable scheduled messages (personal management, never other senders' rows).
router.get("/channels/:id/scheduled", view, c.scheduled);
router.post("/channels/:id/scheduled", create, v.scheduled, c.schedule);
router.patch("/scheduled/:id", create, v.reschedule, c.reschedule);
router.delete("/scheduled/:id", view, c.cancelScheduled);

// messages
router.get("/channels/:id/messages", view, c.thread);
router.post("/channels/:id/messages", create, v.message, c.post);
// Clean Up and Send (24/12/2026): the message corrected by Praxis AI, for the
// composer to send. `create`, the right the message itself needs, and not the
// Praxis AI line in the role: the owner gave it to everyone who writes in chat.
// The composer allows one per message; the limit is what stops a script.
router.post("/channels/:id/clean-up", create, cleanUpLimiter, v.cleanUp, c.cleanUp);
// Editing and deleting a message is a write to shared content. Sender-ownership
// is still asserted in the service on top of this.
router.patch("/messages/:messageId", edit, v.editMessage, c.edit);
router.delete("/messages/:messageId", edit, c.del);
// Own-preference writes again: a reaction and a star are rows keyed on the caller.
router.post("/messages/:messageId/react", view, v.react, c.react);
// G22 — acknowledge a message (read receipt on a directive). Any member may
// acknowledge; the sender sees acknowledged_by/acknowledged_at on the row.
router.post("/messages/:messageId/acknowledge", view, c.ack);
router.post("/messages/:messageId/star", view, c.star);
// Message Info: who has a message you sent, and who has read it (15030).
router.get("/messages/:messageId/info", view, c.messageInfo);

// ── 1:1 voice calls (PR-1) ─────────────────────────────────────────────────
//
// Gated on the `calls` feature ON TOP of the Calls tab (MOD-64V): the comms gate says "this
// tenant has chat", the calls gate is the tenant's kill switch for the call
// feature specifically (guide decision row 2). Off, the routes answer 403
// FEATURE_DISABLED and the dial icon does not render — one flag, two honest
// surfaces.
//
// RBAC: dialing is `create` (it starts a new interaction, like a message);
// accepting/declining/hanging up is `view`, the same deliberate choice as
// acknowledging a message — each of those is the user's own state in an
// interaction they are part of, and the other participant only ever sees the
// state change, never anything the actor wrote.
const callsOn = requireFeature("calls");
/**
 * The RECORD flag (PR-2 decision row 2) on top of `calls`: calls can be live
 * with recording off — a tenant that cannot keep audio still wants to talk —
 * and that switch is the consent story's tenant half. Off, these routes answer
 * 403 FEATURE_DISABLED and the recorder never arms or uploads.
 */
const recordOn = requireFeature("call_recording");
/**
 * Rate limits on the call routes that ring a person or spend money (audit
 * C6, C2, C8). Per caller for dialing and TURN credentials, per call for the
 * summary rewrite (each rewrite is an LLM call) and per admin for part
 * re-runs (each is a transcription). The service adds a per-callee dial
 * limit, since only it knows who is being rung.
 */
const dialLimiter = makeLimiter({ name: "call-dial", max: 8, windowMs: MINUTE, keyGenerator: byUser("dial") });
// Each change while it rings replaces the notification on the other person's devices.
const recordLimiter = makeLimiter({ name: "call-record", max: 20, windowMs: MINUTE, keyGenerator: byUser("record") });
const turnLimiter = makeLimiter({ name: "call-turn", max: 30, windowMs: 10 * MINUTE, keyGenerator: byUser("turn") });
const rerunLimiter = makeLimiter({ name: "call-part-rerun", max: 10, windowMs: 10 * MINUTE, keyGenerator: byUser("rerun") });
// A test ring is a real, high-urgency push: a few per person are plenty.
const testRingLimiter = makeLimiter({ name: "call-test-ring", max: 5, windowMs: 10 * MINUTE, keyGenerator: byUser("testring") });
const regenerateLimiter = makeLimiter({
  name: "call-regenerate",
  max: 3,
  windowMs: 10 * MINUTE,
  keyGenerator: (req) => `regen:${(req.tenant && req.tenant.slug) || "-"}:${plainId(req.params.id)}`,
});
// A person going in and out of a call: far more than anybody needs, far less
// than a loop would send.
const holdLimiter = makeLimiter({ name: "call-hold", max: 60, windowMs: MINUTE, keyGenerator: byUser("hold") });
const CALLS = "MOD-64V";
const callView = requirePermission(CALLS, "view");
const callCreate = requirePermission(CALLS, "create");
router.post("/calls", callCreate, callsOn, dialLimiter, v.callCreate, c.createCall);

// ── Group calls (16530; guide §3.8) ────────────────────────────────────────
//
// `group_calls` on top of `calls`: one-to-one calls work without it. Leaving,
// saying no, and ending a call are not behind it, as End Call is not behind
// `calls` for a page that is on one: a switch must not hold people on a call.
const groupCallsOn = requireFeature("group_calls");
/** One coming back after a cut can take many tries, and each is a new pass. */
const joinLimiter = makeLimiter({ name: "call-join", max: 60, windowMs: 10 * MINUTE, keyGenerator: byUser("join") });
const peopleLimiter = makeLimiter({ name: "call-people", max: 10, windowMs: MINUTE, keyGenerator: byUser("people") });
/** Per call: two people who lead it one after the other share it. */
const hostLimiter = makeLimiter({
  name: "call-host", max: 60, windowMs: MINUTE,
  keyGenerator: (req) => `callhost:${(req.tenant && req.tenant.slug) || "-"}:${plainId(req.params.id)}`,
});
router.post("/calls/group", callCreate, callsOn, groupCallsOn, dialLimiter, v.groupStart, c.startGroupCall);
router.post("/calls/:id/join", callView, callsOn, groupCallsOn, joinLimiter, v.groupJoin, c.joinCall);
router.post("/calls/:id/leave", callView, v.groupLeave, c.leaveCall);
router.post("/calls/:id/people", callView, callsOn, groupCallsOn, peopleLimiter, v.groupPeople, c.addToCall);
router.delete("/calls/:id/people/:userId", callView, callsOn, groupCallsOn, hostLimiter, c.removeFromCall);
router.post("/calls/:id/people/:userId/mute", callView, callsOn, groupCallsOn, hostLimiter, c.muteOnCall);
router.post("/calls/:id/mute-all", callView, callsOn, groupCallsOn, hostLimiter, c.muteAllOnCall);
router.post("/calls/:id/lock", callView, callsOn, groupCallsOn, hostLimiter, v.groupLock, c.lockCall);
router.post("/calls/:id/host", callView, callsOn, groupCallsOn, hostLimiter, v.groupHost, c.setCallHost);
// Counted per person: two people who press at once are two people.
const showLimiter = makeLimiter({ name: "call-show", max: 30, windowMs: MINUTE, keyGenerator: byUser("show") });
/** Stopping is no more behind the switch than leaving is. */
const toBegin = (gate) => (req, res, next) => (req.body.on ? gate(req, res, next) : next());
router.post("/calls/:id/show", callView, showLimiter, v.groupShow, toBegin(callsOn), toBegin(groupCallsOn), c.showOnCall);
// The way in to the picture in a call of two; one coming back takes many tries.
router.post("/calls/:id/screen", callView, callsOn, groupCallsOn, joinLimiter, c.callScreen);
router.post("/calls/:id/end", callView, hostLimiter, c.endCallForAll);

// ── Test calls (PR-7, owner decision O5) ───────────────────────────────────
//
// Every route needs the Test right on Calls (MOD-64V `test`, held by no
// role until granted: a run spends provider credit) and the `calls` feature.
// The 3-a-day cap is the server's, in the run table; the start limiter only
// stops a double-click from reaching it.
const test = requirePermission(CALLS, "test");
const diagLimiter = makeLimiter({ name: "call-diagnostics", max: 30, windowMs: 10 * MINUTE, keyGenerator: byUser("diag") });
router.get("/diagnostics/runs", test, callsOn, c.diagList);
router.post("/diagnostics/runs", test, callsOn, diagLimiter, v.diagStart, c.diagStart);
router.get("/diagnostics/runs/:id", test, callsOn, c.diagGet);
router.post("/diagnostics/runs/:id/signal", test, callsOn, v.diagSignal, c.diagSignal);
router.post("/diagnostics/runs/:id/ring", test, callsOn, diagLimiter, v.diagRing, c.diagRing);
router.get("/diagnostics/runs/:id/ice", test, callsOn, c.diagIce);
router.post("/diagnostics/runs/:id/room", test, callsOn, diagLimiter, c.diagRoom);
router.put("/diagnostics/runs/:id/steps/:key", test, callsOn, v.diagStep, c.diagStep);
router.post("/diagnostics/runs/:id/parts", test, callsOn, singleFile("file"), v.diagPart, c.diagPart);
router.post("/diagnostics/runs/:id/finish", test, callsOn, c.diagFinish);
// PR-4. Declared before `/calls/:id`, which would otherwise read "ringing",
// "current" and "test-ring" as call ids.
router.get("/calls/ringing", callView, callsOn, c.listRingingCalls);
// The call I am on, on whichever device (owner, 29/12/2026).
router.get("/calls/current", callView, callsOn, c.currentCall);
router.post("/calls/test-ring", callView, callsOn, testRingLimiter, v.callTestRing, c.testRing);
// PR-6 (audit G2): who receives this tenant's call data, from the configured
// vendors. Read by Settings → Calls. The companies are named to a settings
// admin only (owner, 26/12/2026).
router.get("/calls/processing", callView, callsOn, c.callProcessing);
// PR-6 (audit F10): what this person's app may offer — calls on, may dial,
// recording on, settings admin. Not behind `callsOn`: its answer IS whether
// calls are on, so the phone icon never renders into a 403.
router.get("/calls/capabilities", callView, c.callCapabilities);
// CA-01: the company's call settings, readable by everyone who may use calls.
// Settings → Calls read them through `/settings`, which is MOD-70's, so most
// roles saw the shipped defaults presented as their company's. Writes stay on
// `/settings` under MOD-70 edit, which keeps them on LIVE in both modes.
router.get("/calls/company-settings", callView, c.callCompanySettings);
// Which design the call screen has, for everyone in the company (owner,
// 26/12/2026). Its own write, so a design this version does not know is refused.
router.put("/calls/screen", requirePermission("MOD-70", "edit"), v.callScreen, c.setCallScreen);
// PR-6 (audit G3): a settings admin erases one person's call records.
router.post("/calls/erase-user", requirePermission("MOD-70", "edit"), v.callEraseUser, c.eraseUserCallRecords);
router.post("/calls/:id/accept", callView, callsOn, v.callAccept, c.acceptCall);
// The caller, and only the caller, decides whether the call is recorded (G0). Not
// behind the recording feature: switched off, the service answers with a sentence.
router.post("/calls/:id/record", callView, callsOn, recordLimiter, v.callRecord, c.recordCall);
router.post("/calls/:id/decline", callView, callsOn, c.declineCall);
router.post("/calls/:id/hangup", callView, callsOn, v.callHangup, c.hangupCall);
// ICE exhausted — the engine gives up before the call ever connected.
router.post("/calls/:id/fail", callView, callsOn, v.callFailed, c.callFailed);
// FN-2. Deliberately NOT a socket event: this is what a browser sends when
// its socket is the thing that died.
router.post("/calls/:id/alive", callView, callsOn, aliveLimiter, v.callAlive, c.callAlive);
// Coming back after a refresh or on another device, on hold, and going from one
// call to the other (owner, 29/12/2026). `view`, like every transition above.
router.post("/calls/:id/rejoin", callView, callsOn, holdLimiter, v.callRejoin, c.rejoinCall);
router.post("/calls/:id/hold", callView, callsOn, holdLimiter, v.callHold, c.holdCall);
router.post("/calls/:id/resume", callView, callsOn, holdLimiter, c.resumeCall);
router.post("/calls/:id/switch", callView, callsOn, holdLimiter, c.switchCall);
router.post("/calls/:id/view", callView, callsOn, holdLimiter, v.callView, c.callView);
router.get("/calls", callView, callsOn, c.listCalls);
router.get("/calls/:id", callView, callsOn, c.getCall);
// A refreshed TURN credential mid-call (the one minted at dial expires with
// the call, plus margin).
router.get("/calls/:id/turn", callView, callsOn, turnLimiter, c.callTurn);

// ── The call record half (PR-2) ────────────────────────────────────────────
//
// Every route here is a PARTICIPANT route: the call service resolves the id to
// a person and refuses a stranger with the same NOT_FOUND a nonexistent call
// gets, so knowing a call id is never a way to read someone's conversation.
// RBAC stays `view` for the same reason the PR-1 transitions do — the actor is
// reporting on a call they are already in, and the only thing a route like
// `/summary/send` writes is a message into a channel the caller is a member of.
//
// `singleFile("file")` is mounted BEFORE the validator on the multipart route,
// and that order is load-bearing: the middleware is what parses the multipart
// body into `req.body` for the validator to read, and what puts the buffer
// where `readUpload` looks for it.
router.post("/calls/:id/recording",
  callView, recordOn, singleFile("file"), v.callRecording, c.uploadCallRecording);
router.post("/calls/:id/recording/complete", callView, recordOn, v.callRecordingComplete, c.completeCallRecording);
// Re-running a failed part spends provider credit, so it is a settings
// admin's action (MOD-70 edit), still only on a call the admin took part in.
router.post("/calls/:id/recording/:side/:part/rerun",
  requirePermission("MOD-70", "edit"), recordOn, rerunLimiter, c.rerunCallRecordingPart);
// The browser live capture was retired in PR-1: 410 for any old client.
router.post("/calls/:id/live-log", callView, c.callLiveLogGone);
router.get("/calls/:id/transcript", callView, recordOn, c.getCallTranscript);
router.get("/calls/:id/summary", callView, recordOn, c.getCallSummary);
router.post("/calls/:id/summary/send", callView, recordOn, v.callSummarySend, c.sendCallSummary);
router.post("/calls/:id/summary/discard", callView, recordOn, c.discardCallSummary);
router.post("/calls/:id/summary/later", callView, recordOn, c.putCallSummaryAway);
router.post("/calls/:id/summary/regenerate", callView, recordOn, regenerateLimiter, v.callSummaryRegenerate, c.regenerateCallSummary);

module.exports = { basePath: "/smartcomm", feature: "comms", router };
