// search:none — mail has its own full-text search in Comms › Mail (10733), across subject, participants and body.
"use strict";
const service = require("./mail.service");
const mailbox = require("./mailbox.service");
const access = require("./access");
const sendPoints = require("./sendpoint.service");
const threads = require("./thread.service");
const outbox = require("./outbox.service");
const serverDrafts = require("./server-draft.service");
const governance = require("../../ai/governance/governance.service");
const attachments = require("./attachment.service");
const commands = require("./commands.service");
const body = require("./body.service");
const syncNow = require("./sync-now");
const imageTrust = require("./image-trust.service");
const remoteImages = require("./remote-image.service");
const recordConversations = require("./record-conversations");
const { cpanelPreset, zohoPreset } = require("./autodiscover");
const msOAuth = require("./providers/microsoftOAuth");
const googleOAuth = require("./providers/googleOAuth");
const { asyncHandler, AppError } = require("../../../utils/errors");
const documentVault = require("../../vault/document_vault/document_vault.service");
const { config } = require("../../../config/env");
const { contentDisposition } = require("../../../shared/http/content-disposition");
const actor = (req) => req.user || { user_id: null };
/**
 * The caller's MOD-72 grant row(s), resolved from the same identity cache the route
 * gate reads, so `me()` and the endpoints cannot disagree about who administers.
 */
const mailGrants = (req) => {
  const identityCache = require("../../../shared/cache/identity-cache");
  const u = req.user || {};
  return req.identityDb((c) => identityCache.getGrants(c, { role_ids: u.role_ids, module: "MOD-72" }));
};
/**
 * Is the tenant's `mail.ai` switch on? The same row `requireFeature("mail.ai")`
 * reads on every assist route, so what is offered and what is allowed agree.
 * Fails closed: an unreadable switch hides the AI buttons, it does not offer
 * buttons that would then be refused.
 */
const mailAiOn = async (req) => {
  const db = req.tenantDb || req.identityDb;
  if (typeof db !== "function") return false;
  try {
    return await db(async (c) => {
      const { rows } = await c.query("SELECT state FROM feature_state WHERE feature_key = 'mail.ai'");
      return Boolean(rows[0] && rows[0].state === "on");
    });
  } catch {
    return false; // an unreadable switch hides the AI buttons
  }
};
/**
 * Does a long conversation open with its summary (MLB-06)? The company's own
 * switch, in AI Settings. Read in LIVE, where Mail runs. On when it cannot be
 * read: the server decides again before it writes one.
 */
const autoSummaryOn = async (req) => {
  if (typeof req.identityDb !== "function") return true;
  return req.identityDb((c) => governance.mailAutoSummary(c)).catch(() => true);
};
/**
 * May this caller ADMINISTER company mail? The CEO, or a role holding MOD-72 at
 * Approve (owner's decision, 8 Dec 2026). Edit/Work is deliberately not enough.
 * Fails closed: no user, no grants, no administrator.
 */
const administers = async (req) => {
  const u = req.user || {};
  if (u.is_ceo === true) return true;
  if (!u.user_id) return false;
  const grants = await mailGrants(req);
  return grants.some((g) => g.can_approve === true);
};
// Mail is LIVE-ONLY, on purpose. A mailbox connection holds real credentials and
// real fetched mail — there is no meaningful "sandbox mailbox," exactly like the
// login identity is not sandboxed. So every mail op uses req.identityDb (pinned
// to the live schema) rather than req.tenantDb (env-scoped). This also removes a
// real footgun: OAuth callbacks are plain browser redirects with no env header,
// so they always wrote to live — a TEST-mode user then saw an empty list while
// their connection sat in live. Pinning reads to live makes the two agree.
const slugOf = (req) => req.tenant && req.tenant.slug;
// The canonical redirect URI, vault first then env, and only then derived from
// the request host. The derivation is a LAST resort and is usually wrong for a
// multi-tenant deploy: Entra matches the redirect_uri exactly, and a user
// connecting from their own tenant subdomain would send a URI that was never
// registered (AADSTS50011). One canonical URI works for every tenant because
// host-tenent-resolver reads the tenant from the signed state, not the host.
const msRedirect = async (req) => {
  const { redirect_uri: fromStore } = await msOAuth.credentials();
  return fromStore || `${req.protocol}://${req.get("host")}${req.baseUrl}/oauth/microsoft/callback`;
};
// The admin-consent flow's return address: the vault holds the ONE canonical
// callback, so the consent callback is the same origin with its own path —
// Entra matches exactly, and registering both URIs on the app is part of
// standing the flow up. Falls back to the request host only when nothing is
// stored, with the same caveat as above.
const msAdminConsentRedirect = async (req) => {
  const { redirect_uri: fromStore } = await msOAuth.credentials();
  if (fromStore) return fromStore.replace(/\/oauth\/microsoft\/callback\/?$/, "/oauth/microsoft/admin-consent/callback");
  return `${req.protocol}://${req.get("host")}${req.baseUrl}/oauth/microsoft/admin-consent/callback`;
};
// Google, the same order as Microsoft: the platform vault, then GOOGLE_REDIRECT_URI
// (both inside googleOAuth.credentials()), and only then the request host.
// Google matches redirect URIs exactly and forbids wildcards, so the derived
// fallback is wrong on every tenant subdomain — it exists for local development.
const ggRedirect = async (req) => {
  const { redirect_uri: configured } = await googleOAuth.credentials();
  return configured || `${req.protocol}://${req.get("host")}${req.baseUrl}/oauth/google/callback`;
};
const { URLSearchParams } = require('url');

