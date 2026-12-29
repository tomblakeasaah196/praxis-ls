/** Mail — per-purpose sender identities + outbound log (read-only view), PLUS the
 *  provider-agnostic engine (Phase 1: IMAP/SMTP): connect / test / sync / thread /
 *  send / reply. See doc/EMAIL_ENGINE_PLAN.md. feature:null keeps the module always
 *  mounted (unchanged); a dedicated `mail` feature_state key can gate it later.
 *
 *  RBAC (added 2026-08-02, doc/ORGANOGRAMME_AUDIT_2026-08-02.md finding C2). Until
 *  now every route below sat behind authMiddleware and NOTHING else, so the lowest-
 *  privilege user in the tenant could read the whole inbox, any thread and its
 *  attachments, any client's full correspondence timeline, and send mail AS the
 *  company mailbox. Gated on MOD-72 (Mail & Correspondence), seeded in
 *  migrations/seeds/9130_mail_module.sql with default grants in 9022.
 *
 *  Why its own key rather than riding MOD-64 (Smart Comms) as smartcomm.routes.js
 *  does: MOD-64 is internal staff messaging, this is external client correspondence
 *  plus the credentials to send as the company. Granting one must not grant the
 *  other. The key is catalogued so it appears in the permission matrix — a key that
 *  is absent from platform.module_catalogue has grants for nobody and 403s every
 *  non-CEO user (the MOD-29 lesson, session 17).
 *
 *  Action mapping: reads → view; sending, replying and linking a thread to a record
 *  → create (they produce correspondence); marking read → edit; connecting,
 *  testing, syncing and disconnecting YOUR OWN mailbox → edit (ownership is
 *  checked again inside).
 *
 *  ── COMPANY MAIL ADMINISTRATION IS `approve` (8 Dec 2026) ───────────────────
 *
 *  Everything that administers the COMPANY's mail rather than the caller's own
 *  (every mailbox and who may work it, shared and handed-over mailboxes, send
 *  points, system email identities, the undo window, the shared-mailbox
 *  catalogue, the access log) needs MOD-72 at **approve**. That is the owner's
 *  decision, and only the IT Specialist role will hold it. Work (view + create +
 *  update) is for working mail: it used to be enough to administer, so every Work
 *  role saw Company Mail and could hand over, archive or re-limit any mailbox by
 *  id. `ADMIN` below is the one place that says so, and `GET /mail/me` reports
 *  `can_administer` from the same column, so the screen cannot drift from it. */
"use strict";
const express = require("express");
const { authMiddleware } = require("../../../middleware/auth");
const { publicReader } = require("../../../middleware/public-reader");
const { requirePermission } = require("../../../middleware/rbac");
const { requireFeature } = require("../../../middleware/feature-gate");
const c = require("./mail.controller");
const v = require("./mail.validator");
const { singleFile } = require("../../../shared/http/upload.middleware");
const { makeLimiter } = require("../../../shared/http/rate-limit");

const {
  requireVisibleThread,
  requireVisibleMessage,
  requireVisibleAttachment,
} = require("./visible");
const { requireBulkOpPermission } = require("./bulk-permission");

const M = "MOD-72";
/** The right to administer company mail (see the header). One constant, so a route
 *  cannot be gated on "edit" by accident when it belongs here. */
const ADMIN = "approve";
const router = express.Router();

/**
 * ── THE TWO FLAGS THAT GATE PR-1 ────────────────────────────────────────────
 *
 * `mail.core` and `mail.composer` are seeded by `10730_mail_defaults_and_flags`
 * and, until this line, gated nothing: 71 routes in this file, `feature: null`
 * at the bottom, and not one `requireFeature` anywhere. Q5 is explicit that
 * every mail surface is "all on for Smart Logistics, off for every other
 * tenant" — so a flag nobody checks meant every tenant on the deployment had
 * the mailbox, the composer and the send queue live regardless of what their
 * `feature_state` said. The Platform Console projected OFF and the API answered
 * anyway, which is the worst kind of gate: visible, trusted and inert.
 *
 * Applied per SECTION rather than to the whole router, because this file also
 * carries PR-0's setup surface — connections, mailboxes, catalogue, send points
 * — and that MUST stay reachable while the flags are off. Otherwise an admin
 * cannot configure mail for the tenant they are about to enable it for, and the
 * first thing the feature does is lock them out of turning it on.
 *
 * `requireFeature` fails CLOSED on a missing row, which is the right direction:
 * a tenant provisioned before the flag existed gets no mailbox rather than an
 * ungoverned one.
 */
const core = requireFeature("mail.core");
const composer = requireFeature("mail.composer");

// Pre-auth: Microsoft calls these directly (browser redirect after consent; Graph
// change-notification webhook). The tenant is resolved from the subdomain host by
// tenantContext; CSRF + user identity ride in the signed OAuth `state`, and the
// webhook echoes Graph's validationToken. Declared BEFORE authMiddleware.
router.get("/oauth/microsoft/callback", publicReader, c.msOAuthCallback);
// The admin-consent flow's return leg: Entra redirects the administrator's
// browser here after Accept/decline. Pre-auth like the consent callback — the
// signed `ms_adminconsent` state is the auth — and declared before it for the
// same reason.
router.get("/oauth/microsoft/admin-consent/callback", publicReader, c.msAdminConsentCallback);
// Graph's subscription-reachability test POSTs an EMPTY body with the token in
// the query string. Echo it back BEFORE the body validator runs — otherwise the
// `value`-requiring msWebhook schema 422s the test and the subscription never
// validates. Real notifications (with a body) fall through to validate + handle.
router.post(
  "/webhook/microsoft",
  publicReader,
  (req, res, next) => (req.query && req.query.validationToken
    ? res.type("text/plain").status(200).send(String(req.query.validationToken))
    : next()),
  v.msWebhook,
  c.msWebhook,
);
router.get("/oauth/google/callback", publicReader, c.ggOAuthCallback);
router.post("/webhook/google", publicReader, v.ggWebhook, c.ggWebhook);

router.use(authMiddleware);

// OAuth connect (user-initiated from Settings). Starting a consent flow binds a
// mailbox to the tenant, so it is a connection write, not a read.
//
// The `/shared` variant is gated on **approve** (company mail administration),
// not edit, and that is the whole reason it is a second route rather than a
// `kind` query parameter on the first. Connecting your OWN mailbox and minting a
// TEAM address the company sends from are different rights — `POST
// /mailboxes/shared` below draws exactly that line — and a single route reading
// the kind off the query would have let anyone who may connect their own mailbox
// stand up `operations@` as well.
router.get("/oauth/microsoft/start", requirePermission(M, "edit"), c.msOAuthStart);
router.get("/oauth/microsoft/start/shared", requirePermission(M, ADMIN), c.msOAuthStartShared);
// Mint the admin-consent URL after an MS_CONSENT_REQUIRED refusal: whoever was
// refused may fetch the link to hand to their M365 administrator, so `edit`
// like the connect it rescues — the consent itself is given in Entra, not here.
router.get("/oauth/microsoft/admin-consent", requirePermission(M, "edit"), c.msAdminConsentStart);
router.get("/oauth/google/start", requirePermission(M, "edit"), c.ggOAuthStart);
router.get("/oauth/google/start/shared", requirePermission(M, ADMIN), c.ggOAuthStartShared);

// Read-only view (original)
// System email identities (Company Mail → System Email): administration, read and write.
router.get("/senders", requirePermission(M, ADMIN), c.senders);
router.get("/sent", core, requirePermission(M, "view"), c.sent);
/* C-3. Still mounted, now scoped. `mail.repo.listInbox` applies `accessible` +
 * the §9.5 predicate and computes `is_read` per caller; before that it was
 * `WHERE direction = 'IN'` and nothing else, so this route listed every inbound
 * message in the tenant to any mail user and the live "Message log" tab
 * rendered it. The endpoint's response shape is unchanged. */
router.get("/inbox", core, requirePermission(M, "view"), c.inbox);
router.patch("/senders/:id", requirePermission(M, ADMIN), v.senderPatch, c.updateSender);
router.post("/senders", requirePermission(M, ADMIN), v.sender, c.upsertSender);
/* POST /senders/:id/archive was removed with the Section-senders table
 * (review #25). The Send points tab binds and unbinds identities but never
 * archives one, so the route had no reachable caller — and a mounted route no
 * screen can reach is exactly what tests/security/mail-client-api-wiring
 * exists to flag. `service.archiveIdentity` survives; a future admin surface
 * remounts this beside its wrapper. */

// Engine: connections
/* Which connect methods this tenant may use. A read about configuration, not
 * about mail, so `view` — it discloses two booleans and a reason code, and the
 * chooser needs it before anybody has picked anything. */