// Build the Graph push-notification URL from the TENANT's canonical subdomain,
// not the request host. The OAuth callback can now land on a single canonical
// host (e.g. the apex) with the tenant resolved from the signed state — but a
// webhook has no state, so it must target a host that resolves the tenant on its
// own. `<slug>.<base-domain>` is the tenant's registered subdomain, which the
// host resolver handles normally. (On the legacy subdomain flow this is the same
// host the request already arrived on, so behaviour is unchanged there.)
const msWebhook = (req) => `${req.protocol}://${req.tenant.slug}.${config.APP_BASE_DOMAIN}${req.baseUrl}/webhook/microsoft`;
// After OAuth consent the browser lands on the callback. Send it back to the
// tenant's mail SETUP page — on the TENANT SUBDOMAIN, where the user's session
// lives (the callback itself may have arrived on the apex canonical host, which
// has no session) — carrying a success/error flag the SPA surfaces. Redirect on
// BOTH paths so the user never sees a raw JSON body or an error envelope in the
// URL bar.
//
// ── WHY /comms/setup AND NOT /comms/mail ────────────────────────────────────
//
// It used to be `/comms/mail`, and that route renders the INBOX. The only code
// that reads `?mail_connected=` lives in the connect surfaces under
// Comms → Setup, which that page does not mount — so the whole confirmation
// was unreachable: a person consented at Microsoft, came back, and landed in an
// inbox with a stray query string, no success message, no error message, and no
// sign that anything had happened. Every connect surface that can start a
// consent flow is under `/comms/setup`, so that is where the answer has to
// land. `mail_tab` names which of its sub-tabs asked, so a team address returns
// to Mailboxes and a personal one to My mailbox.
const mailPageUrl = (req, params) => {
  const query = new URLSearchParams(params).toString();
  return `${req.protocol}://${req.tenant.slug}.${config.APP_BASE_DOMAIN}/comms/setup?${query}`;
};

/** Which setup sub-tab a consent flow was started from. */
const tabForKind = (kind) => (kind === "SHARED" ? "mailboxes" : "mine");

async function finishOAuth(req, res, provider, run) {
  try {
    const r = await req.identityDb((c) => run(c));
    return res.redirect(302, mailPageUrl(req, {
      mail_connected: provider,
      email: (r && r.email_address) || "",
      mail_tab: tabForKind(r && r.kind),
    }));
  } catch (err) {
    // Read back off the SIGNED state rather than guessing, so a failed shared
    // connect returns the administrator to the tab they started on instead of
    // stranding them on a personal-mailbox screen with an error about a team
    // address. Unreadable state simply has no hint and falls back to "mine".
    return res.redirect(302, mailPageUrl(req, {
      mail_error: (err && err.code) || "OAUTH_FAILED",
      provider,
      mail_tab: tabForKind(service.readOAuthStateKind(req.query.state)),
    }));
  }
}