router.get("/connect-methods", requirePermission(M, "view"), c.connectMethods);
router.get("/autodiscover", requirePermission(M, "view"), c.autodiscover);
router.get("/connections", requirePermission(M, "view"), c.listConnections);
router.post("/connections", requirePermission(M, "create"), v.connect, c.connect);
router.patch("/connections/:id", requirePermission(M, "edit"), v.connectPatch, c.updateConnection);
router.post("/connections/:id/test", requirePermission(M, "edit"), c.testConnection);
router.post("/connections/:id/sync", requirePermission(M, "edit"), c.syncNow);
// Where this mailbox's Sync Now stands: waiting, syncing, done (sync-now.js).
router.get("/connections/:id/sync", requirePermission(M, "edit"), c.syncStatus);
router.post("/connections/:id/default", requirePermission(M, "edit"), c.setDefaultMailbox);
/*
 * Disconnect: stop the sync AND forget the credential.
 *
 * A POST rather than a DELETE because nothing is deleted — not one message.
 * The connection is archived and the stored IMAP password or OAuth bundle is
 * removed; the correspondence stays exactly where it was, which is what the
 * verb has to imply to whoever reads this file next. `assertCanOperate` in the
 * controller keeps it to the mailbox's own owner (or an administrator, for a
 * shared address).
 */
router.post("/connections/:id/disconnect", requirePermission(M, "edit"), c.disconnectConnection);
router.get("/recipients", requirePermission(M, "view"), c.recipients);

/* ── PR-0 foundation ──────────────────────────────────────────────────────
 *
 * Action mapping, stated so the permission matrix tells the truth (the same
 * discipline the header above sets out for the engine routes):
 *
 *   view    the caller's OWN mailboxes, the connect presets and the undo window
 *           (one number every sender needs). Reads that disclose nothing beyond
 *           what the caller's grants already allow.
 *   approve COMPANY MAIL ADMINISTRATION (see the header): the inventory of every
 *           mailbox, the catalogue, members, the access log and send points
 *           (reads), and standing up, archiving, handing over, limiting,
 *           granting access to and re-pointing the company's mailboxes (writes).
 *
 * `/mailboxes/mine` is the one route deliberately gated only on `view`: it
 * returns the caller's OWN mailbox and the ones they have been granted, so it
 * can never disclose anything their grants do not already allow.
 *
 * Access to an individual SHARED mailbox is a second check on top of RBAC —
 * MOD-72 decides whether you may touch mail at all, access.js decides which
 * mailboxes. Both apply; the route gate runs first. */

// What the caller may do — drives which Setup sub-tabs the client draws.
router.get("/me", requirePermission(M, "view"), c.me);

// Mailbox inventory
router.get("/mailboxes/mine", requirePermission(M, "view"), c.myMailboxes);
/* Still `view`, but the controller scopes the answer: an administrator gets every
 * mailbox, anyone else only the ones they own or hold a grant on. */
router.get("/mailboxes", requirePermission(M, "view"), c.allMailboxes);
router.post("/mailboxes/shared", requirePermission(M, ADMIN), v.sharedMailbox, c.createShared);
router.post("/mailboxes/:id/archive", requirePermission(M, ADMIN), c.archiveMailbox);
router.post("/mailboxes/:id/handover", requirePermission(M, ADMIN), v.handover, c.handoverMailbox);
router.patch("/mailboxes/:id/limits", requirePermission(M, ADMIN), v.mailboxLimits, c.setMailboxLimits);
router.get("/mailboxes/:id/allowance", requirePermission(M, "view"), c.sendAllowance);

// Shared-mailbox catalogue
router.get("/catalogue", requirePermission(M, ADMIN), c.catalogue);
router.post("/catalogue", requirePermission(M, ADMIN), v.catalogueEntry, c.addCatalogueEntry);
router.patch("/catalogue/:key", requirePermission(M, ADMIN), v.catalogueToggle, c.toggleCatalogueEntry);

// Access grants. `assertCanManage` inside the controller still applies to a grant
// or a revoke (the caller must also manage THAT mailbox), so this is a second
// lock and not a replacement for it.
router.get("/mailboxes/:id/members", requirePermission(M, ADMIN), c.members);
router.post("/mailboxes/:id/members", requirePermission(M, ADMIN), v.memberGrant, c.grantMember);
router.delete("/mailboxes/:id/members/:userId", requirePermission(M, ADMIN), c.revokeMember);
router.get("/access-log", requirePermission(M, ADMIN), c.accessAudit);

// The company's undo window. Reading it is everyone's who sends mail (a single
// number); changing it changes Send for the whole company, so it is an admin's.
router.get("/settings/undo-window", requirePermission(M, "view"), c.undoWindow);
router.put("/settings/undo-window", requirePermission(M, ADMIN), v.undoWindow, c.saveUndoWindow);

// Send-point routing
router.get("/send-points", requirePermission(M, ADMIN), c.sendPoints);
router.put("/send-points/:key", requirePermission(M, ADMIN), v.sendPointBinding, c.bindSendPoint);
router.delete("/send-points/:key", requirePermission(M, ADMIN), c.unbindSendPoint);

// cPanel preset — a read that touches nothing; the first tenant runs cPanel and
// this turns a five-field form into a two-field one.
router.get("/cpanel-preset", requirePermission(M, "view"), c.cpanel);
// Zoho preset: the same kind of read, by MX for any domain. A hit means the
// address can be connected with just its password.
router.get("/zoho-preset", requirePermission(M, "view"), c.zoho);

/* ── PR-1A: conversations ─────────────────────────────────────────────────
 *
 * The conversation is the unit the UI works in; a message is what a
 * conversation is made of. Everything below is keyed on an email_thread_id.
 *
 * Action mapping, same discipline as above:
 *
 *   view    listing conversations, opening one, listing folders, and the
 *           reader's own read state on one conversation.
 *   edit    stars, moves, stream corrections, and bulk
 *           forms of all of those. They change how mail is organised, not what
 *           correspondence exists.
 *   delete  removing correspondence for good: one conversation, a folder, or the
 *           bulk `delete` op, which needs `edit` as well (see /threads/bulk).
 *
 * Read state and stars are PER USER, so every handler takes the actor.
 * Which conversations a caller may see at all is decided a second time inside
 * the repo, by the same access predicate the mailbox grants drive: MOD-72 says
 * whether you may touch mail, the grants say whose mail.
 *
 * Search has no endpoint of its own on purpose. It is `GET /threads?q=`, so a
 * search result IS a conversation list and every filter, sort and bulk action
 * keeps working on it — an inbox that behaves differently once you type in the
 * box is two inboxes to maintain. */

/* The conversation routes below reach `thread.service`, which already reads
 * through `repo.getThread` and so already carries §9.5 — these gates are not
 * closing an open hole the way binding/triage/assist's were. They are here so
 * the invariant is UNIFORM: `mail-route-visibility.test.js` asserts that every
 * thread-scoped route carries a gate, and an invariant with "except the ones
 * whose service happens to be correct" in it is not one a future author can
 * apply without reading every service first. The cost is one indexed head read.
 *
 * Static paths BEFORE `/threads/:id`, or Express matches "folders" as an id. */
router.get("/folders", core, requirePermission(M, "view"), c.mailFolders);
// How much is unread in each mailbox the caller may open, all at once (MLB-03, MLB-04).
router.get("/unread", core, requirePermission(M, "view"), c.mailUnread);
/* Labels left Mail on 09/12/2026 (owner, Smart Comms audit M7): nothing made
 * one and none could be taken off, yet Filter and "Label as" offered them. The
 * routes went with the screens; the `email_label` tables are left as they are. */

/* §5.6.3 "always show images from this sender", per user. `edit`, like read
 * state and stars: it changes how this person's mail behaves, not what
 * correspondence exists. */
router.get("/image-trust", core, requirePermission(M, "view"), c.imageTrustList);
router.post("/image-trust", core, requirePermission(M, "edit"), v.imageTrust, c.imageTrustAdd);
router.delete("/image-trust/:id", core, requirePermission(M, "edit"), c.imageTrustRemove);

router.get("/threads", core, requirePermission(M, "view"), c.threads);
/* Bulk is eight verbs behind one path, so its grant is chosen by `op`: `edit`
 * for the ones that organise mail and `delete` for the one that destroys it
 * (bulk-permission.js). `edit` stays the floor, asked before the body is parsed,
 * so a caller with no mail edit right never reaches the validator. */
router.post("/threads/bulk", core, requirePermission(M, "edit"), v.threadBulk,
  requireBulkOpPermission(M), c.threadBulk);