module.exports = {
  // ── Read-only view (original) ──
  senders: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.listIdentities(c)) })),
  sent: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.listSent(c, req.query)) })),
  // C-3: the caller is passed because `listInbox` scopes by them. Without it the
  // repo returns an empty list by design — failing closed, because a default of
  // "no user" on this query is exactly what the finding was.
  inbox: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => service.listInbox(c, { ...req.query, userId: actor(req).user_id })),
  })),
  updateSender: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.updateIdentity(c, req.params.id, req.body || {})) })),
  upsertSender: asyncHandler(async (req, res) => res.status(201).json({ data: await req.identityDb((c) => service.upsertIdentity(c, req.body || {})) })),
  archiveSender: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.archiveIdentity(c, req.params.id)) })),

  // ── Engine: connections ──
  /* Which ways of connecting a mailbox this tenant may actually use, so the
   * chooser can draw the Microsoft option honestly instead of offering a button
   * that answers 403 — or, worse, offering only the password form to a tenant
   * whose domain is on Microsoft, where no password can ever work. */
  connectMethods: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => service.listConnectMethods(c)),
  })),
  autodiscover: asyncHandler(async (req, res) => res.json({ data: await service.autodiscover({ email: req.query.email }) })),
  listConnections: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.listConnections(c, { ...req.query, ownerUserId: actor(req).user_id })) })),
  connect: asyncHandler(async (req, res) => res.status(201).json({ data: await req.identityDb((c) => service.connect(c, { ...req.body, actor: actor(req) })) })),
  updateConnection: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.updateImapConnection(c, req.params.id, { ...req.body, ownerUserId: actor(req).user_id, actor: actor(req) })) })),
  /* `access.assertCanOperate` before each of these three: MOD-72 "edit" is what
   * marking a thread READ needs in this product, so the route gate alone let
   * any mail user test, sync or archive a colleague's personal mailbox by id.
   * See the long note on `assertCanOperate`: a PERSONAL mailbox is its owner's,
   * a SHARED one is a company mail administrator's (MOD-72 Approve). */
  testConnection: asyncHandler(async (req, res) => res.json({
    data: await (async () => {
      const administrator = await administers(req);
      return req.identityDb(async (c) => {
        await access.assertCanOperate(c, req.params.id, actor(req), { administrator });
        return service.testConnection(c, req.params.id);
      });
    })(),
  })),
  // Sync Now joins the one line every organisation shares and answers at once
  // with where the mailbox stands; the screen asks `syncStatus` until it is
  // done (sync-now.js). The request no longer reads the mailbox itself, so it
  // holds its database connection for milliseconds, not minutes.
  syncNow: asyncHandler(async (req, res) => {
    const administrator = await administers(req);
    await req.identityDb((c) => access.assertCanOperate(c, req.params.id, actor(req), { administrator }));
    const data = await syncNow.request(req.tenant, req.params.id, {
      inline: () => req.identityDb((c) => service.syncConnection(c, req.params.id, { slug: req.tenant && req.tenant.slug })),
    });
    res.json({ data });
  }),
  syncStatus: asyncHandler(async (req, res) => {
    const administrator = await administers(req);
    await req.identityDb((c) => access.assertCanOperate(c, req.params.id, actor(req), { administrator }));
    res.json({ data: await syncNow.status(req.tenant, req.params.id) });
  }),
  disconnectConnection: asyncHandler(async (req, res) => res.json({
    data: await (async () => {
      const administrator = await administers(req);
      return req.identityDb(async (c) => {
        await access.assertCanOperate(c, req.params.id, actor(req), { administrator });
        return mailbox.disconnect(c, req.params.id, actor(req));
      });
    })(),
  })),
  setDefaultMailbox: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.setDefaultMailbox(c, req.params.id, actor(req).user_id)) })),
  // The CALLER is what decides which address books are searched — see
  // mail.service.searchRecipients. Passing only the term is what let a mail
  // grant read the whole client, supplier, staff and lead register.
  recipients: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => service.searchRecipients(c, req.query.q, { user: actor(req) })),
  })),

  // ── Engine: messages ──
  thread: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.listThread(c, { ...req.query, user_id: req.user && req.user.user_id })) })),
  message: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.getMessage(c, req.params.id)) })),
  attachments: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.listAttachments(c, req.params.id)) })),
  /* ── 14410: the body, repaired on open, and the original on request ───── */
  messageBody: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => body.getBody(c, req.params.id)) })),
  messageSource: asyncHandler(async (req, res) => {
    const { buffer, filename } = await req.identityDb((c) => body.getSource(c, req.params.id));
    res.setHeader("Content-Type", "message/rfc822");
    res.setHeader("Content-Disposition", contentDisposition(filename, { fallback: "message.eml" }));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.send(buffer);
  }),
  /* ── §5.6.3: whose remote images load without asking ────────────────── */
  imageTrustList: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => imageTrust.list(c, actor(req))) })),
  imageTrustAdd: asyncHandler(async (req, res) => res.status(201).json({ data: await req.identityDb((c) => imageTrust.add(c, actor(req), req.body)) })),
  imageTrustRemove: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => imageTrust.remove(c, actor(req), req.params.id)) })),
  clientTimeline: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.clientTimeline(c, { client_id: req.params.id, limit: req.query.limit, user_id: req.user && req.user.user_id })) })),
  linkThread: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.linkEntity(c, { inboundId: req.params.id, entity_ref: req.body && req.body.entity_ref })) })),
  markRead: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => service.markRead(c, req.params.id)) })),
  /**
   * Queue a message. 202, not 201 — nothing has been sent yet, and the response
   * says when it will be. A 201 would claim a message exists at the recipient,
   * which is exactly the thing the undo window means is not true.
   */
  send: asyncHandler(async (req, res) => res.status(202).json({
    data: await req.identityDb((c) => outbox.send(c, actor(req), {
      ...req.body, slug: req.tenant && req.tenant.slug,
      // The queue lives in identity storage, so freeze the request environment
      // into its payload; a later worker cannot recover X-Praxis-Env.
      environment: req.env || "live",
      idempotency_key: req.get("Idempotency-Key") || req.body.idempotency_key || null,
    })),
  })),
  cancelSend: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => outbox.cancel(c, actor(req), req.params.id)) })),
  // Requeues the row that failed, payload and all — see outbox.service.retry.
  retrySend: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => outbox.retry(c, actor(req), req.params.id, { anyway: (req.body || {}).send_anyway === true })) })),
  outbox: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => outbox.listQueued(c, actor(req), req.query)) })),

  /** What "Attach to an Existing Conversation" lists: the mailbox in From, the record's own first (MAIL-1). */
  conversations: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => recordConversations.find(c, {
      actor: actor(req), q: req.query.q || null, connectionId: req.query.mailbox || null, refs: recordConversations.refsOf(req.query.ref),
    })),
  })),

  // ── PR-1B: drafts ──
  // Scoped to the AUTHOR, never to the mailbox. Access to a shared mailbox is
  // not authority to read a colleague's unsent words.
  saveDraft: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => outbox.saveDraft(c, actor(req), req.body || {})) })),
  listDrafts: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => outbox.listDrafts(c, actor(req), req.query)) })),
  getDraft: asyncHandler(async (req, res) => {
    const d = await req.identityDb((c) => outbox.getDraft(c, actor(req), req.params.id));
    if (!d) return res.status(404).json({ error: { code: "NOT_FOUND", message: "draft not found" } });
    return res.json({ data: d });
  }),
  // Drafts written in Outlook or another mail program (MAI-33). Scoped to the
  // MAILBOX, unlike the ones above: whoever opens it in Outlook sees them too.
  listServerDrafts: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => serverDrafts.list(c, actor(req), req.query)) })),
  continueServerDraft: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => serverDrafts.open(c, actor(req), req.params.id, { ...req.body, slug: req.tenant && req.tenant.slug })),
  })),
  discardDraft: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => outbox.discardDraft(c, actor(req), req.params.id)) })),

  // ── PR-1B: attachments on a draft ──
  draftAttachments: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => attachments.list(c, actor(req), req.params.id)) })),
  uploadAttachment: asyncHandler(async (req, res) => res.status(201).json({
    data: await req.identityDb((c) => attachments.upload(c, actor(req), {
      ...req.body, file: req.file, slug: req.tenant && req.tenant.slug,
    })),
  })),
  // In TEST a generated document (a payslip, an invoice) is vaulted in the
  // TEST schema while the draft is in LIVE (DOC-12): its bytes are read there
  // first, one connection after the other, and staged on the draft as a copy.
  // LIVE, and a TEST id that IS in the LIVE vault, take the ordinary path:
  // the same vault_id referenced, nothing copied.
  attachFromVault: asyncHandler(async (req, res) => {
    const input = req.body || {};
    const who = actor(req);
    const fromTest = await attachments.readTestDocument(
      { tenantDb: req.tenantDb, identityDb: req.identityDb, env: req.env }, who, input.vault_id,
    );
    const data = await req.identityDb((c) => (fromTest
      ? attachments.fromTestVault(c, who, { ...input, slug: req.tenant && req.tenant.slug }, fromTest)
      : attachments.fromVault(c, who, input)));
    return res.status(201).json({ data });
  }),
  removeAttachment: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => attachments.remove(c, actor(req), req.params.id, req.params.attachmentId)),
  })),

  // ── PR-1B: slash commands ──
  // The list is filtered per user and the run is checked again: the menu decides
  // what is offered, the check decides what happens, and a client can call run
  // directly whatever the menu showed it.
  commands: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => commands.list(c, actor(req), { lang: req.query.lang })),
  })),
  runCommand: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => commands.run(c, actor(req), req.params.key, req.body?.params || {}, {
      lang: req.body?.lang || req.query.lang,
      boundEntityRef: req.body?.entity_ref || null,
      thread: req.body?.email_thread_id || null,
    })),
  })),
  reply: asyncHandler(async (req, res) => res.status(201).json({ data: await req.identityDb((c) => service.reply(c, { ...req.body, connectionId: req.body.connectionId, inboundId: req.params.id, actor: actor(req) })) })),

  /**
   * What THIS caller may do with mail, answered by the server.
   *
   * The client needs it to decide which Setup sub-tabs to draw. It could guess
   * from the modules it can read, but read-visibility is not the same right as
   * edit, and a tab that always 403s teaches people to distrust the ones that
   * work. So the grant is resolved here, from the same identity cache the route
   * gate uses, and the UI renders what the answer says.
   *
   * The server remains the authority either way — this only decides what is
   * OFFERED. Every endpoint behind those tabs is still gated on its own.
   */
  me: asyncHandler(async (req, res) => {
    const u = req.user || {};
    // Smart Comms audit M4: Summarise, Write With AI and Dictate are drawn only
    // while the tenant's `mail.ai` switch is on. Off, the buttons are not drawn
    // at all (owner, 09/12/2026), so the client needs the switch, not a refusal.
    const mail_ai = await mailAiOn(req);
    const mail_auto_summary = mail_ai && (await autoSummaryOn(req));
    if (u.is_ceo === true) {
      return res.json({ data: { can_view: true, can_create: true, can_edit: true, can_administer: true, is_ceo: true, mail_ai, mail_auto_summary } });
    }
    const grants = await mailGrants(req);
    const has = (col) => grants.some((g) => g[col] === true);
    return res.json({
      data: {
        can_view: has("can_read"), can_create: has("can_create"),
        // `can_edit` stays "may work mail" (Work). Administering company mail is
        // Approve and nothing less: the Company Mail tab is drawn from this flag
        // and every endpoint behind it is gated on the same column.
        can_edit: has("can_update"), can_administer: has("can_approve"), is_ceo: false,
        mail_ai, mail_auto_summary,
      },
    });
  }),

  // ── PR-1A: conversations ──
  // Every handler passes the ACTOR through, because read state, stars and label
  // visibility are per user. A thread handler that does not take a user id is a
  // handler that will show one person another person's unread count.
  threads: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.list(c, actor(req), req.query)) })),
  threadGet: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.get(c, actor(req), req.params.id)) })),
  threadRead: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.markRead(c, actor(req), req.params.id, req.body?.on !== false)) })),
  threadStar: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.star(c, actor(req), req.params.id, req.body?.on !== false)) })),
  threadMove: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.move(c, actor(req), req.params.id, req.body.folder)) })),
  threadStream: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.setStream(c, actor(req), req.params.id, req.body.stream)) })),
  threadBulk: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.bulk(c, actor(req), req.body)) })),

  /* ── H-1: deletion ────────────────────────────────────────────────────── */
  threadDelete: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => threads.remove(c, actor(req), req.params.id)),
  })),
  folderEmpty: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => threads.emptyFolder(c, actor(req), req.body.folder, req.body.connection_id)),
  })),

  /**
   * ── H-2: open an inbound attachment ───────────────────────────────────────
   *
   * `requireVisibleAttachment` has already proved the caller may see the
   * conversation this file arrived on and parked the row on `req.mailAttachment`,
   * so this streams rather than re-deciding. The bytes live in the vault like
   * every other file in the product; mail stores a reference, not a copy.
   *
   * `attachment` rather than `inline` disposition, and `nosniff`: an inbound
   * attachment is by definition a file a stranger chose, and rendering an
   * untrusted text/html in the app's own origin is how a mail client becomes an
   * XSS vector. The user downloads it and opens it in the thing that owns that
   * file type.
   */
  /* The bytes of one remote image in a message the caller can see, fetched by
   * our server (remote-image.service.js). A 404 covers "not in this message",
   * "refused" and "the sender's server failed" alike: the reader sees the same
   * empty box for all three, and a caller probing for which one it was learns
   * nothing about our network. */
  remoteImage: asyncHandler(async (req, res) => {
    const found = await req.identityDb((c) => remoteImages.imageFor(c, req.params.id, req.query.url));
    if (!found) throw new AppError("NOT_FOUND", "image not available", 404);
    res.setHeader("Content-Type", found.contentType);
    // Private: the request carries the reader's token. A day, because the same
    // newsletter reopened should not fetch its pictures again.
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.end(found.buffer);
  }),
  downloadAttachment: asyncHandler(async (req, res) => {
    const att = req.mailAttachment;
    if (!att || !att.vault_id) throw new AppError("NOT_FOUND", "attachment not found", 404);
    const { buffer } = await req.identityDb((c) => documentVault.fetchBytes(c, att.vault_id));
    res.setHeader("Content-Type", att.content_type || "application/octet-stream");
    res.setHeader("Content-Disposition", contentDisposition(att.filename, { fallback: "attachment" }));
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
  }),
  mailFolders: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.folders(c, actor(req), req.query.connection_id)) })),
  mailUnread: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => threads.unread(c, actor(req))) })),

  // ── PR-0: mailbox administration ──
  // Every handler runs on req.identityDb for the same reason the engine does:
  // mail is LIVE-only, and a mailbox configured in TEST mode that the live app
  // cannot see is a footgun, not a sandbox.
  myMailboxes: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => mailbox.listForUser(c, actor(req).user_id)) })),
  /* The inventory is an administrator's. Anyone else with Mail gets only the
   * mailboxes they own or have been granted, which is what `/mailboxes/mine`
   * already tells them, so the list never discloses a company address they could
   * not otherwise see. */
  allMailboxes: asyncHandler(async (req, res) => {
    const administrator = await administers(req);
    return res.json({
      data: await req.identityDb((c) => mailbox.listAll(c, req.query, { administrator, userId: actor(req).user_id })),
    });
  }),
  catalogue: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => mailbox.listCatalogue(c, { includeDisabled: req.query.include_disabled === "true" })) })),
  addCatalogueEntry: asyncHandler(async (req, res) => res.status(201).json({ data: await req.identityDb((c) => mailbox.addCatalogueEntry(c, req.body || {}, actor(req))) })),
  toggleCatalogueEntry: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => mailbox.setCatalogueEnabled(c, req.params.key, req.body.is_enabled, actor(req))) })),
  createShared: asyncHandler(async (req, res) => res.status(201).json({ data: await req.identityDb((c) => service.connect(c, { ...req.body, kind: "SHARED", actor: actor(req) })) })),
  archiveMailbox: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb(async (c) => {
      // The route is gated on Approve, so the caller IS an administrator here.
      await access.assertCanOperate(c, req.params.id, actor(req), { administrator: true });
      return mailbox.archive(c, req.params.id, actor(req));
    }),
  })),
  handoverMailbox: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => mailbox.handover(c, req.params.id, { catalogueKey: req.body.catalogue_key || null, department: req.body.department || null, actor: actor(req) })) })),
  setMailboxLimits: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => mailbox.setLimits(c, req.params.id, req.body || {}, actor(req))) })),
  sendAllowance: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => mailbox.checkSendAllowance(c, req.params.id, Number(req.query.count) || 1)) })),
  cpanel: asyncHandler(async (req, res) => res.json({ data: cpanelPreset(req.query.email) })),
  // Is this address's mail on Zoho? Read off its MX, for any domain; the
  // connect forms switch to the short Zoho form when it is.
  zoho: asyncHandler(async (req, res) => res.json({ data: await zohoPreset(req.query.email) })),

  // ── PR-0: access grants ──
  members: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => access.listMembers(c, req.params.id, { includeRevoked: req.query.include_revoked === "true" })) })),
  grantMember: asyncHandler(async (req, res) => res.status(201).json({
    data: await req.identityDb(async (c) => {
      await access.assertCanManage(c, req.params.id, actor(req).user_id);
      return access.grant(c, { connectionId: req.params.id, userId: req.body.user_id, role: req.body.member_role, actor: actor(req) });
    }),
  })),
  revokeMember: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb(async (c) => {
      await access.assertCanManage(c, req.params.id, actor(req).user_id);
      return access.revoke(c, { connectionId: req.params.id, userId: req.params.userId, actor: actor(req) });
    }),
  })),
  accessAudit: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => access.listAudit(c, { connectionId: req.query.connection_id || null, limit: req.query.limit })) })),

  // ── The undo window: how long Send waits before it cannot be taken back ──
  undoWindow: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => outbox.getUndoWindow(c)),
  })),
  saveUndoWindow: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => outbox.setUndoWindow(c, req.body.seconds, actor(req))),
  })),

  // ── PR-0: send points ──
  sendPoints: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => sendPoints.listResolved(c, { entityId: req.query.entity_id || null })) })),
  bindSendPoint: asyncHandler(async (req, res) => res.json({
    data: await req.identityDb((c) => sendPoints.bind(c, {
      sendPointKey: req.params.key, entityId: req.body.entity_id || null,
      identityId: req.body.email_identity_id || null, connectionId: req.body.email_connection_id || null,
      actor: actor(req),
    })),
  })),
  unbindSendPoint: asyncHandler(async (req, res) => res.json({ data: await req.identityDb((c) => sendPoints.unbind(c, { sendPointKey: req.params.key, entityId: req.query.entity_id || null, actor: actor(req) })) })),

  // ── Microsoft 365 OAuth (start is authed; callback + webhook are pre-auth) ──
  msOAuthStart: asyncHandler(async (req, res) => {
    // Resolved BEFORE the db callback: msRedirect reads the platform vault, and
    // the callback it is passed to is not async.
    const redirectUri = await msRedirect(req);
    return res.json({
      data: await req.identityDb((c) => service.startMicrosoftOAuth(c, {
        slug: slugOf(req), redirectUri, display_name: req.query.display_name, actor: actor(req),
        make_default: req.query.make_default === "true",
      })),
    });
  }),
  /*
   * Standing up a TEAM address over OAuth.
   *
   * Its own handler behind its own route because it needs its own right: the
   * route above is gated on MOD-72 `edit` (connecting your own mailbox), while
   * minting an identity the whole company sends from is `create` — which is
   * exactly the distinction `POST /mail/mailboxes/shared` already draws. Sharing
   * one route and reading `kind` off the query would have let anybody who may
   * connect their own mailbox create a team address, so the two paths do not
   * share a gate.
   */
  msOAuthStartShared: asyncHandler(async (req, res) => {
    const redirectUri = await msRedirect(req);
    return res.json({
      data: await req.identityDb((c) => service.startMicrosoftOAuth(c, {
        slug: slugOf(req), redirectUri, actor: actor(req),
        kind: "SHARED",
        display_name: req.query.display_name,
        catalogue_key: req.query.catalogue_key,
        department: req.query.department,
      })),
    });
  }),
  msOAuthCallback: asyncHandler((req, res) => finishOAuth(req, res, "microsoft", (c) => {
    // Entra's error redirect — the user pressed Back, or their organisation
    // blocks user consent — arrives WITHOUT a code. Exchanging `undefined`
    // would die at the token endpoint as a generic failure; classify what
    // Entra actually said instead, so the setup page can answer it (a cancel
    // reads as a cancel, AADSTS65001/90094 as "ask your administrator").
    if (req.query.error) {
      throw msOAuth.classifyProviderError({
        error: req.query.error,
        description: req.query.error_description,
        subcode: req.query.error_subcode,
      });
    }
    return service.completeMicrosoftOAuth(c, { code: req.query.code, state: req.query.state, slug: slugOf(req), webhookUrl: msWebhook(req) });
  })),
  /* Mint the Entra admin-consent URL for the organisation's M365 administrator
   * to open (see `microsoftAdminConsent`). Gated on `edit` like the personal
   * connect it rescues: whoever was refused for lack of consent may fetch the
   * link to hand to their administrator. */
  msAdminConsentStart: asyncHandler(async (req, res) => {
    const redirectUri = await msAdminConsentRedirect(req);
    return res.json({
      data: await req.identityDb((c) => service.microsoftAdminConsent(c, {
        slug: slugOf(req), redirectUri, actor: actor(req),
      })),
    });
  }),
  /* Where the admin-consent flow returns: Entra records the consent when the
   * administrator presses Accept, and this redirect is only the notification —
   * `admin_consent=True&tenant=<their directory>` on success, `error=…` on
   * refusal. Pre-auth like the OAuth callback; the signed state is the auth. */
  msAdminConsentCallback: asyncHandler(async (req, res) => {
    let tab = "mine";
    try {
      tab = tabForKind(service.readOAuthStateKind(req.query.state));
    } catch { /* @silent:parse unreadable state keeps the default tab */ }
    if (req.query.error || req.query.admin_consent !== "True") {
      return res.redirect(302, mailPageUrl(req, {
        mail_adminconsent: "denied",
        mail_tab: tab,
      }));
    }
    return res.redirect(302, mailPageUrl(req, {
      mail_adminconsent: "granted",
      mail_tab: tab,
    }));
  }),
  msWebhook: asyncHandler(async (req, res) => {
    if (req.query && req.query.validationToken) return res.type("text/plain").status(200).send(req.query.validationToken);
    const data = await req.identityDb((c) => service.handleGraphNotification(c, req.body, { slug: slugOf(req), tenantMeta: req.tenant }));
    return res.status(202).json({ data });
  }),

  // ── Google Gmail OAuth (start authed; callback pre-auth) ──
  ggOAuthStart: asyncHandler(async (req, res) => {
    // Resolved BEFORE the db callback, as for Microsoft: ggRedirect reads the
    // platform vault, and the callback it is passed to is not async.
    const redirectUri = await ggRedirect(req);
    return res.json({
      data: await req.identityDb((c) => service.startGoogleOAuth(c, {
        slug: slugOf(req), redirectUri, display_name: req.query.display_name, actor: actor(req),
        make_default: req.query.make_default === "true",
      })),
    });
  }),
  /* A TEAM address over Google — the counterpart of msOAuthStartShared, on its
   * own route for the same reason: standing up `operations@` is MOD-72 `create`,
   * a different right from connecting your own mailbox (`edit`). */
  ggOAuthStartShared: asyncHandler(async (req, res) => {
    const redirectUri = await ggRedirect(req);
    return res.json({
      data: await req.identityDb((c) => service.startGoogleOAuth(c, {
        slug: slugOf(req), redirectUri, actor: actor(req),
        kind: "SHARED",
        display_name: req.query.display_name,
        catalogue_key: req.query.catalogue_key,
        department: req.query.department,
      })),
    });
  }),
  ggOAuthCallback: asyncHandler((req, res) => finishOAuth(req, res, "google", (c) => {
    // Google's error redirect — Cancel pressed, or consent refused — arrives
    // WITHOUT a code. Exchanging `undefined` would fail at the token endpoint
    // as a generic error; name what Google said instead, so the setup page can
    // tell a cancel from a misconfiguration.
    if (req.query.error) {
      throw googleOAuth.classifyProviderError({
        error: req.query.error,
        description: req.query.error_description,
      });
    }
    return service.completeGoogleOAuth(c, { code: req.query.code, state: req.query.state, slug: slugOf(req) });
  })),
  ggWebhook: asyncHandler(async (req, res) => {
    await req.identityDb((c) => service.handleGmailNotification(c, req.body, { slug: slugOf(req), tenantMeta: req.tenant }));
    return res.status(204).send(); // ack the Pub/Sub push
  }),
};