/* ── Deletion (H-1) ───────────────────────────────────────────────────────
 *
 * `delete` rather than `edit`: removing correspondence is not a state change on
 * it. Both routes below, and the bulk `delete` op above, refuse anything sealed
 * into the archive chain and ledger the attempt — see thread.service.remove for
 * why the refusal is the feature. */
router.delete("/threads/:id", core, requirePermission(M, "delete"), requireVisibleThread(), c.threadDelete);
router.post("/folders/empty", core, requirePermission(M, "delete"), v.folderEmpty, c.folderEmpty);

/* ── Inbound attachments (H-2) ────────────────────────────────────────────
 *
 * §5.4's download route did not exist — no route, no handler, no client call —
 * so the reading pane rendered an "Attachment" pill and there was no way to
 * open the bill of lading that had just arrived. Acceptance criterion 8 was
 * half met: storage and hashing yes, retrieval no.
 *
 * `requireVisibleAttachment` resolves the attachment to its thread and applies
 * the §9.5 predicate, so an attachment on a conversation the caller cannot see
 * is a 404 — the same answer as one that does not exist. */
router.get("/attachments/:attachmentId/download", core, requirePermission(M, "view"),
  requireVisibleAttachment("attachmentId"), c.downloadAttachment);
router.get("/threads/:id", core, requirePermission(M, "view"), requireVisibleThread(), c.threadGet);
/* Read state is the READER's own (`email_message_state` is keyed by user), so
 * marking a conversation read or unread is allowed at `view` (Smart Comms audit
 * M3): a read-only reader opening an unread email was refused with "No
 * permission for MOD-72.edit". It changes nobody else's view of the mail. */
router.post("/threads/:id/read", core, requirePermission(M, "view"), requireVisibleThread(), v.threadFlag, c.threadRead);
router.post("/threads/:id/star", core, requirePermission(M, "edit"), requireVisibleThread(), v.threadFlag, c.threadStar);
router.post("/threads/:id/move", core, requirePermission(M, "edit"), requireVisibleThread(), v.threadMove, c.threadMove);
router.post("/threads/:id/stream", core, requirePermission(M, "edit"), requireVisibleThread(), v.threadStream, c.threadStream);

/* ── Engine: messages (pre-PR-1A) ─────────────────────────────────────────
 *
 * `/thread` (singular) is the OLD flat message list, kept because the current
 * client still calls it and PR-1B replaces those call sites. `/threads`
 * (plural) above is the conversation model. They are deliberately different
 * paths rather than one path with a mode flag, so the old one can be deleted in
 * one commit when nothing calls it. */
router.get("/thread", core, requirePermission(M, "view"), c.thread);
/* P1A-1/P1A-2, the same class as C-4 on the legacy surface: the flat detail
 * read was scoped to accessible CONNECTIONS but not to thread visibility, so
 * inside a shared mailbox it opened a thread the new surface would 404. */
router.get("/thread/:id", core, requirePermission(M, "view"), requireVisibleMessage("id"), c.message);
router.get("/thread/:id/attachments", core, requirePermission(M, "view"), requireVisibleMessage("id"), c.attachments);
/* 14410. `body` is a read that may heal the stored copy (repair on open): the
 * write is a derived cache of what the provider already holds, so it rides the
 * same `view` as reading the message. `source` is the message as the provider
 * holds it, for View source and Download original. */
router.get("/thread/:id/body", core, requirePermission(M, "view"), requireVisibleMessage("id"), c.messageBody);
router.get("/thread/:id/source", core, requirePermission(M, "view"), requireVisibleMessage("id"), c.messageSource);
/* Remote images, fetched by us so the reader's browser never contacts the
 * sender (remote-image.service.js has the whole story). Per user, not per IP:
 * an office behind one NAT is many readers. A newsletter can carry sixty
 * images, so the budget is a person paging through mail, not a crawler. */
const remoteImageLimiter = makeLimiter({
  name: "mail-remote-image",
  max: 600,
  windowMs: 5 * 60 * 1000,
  keyGenerator: (req) => `mail-img:${req.user && req.user.user_id ? req.user.user_id : req.ip}`,
});
router.get("/thread/:id/remote-image", core, requirePermission(M, "view"), remoteImageLimiter,
  requireVisibleMessage("id"), c.remoteImage);
router.get("/client/:id/timeline", core, requirePermission(M, "view"), c.clientTimeline);
router.post("/thread/:id/link", core, requirePermission(M, "create"), requireVisibleMessage("id"), v.threadLink, c.linkThread);
router.post("/thread/:id/read", core, requirePermission(M, "edit"), requireVisibleMessage("id"), c.markRead);
/* ── PR-1B: composing ─────────────────────────────────────────────────────
 *
 * Action mapping:
 *
 *   create  sending, and saving a draft. A draft is correspondence in progress
 *           and becomes correspondence; someone who may not send should not be
 *           able to compose either, or the button is a trap.
 *   view    reading your own drafts and your own outbox.
 *   edit    cancelling a send and discarding a draft — they change something
 *           that already exists rather than producing new correspondence.
 *
 * Every one of these is scoped to the CALLER inside the service, not to the
 * mailbox. Holding a grant on billing@ is authority to send from it; it is not
 * authority to read what a colleague is still deciding whether to say. */

router.get("/drafts", composer, requirePermission(M, "view"), c.listDrafts);
router.post("/drafts", composer, requirePermission(M, "create"), v.draft, c.saveDraft);
router.get("/drafts/:id", composer, requirePermission(M, "view"), c.getDraft);
router.delete("/drafts/:id", composer, requirePermission(M, "edit"), c.discardDraft);

// Written in Outlook or another mail program, and finished here (MAI-33). Whose
// they are is decided in the service: the mailbox's readers, and to continue
// one, its senders.
router.get("/server-drafts", composer, requirePermission(M, "view"), c.listServerDrafts);
router.post("/server-drafts/:id/continue", composer, requirePermission(M, "create"), v.continueServerDraft, c.continueServerDraft);

router.get("/outbox", composer, requirePermission(M, "view"), c.outbox);

// The conversations a new email can be attached to, in one mailbox this person
// may send from. `create`, as sending: it exists only to write into one.
router.get("/conversations", composer, requirePermission(M, "create"), c.conversations);

// Queues; it does not send. The response says when the message will actually go.
router.post("/send", composer, requirePermission(M, "create"), v.send, c.send);
// Undo. Succeeds only while the row is still HELD — the database decides the
// race against the flusher, so this is a 409 rather than a lie once it has gone.
router.post("/send/:id/cancel", composer, requirePermission(M, "edit"), c.cancelSend);
// Send it again after the cause was fixed. `create`, not `edit`: this puts a
// message back on the wire, so it is the same authority as sending one — an
// operator who may cancel a colleague's queued mail must not be able to release
// mail they could not have written.
router.post("/send/:id/retry", composer, requirePermission(M, "create"), v.retrySend, c.retrySend);

// Attachments live under their draft, because that is what owns them and what
// authorises them: the service checks the draft is the caller's before it will
// list, add or remove anything.
router.get("/drafts/:id/attachments", composer, requirePermission(M, "view"), c.draftAttachments);
// Parse only after the feature and permission gates: an unauthorised caller must
// not be allowed to make the process buffer a 25 MB file. Multer must still run
// before the validator, because multipart fields do not exist on req.body until
// it has parsed the request.
router.post("/attachments/upload", composer, requirePermission(M, "create"),
  singleFile("file"), v.attachmentUpload, c.uploadAttachment);
router.post("/attachments/from-vault", composer, requirePermission(M, "create"), v.attachmentFromVault, c.attachFromVault);
router.delete("/drafts/:id/attachments/:attachmentId", composer, requirePermission(M, "edit"), c.removeAttachment);

/* Slash commands.
 *
 * Gated on MOD-72 like everything else here — that decides whether you may use
 * the composer at all. WHICH commands you may run is a second question, answered
 * per command against the module that owns the data, inside the service. A
 * clerk who may compose mail but not open Treasury gets the composer and not
 * `/bank`. */
router.get("/commands", composer, requirePermission(M, "view"), c.commands);
router.post("/commands/:key", composer, requirePermission(M, "view"), v.runCommand, c.runCommand);
/* `:id` here is a MESSAGE id (legacy flat surface), so this is the message gate,
 * not the thread one. Replying to a message quotes it, so a reply to something
 * the caller cannot see would hand them the text they could not read. */
router.post("/thread/:id/reply", composer, requirePermission(M, "create"), requireVisibleMessage("id"), v.reply, c.reply);

module.exports = { basePath: "/mail", feature: null, router };
