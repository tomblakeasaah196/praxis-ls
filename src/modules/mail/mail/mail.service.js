/**
 * Mail service.
 *  - Read-only view over per-purpose senders + the outbound log (original).
 *  - Provider-agnostic engine (Phase 1: IMAP/SMTP): connect a mailbox, test it,
 *    sync inbound, send, and reply. Business code calls these — never a provider.
 *
 * Secrets (mailbox password / OAuth bundle) live in the integration_secret
 * setting section (AES-256-GCM), keyed `mail_conn:<connectionId>` — the same vault
 * as email_smtp_pass / whatsapp_token. Never stored on the connection row.
 */
"use strict";

const { atomically } = require("../../../shared/db/tx");
const viewers = require("../../../shared/db/viewer");
const repo = require("./mail.repo");
const events = require("./mail.events");
const settings = require("../../security/setting/setting.service");
const jwt = require("jsonwebtoken");
const { emitEvent } = require("../../../shared/events/emit");
const mailNotify = require("./mail-notify.service");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");
const { captureIfOurs } = require("../../../shared/observability/capture");
// Shared SMTP-error classifier — the connection-test path and the system-email
// paths (email.service, platform probes) share one map so the UI's fix guides
// key off the same codes everywhere. See smtp-error.map.js.
const { mapSmtpError, isSmtpError, describeImapFailure, withZohoAdvice, isSignInRefusal } = require("./smtp-error.map");
const { config } = require("../../../config/env");
const { ImapSmtpProvider } = require("./providers/imapSmtp.provider");
const { MicrosoftGraphProvider } = require("./providers/microsoftGraph.provider");
const { GmailProvider } = require("./providers/gmail.provider");
const msOAuth = require("./providers/microsoftOAuth");
const googleOAuth = require("./providers/googleOAuth");
const documentVault = require("../../vault/document_vault/document_vault.service");
const { publishMailEvent } = require("../../../realtime/mail-bus");
const { autodiscover, hostedProviderOf, zohoPreset, zohoSettings } = require("./autodiscover");
const routeCheck = require("../deliverability/route-check");
// PR-0 foundation. The engine now asks three questions before it sends: may this
// person send as this mailbox (access), is the mailbox within its host's rate
// limit (mailbox.checkSendAllowance), and what stamp goes on the wire (origin).
const access = require("./access");
const mailbox = require("./mailbox.service");
const origin = require("./origin");
const threading = require("./threading");
// For `holds` — the grant check the slash-command menu already uses. Same cache,
// same CEO rule and same columns as requirePermission; a second copy of a
// permission check is a second thing to forget to update.
const commands = require("./commands.service");
const folders = require("./folders");
const stream = require("./stream");
const threadRepo = require("./thread.repo");
const { UNKNOWN_SENDER } = require("./sender");
const { isUnsentDraft } = require("./unsent");
const serverDrafts = require("./server-draft.service");
const setAside = require("./set-aside.repo");
const secondCopy = require("./second-copy.service");
const tidy = require("./tidy.service");
const triageHooks = require("../triage/ingest-hooks");
const followupService = require("../triage/followup.service");
const intake = require("../binding/intake.service");
const binding = require("../binding/binding.service");
const senderParty = require("../binding/sender-party");
const decorativeRule = require("./decorative");
const complianceIntake = require("../../vault/compliance_flag/compliance_request.intake");
const semantic = require("../assist/semantic.service");
const ocrQueue = require("../assist/ocr.enqueue");

const ATTACH_MAX_BYTES = 25 * 1024 * 1024; // matches document_vault.createDocument
const OAUTH_STATE_TTL = "10m";

// The ingest sanitizer (stored-XSS guard, plan §7) and the version stamp that
// goes beside its output. It used to be sanitize-html's default allow-list and
// flattened every message; see body-html.js for what it keeps now and why.
const { cleanHtml, BODY_POLICY } = require("./body-html");

// ── Original read-only view ──
const listIdentities = (client) => repo.listIdentities(client);
const listSent = (client, q = {}) => repo.listSentLog(client, { limit: q.limit, offset: q.offset, identityId: q.identity_id });
// C-3: `userId` threads through to the repo, which scopes the list by it.
const listInbox = (client, q = {}) =>
  repo.listInbox(client, { limit: q.limit, offset: q.offset, identityId: q.identity_id, userId: q.userId || null });
const updateIdentity = (client, id, fields) => repo.updateIdentity(client, id, fields);
async function upsertIdentity(client, d) {
  const identity = await repo.upsertIdentity(client, d);
  // Sections bind the sender to ERP send points (WS-E3). `undefined` = leave
  // bindings untouched; an empty array clears them.
  if (d.sections !== undefined && identity && identity.email_identity_id) {
    await repo.setBindingsForIdentity(client, identity.email_identity_id, d.sections);
  }
  return identity;
}
const archiveIdentity = (client, id) => repo.archiveIdentity(client, id);

// ── Engine helpers ──
const secretKeyFor = (id) => `mail_conn:${id}`;

/**
 * The SENDING leg's own secret, when it has one.
 *
 * A SECOND vault entry beside `mail_conn:<id>`, not a second field inside it.
 * The existing entry is read by three code paths and holds an OAuth token
 * bundle for two of the three providers; widening its value shape would make
 * every one of those readers care about a key that means nothing to them. A
 * separate key means the absent case needs no migration and no parsing — the
 * row is simply not there, which is exactly the question the mode asks.
 */
const smtpSecretKeyFor = (id) => `mail_conn_smtp:${id}`;

const fmtFrom = (conn) => (conn.display_name ? `"${conn.display_name}" <${conn.email_address}>` : conn.email_address);

/** Build the right provider adapter for a connection, with its decrypted secret. */
async function resolveAdapter(client, conn) {
  if (conn.provider === "imap_smtp") {
    const password = conn.secret_key ? await settings.readSecret(client, conn.secret_key) : null;
    // Absent for every mailbox that shares one credential, which is every
    // mailbox connected before 13777. `readSecret` answers null for a key with
    // no row, so this needs no guard and no column to tell it whether to look.
    const smtpPassword = await settings.readSecret(client, smtpSecretKeyFor(conn.email_connection_id));
    return new ImapSmtpProvider({
      email_address: conn.email_address,
      from: fmtFrom(conn),
      imap_host: conn.imap_host, imap_port: conn.imap_port, imap_secure: conn.imap_secure,
      smtp_host: conn.smtp_host, smtp_port: conn.smtp_port, smtp_secure: conn.smtp_secure,
      auth_user: conn.auth_user, password,
      smtp_user: conn.smtp_user, smtp_password: smtpPassword,
    });
  }
  if (conn.provider === "microsoft_graph") {
    return new MicrosoftGraphProvider({ getAccessToken: () => oauthAccessToken(client, conn, msOAuth) });
  }
  if (conn.provider === "google_gmail") {
    return new GmailProvider({ emailAddress: conn.email_address, getAccessToken: () => oauthAccessToken(client, conn, googleOAuth) });
  }
  throw new AppError("PROVIDER_UNSUPPORTED", `Provider '${conn.provider}' not available yet`, 400);
}

/** An access token with more than a minute left is used as it is. */
const FRESH_MS = 60000;

/** Refreshes running in THIS process, by connection, so concurrent callers share one. */
const refreshing = new Map();

async function readTokenBundle(client, conn) {
  const raw = conn.secret_key ? await settings.readSecret(client, conn.secret_key) : null;
  if (!raw) throw new AppError("NOT_CONNECTED", "no OAuth token bundle for this mailbox", 409);
  try { return JSON.parse(raw); } catch { throw new AppError("BAD_TOKEN", "corrupt token bundle", 500); }
}

const isFresh = (bundle) => Boolean(bundle.expires_at && bundle.expires_at - Date.now() > FRESH_MS);

/**
 * A currently valid access token for an OAuth mailbox, refreshed when it is
 * within a minute of expiry. `idp` is the provider's OAuth helper
 * (microsoftOAuth | googleOAuth); both expose refresh({refreshToken}).
 *
 * ── ONE REFRESH AT A TIME ───────────────────────────────────────────────────
 *
 * The sync worker, repair on open, a send and a webhook can all reach this in
 * the same second, and each used to refresh on its own and write the bundle it
 * got back. Whichever write landed last won, and a provider that rotates refresh
 * tokens can by then have retired the one it holds. So a refresh happens once:
 * callers in this process share the one in flight, and across processes the
 * refresh runs under an advisory lock and re-reads the bundle once it holds it,
 * because the process that held the lock first has usually refreshed already.
 */
async function oauthAccessToken(client, conn, idp) {
  const bundle = await readTokenBundle(client, conn);
  if (isFresh(bundle)) return bundle.access_token;

  const key = conn.email_connection_id;
  if (refreshing.has(key)) return refreshing.get(key);
  const pending = refreshUnderLock(client, conn, idp).finally(() => refreshing.delete(key));
  refreshing.set(key, pending);
  return pending;
}

function refreshUnderLock(client, conn, idp) {
  return atomically(client, async () => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`mail_oauth:${conn.email_connection_id}`]);
    const bundle = await readTokenBundle(client, conn);
    if (isFresh(bundle)) return bundle.access_token;

    const refreshed = await idp.refresh({ refreshToken: bundle.refresh_token });
    const next = {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || bundle.refresh_token, // MS/Google may omit on refresh
      expires_at: Date.now() + (Number(refreshed.expires_in) || 3600) * 1000,
    };
    await settings.put(client, {
      section: settings.SECRET_SECTION, key: conn.secret_key,
      value: { provider: conn.provider, key_name: "MAIL_CONN", secret: JSON.stringify(next) },
      actor: { user_id: null },
    });
    await repo.updateConnection(client, conn.email_connection_id, { token_expires_at: new Date(next.expires_at) });
    return next.access_token;
  });
}

const listConnections = (client, q = {}) => repo.listConnections(client, q);
const setDefaultMailbox = (client, id, ownerUserId) => repo.setDefaultConnection(client, id, ownerUserId);
/**
 * Which address books this caller may read, by grant.
 *
 * `commands.service.holds` rather than a third implementation: it is the same
 * cache, the same CEO rule and the same columns as `requirePermission`, and a
 * second copy of a permission check is a second thing to forget to update.
 *
 * Resolved in parallel — four cached lookups on a keystroke-driven endpoint.
 */
async function allowedRecipientSources(client, user) {
  const checks = await Promise.all(
    repo.RECIPIENT_SOURCES.map(async (src) => (
      (await commands.holds(client, user, src.module, "view")) ? src.type : null
    )),
  );
  return checks.filter(Boolean);
}

/**
 * Search the recipient picker's address books.
 *
 * ⚠ `user` is REQUIRED for this to return anything. It used to take only the
 * term, and the route's MOD-72 grant — "you may use mail" — was the only thing
 * between a signed-in user and every address in the tenant, staff included.
 * A caller that passes no user now gets an empty list rather than everything,
 * which is the safe direction for a signature this shape to fail in.
 */
async function searchRecipients(client, q, { user = null } = {}) {
  if (!user) return [];
  return repo.searchRecipients(client, q, { sources: await allowedRecipientSources(client, user) });
}

/** Connect a mailbox: persist the connection + secret, then live-test it. */
/**
 * Which providers a tenant may actually connect right now.
 *
 * The Microsoft Graph and Gmail adapters are built, tested and working, and their
 * tests keep running in CI so they do not rot. They are simply not part of this
 * programme: the decision was to do ONE provider properly first, and the one the
 * first tenant runs is cPanel IMAP/SMTP. Gating here rather than deleting the
 * adapters means re-enabling them is a feature flag, not a rewrite — and it means
 * hiding the buttons in the UI is not the only thing standing between a curious
 * caller and a half-supported provider.
 */
const OAUTH_PROVIDERS = new Set(["microsoft_graph", "google_gmail"]);

/**
 * Per-provider flags, added in 12775 alongside the original umbrella key.
 *
 * The two providers stopped being ready at the same time. Microsoft is now the
 * ONLY way a Microsoft 365 tenant can connect a mailbox — Exchange Online
 * removed Basic auth for IMAP/POP in 2022 and retired it for SMTP AUTH in April
 * 2026 — while Google's restricted mail scopes still need a security assessment
 * that runs for weeks. One switch for both would hold Microsoft behind Google
 * for no reason.
 *
 * EITHER key answers: a provider is on when its own flag is on, OR when the
 * umbrella `mail.provider.oauth` is. So a tenant that already has the umbrella
 * switched on is unaffected, and the console can now enable Microsoft alone.
 */
const PROVIDER_FLAGS = {
  microsoft_graph: "mail.provider.microsoft",
  google_gmail: "mail.provider.google",
};

/**
 * Is this provider switched on for the tenant? The QUESTION behind
 * `assertProviderEnabled`, split out so a screen can ASK it instead of finding
 * out by being refused.
 *
 * The chooser modal ("how is this mailbox hosted?") has to render the Microsoft
 * option before anybody clicks anything, and the only honest way to draw it is
 * to know whether it would work. Offering a live button that answers 403, or
 * hiding the option so a Microsoft 365 tenant sees only the password form that
 * cannot ever work for them, are both worse than saying which switch is off.
 */
async function providerEnabled(client, provider) {
  if (!OAUTH_PROVIDERS.has(provider)) return true;
  const keys = [PROVIDER_FLAGS[provider], "mail.provider.oauth"].filter(Boolean);
  const { rows } = await client.query(
    "SELECT state FROM feature_state WHERE feature_key = ANY($1)",
    [keys],
  );
  return rows.some((r) => r && r.state === "on");
}

/**
 * What the connect chooser may offer, and — when it may not — WHICH of the two
 * independent things is missing.
 *
 * They fail for different people. "Not switched on for this tenant" is a
 * feature flag an administrator flips in the Platform Console; "not configured
 * on this deployment" is an Entra app registration whoever runs the server has
 * to create, and an Entra client SECRET EXPIRES, so a deployment that worked
 * last quarter can be in the second state with nobody having changed anything.
 * A single "unavailable" would send an administrator hunting for a switch that
 * is already on.
 *
 * IMAP/SMTP is always offered: it is the path that needs no deploy-wide
 * credential at all. Whether the ADDRESS can use it is a different question,
 * answered per address by `assertPasswordAuthPossible` — a Microsoft-hosted
 * domain is refused there, by name, rather than being hidden here.
 */
/**
 * `idp.isConfigured()`, for an `idp` that may answer either way.
 *
 * ── THE CRASH THIS FIXES ────────────────────────────────────────────────────
 *
 * This was `idp.isConfigured().catch(() => false)`, and it took the whole
 * endpoint down with `TypeError: idp.isConfigured(...).catch is not a
 * function` — so the chooser could not be drawn at all, on every surface, for
 * every tenant.
 *
 * The two adapters did not agree on the shape. Microsoft's was `async`
 * because it resolves its credentials from the platform vault (a DB read);
 * Google's was then a synchronous `Boolean(config.GOOGLE_CLIENT_ID && …)` off
 * `.env`, and a boolean has no `.catch`. Both read the vault now, but the
 * lesson stands for any adapter added later: `await` is the operator that does
 * not care which shape comes back. `.catch()` is not: it is a Promise method,
 * reached before any await.
 *
 * So: `await` inside `try`, which normalises both return shapes AND both
 * failure shapes — a rejected promise from the vault read, and a synchronous
 * throw, which `.catch()` could never have caught either. Failing to `false`
 * is the honest answer: a provider whose configuration cannot be read is one
 * this tenant cannot connect through, and the chooser says so and still offers
 * the IMAP/SMTP route, rather than 500-ing the page that was supposed to
 * explain the problem.
 */
async function isConfiguredSafely(idp) {
  try {
    return Boolean(await idp.isConfigured());
  } catch {
    /* @silent:storage the platform vault being unreachable makes the provider
       unavailable, which is a state this endpoint reports rather than throws */
    return false;
  }
}

async function listConnectMethods(client) {
  const oauth = async (provider, idp) => {
    const [enabled, configured] = await Promise.all([
      providerEnabled(client, provider),
      isConfiguredSafely(idp),
    ]);
    return {
      available: enabled && configured,
      enabled,
      configured,
      reason: enabled && configured
        ? null
        : !enabled
          ? "NOT_ENABLED"
          : "NOT_CONFIGURED",
    };
  };
  const [microsoft_graph, google_gmail] = await Promise.all([
    oauth("microsoft_graph", msOAuth),
    oauth("google_gmail", googleOAuth),
  ]);
  return {
    imap_smtp: { available: true, enabled: true, configured: true, reason: null },
    microsoft_graph,
    google_gmail,
  };
}

async function assertProviderEnabled(client, provider) {
  if (!OAUTH_PROVIDERS.has(provider)) return;
  if (!(await providerEnabled(client, provider))) {
    throw new AppError(
      "PROVIDER_NOT_ENABLED",
      "Microsoft 365 and Google mailboxes are not switched on for this tenant yet. They connect over "
        + "OAuth, which an administrator enables. Microsoft and Google no longer accept a password on "
        + "IMAP or SMTP, so there is no interim setting that would work for one of those mailboxes. A "
        + "mailbox on your company's own mail server can still be connected with its IMAP/SMTP settings "
        + "(if that server runs cPanel, the setup wizard fills them in for you).",
      403,
    );
  }
}

/**
 * Refuse a PASSWORD for a mailbox whose provider no longer accepts one.
 *
 * Microsoft and Google both finished removing Basic authentication from the
 * legacy mail protocols:
 *
 *   • Exchange Online disabled Basic auth for POP and IMAP in 2022, and retired
 *     it for Client Submission (SMTP AUTH) on 30 April 2026. App Passwords were
 *     built on Basic auth and went with it.
 *   • Google removed "less secure app" password sign-in for Gmail and Workspace.
 *
 * So for a domain whose MX points at either of them, `imap_smtp` + a password
 * cannot ever succeed — not with the mailbox password, not with an app password.
 * Without this guard the attempt is still made, and what comes back is a bare
 * AUTHENTICATIONFAILED from the provider. That reads as "you typed your password
 * wrong", so the person retypes it, tries an app password, and eventually asks
 * their IT team to check the account — none of which can help, because the
 * protocol itself is closed. Worse, the host they are most likely to enter is
 * `mail.<their-domain>`, which for a domain whose website we host resolves to
 * OUR server: they then authenticate against a local mailbox that is not theirs
 * and see an empty inbox that looks like a working connection.
 *
 * Detection is by MX (`hostedProviderOf`), so it covers a custom domain — the
 * case that matters, since nobody is confused about @outlook.com. It fails OPEN:
 * a resolver failure returns null and the connection proceeds exactly as before,
 * because a DNS hiccup must never block a mailbox that would have worked.
 */
const OAUTH_ONLY = {
  microsoft: {
    label: "Microsoft 365",
    detail: "Microsoft disabled password sign-in for IMAP and POP in 2022 and for SMTP in April 2026.",
  },
  google: {
    label: "Google Workspace / Gmail",
    detail: "Google removed password sign-in for external mail apps.",
  },
};

async function assertPasswordAuthPossible({ email_address, provider }) {
  if (provider !== "imap_smtp") return;
  const hosted = await hostedProviderOf(email_address);
  const oauthOnly = hosted && OAUTH_ONLY[hosted.key];
  if (!oauthOnly) return;
  throw new AppError(
    "MAILBOX_OAUTH_REQUIRED",
    `This address is hosted on ${oauthOnly.label}, which cannot be connected with a password. `
      + `${oauthOnly.detail} It has to be connected by signing in to ${oauthOnly.label} instead: ask an `
      + "administrator to switch on Microsoft 365 and Google mailboxes for this tenant.",
    422,
    { hosted_provider: hosted.key, detected_from: hosted.source },
  );
}

/**
 * Put a connection into "same as IMAP" or "different credentials" mode.
 *
 * ── WHY ONE FUNCTION FOR BOTH CREATE AND EDIT ───────────────────────────────
 *
 * The rules are identical on both paths and every one of them is a rule about
 * pairs: a stored SMTP password with no username, or a username left behind on a
 * row whose password has been cleared, are both configurations nobody chose and
 * both send one leg's user with the other leg's secret. Written twice they would
 * drift on the first change to either.
 *
 * ── THE THREE INPUTS, AND WHY `undefined` IS NOT `"same"` ───────────────────
 *
 *   smtp_auth "separate" — store the password when one was typed; write the
 *                          username. A BLANK password keeps the stored one, the
 *                          same convention `password` has always had, so an edit
 *                          that only moves the SMTP host does not demand a
 *                          credential the operator cannot re-read.
 *   smtp_auth "same"     — DELETE the vault entry and null `smtp_user`. Leaving
 *                          the secret would orphan it: unreachable through the
 *                          UI, still decryptable on disk, and read again the
 *                          moment somebody switched back.
 *   smtp_auth absent     — TOUCH NOTHING. A PATCH that carries only
 *                          `display_name` must not silently destroy a working
 *                          relay credential, and every client that predates this
 *                          field sends exactly that.
 */
async function applySmtpCredentialMode(client, connectionId, input = {}, actor = {}) {
  const mode = input.smtp_auth;
  if (mode === undefined) return;
  const key = smtpSecretKeyFor(connectionId);

  if (mode === "same") {
    try {
      await settings.remove(client, { section: settings.SECRET_SECTION, key, actor });
    } catch (err) {
      // A secret that is already absent IS the state being asked for. Anything
      // else is a real storage failure and must not be swallowed.
      if (err && err.code !== "NOT_FOUND") throw err;
    }
    await repo.updateConnection(client, connectionId, { smtp_user: null });
    return;
  }

  if (input.smtp_password) {
    await settings.put(client, {
      section: settings.SECRET_SECTION,
      key,
      value: { provider: "imap_smtp", key_name: "MAIL_CONN_SMTP", secret: input.smtp_password },
      actor,
    });
  }
  if (input.smtp_user !== undefined) {
    await repo.updateConnection(client, connectionId, { smtp_user: input.smtp_user || null });
  }
}

/**
 * A separate sending credential needs BOTH halves before it can be stored.
 *
 * Checked here rather than only in the validator because the validator cannot
 * see the vault: on an edit a blank password is legitimate when one is already
 * stored and a refusal when none is, and only the server knows which. The
 * message names the field, since "Invalid body" on a form with two new inputs
 * is a guess.
 */
async function assertSmtpCredentialsComplete(client, connectionId, input = {}) {
  if (input.smtp_auth !== "separate") return;
  if (!input.smtp_user) {
    throw new AppError("VALIDATION_ERROR", "smtp_user: a separate sending sign-in needs its username", 422, {
      smtp_user: ["Required when sending uses different credentials"],
    });
  }
  if (input.smtp_password) return;
  const stored = connectionId ? await repo.hasSmtpCredentials(client, connectionId) : false;
  if (!stored) {
    throw new AppError("VALIDATION_ERROR", "smtp_password: a separate sending sign-in needs its password", 422, {
      smtp_password: ["Required when sending uses different credentials"],
    });
  }
}

/**
 * The server settings for "Sign in with Zoho", worked out here and never taken
 * from the browser.
 *
 * The short form sends a display name, an address and a password, nothing
 * else. Where the mail lives is read off the domain's MX (`zohoPreset`), which
 * names the data centre; when DNS cannot say, the person still told us it is
 * Zoho, so the US organisation hosts are used with the plain ones as the
 * fallback, the same pair a detected domain gets. Any host, port or username
 * that did arrive with the request is overwritten, because this route promises
 * the person they do not have to know them.
 */
async function zohoTransport(email) {
  const z = await zohoPreset(email);
  const s = z.zoho ? z : zohoSettings(email);
  return {
    transport: {
      imap_host: s.imap_host, imap_port: s.imap_port, imap_secure: s.imap_secure,
      smtp_host: s.smtp_host, smtp_port: s.smtp_port, smtp_secure: s.smtp_secure,
      auth_user: email,
    },
    fallback: s.fallback || null,
  };
}

/** A refused sign-in, as opposed to a server that could not be reached. */
const isRefusedSignIn = (test) => Boolean(test && !test.ok
  && (test.code === "IMAP_AUTH_FAILED" || test.code === "SMTP_AUTH_FAILED"));

/**
 * Zoho runs one pair of hosts for paid organisations and another for free ones
 * and personal accounts, and nothing public says which a domain is on (see
 * `zohoSettings`). The paid pair goes first; if Zoho refuses the sign-in there,
 * the other pair is tried once before the person is told anything. When both
 * refuse, the first pair is put back, because a paid plan is by far the
 * likelier, and the person sees the first refusal with Zoho's advice.
 *
 * Used by create AND by the "try another password" edit, because the second is
 * where somebody lands after switching IMAP access on in Zoho, and on a free
 * plan only the plain hosts will ever let them in.
 */
async function retryOnZohoFallback(client, id, test, primary, fallback) {
  if (!fallback || !isRefusedSignIn(test)) return test;
  await repo.updateConnection(client, id, fallback);
  const retry = await testConnection(client, id);
  if (retry.ok) return retry;
  await repo.updateConnection(client, id, { imap_host: primary.imap_host, smtp_host: primary.smtp_host });
  await repo.setError(client, id, test.detail || test.error || "verify failed");
  return test;
}

async function connect(client, rawInput = {}) {
  let input = rawInput;
  // "Sign in with Zoho": fill the transport in before anything reads it, and
  // drop any separate sending sign-in (Zoho signs in to both legs with the
  // same address and password).
  let zohoFallback = null;
  let zohoPrimary = null;
  if (input.preset === "zoho" && (input.provider || "imap_smtp") === "imap_smtp" && input.email_address) {
    const z = await zohoTransport(input.email_address);
    zohoPrimary = z.transport;
    zohoFallback = z.fallback;
    const rest = { ...input };
    delete rest.smtp_auth;
    delete rest.smtp_user;
    delete rest.smtp_password;
    input = { ...rest, provider: "imap_smtp", ...z.transport };
  }
  const { email_address, provider = "imap_smtp", display_name, password, actor = {} } = input;
  if (!email_address) throw new AppError("VALIDATION_ERROR", "email_address is required", 422);
  await assertProviderEnabled(client, provider);
  // Before any row is written or any secret is vaulted: a Microsoft/Google
  // mailbox cannot be reached with a password, whatever was typed into the form.
  await assertPasswordAuthPossible({ email_address, provider });
  // A person may connect several of their own mailboxes (14780, owner's
  // decision of 2 Dec 2026), so there is no "you already have one" refusal
  // here any more. The live-address check below still stops the same address
  // being connected twice.
  const kind = input.kind === "SHARED" ? "SHARED" : "PERSONAL";
  // Before the row exists: on CREATE there is no stored secret to fall back on,
  // so an incomplete separate sign-in is refused here rather than producing a
  // mailbox that is in "different credentials" mode with no credential. First
  // because it is the only one of the two that needs no query.
  await assertSmtpCredentialsComplete(client, null, input);
  // The other way this INSERT can hit a unique index, turned into a sentence for
  // the same reason every refusal here is a sentence: 23505 reaches the user as
  // "A record with these values already exists", which names neither the address
  // nor what to do. `ux_email_connection_address_live` (13776) is the authority;
  // this only says out loud what it is about to refuse. An ARCHIVED row does not
  // count — retiring a mailbox releases its address, which is the whole point of
  // that migration.
  const addressInUse = (taken) => new AppError(
    "MAILBOX_ADDRESS_IN_USE",
    `${email_address} is already connected to this company. Open it from Comms → Setup to edit or disconnect it, or retire it first if you want to connect it afresh.`,
    409,
    { email_address, email_connection_id: taken ? taken.email_connection_id : null },
  );
  const taken = await repo.findByAddress(client, email_address, provider);
  if (taken && taken.status !== "ARCHIVED") throw addressInUse(taken);
  // The same address sent twice at once (a double click) passes the check above
  // twice, and the index refuses the second INSERT: said the same way.
  const conn = await repo.insertConnection(client, {
    email_address, provider, display_name: display_name || null,
    imap_host: input.imap_host || null, imap_port: input.imap_port || null,
    imap_secure: input.imap_secure !== false,
    smtp_host: input.smtp_host || null, smtp_port: input.smtp_port || null,
    smtp_secure: input.smtp_secure === true,
    auth_user: input.auth_user || null,
    // NULL unless the sending leg signs in separately — applySmtpCredentialMode
    // below writes it, and only in "separate" mode, so a username can never be
    // stored without the password that makes it mean something.
    smtp_user: null,
    owner_user_id: actor.user_id || null,
    // The row must be BORN with its kind. `classify` below stamps the rest of the
    // classification (catalogue slot, entity, department, visibility) and can do
    // that a statement later, but `kind` must not wait: `email_connection.kind`
    // DEFAULTS to 'PERSONAL' (10723), so a team address inserted without it is
    // for a moment one person's private mailbox. While 10723's one-personal
    // index stood (dropped by 14780) that moment raised 23505 for anybody who
    // already had a personal mailbox; it is still the wrong thing for a row to
    // be, even briefly.
    kind,
    status: "PENDING",
  }).catch((err) => {
    // No second read here: if a caller wrapped this in a transaction, the
    // failed INSERT has aborted it, and the sentence needs only the address.
    if (err && err.code === "23505" && err.constraint === "ux_email_connection_address_live") throw addressInUse(null);
    throw err;
  });
  const secret_key = secretKeyFor(conn.email_connection_id);
  if (password) {
    await settings.put(client, {
      section: settings.SECRET_SECTION,
      key: secret_key,
      value: { provider, key_name: "MAIL_CONN", secret: password },
      actor,
    });
  }
  await repo.updateConnection(client, conn.email_connection_id, { secret_key });
  // BEFORE the test: the test is what tells the operator whether the credentials
  // work, so it has to run against the ones they just typed.
  await applySmtpCredentialMode(client, conn.email_connection_id, input, actor);
  let test = await testConnection(client, conn.email_connection_id);
  test = await retryOnZohoFallback(client, conn.email_connection_id, test, zohoPrimary, zohoFallback);
  // Stamp WHAT this mailbox is (personal vs a team address, which entity it
  // belongs to, who may work it). The transport row above knows how to reach the
  // server; this is the part administration cares about.
  await mailbox.classify(client, conn.email_connection_id, {
    kind,
    catalogueKey: kind === "SHARED" ? input.catalogue_key || null : null,
    entityId: input.entity_id || null,
    department: input.department || null,
    actor,
  });
  if (kind === "PERSONAL") {
    // A person's first mailbox becomes their default by itself. A second or
    // third one does only when they ticked "Make this my default"; unticked,
    // the default they already have stays where it is.
    await repo.ensureDefaultConnection(client, actor.user_id);
    if (input.make_default === true && actor.user_id) {
      await repo.setDefaultConnection(client, conn.email_connection_id, actor.user_id);
    }
  }
  const created = await repo.getConnection(client, conn.email_connection_id);
  return {
    ...created,
    ...(await smtpAuthShape(client, conn.email_connection_id)),
    secret_key,
    status: test.ok ? "CONNECTED" : "ERROR",
    test,
  };
}

/** Edit an IMAP/SMTP connection's transport/credentials, then re-test. OAuth
 *  mailboxes are provider-managed and not editable here. Owner-scoped. */
async function updateImapConnection(client, id, rawInput = {}) {
  let input = rawInput;
  const conn = await repo.getConnection(client, id);
  if (!conn) throw new AppError("NOT_FOUND", "connection not found", 404);
  if (conn.provider !== "imap_smtp") throw new AppError("NOT_EDITABLE", "Only IMAP/SMTP mailboxes can be edited; Microsoft/Google mailboxes are managed by the provider.", 400);
  if (input.ownerUserId && conn.owner_user_id && conn.owner_user_id !== input.ownerUserId) {
    throw new AppError("FORBIDDEN", "You can only edit your own mailboxes", 403);
  }
  // "Try another password" on the Zoho form: the hosts are worked out again
  // from the address, starting from the paid pair, exactly as on create.
  let zohoPrimary = null;
  let zohoFallback = null;
  if (input.preset === "zoho") {
    const z = await zohoTransport(input.email_address || conn.email_address);
    zohoPrimary = z.transport;
    zohoFallback = z.fallback;
    const rest = { ...input };
    delete rest.smtp_auth;
    delete rest.smtp_user;
    delete rest.smtp_password;
    input = { ...rest, ...z.transport };
  }
  // Refused BEFORE anything is written, so a half-typed separate sign-in cannot
  // leave the mailbox with a host change applied and a credential missing.
  await assertSmtpCredentialsComplete(client, id, input);
  const patch = {};
  // `smtp_user` is deliberately NOT in this list. It is written only by
  // applySmtpCredentialMode, which is the one place that knows whether the row
  // is supposed to have one at all — copying it here would let a username be
  // saved onto a mailbox in "same as IMAP" mode.
  for (const k of ["email_address", "display_name", "imap_host", "imap_port", "imap_secure", "smtp_host", "smtp_port", "smtp_secure", "auth_user"]) {
    if (input[k] !== undefined) patch[k] = input[k];
  }
  if (Object.keys(patch).length) await repo.updateConnection(client, id, patch);
  if (input.password) {
    const secret_key = conn.secret_key || secretKeyFor(id);
    await settings.put(client, {
      section: settings.SECRET_SECTION, key: secret_key,
      value: { provider: "imap_smtp", key_name: "MAIL_CONN", secret: input.password },
      actor: input.actor || {},
    });
    if (!conn.secret_key) await repo.updateConnection(client, id, { secret_key });
  }
  await applySmtpCredentialMode(client, id, input, input.actor || {});
  let test = await testConnection(client, id);
  test = await retryOnZohoFallback(client, id, test, zohoPrimary, zohoFallback);
  const updated = await repo.getConnection(client, id);
  return { ...updated, ...(await smtpAuthShape(client, id)), status: test.ok ? "CONNECTED" : "ERROR", test };
}

/**
 * The two derived fields the form reopens on, and the secret is not one of them.
 *
 * A GET must be able to say "this mailbox sends with its own sign-in" without
 * ever handing back what that sign-in is — the same rule the mailbox password
 * has always followed. `smtp_user` is on the row and rides along with it; the
 * password only ever appears as a boolean.
 */
async function smtpAuthShape(client, id) {
  const present = await repo.hasSmtpCredentials(client, id);
  return { has_smtp_credentials: present, smtp_auth: present ? "separate" : "same" };
}

/**
 * Live connectivity/auth check; updates status. Never throws.
 *
 * The result carries `stage` ("imap" | "smtp") and, when the mailbox has one, the
 * fact that the sending leg signs in separately — because the question the
 * operator is actually asking is "which password is wrong", and a verdict that
 * cannot answer it is the ambiguity that made the original failure unreadable.
 * The adapter's own messages name the leg; `smtp_auth` here lets a client mark
 * the right field without parsing prose.
 */
async function testConnection(client, id) {
  const conn = await repo.getConnection(client, id);
  if (!conn) throw new AppError("NOT_FOUND", "connection not found", 404);
  if (conn.status === "ARCHIVED") throw new AppError("NOT_CONNECTED", "Reconnect this mailbox before testing it", 409);
  const separateSmtpCredentials = conn.provider === "imap_smtp"
    ? await repo.hasSmtpCredentials(client, id)
    : false;
  let result;
  try {
    const adapter = await resolveAdapter(client, conn);
    result = await adapter.verify();
  } catch (err) {
    // Classify SMTP verdicts so the UI can render the matching fix guide.
    const mapped = isSmtpError(err) ? mapSmtpError(err, { separateSmtpCredentials }) : null;
    result = { ok: false, error: mapped ? mapped.message : err.message };
    if (mapped) result.code = mapped.code;
  }
  if (!result.ok) result.smtp_auth = separateSmtpCredentials ? "separate" : "same";
  // A refused Zoho sign-in is said in Zoho's terms (smtp-error.map withZohoAdvice).
  result = withZohoAdvice(result, conn);
  if (result.ok) {
    // A test that passes is a success like any other: the failure count goes
    // back to zero, which is what releases the sync brake (sync-brake.js). It
    // used to clear only the status, so a mailbox paused for a refused
    // password would have stayed paused after the password was put right.
    await repo.updateConnection(client, id, { status: "CONNECTED", last_error: null, consecutive_failures: 0 });
  } else {
    // What is STORED is the full sentence built from the server's own reply
    // (`detail`), not the shorter one the window shows: it carries
    // SIGN_IN_REFUSED_MARK for the sync brake and the raw words for whoever
    // investigates.
    const stored = result.detail || result.error;
    await repo.setError(client, id, stored || result.stage || "verify failed");
    // A refused sign-in is counted here too, so the schedule's own tries after
    // a wrong password start from one and not from zero: each one is a refused
    // sign-in at the mail host, and the host is counting.
    if (result.code === "IMAP_AUTH_FAILED") await mailbox.markSyncFailure(client, id, stored);
  }
  return result;
}

/** Pull new inbound for one connection: fetch → dedup-insert → attachments → emit
 *  → advance cursor. `ctx.slug` namespaces vault storage keys (tenant slug). */
/**
 * Discover the folders a mailbox has, and record which ones we will sync.
 *
 * Runs on every sync rather than only on connect, because a folder can be
 * created at any time and a Sent folder that appears next month should start
 * syncing without anyone reconnecting the mailbox.
 */
async function discoverFolders(client, conn, adapter, ctx = {}) {
  if (!adapter.listFolders) {
    // An adapter with no folder support still has an inbox. Guarantee the row so
    // the rest of the loop has something to iterate.
    return [await threadRepo.upsertFolder(client, conn.email_connection_id, {
      canonical: "INBOX", provider_path: "INBOX", display_name: "Inbox", is_syncable: true,
    })];
  }
  const limit = Number((await mailbox.tenantLimits(client)).folder_sync_limit) || 25;
  const listed = await adapter.listFolders();
  const mapped = folders.mapFolders(listed, { limit });
  const rows = [];
  for (const f of mapped) {
    const before = await threadRepo.upsertFolder(client, conn.email_connection_id, f);
    rows.push(before);
    if (f.is_syncable && !before.last_sync_at) {
      await emitEvent(client, {
        eventTypeKey: "email.folder.discovered", moduleKey: events.MODULE,
        entityRef: events.ref(conn.email_connection_id), actorUserId: null,
        payload: { folder: f.canonical || f.provider_path, mailbox: conn.email_address },
      }).catch(() => { /* @silent:storage the folder row is the outcome */ });
    }
  }
  return threadRepo.syncableFolders(client, conn.email_connection_id);
}

/**
 * Ingest one normalized message into the thread model.
 *
 * Returns the inserted message row, or null when it was already stored — the
 * dedup index is what makes a re-scan after a UIDVALIDITY change cheap instead of
 * duplicating a mailbox.
 */
async function ingestMessage(client, conn, m, {
  folder = "INBOX", providerPath = null, rules = [], ctx = {}, movesFollow = false, legacyIds = false,
  capabilities = {}, draftsListed = false,
}) {
  // Sent and Drafts are ours whatever the adapter guessed: the IMAP adapter
  // guessed from the folder's NAME, so "Éléments envoyés" came in as received
  // mail, and the Microsoft and Google adapters cannot know at all.
  const direction = m.direction === "OUT" || OUR_FOLDERS.has(folder) ? "OUT" : "IN";

  // Something somebody is still writing, or threw away, is not an email: it
  // joins no conversation, count or clock (MAI-33, unsent.js).
  const unsent = isUnsentDraft(m, folder);

  // Already stored. The dedup index would refuse it anyway, but only after a
  // thread had been upserted for it, and a message whose thread key changed
  // (a Microsoft message stored before 14420 was keyed on its old id) left an
  // empty conversation behind each time.
  if (m.externalMessageId) {
    const stored = await threadRepo.findMessageByExternal(client, conn.email_connection_id, m.externalMessageId);
    if (stored && stored.set_aside_reason === "DUPLICATE") {
      // The second copy of an email stored already: only where it is matters.
      if (movesFollow && (stored.folder !== folder || stored.provider_folder !== providerPath)) {
        await threadRepo.relocateMessage(client, stored.email_message_id, { folder, providerPath });
      }
      return null;
    }
    if (stored && !unsent && stored.set_aside_reason === "DRAFT") {
      // The draft was sent, and the server kept its id for the email. The email
      // is new; the old draft row lets go of the id.
      await setAside.releaseId(client, stored.email_message_id);
    } else if (stored && unsent) {
      return unsentAgain(client, conn, stored, m, { folder, providerPath, capabilities, draftsListed });
    } else if (stored) {
      if (movesFollow) await followServer(client, conn, stored, m, { folder, providerPath });
      // The server's copy of something Praxis sent names the Message-ID it
      // really went under. Gmail replaces ours, and a reply to it names
      // Gmail's: recorded wrong, the reply opened a new conversation (MBX-05).
      if (stored.direction === "OUT" && m.messageIdHeader && stored.message_id_header !== m.messageIdHeader) {
        await threadRepo.setSentMessageId(client, stored.email_message_id, m.messageIdHeader);
      }
      return null;
    }
  }

  if (unsent) {
    // The Drafts folder is compared as a whole (`serverDrafts.reconcile`).
    if (folder !== "DRAFTS" || !draftsListed) {
      await serverDrafts.keepOld(client, conn, m, { providerPath, capabilities, status: folder === "DRAFTS" ? "LIVE" : "TRASHED" });
    }
    return null;
  }

  // The server's copy of something Praxis sent, arriving under an id the row
  // Praxis wrote does not carry: adopt that row rather than store it twice.
  if (direction === "OUT" && folder === "SENT" && m.externalMessageId) {
    const adopted = await threadRepo.adoptLocalSend(client, conn.email_connection_id, {
      externalMessageId: m.externalMessageId, messageIdHeader: m.messageIdHeader || null,
      subject: m.subject, to: [].concat(m.to || []).map((a) => String(a).toLowerCase()),
      receivedAt: m.receivedAt, providerPath,
    });
    if (adopted) return null;
  }
  if (legacyIds && m.externalMessageId && m.from) {
    const legacy = await threadRepo.adoptLegacyCopy(client, conn.email_connection_id, {
      externalMessageId: m.externalMessageId, from: m.from, subject: m.subject,
      receivedAt: m.receivedAt, providerPath,
    });
    if (legacy) return null;
  }

  const originFields = origin.originFieldsFor({
    direction, headers: m.headers, messageIdHeader: m.messageIdHeader || m.externalMessageId || null,
  });

  // The conversation this belongs to: the Outlook rule (threading.js). Provider
  // thread ids are trusted only when the ADAPTER says it really has them. This
  // read `conn.capabilities`, which is the database row and has no such
  // method, so it was always {} and Outlook's conversation id was never used:
  // every Outlook message was a thread of one.
  const threadIndex = threading.parseThreadIndex(threading.headerValue(m.headers, "thread-index"));

  // One email, filed in Sent twice: by the mail host as it sent it, and by
  // Outlook, under another Message-ID (MAI-35, copies.js).
  let twin = null;
  if (direction === "OUT" && folder === "SENT") {
    if (m.externalMessageId) await serverDrafts.releaseExternal(client, conn.email_connection_id, m.externalMessageId);
    const sent = {
      email_connection_id: conn.email_connection_id, direction, folder, sent_via: originFields.sent_via,
      received_at: m.receivedAt, subject: m.subject, to_address: m.to || [], cc_address: m.cc || [],
      message_id_header: originFields.message_id_header, in_reply_to: m.inReplyTo, references_header: m.references,
      body_text: m.bodyText, headers: m.headers, files: null,
    };
    let met = await secondCopy.meet(client, sent);
    if (met) {
      // The same as far as that goes: now its files and its HTML are worth reading.
      await loadFiles(m);
      const whole = conn.provider === "imap_smtp" && String(m.bodyText || "").trim();
      met = await secondCopy.meet(client, {
        ...sent, body_html: whole ? null : cleanHtml(m.bodyHtml),
        files: storable(m.attachments).map(({ a, filename, disposition }) => ({ name: filename, sum: sha256(a.content), inline: disposition === "inline" })),
      });
    }
    if (met && met.second) {
      await secondCopy.keepSecond(client, met.second, messageFields(conn, m, {
        threadId: met.second.email_thread_id, direction, folder, providerPath, originFields, threadIndex,
      }));
      return null;
    }
    twin = met ? met.first : null;
  }

  // New, so now its attachments are worth downloading (see the adapters'
  // `loadAttachments`: a first read sees thousands of messages already stored).
  await loadFiles(m);

  const twinThread = twin ? await threadRepo.threadInConnection(client, twin.email_thread_id, conn.email_connection_id) : null;
  const threadKey = (twinThread && twinThread.thread_key) || await conversationKeyFor(
    client, conn, { ...m, messageIdHeader: originFields.message_id_header }, capabilities, threadIndex,
  ) || m.externalMessageId;

  // Classify once, on the first message of a conversation. A known party always
  // wins — see stream.js. Only inbound mail is classified: something we sent is
  // by definition human.
  const existing = await threadRepo.upsertThread(client, {
    email_connection_id: conn.email_connection_id,
    thread_key: threadKey,
    ...threading.foldIntoThread(null, m),
    message_count: 0,
  });

  let streamFields = {};
  if (existing.message_count === 0 && direction === "IN") {
    const party = await threadRepo.knownParty(client, m.from);
    const verdict = stream.classify({
      headers: m.headers, fromAddress: m.from, subject: m.subject, knownParty: party, rules,
    });
    streamFields = { stream: verdict.stream, stream_reason: verdict.reason, is_vip: Boolean(party && party.is_vip) };
  }

  const fields = messageFields(conn, m, {
    threadId: existing.email_thread_id, direction, folder, providerPath, originFields, threadIndex,
  });
  const row = await threadRepo.insertMessage(client, fields);
  if (!row) {
    // A concurrent sync stored it between the lookup above and here.
    if (existing.message_count === 0) await threadRepo.deleteThreadIfEmpty(client, existing.email_thread_id);
    return null;
  }
  // The copy the client got arrived second: it stays, and the stored one becomes its copy.
  if (twin) await setAside.joinCopies(client, row.email_message_id, twin.email_message_id);

  // Fold the message into its thread, then recount from the messages so the
  // summary is derived and cannot drift out of step with what is actually there.
  await threadRepo.updateThread(client, existing.email_thread_id, {
    ...threading.foldIntoThread(existing, m),
    ...streamFields,
  });
  await threadRepo.refreshThreadCounts(client, existing.email_thread_id);
  await threadRepo.seedStateForMembers(client, row.email_message_id, conn.email_connection_id, { isRead: m.isRead === true });
  // The sender already read what they sent; only inbound arrives unread.
  if (direction === "OUT" && originFields.origin_user_id) {
    await threadRepo.setThreadRead(client, originFields.origin_user_id, existing.email_thread_id, true).catch(() => {
      /* @silent:storage read state is a convenience here, not the record */
    });
  }
  // The FIELDS, not only what INSERT … RETURNING handed back. The archive and
  // anti-spoof hook reads `from_address`, `subject` and the body off this object,
  // and RETURNING carries three ids and a date: so from the day the hook was
  // wired, every message was sealed into the §9.6 chain with an empty body and no
  // sender, and every verdict was computed against an empty domain. The wiring
  // test passed a complete fixture straight to the hook, which is why it never
  // saw what the sync loop was actually passing.
  return { ...fields, ...row, thread_id: existing.email_thread_id, is_new_thread: existing.message_count === 0 };
}

/** The attachments of a message whose adapter left them on the server, once. */
async function loadFiles(m) {
  if (typeof m.loadAttachments !== "function") return;
  m.attachments = await m.loadAttachments();
  m.loadAttachments = null;
}

/** The row stored for an email. */
function messageFields(conn, m, { threadId, direction, folder, providerPath, originFields, threadIndex }) {
  return {
    email_thread_id: threadId,
    email_connection_id: conn.email_connection_id,
    email_identity_id: conn.email_identity_id,
    external_message_id: m.externalMessageId,
    message_id_header: originFields.message_id_header,
    direction,
    folder,
    provider_folder: providerPath,
    from_address: m.from || UNKNOWN_SENDER,
    from_name: m.fromName || null,
    to_address: m.to || [],
    cc_address: m.cc || [],
    subject: m.subject,
    // Both: what the reader sees, and what the sender sent. The original is
    // never rendered; it is what the next sanitizer change re-runs over.
    body_html: cleanHtml(m.bodyHtml),
    body_html_original: m.bodyHtml || null,
    body_policy: BODY_POLICY,
    body_text: m.bodyText,
    in_reply_to: m.inReplyTo,
    references_header: threading.normaliseReferences(m.references),
    thread_index: threadIndex ? threadIndex.value : null,
    thread_index_guid: threadIndex ? threadIndex.guid : null,
    size_bytes: m.sizeBytes || null,
    has_attachment: Boolean((m.attachments || []).length),
    sent_via: originFields.sent_via,
    origin_user_id: originFields.origin_user_id,
    origin_send_point: originFields.origin_send_point,
    received_at: m.receivedAt,
  };
}

/**
 * A stored row the server shows as a draft. Stored as an email by the old sync,
 * it leaves its conversation here; set aside already, only its entry under Old
 * Drafts is refreshed. What the Drafts folder holds now is `reconcile`'s.
 */
async function unsentAgain(client, conn, stored, m, { folder, providerPath, capabilities, draftsListed }) {
  // Out first: a draft must not be found as the email it answers.
  const moved = stored.set_aside_reason ? [] : await setAside.setDraftsAside(client, [stored.email_message_id]);
  if (folder !== "DRAFTS" || !draftsListed) {
    await serverDrafts.keepOld(client, conn, m, {
      providerPath, capabilities, status: folder === "DRAFTS" ? "LIVE" : "TRASHED", sourceMessageId: stored.email_message_id,
    });
  }
  if (moved.length) await setAside.tidyThreads(client, moved.map((r) => r.set_aside_thread_id));
  return null;
}

/**
 * The key of the conversation a message joins (MBX-01).
 *
 * A provider with its own conversations (Microsoft Graph, Gmail) is believed:
 * both already split on a changed subject. Otherwise the stored messages
 * related to this one are looked up and `threading.pickConversation` applies
 * the Outlook rule: a reply chain with one subject. No match is a new
 * conversation, keyed on this message.
 */
/** What imapflow says when the mail server dropped the line mid-read. */
const DROPPED_LINE = /unexpected close|connection not available|already logged out|socket (?:closed|timeout)|econnreset|epipe/i;

/**
 * One folder's read, tried a second time when the line dropped (MBX-06).
 *
 * Each IMAP folder is read on its own sign-in, so a sync opens six in a row,
 * and Zoho now and then drops one of them: the last folder read, Trash, showed
 * "Unexpected close" under "Some folders did not sync" until the next run. A
 * read changes nothing on the server, so one retry after a short pause is safe;
 * a second drop is a real failure and is recorded as before.
 */
const fetchFolder = (adapter, folder, ctx = {}) =>
  withRetry(ctx, () => adapter.fetchSince(folder.sync_cursor, folder.provider_path));

async function withRetry(ctx, read) {
  try {
    return await read();
  } catch (err) {
    const said = `${(err && err.message) || ""} ${(err && err.code) || ""}`;
    if (!DROPPED_LINE.test(said)) throw err;
    const wait = ctx.dropRetryMs === undefined ? 2000 : ctx.dropRetryMs;
    await new Promise((r) => { setTimeout(r, wait); });
    return read();
  }
}

async function conversationKeyFor(client, conn, m, capabilities = {}, threadIndex = null) {
  if (capabilities.serverThreads && m.providerThreadId) return threading.threadKeyFor(m, capabilities);
  const guid = threadIndex ? threadIndex.guid : null;
  const candidates = await threadRepo.conversationCandidates(client, conn.email_connection_id, threading.lookupIds(m), guid);
  const threadId = threading.pickConversation(m, candidates || [], { threadIndexGuid: guid });
  if (threadId) {
    const home = await threadRepo.threadInConnection(client, threadId, conn.email_connection_id);
    if (home && home.thread_key) return home.thread_key;
  }
  return threading.conversationKeyFor(m);
}

/**
 * Re-sort the mail stored before the Outlook rule into its conversations, once
 * per mailbox (MBX-03, owner's yes 16 Dec 2026). `threading.planResort` says
 * what moves; `threadRepo.applyResort` does it in one transaction. The counts
 * before and after are kept on the mailbox (`rethread_pass`) and logged, and
 * every move is in email_rethread_move. Only for a mailbox without server-side
 * conversations: Microsoft and Google already group by their own rule.
 */
async function resortConversations(client, conn) {
  if (conn.rethread_pass && conn.rethread_pass.done) return null;
  const id = conn.email_connection_id;
  const before = await threadRepo.countConversations(client, id);
  const snapshot = await threadRepo.resortSnapshot(client, id);
  const plan = threading.planResort(snapshot.messages, snapshot.threads);
  const applied = await threadRepo.applyResort(client, id, plan);
  const after = await threadRepo.countConversations(client, id);
  const record = {
    done: true, at: new Date().toISOString(), before, after,
    conversations_found: plan.groups, moved: applied.moved, started: applied.created,
    removed: applied.removed, kept: plan.kept,
  };
  await repo.updateConnection(client, id, { rethread_pass: record });
  logger.info({ connection: id, ...record }, "[mail] conversations re-sorted by the Outlook rule");
  return record;
}

/** Folders whose mail this mailbox sent or is writing. */
const OUR_FOLDERS = new Set(["SENT", "DRAFTS"]);
/** Folders whose new arrivals are not news: nobody is told about junk. */
const QUIET_FOLDERS = new Set(["SPAM", "TRASH"]);
/** How many messages one sync may look up after they left a folder; see `followRemovals`. */
const LOCATE_MAX = 300;

/**
 * A message the server reported again, already stored: put it where the server
 * says it is now.
 *
 * Only for an adapter that can say where a message lives (`locateMessage`),
 * which is its promise that a message is in ONE folder at a time and keeps its
 * id when it moves. Microsoft and Google make that promise. IMAP cannot: a
 * Message-ID can sit in two folders at once (a message sent to yourself is in
 * Sent and in Inbox), and following it would flip the row between them.
 *
 * Also carries the read state across, for a personal mailbox (the alert about a
 * conversation read to its end elsewhere leaves the bell with it), and refreshes
 * the content of a draft that has since been sent.
 */
async function followServer(client, conn, stored, m, { folder, providerPath }) {
  const moved = stored.folder !== folder || (providerPath && stored.provider_folder !== providerPath);
  if (moved) {
    const wasDraft = stored.folder === "DRAFTS" && folder !== "DRAFTS";
    await threadRepo.relocateMessage(client, stored.email_message_id, {
      folder, providerPath,
      // Into Sent or Drafts it is ours; anywhere else it keeps what it was. A
      // message we sent and then archived is still one we sent.
      direction: OUR_FOLDERS.has(folder) ? "OUT" : null,
      refresh: wasDraft ? {
        subject: m.subject, body_html: cleanHtml(m.bodyHtml), body_html_original: m.bodyHtml || null,
        body_text: m.bodyText, to_address: m.to || [], cc_address: m.cc || [], received_at: m.receivedAt,
      } : null,
    });
    if (wasDraft) await threadRepo.refreshThreadCounts(client, stored.email_thread_id);
  }
  if (m.isRead === true && await threadRepo.markReadForOwner(client, stored.email_message_id, conn.email_connection_id)) {
    await mailNotify.clearAlerts(client, { userId: conn.owner_user_id, threadId: stored.email_thread_id });
  }
  return moved;
}

/**
 * Messages that left a synced folder and did not turn up in another one by the
 * end of the sync: moved into a folder Praxis does not sync, or deleted on the
 * server for good.
 *
 * Asked about one at a time, which is why it waits for the end: a message moved
 * between two synced folders has already been put right by the second folder's
 * read and costs nothing here. Bounded per sync, because a bulk move of
 * thousands is not worth thousands of calls to learn that they were archived.
 *
 * A message the server no longer has goes to Trash here, and is not deleted.
 * Deleting it would follow the server literally, but a 404 is also what a
 * message moved to an online archive mailbox, or a transient fault, looks like,
 * and a mistaken delete cannot be taken back. Trash can be emptied.
 */
async function followRemovals(client, conn, adapter, removed) {
  if (!removed.length || typeof adapter.locateMessage !== "function") return 0;
  const byPath = await threadRepo.foldersByPath(client, conn.email_connection_id);
  let followed = 0;
  for (const r of removed.slice(0, LOCATE_MAX)) {
    const stored = await threadRepo.findMessageByExternal(client, conn.email_connection_id, r.externalMessageId);
    // Not ours, or already followed into another folder during this sync.
    if (!stored || (r.fromPath && stored.provider_folder !== r.fromPath)) continue;
    let where;
    try {
      where = await adapter.locateMessage(r.externalMessageId);
    } catch (err) {
      logger.warn({ err, message_id: stored.email_message_id }, "[mail] could not locate a message that left its folder");
      continue;
    }
    if (where && where.path === stored.provider_folder) continue;
    const target = where ? byPath.get(where.path) : null;
    const folder = where ? (target && target.canonical) || "ARCHIVE" : "TRASH";
    if (folder === stored.folder && !where) continue;
    await threadRepo.relocateMessage(client, stored.email_message_id, {
      folder, providerPath: where ? where.path : null,
    });
    followed += 1;
  }
  if (removed.length > LOCATE_MAX) {
    logger.info({ connection: conn.email_connection_id, removed: removed.length, followed: LOCATE_MAX },
      "[mail] more messages left their folders than one sync follows; the rest stay where they were");
  }
  return followed;
}

/**
 * Move this mailbox's stored message ids to the provider's immutable kind, once,
 * before the first sync that asks for immutable ids (see 14420).
 *
 * Without it, the first such sync re-reads every folder from the top and every
 * message comes back under a new id, so every stored message would be stored a
 * second time. A batch the provider refuses is left as it is; `adoptLegacyCopy`
 * matches those rows when their message is read again.
 */
async function moveToImmutableIds(client, conn, adapter) {
  if (conn.provider_id_scheme || typeof adapter.translateIds !== "function") return null;
  const ids = await threadRepo.externalIdsFor(client, conn.email_connection_id);
  let moved = 0;
  const CHUNK = 1000;
  for (let i = 0; i < ids.length; i += CHUNK) {
    try {
      const map = await adapter.translateIds(ids.slice(i, i + CHUNK));
      moved += await threadRepo.translateExternalIds(client, conn.email_connection_id, [...map.entries()]);
    } catch (err) {
      logger.warn({ err, connection: conn.email_connection_id, from: i }, "[mail] id translation batch skipped");
    }
  }
  await repo.updateConnection(client, conn.email_connection_id, { provider_id_scheme: "immutable" });
  return { ids: ids.length, moved };
}

/** Listing pages the conversation pass reads per folder per sync. */
const PASS_PAGES = 5;

/**
 * Put the Outlook mail stored before 14430 into its conversations, once.
 *
 * Every message was keyed on its own id, so each was a thread of one. This
 * reads each synced folder's ids and conversation ids (no bodies: a thousand to
 * a page) and hands them to `threadRepo.joinConversation`, which decides per
 * message what is safe. In short: a thread nothing has been done to joins its
 * conversation; one that carries a record link, an assignee, a label, a note or
 * a follow-up is left exactly as it is, and becomes the conversation's home if
 * the conversation has none yet, so later replies join IT rather than start a
 * new thread beside it (owner decision, 15 Oct 2026).
 *
 * Resumable (`conversation_pass`, see 14430) and bounded per sync, so a large
 * mailbox is grouped over several syncs rather than holding one up.
 */
async function groupConversations(client, conn, adapter, synced = []) {
  if (typeof adapter.listConversationIds !== "function") return null;
  const state = conn.conversation_pass || { folders: {} };
  if (state.done) return null;
  const progress = { ...(state.folders || {}) };
  let joined = 0;
  for (const folder of synced) {
    const path = folder.provider_path;
    if (progress[path] === "done") continue;
    let link = progress[path] || null;
    for (let page = 0; page < PASS_PAGES; page += 1) {
      const { rows, nextLink } = await adapter.listConversationIds(path, link);
      // Oldest first, so the first message of a conversation is its home.
      rows.sort((a, b) => String(a[2] || "").localeCompare(String(b[2] || "")));
      for (const [externalMessageId, conversationId] of rows) {
        const r = await threadRepo.joinConversation(client, conn.email_connection_id, {
          externalMessageId, threadKey: threading.threadKeyFor({ providerThreadId: conversationId }, { serverThreads: true }),
        });
        if (r && r.joined) joined += 1;
      }
      link = nextLink;
      if (!link) break;
    }
    progress[path] = link || "done";
    await repo.updateConnection(client, conn.email_connection_id, { conversation_pass: { folders: progress } });
  }
  const done = synced.length > 0 && synced.every((f) => progress[f.provider_path] === "done");
  if (done) await repo.updateConnection(client, conn.email_connection_id, { conversation_pass: { done: true } });
  return { joined, done };
}

/** How many messages stored without a sender one sync asks the provider about. */
const SENDER_PASS_BATCH = 20;

const isGone = (err) => {
  const status = err && ((err.response && err.response.status) || err.status || err.statusCode);
  return status === 404 || status === 410;
};

/**
 * The sender the provider has for a stored message, or null. A provider with
 * `getSender` reads the headers alone; otherwise the whole message is read, as
 * `getBody` does to repair a body.
 */
async function senderFromProvider(adapter, row) {
  const opts = { folderPath: row.provider_folder || null };
  const m = typeof adapter.getSender === "function"
    ? await adapter.getSender(row.external_message_id, opts)
    : await adapter.getMessage(row.external_message_id, opts);
  return m && m.from ? { from: m.from, fromName: m.fromName || null } : null;
}

/**
 * Fill in the sender of the mail stored as `unknown@unknown` before sender.js,
 * once per mailbox (Smart LS, 21 Dec 2026; the owner's yes the same day).
 *
 * The sync could not read who sent those messages (an unquoted comma in the
 * name, or no usable From), so they were stored with the placeholder, listed
 * as "unknown" and answered to nobody. Each one is asked about again through
 * the fixed reader and, where the provider names a sender, the row gets it and
 * the conversation gains them as a participant. Nothing else on the row
 * changes, which is why this runs on LIVE by itself, unlike the re-sort above.
 *
 * Resumable and bounded (`sender_pass`, see 15630): a cursor walks the rows by
 * id, SENDER_PASS_BATCH per sync, so a message the provider no longer has, or
 * whose original names nobody either, is asked about once and then left. A
 * provider error that is not "gone" stops the batch where it is and the next
 * sync carries on from there. Never what fails a sync.
 */
async function repairUnknownSenders(client, conn, adapter) {
  const state = conn.sender_pass || {};
  if (state.done) return null;
  const id = conn.email_connection_id;
  const rows = await threadRepo.unknownSenderBatch(client, id, state.after || null, SENDER_PASS_BATCH);
  let repaired = Number(state.repaired) || 0;
  let left = Number(state.left) || 0;
  let after = state.after || null;
  let interrupted = false;
  for (const row of rows) {
    let found = null;
    if (row.external_message_id) {
      try {
        found = await senderFromProvider(adapter, row);
      } catch (err) {
        if (!isGone(err)) {
          logger.warn({ err, connection: id, message_id: row.email_message_id }, "[mail] sender pass paused");
          interrupted = true;
          break;
        }
      }
    }
    if (found && await threadRepo.setRecoveredSender(client, row.email_message_id, found)) repaired += 1;
    else left += 1;
    after = row.email_message_id;
  }
  const done = !interrupted && rows.length < SENDER_PASS_BATCH;
  const record = done
    ? { done: true, at: new Date().toISOString(), repaired, left }
    : { after, repaired, left };
  await repo.updateConnection(client, id, { sender_pass: record });
  if (done) logger.info({ connection: id, ...record }, "[mail] senders stored as unknown, asked again");
  return record;
}

/**
 * A sync failure as the row should remember it.
 *
 * For an IMAP mailbox the adapter's error goes through `describeImapFailure`
 * first. Two reasons. The raw text is not fit to show: imapflow's refused
 * sign-in is the bare "Command failed", and its unreachable host is "Failed to
 * establish connection in required time". And `last_failure_reason` is what
 * the sync brake reads to tell a refused password, which waits for a person,
 * from a host that is down, which is tried again later (sync-brake.js). A
 * reason that did not say which it was could not be braked correctly.
 */
function failureText(conn, err) {
  if (conn && conn.provider === "imap_smtp") {
    return describeImapFailure(err, { host: conn.imap_host, port: conn.imap_port || 993 }).message;
  }
  return String((err && err.message) || err || "sync failed");
}

/**
 * A mailbox's password refused three times in a row is the TENANT's setting,
 * not our code and not a service we pay for (owner's decision 4). It reaches
 * the owner first, in Faults, at `notice` (never emailed), marked so the
 * fault drawer offers Tell the Tenant (tell-tenant.service.js), which writes
 * the email naming the mailbox. Nothing goes to the tenant by itself.
 */
function reportSignInRefused(conn) {
  try {
    const ctx = require("../../../config/request-context").get() || {};
    const err = new Error("A mailbox's password was refused 3 times in a row, so its mail is not collected until the organisation enters the new one");
    err.name = "MailboxSignInRefused";
    require("../../../shared/observability/error-reporter").report(err, {
      origin: "worker",
      severity: "notice",
      route: "mail/sync/signin",
      extra: { cause: "tenant", kind: "mailbox_signin", connection_id: conn.email_connection_id, env: ctx.env || "live" },
    });
  } catch (err) {
    logger.warn({ err }, "[mail] refused sign-in not reported");
  }
}

/**
 * Count one failed sync, and raise the health event on the third in a row,
 * which is when `bumpFailure` turns the mailbox to ERROR.
 */
async function syncFailed(client, conn, message) {
  const h = await mailbox.markSyncFailure(client, conn.email_connection_id, message);
  if (h && h.consecutive_failures === 3 && isSignInRefusal(message)) reportSignInRefused(conn);
  if (h && h.consecutive_failures === 3) {
    await emitEvent(client, {
      eventTypeKey: "mailbox.health.failed", moduleKey: events.MODULE,
      entityRef: events.ref(conn.email_connection_id), actorUserId: null,
      payload: { address: conn.email_address, error: message, failures: h.consecutive_failures },
    }).catch(() => { /* @silent:storage the sync error is already recorded on the row */ });
  }
  return h;
}

/** One batch of the one-time correction of stored mail (tidy.service). Never what fails a sync. */
async function putRight(client, conn, adapter, seen) {
  try {
    await tidy.run(client, conn, adapter, seen);
  } catch (err) {
    logger.warn({ err, connection: conn.email_connection_id }, "[mail] drafts and copies pass paused");
    captureIfOurs(err, { route: "mail/sync/tidy", extra: { connection_id: conn.email_connection_id } });
  }
}

/**
 * The same for the mailboxes no sync reaches: refused, switched off, or no
 * longer used. What they stored is still counted, and read from other places.
 */
async function putRightUnreached(client) {
  const conns = await repo.listToPutRight(client);
  for (const conn of conns) await putRight(client, conn, null, {});
  return conns.length;
}

/**
 * Pull new mail for one connection, folder by folder.
 *
 * As the system, whoever asked: it is the mailbox's own work, and joining two
 * copies or two conversations has to carry every reader's drafts and follow-ups
 * along, those of another company too (the company wall, ACC-09). A job reads as
 * the system already; Sync Now does not when the queue is away.
 *
 * The mailbox itself is looked up as the caller, first: one the wall hides from
 * them is not there, and nothing is read from it.
 */
async function syncConnection(client, id, ctx = {}) {
  const conn = await repo.getConnection(client, id);
  if (!conn || conn.status === "ARCHIVED" || conn.status === "DISABLED") return { skipped: true };
  return viewers.asSystem(client, (c) => syncMailbox(c, conn, ctx));
}

async function syncMailbox(client, conn, ctx) {
  // Failures are COUNTED (`markSyncFailure`), never written straight to ERROR.
  // `repo.setError` here turned the first wobble into "No mailbox connected"
  // in Compose; three in a row is the rule, see mailbox.repo `bumpFailure`.
  let adapter;
  let syncFolders;
  try {
    adapter = await resolveAdapter(client, conn);
    await moveToImmutableIds(client, conn, adapter);
    syncFolders = await discoverFolders(client, conn, adapter, ctx);
  } catch (err) {
    const reason = failureText(conn, err);
    await syncFailed(client, conn, reason);
    return { connection: conn.email_connection_id, error: reason };
  }
  const capabilities = typeof adapter.capabilities === "function" ? adapter.capabilities() : {};
  // Outlook mail stored before 14430, one conversation per message, grouped
  // once. Never what fails a sync: it resumes on the next one.
  try {
    await groupConversations(client, conn, adapter, syncFolders);
  } catch (err) {
    logger.warn({ err, connection: conn.email_connection_id }, "[mail] conversation pass paused");
  }
  // Mail stored before the Outlook rule, re-sorted once (MBX-03). Before the
  // new mail is read, so it threads against the corrected conversations. Like
  // the pass above, never what fails a sync: it runs again on the next one.
  //
  // TEST ONLY. LIVE mail is re-sorted by a person, after the owner's yes at
  // the time, with `scripts/ops/mail-resort-plan.js --apply` (lead's brief,
  // 16 Dec 2026): a deploy must never rearrange the tenant's real mail by
  // itself. An unknown environment is treated as LIVE.
  const env = ctx.env || require("../../../config/request-context").getEnv();
  if (!capabilities.serverThreads && env === "sandbox") {
    try {
      await resortConversations(client, conn);
    } catch (err) {
      logger.warn({ err, connection: conn.email_connection_id }, "[mail] conversation re-sort paused");
    }
  }
  // Mail stored as `unknown@unknown` before sender.js, asked about once more.
  // LIVE too: it only fills in a placeholder. Never what fails a sync.
  try {
    await repairUnknownSenders(client, conn, adapter);
  } catch (err) {
    logger.warn({ err, connection: conn.email_connection_id }, "[mail] sender pass paused");
  }
  // The drafts of emails that left while the mailbox would not take the move.
  await serverDrafts.settleWaiting(client, conn, async () => adapter).catch((err) => {
    logger.warn({ err, connection: conn.email_connection_id }, "[mail] drafts of sent emails are still to be moved to Trash");
  });
  const movesFollow = typeof adapter.locateMessage === "function";
  const draftsListed = typeof adapter.listDrafts === "function";
  // Whole, partly or not: what the one-time pass below may conclude from it.
  let draftsSeen = syncFolders.some((f) => f.canonical === "DRAFTS") ? null : { complete: true, listed: 0 };
  let draftsChanged = 0;
  // Only a provider whose ids used to be the mutable kind can hold a copy
  // stored under one (see `adoptLegacyCopy`).
  const legacyIds = typeof adapter.translateIds === "function";
  const removed = [];

  const rules = await threadRepo.streamRules(client);
  let inserted = 0;
  let fetched = 0;
  let attachments = 0;
  const perFolder = [];
  let anyFolderSucceeded = false;
  let lastError = null;
  // The worker is stopping (a deploy): `ctx.stopRequested` says so, and the
  // sync ends after the message in hand instead of being killed mid-read
  // (fault c8cc52b5). Everything stored so far is kept, and the cut folder's
  // cursor is NOT advanced, so the next sync reads the rest; the messages it
  // reads again are already stored and are skipped by `ingestMessage`.
  // Sync Now and Test pass no `stopRequested` and are never cut short.
  const stopRequested = typeof ctx.stopRequested === "function" ? ctx.stopRequested : () => false;
  let paused = false;

  for (const folder of syncFolders) {
    if (stopRequested()) { paused = true; break; }
    try {
      if (folder.canonical === "DRAFTS" && draftsListed) {
        // Compared whole, not read forward: see server-draft.service.js. The
        // cursor stays as it is; setting it records that the folder was read.
        draftsSeen = await withRetry(ctx, () => serverDrafts.reconcile(client, conn, folder, adapter, { capabilities }));
        draftsChanged += draftsSeen.stored + draftsSeen.gone;
        await threadRepo.setFolderCursor(client, folder.email_folder_id, folder.sync_cursor);
        perFolder.push({ folder: "DRAFTS", fetched: draftsSeen.listed });
        anyFolderSucceeded = true;
        continue;
      }
      // Per-folder cursor. UIDVALIDITY is a per-mailbox value in IMAP, so one
      // cursor shared across folders makes a renumber in Spam look like a
      // renumber in Inbox — see folders.js and migration 10732.
      const { messages, nextCursor, removed: left = [] } = await fetchFolder(adapter, folder, ctx);
      fetched += messages.length;
      removed.push(...left);
      // Still on its first read, which on Microsoft and Google now spans many
      // syncs: `last_sync_at` is set after the first of them.
      const isFirstSync = !folder.last_sync_at || Boolean(folder.sync_cursor && folder.sync_cursor.backfill);
      let cut = false;
      for (const m of messages) {
        if (stopRequested()) { cut = true; break; }
        // Where the message lives: the folder that was read, unless the
        // adapter says otherwise. Gmail's history is mailbox-wide, so every
        // message from it names its own folder.
        const where = m.folder || folder.canonical || "ARCHIVE";
        const row = await ingestMessage(client, conn, m, {
          folder: where,
          providerPath: m.providerPath || folder.provider_path,
          rules, ctx, movesFollow, legacyIds, capabilities, draftsListed,
        });
        if (!row) continue;
        inserted += 1;
        // Attachments BEFORE the archive hook, and their hashes go into it:
        // the chain's content hash covers headers + body + attachment hashes
        // (§9.6), so archiving first would seal a message with its attachments
        // left out of the seal.
        const att = await persistAttachments(client, row.email_message_id, m.attachments, ctx, { from: m.from, direction: row.direction });
        attachments += att.saved;
        // PR-5 §9.6/§9.7/§9.8 — archive, verdict, DSN. One call site, so the
        // wiring test has one thing to assert on and a later edit to this loop
        // has one thing to preserve. Archive failures propagate to the
        // per-folder catch below; the other two are advisory (see the file).
        // `ctx` carries the per-run memo the anti-spoof corpus is read into.
        await triageHooks.onMessageIngested(client, row, { raw: m, attachmentHashes: att.hashes, ctx });
        // PR-3 §7.6 — propose a filing for each attachment. SUGGESTIONS only:
        // "never file silently, at any confidence, in this programme." Advisory,
        // so a classification failure never costs the message.
        if (att.saved) {
          await intake.suggestForMessage(client, {
            messageId: row.email_message_id, threadId: row.thread_id, subject: m.subject,
          }).catch(() => { /* @silent:storage the attachment row is the outcome */ });
          // A reply to a document request from Compliance Flags: each file
          // becomes a suggestion on the party's card, for a person to approve.
          // Advisory, like the line above: it never costs the message.
          if (row.direction !== "OUT") {
            await complianceIntake.onInbound(client, {
              messageId: row.email_message_id, threadId: row.thread_id,
              inReplyTo: m.inReplyTo, references: m.references, from: m.from,
            }).catch((err) => logger.warn({ err }, "[mail] compliance reply not matched"));
          }
          // PR-4 §8.6 — queue field extraction for anything that already looks
          // like a supplier invoice, receipt, PO, proof of payment or cheque.
          // NOT during a backfill: `last_sync_at` is null exactly once per
          // folder, and that pass can be 90 days deep. See ocr.enqueue.js — the
          // narrowing there is the difference between a feature and a bill.
          await ocrQueue.forMessage(client, {
            messageId: row.email_message_id,
            subject: m.subject,
            ctx,
            isFirstSync,
          }).catch(() => { /* @silent:storage extraction is an enrichment */ });
        }
        await autoLink(client, {
          threadId: row.thread_id, messageId: row.email_message_id,
          fromAddress: m.from, toAddresses: [...(m.to || []), ...(m.cc || [])], direction: row.direction,
          subject: m.subject, bodyText: m.bodyText,
          filenames: (m.attachments || []).map((a) => a.filename).filter(Boolean),
        });
        // A client reply cancels every pending boomerang on the thread (§9.3,
        // "silently"). The rule lives in followup.service so the sweep and the
        // ingest path cannot drift — the inline copy that used to be here only
        // cancelled NO_REPLY, leaving a multi-step sequence to keep nagging
        // about a client who had already answered.
        //
        // The `typeof client.query === "function"` guard that also stood here
        // was shaped by a unit-test fixture with no `query`, not by anything the
        // runtime does; the fixture now answers, so the guard has gone with it.
        if (row.direction !== "OUT") {
          await followupService.cancelOnReply(client, row.thread_id)
            .catch(() => { /* @silent:storage a missing table during rollout must not abort ingest */ });
        }
        // PR-4 §8.9 — re-embed the thread so "search by meaning" can find it.
        // Gated inside on the tenant's `ai.vectorization` flag, so a tenant that
        // has not opted into embedding never has its correspondence vectorised
        // — which for the most sensitive corpus in the product is the whole
        // point of the flag. Best-effort by construction: an embedding vendor
        // being down must not be what stops a mailbox syncing.
        await semantic.onThreadUpdated(client, row.thread_id);
        await emitEvent(client, {
          // Symmetric, on the THREAD grain, matching the family 10735 seeds.
          //
          // The else branch used to emit `email.received` — the pre-thread
          // engine's message-grain key — which left `email.thread.replied`
          // seeded, described as "a new message joined an existing
          // conversation", and emitted by nothing. The two are synonyms for the
          // same moment and only one of them can be the answer, so a rule on
          // "somebody replied" could never fire. `categoryFor` keys on the
          // domain (`email`), so notification routing is unchanged by this.
          eventTypeKey: row.is_new_thread ? "email.thread.created" : "email.thread.replied",
          moduleKey: events.MODULE,
          entityRef: events.msgRef(row.email_message_id),
          actorUserId: null,
          payload: {
            from: m.from, subject: m.subject, folder: where,
            connection: conn.email_connection_id, attachments: (m.attachments || []).length,
          },
        });
        // "A mail arrived" → the people who work this mailbox get told, on
        // every channel they have turned on, including a push to a phone with
        // the app closed. This is a SEPARATE call and not a NOTIFIABLE entry
        // against the event above, because the event above fires for outbound
        // too and its audience would be "everyone holding MOD-64 view" rather
        // than "whoever holds this mailbox". See mail-notify.service.js.
        //
        // Best-effort by contract — it swallows its own failures — but awaited,
        // so the in-app row joins the sync's transaction exactly as every other
        // producer's does.
        if (row.direction !== "OUT" && !QUIET_FOLDERS.has(where)) {
          await mailNotify.onInboundMessage(client, { conn, message: m, row, ctx });
        }
      }
      if (cut) {
        paused = true;
        perFolder.push({ folder: folder.canonical || folder.provider_path, fetched: messages.length, paused: true });
        break;
      }
      await threadRepo.setFolderCursor(client, folder.email_folder_id, nextCursor);
      perFolder.push({ folder: folder.canonical || folder.provider_path, fetched: messages.length });
      anyFolderSucceeded = true;
    } catch (err) {
      // One bad folder must never abort its siblings — the same per-connection
      // discipline the engine already had, one level down.
      const reason = failureText(conn, err);
      lastError = reason;
      // Audit 08/12: a bug in OUR ingest code became a folder error and the
      // mailbox still looked healthy. A mail server's refusal or a dropped
      // line stays a folder error; our code failing is also a fault.
      captureIfOurs(err, { route: "mail/sync/folder", extra: { connection_id: conn.email_connection_id } });
      await threadRepo.setFolderError(client, folder.email_folder_id, reason);
      perFolder.push({ folder: folder.canonical || folder.provider_path, error: reason });
    }
  }

  if (anyFolderSucceeded) {
    try {
      await followRemovals(client, conn, adapter, removed);
    } catch (err) {
      logger.warn({ err, connection: conn.email_connection_id }, "[mail] following moved messages failed");
      captureIfOurs(err, { route: "mail/sync/follow-removals", extra: { connection_id: conn.email_connection_id } });
    }
  }

  // Mail stored before 16420, put right once: draft versions out of the
  // conversations, and the two copies of one sent email joined. After the
  // folders, because the Drafts folder just read says which drafts are current.
  // LIVE too (owner's yes, 29 Dec 2026). Never what fails a sync.
  if (anyFolderSucceeded && !paused) await putRight(client, conn, adapter, { draftsSeen, capabilities });

  // Anything the per-run cap held back goes out now, as one digest for this
  // mailbox. After the folder loop because the cap is per mailbox per run, not
  // per folder — a runaway spread over four folders is still one runaway.
  await mailNotify.flushRun(client, { conn, ctx });

  if (anyFolderSucceeded) {
    await mailbox.markSyncSuccess(client, conn.email_connection_id);
  } else if (lastError) {
    await syncFailed(client, conn, lastError);
  }

  if ((inserted > 0 || draftsChanged > 0) && ctx.slug) publishMailEvent(ctx.slug, { connection: conn.email_connection_id, inserted });
  return { connection: conn.email_connection_id, fetched, inserted, attachments, folders: perFolder,
    ...(paused ? { paused: true } : {}),
    ...(!anyFolderSucceeded && lastError ? { error: lastError } : {}),
  };
}


const sha256 = (bytes) => require("crypto").createHash("sha256").update(bytes).digest("hex");

/**
 * The attachments of a message as they are stored: the ones that can be, each
 * with the Content-ID and the disposition it gets.
 *
 * `ux_email_attachment_cid_message` allows one part per Content-ID, and a
 * malformed message can repeat one: the repeat is kept as a plain attachment
 * rather than failing its INSERT and vanishing. The id is what a `cid:` in the
 * body resolves against (RFC 2392), so a part that merely SAYS inline, with no
 * id, stays an attachment the reader can find in the strip.
 */
function storable(list) {
  const cids = new Set();
  return (list || []).filter((a) => a && a.content && a.content.length && a.content.length <= ATTACH_MAX_BYTES).map((a) => {
    const cid = a.content_id && !cids.has(a.content_id) ? a.content_id : null;
    if (cid) cids.add(cid);
    return { a, cid, filename: a.filename || null, disposition: a.disposition === "inline" && cid ? "inline" : "attachment" };
  });
}

/**
 * Store each attachment's bytes in the vault and link it to the message. One bad
 * attachment (too large / storage error) is skipped, never aborting the sync.
 *
 * ── EVERY ATTACHMENT IS HASHED, AND THE HASHES ARE RETURNED ─────────────────
 *
 * `checksum_sha256` was written on the OUTBOUND path (outbox.repo) and left
 * null on ingest, which quietly hollowed out the archive: §9.6 defines the
 * content hash as SHA-256 over canonicalised "headers + body + attachment
 * hashes", so with no attachment hashes the chain covered the covering letter
 * and not the invoice. Someone could replace an attached PDF in the vault and
 * `/mail/archive/verify` would still report the chain intact — which is the one
 * thing an auditor is relying on it not to do.
 *
 * Computed here rather than in the archive hook because this is the only place
 * that holds the BYTES; by the time the hook runs there is a vault reference and
 * nothing to hash.
 *
 * @returns {{saved:number, hashes:string[]}} hashes in attachment order.
 */
async function persistAttachments(client, inboundId, list, ctx = {}, msg = {}) {
  if (!list || !list.length) return { saved: 0, hashes: [] };
  const slug = ctx.slug || "unknown";
  let saved = 0;
  const hashes = [];
  // DOC-04: the party an inbound sender belongs to, asked once per message and
  // only when a real file arrived. Undefined until asked.
  let party;
  const partyOf = async () => {
    if (party !== undefined) return party;
    party = null;
    if (msg.direction !== "OUT" && msg.from) {
      party = await senderParty.partyForSender(client, msg.from).catch((err) => {
        /* @silent:storage filing under a party is an enrichment; the file is kept unfiled */
        logger.warn({ err: err && err.message }, "[mail] sender party not resolved");
        return null;
      });
    }
    return party;
  };
  for (const { a, cid, filename, disposition } of storable(list)) {
    try {
      const contentType = a.content_type || "application/octet-stream";
      const checksum = sha256(a.content);

      // ONE stored copy of each file (owner, 10/12/2026): bytes already stored
      // for this tenant are pointed at, not stored again. A signature logo or
      // icon never becomes a Library document (DOC-01, decorative.js); a real
      // file's first copy is NAMED by its file name (DOC-03) and filed under
      // its sender's client or supplier (DOC-04).
      const decorative = decorativeRule.isDecorative({
        content_type: contentType, disposition, content_id: cid, size_bytes: a.content.length,
      });
      const vaultId = (await existingCopy(client, { checksum, decorative }))
        || (decorative
          ? await storeInlineOnce(client, { checksum, content: a.content, contentType, filename, slug })
          : await storeMailFile(client, { inboundId, content: a.content, contentType, filename, slug, party: await partyOf() }));

      await repo.addAttachment(client, {
        // `email_message_id`, not `email_inbound_id` — 10737 renamed it. The
        // old name failed this INSERT inside the @silent catch below, so every
        // inbound attachment was stored in the vault and then orphaned.
        email_message_id: inboundId, direction: "IN", vault_id: vaultId,
        filename, content_type: contentType, size_bytes: a.content.length,
        checksum_sha256: checksum,
        disposition,
        content_id: cid,
      });
      hashes.push(checksum);
      saved += 1;
    } catch (err) {
      /* @silent:storage skip this attachment; bytes may exceed the vault limit or storage failed.
         Our code failing is a fault (audit 08/12); a storage outage is the
         paid-service check's to report: service-health counts a storage
         failure toward pausing storage (one fault, one alert). */
      captureIfOurs(err, { route: "mail/sync/attachment" });
      if (!require("../../../shared/observability/capture").isCodeFault(err)) {
        require("../../../services/platform/service-health.service").failure("storage", err, { what: "mail-attachment" });
      }
    }
  }
  return { saved, hashes };
}

/**
 * The copy of these bytes already stored for this tenant, or null (owner
 * decision 10/12/2026: ONE stored copy of each file).
 *
 * Found through the attachment rows that already point at a copy, by the
 * SHA-256 of the bytes the sender sent, so a copy stored before this rule
 * counts as well as one stored after it. The oldest copy wins, which is the
 * one the clean-up script (scripts/mail/dedupe-attachments.js) keeps.
 *
 * A picture inside an email and a file sent as an attachment are matched only
 * with their own kind: the Library hides a copy that decorative rows point at
 * (DOC-02), and a real document must never be hidden because the same bytes
 * once arrived as a signature.
 *
 * Who may READ the shared copy is not decided by the copy: Mail opens an
 * attachment through its own email (visible.js), and the Library through any
 * email carrying it that the reader may open (document_vault.library.js).
 */
async function existingCopy(client, { checksum, decorative }) {
  const { rows } = await client.query(
    `SELECT ea.vault_id
       FROM email_attachment ea
       JOIN document_vault dv ON dv.doc_id = ea.vault_id
      WHERE ea.checksum_sha256 = $1 AND ea.direction = 'IN'
        AND COALESCE(${decorativeRule.decorativeSql("ea")}, false) = $2::boolean
        AND dv.status <> 'ARCHIVED'
        -- A copy removed from the Library stays for the emails that carry it,
        -- but a new email brings its file in afresh, so the Library lists it.
        AND dv.trashed_at IS NULL
      ORDER BY dv.created_at, dv.doc_id
      LIMIT 1`,
    [checksum, Boolean(decorative)],
  );
  return rows[0] ? rows[0].vault_id : null;
}

/**
 * The first copy of a decorative picture (DOC-01): typed MAIL_INLINE_IMAGE, so
 * the Library never lists it, and filed under no message, since every email
 * carrying the logo points at it. Two syncs racing on a brand-new logo may
 * each store one, which costs a duplicate the clean-up script folds.
 */
async function storeInlineOnce(client, { checksum, content, contentType, filename, slug }) {
  const doc = await documentVault.createDocument(client, {
    dataUrl: `data:${contentType};base64,${content.toString("base64")}`,
    slug, entityRef: decorativeRule.inlineRef(checksum), docType: decorativeRule.INLINE_DOC_TYPE,
    originalName: filename, actor: { user_id: null },
  });
  return doc.doc_id;
}

/** The first copy of a real file from an email: named and filed (DOC-03, DOC-04). */
async function storeMailFile(client, { inboundId, content, contentType, filename, slug, party }) {
  const doc = await documentVault.createDocument(client, {
    dataUrl: `data:${contentType};base64,${content.toString("base64")}`,
    slug, entityRef: `email_message:${inboundId}`, docType: null,
    originalName: filename,
    clientId: party && party.kind === "client" ? party.id : null,
    supplierId: party && party.kind === "supplier" ? party.id : null,
    exact: true, // an email is kept as it was received
    actor: { user_id: null },
  });
  return doc.doc_id;
}

/** Send from a connected mailbox; records the OUT copy for the thread view. */

/**
 * The mailbox-specific wording, per verdict from the shared classifier.
 *
 * `smtp-error.map.js` decides WHAT went wrong, by evidence, for every outbound
 * path in the product — Test, system email, the platform probe, and this one.
 * These rows only decide HOW TO SAY IT when the failure happened on a person's
 * own connected mailbox, where the fix is a screen they can open rather than a
 * server they do not run.
 *
 * ── EACH ROW BUILDS ITS OWN AppError, AND THAT IS DELIBERATE ────────────────
 *
 * It would be tidier to return `{ message }` and let the caller assemble the
 * error from the map's code and status. It would also make the codes
 * invisible: `scripts/generate-api-docs.js` finds every error this product can
 * raise by scanning for `new AppError("LITERAL"` in `src/`, and a code that
 * only ever appears as a table VALUE is a code that silently drops out of
 * `doc/ERROR_CODES.md`. That doc is the contract a client switches on —
 * `smtp-errors.ts` keys a fix guide on `MAILBOX_AUTH_FAILED` — so a code the
 * client handles and the docs do not list is exactly the drift the gate exists
 * to catch. Writing the literal here keeps the scan honest.
 *
 * The codes therefore repeat the map's, and `mail-send-classifier.test.js`
 * asserts they still match — reaching each one from a REAL SMTP rejection
 * rather than from this list, so a row that has drifted fails.
 *
 * The ONE deliberate rename is auth: the send path says `MAILBOX_AUTH_FAILED`
 * rather than `SMTP_AUTH_FAILED` because the client has a distinct fix guide
 * for it ("edit this mailbox") and `smtp-errors.ts` already resolves the word
 * "login" to that code. Its 422 is deliberate too — see the row.
 */
const SEND_ERROR_WORDING = {
  SENDER_NOT_AUTHORIZED: (addr, raw, mapped) => new AppError(
    "SENDER_NOT_AUTHORIZED",
    `Your mailbox ${addr} isn't an authorised sender on its own mail server, so the server refused the message`
      + (raw ? ` (${raw})` : "")
      + `. This is the mailbox's SMTP setup, not Praxis. The "From" address must be a real mailbox on that server and usually has to match the login you connected with. Open Comms → Mailbox → Edit on this mailbox to fix the address, login or password, then Test.`,
    mapped.status,
    mapped.details,
  ),

  SMTP_AUTH_FAILED: (addr, raw, mapped) => new AppError(
    "MAILBOX_AUTH_FAILED",
    `Login to ${addr} was rejected by its mail server${raw ? ` (${raw})` : ""}. Edit this mailbox to correct the username or password, then Test.`,
    // The one status override. The shared map calls a rejected credential a 502
    // because for Test and the platform probe it IS "the remote server said
    // no", and `smtp-error-map.test.js` pins that. On a person's OWN mailbox it
    // is a configuration fact about a screen they can open, so it stays the 4xx
    // it has always been here — otherwise every mistyped password lands in the
    // server-error monitor as a Praxis fault.
    422,
    mapped.details,
  ),

  RECIPIENT_REJECTED: (addr, raw, mapped) => new AppError(
    "RECIPIENT_REJECTED",
    `${addr}'s mail server refused a recipient${raw ? ` (${raw})` : ""}. Check the To/Cc addresses.`,
    mapped.status,
    mapped.details,
  ),

  SMTP_SEND_REJECTED: (addr, raw, mapped) => new AppError(
    "SMTP_SEND_REJECTED",
    `${addr}'s mail server rejected the message outright${raw ? `: ${raw}` : ""}. It will not be retried: a 5xx refusal means the server has decided. Usually the message is too large, or the recipient's mailbox is full.`,
    mapped.status,
    mapped.details,
  ),

  SMTP_SEND_FAILED: (addr, raw, mapped) => new AppError(
    "SMTP_SEND_FAILED",
    `${addr}'s mail server could not take the message just now${raw ? `: ${raw}` : ""}. This is usually temporary, and it will be tried again.`,
    mapped.status,
    mapped.details,
  ),
};

/**
 * Translate a raw SMTP/provider send failure into a message that puts the blame
 * where it belongs — the connected mailbox's OWN server/config, not Praxis.
 *
 * ── IT PRESERVES THE CLASSIFIER'S VERDICT, AND THAT IS THE POINT ────────────
 *
 * `mapSmtpError` sorts a rejection into five outcomes: auth, sender, recipient,
 * TRANSIENT (421/451/452, greylisting, "try again later"), and a hard 5xx
 * refusal. The last two are the same HTTP status — both 502, because from the
 * API's point of view both are "the remote server did not take it" — and they
 * are opposite operational facts: one should be retried and the other must not
 * be.
 *
 * This function used to flatten both into one `MAIL_SEND_FAILED`, so
 * `outbox.retryPlan` — which decides retries from the code — could not tell
 * them apart and retried both. A message the recipient's server refused for
 * being too large was sent again at 30s, 2min and 8min, against a server that
 * had already said no three times in RFC-defined language, before the person
 * who could have shortened it or sent a secure link instead was told anything.
 * Which is exactly what `retryPlan`'s own header says it exists to prevent:
 * "trying a rejected sender address three times does not make it work; it just
 * delays telling the person something only they can fix, and burns three more
 * entries in the mail host's abuse log."
 *
 * It also made two of the client's fix guides — `SMTP_SEND_REJECTED` and
 * `SMTP_SEND_FAILED` in `smtp-errors.ts` — unreachable from a send, because no
 * send ever produced those codes.
 *
 * So: the verdict survives, the wording is overlaid, and `MAIL_SEND_FAILED` is
 * now only what it says on the tin — a send that failed for a reason the SMTP
 * classifier could not name at all.
 */
function explainSendError(err, conn) {
  const raw = String((err && (err.response || err.message)) || "").trim();
  const addr = (conn && conn.email_address) || "this mailbox";
  const mapped = mapSmtpError(err);

  /* An AppError that arrives here is already a verdict somebody made — the
   * archived-mailbox refusal from `outbox.assertRoomFor`, a NOT_FOUND on a
   * connection that vanished mid-queue. `mapSmtpError` hands one straight back,
   * and so must this: rewrapping it below would keep its status and REPLACE its
   * code with MAIL_SEND_FAILED, which is how `MAILBOX_ARCHIVED` would stop
   * being the thing `retryPlan` and the outbox screen recognise. Nothing throws
   * one down this path today; the guard is here so that staying true is not a
   * property of every future caller remembering. */
  if (mapped === err) return err;

  const wording = SEND_ERROR_WORDING[mapped.code];
  if (wording) return wording(addr, raw, mapped);

  /* Unreachable today, and deliberately kept.
   *
   * `mapSmtpError` is TOTAL — every error it is given comes back as one of its
   * five verdicts, and all five have wording above. So this branch can only be
   * reached by a SIXTH verdict added to the map without wording added here, and
   * the honest thing to do about that message is send it with the server's own
   * words rather than crash on an undefined lookup.
   *
   * `mail-send-classifier.test.js` fails the moment such a verdict exists, so
   * this is a soft landing rather than the silent hole it used to be: before,
   * it swallowed two of the five and cost the outbox its retry decision. */
  return new AppError(
    "MAIL_SEND_FAILED",
    `${addr}'s mail server rejected the message${raw ? `: ${raw}` : ""}. This came from the mailbox's server, not Praxis.`,
    mapped.status || 502,
    mapped.details,
  );
}

/**
 * The three checks every outbound message passes, in this order.
 *
 * ACCESS first, because refusing early is the cheapest refusal and because
 * "you may not send as billing@" should not depend on the rate limiter's mood.
 * THROTTLE second: a mailbox over its host's hourly cap gets its message HELD
 * for the next window rather than refused — crossing a cPanel cap suspends the
 * mailbox, and failing the send instead just teaches people to use Outlook.
 * STAMP last, so the headers describe the send that is actually happening.
 */
async function prepareSend(client, conn, { actor = {}, sendPoint = null, slug = null, to = null, subject = null }) {
  if (actor.user_id) await access.assertCanSend(client, conn.email_connection_id, actor.user_id);

  const allowance = await mailbox.checkSendAllowance(client, conn.email_connection_id, 1);
  if (!allowance.allowed) {
    await emitEvent(client, {
      eventTypeKey: "mail.send.throttled", moduleKey: events.MODULE,
      entityRef: events.ref(conn.email_connection_id), actorUserId: actor.user_id || null,
      payload: { reason: allowance.reason, limit: allowance.limit, retry_at: allowance.retryAt },
    }).catch(() => { /* @silent:storage the throttle verdict is what matters, not its event */ });
    throw new AppError(
      "SEND_RATE_LIMIT",
      allowance.reason === "DAILY_LIMIT"
        ? `${conn.email_address} has reached its daily send limit of ${allowance.limit}. Sending resumes after midnight UTC. Raise the limit in Comms → Setup → Defaults and limits if the mail host allows more.`
        : `${conn.email_address} has reached its hourly send limit of ${allowance.limit}. Sending resumes at ${new Date(allowance.retryAt).toISOString().slice(11, 16)} UTC. This limit exists because most shared hosts suspend a mailbox that exceeds theirs.`,
      429,
      { retry_at: allowance.retryAt, limit: allowance.limit, reason: allowance.reason },
    );
  }

  // NEVER LET A USER'S MESSAGE BE SWALLOWED IN SILENCE.
  //
  // This is the path the incident actually travelled: a compose from a connected
  // IMAP/SMTP mailbox, relayed through a shared host that also hosted the
  // recipient's domain. The relay answered 250, filed the message into a local
  // mailbox on itself, and generated no bounce — so the product recorded a
  // successful send for a message nobody would ever receive.
  //
  // Only SMTP can be trapped this way. Graph and Gmail hand the message to the
  // provider's own API, which routes it; there is no relay in between to get
  // the destination wrong, so they are not checked.
  //
  // Placed in prepareSend because `send()` and `reply()` both come through here,
  // and a guard that covers one of two send paths is not a guard. It runs before
  // the allowance is spent and before anything is handed to the adapter.
  if (conn.provider === "imap_smtp" && conn.smtp_host && to) {
    try {
      await routeCheck.assertRoutable({ smtpHost: conn.smtp_host, to });
    } catch (err) {
      if (err && err.code === "MAIL_ROUTE_TRAPPED") {
        throw new AppError("MAIL_ROUTE_TRAPPED", err.message, 422, err.details || null);
      }
      /* @silent:parse the checker could not answer; sending as before is the
         defined fallback, and a broken guard must never block a real send */
    }
  }

  const messageId = origin.generateMessageId(conn.email_address);
  const headers = origin.buildOriginHeaders({
    tenantSlug: slug, userId: actor.user_id || null,
    sendPoint: sendPoint || "user.compose", connectionId: conn.email_connection_id,
  });
  return { messageId, headers, actor, sendPoint, to, subject };
}

/** Book-keeping every successful send does, whatever path produced it. */
async function afterSend(client, conn, prep) {
  await mailbox.recordSent(client, conn.email_connection_id, 1);
  if (conn.kind === "SHARED" || conn.kind === "DELEGATED") {
    await access.recordSentAs(client, {
      connectionId: conn.email_connection_id, actor: prep.actor,
      to: prep.to, subject: prep.subject, sendPoint: prep.sendPoint,
    });
  }
}

async function send(client, input = {}) {
  const { connectionId, to, cc, subject, html, text, actor = {}, sendPoint = null, slug = null } = input;
  const conn = await repo.getConnection(client, connectionId);
  if (!conn) throw new AppError("NOT_FOUND", "connection not found", 404);
  const prep = await prepareSend(client, conn, { actor, sendPoint, slug, to, subject });
  const adapter = await resolveAdapter(client, conn);
  let res;
  try {
    res = await adapter.sendEmail({
      to, cc, subject, bodyHtml: html, bodyText: text,
      messageId: prep.messageId, headers: prep.headers,
    });
  } catch (err) {
    throw explainSendError(err, conn);
  }
  await afterSend(client, conn, prep);
  await recordOutbound(client, conn, {
    ...res, to, subject, html, text,
    messageIdHeader: (res && res.messageIdHeader) || prep.messageId, sentVia: origin.SENT_VIA.PRAXIS,
    originUserId: actor.user_id || null, originSendPoint: prep.sendPoint || "user.compose",
  });
  await emitEvent(client, {
    eventTypeKey: events.SENT, moduleKey: events.MODULE,
    entityRef: events.ref(conn.email_connection_id), actorUserId: actor.user_id || null,
    payload: { to, subject },
  });
  return res;
}

/** Reply to a stored inbound message, keeping it in-thread. */
async function reply(client, input = {}) {
  const { connectionId, inboundId, html, text, actor = {}, sendPoint = null, slug = null } = input;
  const conn = await repo.getConnection(client, connectionId);
  if (!conn) throw new AppError("NOT_FOUND", "connection not found", 404);
  const original = await threadRepo.getMessage(client, actor.user_id || null, inboundId);
  if (!original) throw new AppError("NOT_FOUND", "message not found", 404);
  const subject = /^re:/i.test(original.subject || "") ? original.subject : `Re: ${original.subject || ""}`.trim();
  const prep = await prepareSend(client, conn, { actor, sendPoint, slug, to: original.from_address, subject });
  // Outlook's own headers, so the reply files under the same conversation in
  // the recipient's Outlook (MBX-04).
  const th = threading.outgoingThreadHeaders({ parent: original, subject });
  const headers = { ...prep.headers, ...outlookHeaders(th) };
  const adapter = await resolveAdapter(client, conn);
  let res;
  try {
    res = await adapter.createReply(original.external_message_id, {
      to: original.from_address, subject, bodyHtml: html, bodyText: text,
      references: original.references_header || [],
      inReplyTo: original.message_id_header || original.external_message_id,
      messageId: prep.messageId, headers,
    });
  } catch (err) {
    throw explainSendError(err, conn);
  }
  await afterSend(client, conn, prep);
  await recordOutbound(client, conn, {
    ...res, to: original.from_address, subject, html, text,
    threadId: original.email_thread_id || null,
    inReplyTo: th.inReplyTo, references: th.references, threadIndex: th.threadIndex,
    messageIdHeader: (res && res.messageIdHeader) || prep.messageId, sentVia: origin.SENT_VIA.PRAXIS,
    originUserId: actor.user_id || null, originSendPoint: prep.sendPoint || "user.compose",
  });
  await emitEvent(client, {
    eventTypeKey: events.SENT, moduleKey: events.MODULE,
    entityRef: events.msgRef(inboundId), actorUserId: actor.user_id || null,
    payload: { to: original.from_address, subject, in_reply_to: original.external_message_id },
  });
  return res;
}

/** Thread-Topic and Thread-Index as headers, for the ones `outgoingThreadHeaders` produced. */
function outlookHeaders(th) {
  const out = {};
  if (th && th.threadTopic) out["Thread-Topic"] = th.threadTopic;
  if (th && th.threadIndex) out["Thread-Index"] = th.threadIndex;
  return out;
}

/**
 * Keep our copy of an email that has left. As the system, whoever sent it: it is
 * written for every reader of the mailbox, those behind the company wall too
 * (ACC-09), and a refusal here would lose the only record of a sent email.
 */
const recordOutbound = (client, conn, m) => viewers.asSystem(client, (c) => storeOutbound(c, conn, m));

async function storeOutbound(client, conn, m) {
  // A sent message is a message like any other: it joins (or starts) a thread and
  // lands in SENT. Recording it here rather than waiting for the Sent-folder sync
  // means it appears immediately, and the dedup index absorbs the copy the sync
  // brings back a minute later.
  const to = Array.isArray(m.to) ? m.to : String(m.to || "").split(/[,;]\s*/).filter(Boolean);
  // The subject the person wrote: a sandbox send prefixes the stored one.
  const ruleSubject = m.threadSubject !== undefined ? m.threadSubject : m.subject;
  const threadIndex = threading.parseThreadIndex(m.threadIndex);

  // A reply belongs in the conversation it was written in, while its subject
  // is that conversation's. Computing the key again usually lands there, but
  // not when that conversation was keyed some other way (an Outlook thread
  // kept apart by the 14430 pass because it is linked to a record): the reply
  // would open a second thread beside the one the person was looking at. A
  // CHANGED subject is a new conversation, here as in the recipient's Outlook
  // (MBX-01): the Outlook rule decides, as for mail that arrives.
  const written = m.threadId
    ? await threadRepo.threadInConnection(client, m.threadId, conn.email_connection_id)
    : null;
  const stays = written && threading.sameSubject(written.subject, ruleSubject) ? written : null;
  const threadKey = stays ? null : (await conversationKeyFor(client, conn, {
    providerThreadId: m.providerThreadId,
    references: m.references, inReplyTo: m.inReplyTo, subject: ruleSubject,
    messageIdHeader: m.messageIdHeader || m.externalMessageId, externalMessageId: m.externalMessageId,
  }, { serverThreads: Boolean(m.providerThreadId) }, threadIndex)) || m.threadKey || m.externalMessageId;
  const thread = stays || await threadRepo.upsertThread(client, {
    email_connection_id: conn.email_connection_id,
    thread_key: threadKey,
    subject: threading.baseSubject(m.subject),
    participants: [conn.email_address, ...to].filter(Boolean).map((a) => String(a).toLowerCase()),
    first_message_at: new Date(), last_message_at: new Date(),
    message_count: 0,
  });
  if (m.entityRef) {
    // The message has already left, so a link that fails is reported and never
    // fails the send: the queue would deliver it a second time.
    await binding.linkWritten(client, {
      threadId: thread.email_thread_id, entityRef: m.entityRef, actor: { user_id: m.originUserId || null },
    }).catch((err) => {
      captureIfOurs(err, { route: "mail/outbox/link", extra: { thread_id: thread.email_thread_id } });
      logger.warn({ err, threadId: thread.email_thread_id }, "[mail] sent message not linked to its record");
    });
  }

  const fields = {
    email_thread_id: thread.email_thread_id,
    email_connection_id: conn.email_connection_id,
    email_identity_id: conn.email_identity_id,
    external_message_id: m.externalMessageId,
    message_id_header: m.messageIdHeader || null,
    // The id we wrote, when the provider sent under another: see thread.repo `sentUnder`.
    alt_message_ids: m.writtenAs && m.messageIdHeader && m.writtenAs !== m.messageIdHeader ? [m.writtenAs] : null,
    direction: "OUT",
    folder: "SENT",
    from_address: conn.email_address,
    to_address: to,
    cc_address: Array.isArray(m.cc) ? m.cc : [],
    bcc_address: Array.isArray(m.bcc) ? m.bcc : [],
    has_attachment: m.hasAttachment === true,
    subject: m.subject,
    // Our own serializer wrote this, but its quoted history is another party's
    // HTML, so it takes the same road as inbound: cleaned for the pane, kept
    // whole beside it. One rule for `body_html` is easier to hold than two.
    body_html: cleanHtml(m.html),
    body_html_original: m.html || null,
    body_policy: BODY_POLICY,
    body_text: m.text,
    sent_via: m.sentVia || null,
    origin_user_id: m.originUserId || null,
    origin_send_point: m.originSendPoint || null,
    // What a reply to this is looked up by, and what Praxis's next reply
    // continues (MBX-04).
    in_reply_to: m.inReplyTo || null,
    references_header: threading.normaliseReferences(m.references),
    thread_index: threadIndex ? threadIndex.value : null,
    thread_index_guid: threadIndex ? threadIndex.guid : null,
    received_at: new Date(),
  };
  const row = await threadRepo.insertMessage(client, fields);
  if (row) {
    // §9.6 archives "every message, in and out". Outbound is the half that
    // matters most to an auditor asking what we told a client and when, so it
    // is archived at the moment of record and, like ingest, is allowed to fail
    // the operation rather than leave a hole in the chain.
    //
    // The fields go in with the ids, for the reason given in ingestMessage:
    // RETURNING alone sealed every sent message with no recipient and no body.
    await triageHooks.onMessageSent(client, { ...fields, ...row, thread_id: thread.email_thread_id });
    await threadRepo.refreshThreadCounts(client, thread.email_thread_id);
    await threadRepo.seedStateForMembers(client, row.email_message_id, conn.email_connection_id);
    // Written from the mailbox, to a client or quoting a request: the copy the
    // Sent folder brings back later is this row, so it is matched here or never.
    await autoLink(client, {
      threadId: thread.email_thread_id, messageId: row.email_message_id, direction: "OUT",
      fromAddress: conn.email_address, toAddresses: to, subject: m.subject, bodyText: m.text,
    });
    if (m.originUserId) {
      await threadRepo.setThreadRead(client, m.originUserId, thread.email_thread_id, true).catch(() => {
        /* @silent:storage the sender having "read" their own send is a nicety */
      });
    }
  }
  return row;
}

/**
 * Keep a copy of an answer in the conversation it answers, when it left from
 * another mailbox (MAI-14).
 *
 * The message itself is in the Sent of the mailbox it left from, as in Outlook.
 * Without the copy, colleagues who read info@ would see a question nobody
 * answered, answer it again, and be reminded of it after 48 hours. A changed
 * subject is a new conversation, here as everywhere (MBX-01), so no copy.
 *
 * The message has already left: a copy that fails is reported and never fails
 * the send, or the queue would deliver it a second time.
 */
async function keepInConversation(client, conn, { threadId, messageId, subject }) {
  try {
    const thread = await threadRepo.getThreadById(client, threadId);
    if (!thread || thread.email_connection_id === conn.email_connection_id) return null;
    if (!threading.sameSubject(thread.subject, subject)) return null;
    const copy = await threadRepo.copyMessageInto(client, messageId, thread);
    if (!copy) return null;
    await threadRepo.refreshThreadCounts(client, thread.email_thread_id);
    await threadRepo.seedStateForMembers(client, copy.email_message_id, thread.email_connection_id);
    if (copy.origin_user_id) await threadRepo.setThreadRead(client, copy.origin_user_id, thread.email_thread_id, true);
    return copy;
  } catch (err) {
    captureIfOurs(err, { route: "mail/outbox/copy", extra: { thread_id: threadId } });
    logger.warn({ err, threadId }, "[mail] answer from another mailbox not copied into its conversation");
    return null;
  }
}

// ── OAuth providers (Microsoft 365 + Google Gmail) ──
// One flow, parameterised by provider. Each entry supplies its IdP helper, a
// state `purpose` tag, the path its consent redirect MUST come back to, and a
// probe adapter to resolve the mailbox address.
const OAUTH = {
  microsoft_graph: {
    idp: msOAuth, purpose: "ms_oauth", callbackPath: "/oauth/microsoft/callback",
    probe: (tok) => new MicrosoftGraphProvider({ getAccessToken: async () => tok }),
  },
  google_gmail: {
    idp: googleOAuth, purpose: "gg_oauth", callbackPath: "/oauth/google/callback",
    probe: (tok) => new GmailProvider({ getAccessToken: async () => tok }),
  },
};

/**
 * Refuse a redirect URI that does not point at the callback — BEFORE anybody is
 * sent to the provider.
 *
 * ── THE FAILURE THIS REPLACES ───────────────────────────────────────────────
 *
 * A deployment had its Microsoft redirect URI configured as the `/start`
 * endpoint rather than `/callback`. Everything about that looks fine right up
 * until it is far too late: consent is requested normally, the provider's
 * sign-in page renders, the operator types their password and approves — and
 * only THEN does the provider redirect the browser to the address it was
 * given. `/start` sits behind `authMiddleware` (a consent flow is a write, so
 * it must), and a provider redirect is a bare browser GET carrying no session,
 * so what the operator got for their password was a raw JSON body:
 *
 *   {"error":{"code":"AUTH_REQUIRED","message":"Authorization header missing"}}
 *
 * That names nothing they can act on. It does not say which URL was wrong, or
 * that a URL was wrong at all, and it arrives on a screen belonging to neither
 * this product nor Microsoft. `/callback` is mounted ABOVE `authMiddleware`
 * precisely so it can receive that redirect — the misconfiguration was simply
 * pointing at the one endpoint that structurally cannot serve it.
 *
 * ── WHY IT IS CHECKED HERE ──────────────────────────────────────────────────
 *
 * This is the last moment we hold the value and the first moment we know which
 * provider it is for, and it is before the redirect — so the operator is told
 * in the connect dialog, having typed nothing and consented to nothing, rather
 * than after handing their credentials to a flow that could never complete.
 * The check cannot fix the OTHER half (the provider's own app registration has
 * to carry the same URI), but a deployment whose stored value is right and
 * whose registration is wrong fails at the provider with its own named error
 * — AADSTS50011 — which at least says what it is.
 *
 * A DERIVED redirect URI always ends in the callback path, so this only ever
 * fires on a value somebody configured by hand.
 */
function assertRedirectUriIsCallback(provider, redirectUri, callbackPath) {
  let pathname;
  try {
    ({ pathname } = new URL(String(redirectUri)));
  } catch {
    /* @silent:parse an unparseable URI is reported below as the
       misconfiguration it is, with the offending value named */
    pathname = null;
  }
  if (pathname && pathname.replace(/\/+$/, "").endsWith(callbackPath)) return;
  throw new AppError(
    "OAUTH_REDIRECT_MISCONFIGURED",
    `The sign-in return address configured for ${provider} is "${redirectUri}", which does not end in `
      + `"${callbackPath}". A provider sends people back to that address AFTER they have signed in, and `
      + "only the callback endpoint can receive them. Every other route requires a session the return "
      + "visit does not carry, so the sign-in would fail at the last step with an authorisation error. "
      + "Correct it in Platform Console → Integrations (or the deployment's redirect-URI environment "
      + "variable, which is used when that field is blank), and register the SAME address with the "
      + "provider. Leaving both blank is also valid: the address is then derived correctly on its own.",
    500,
    { provider, redirect_uri: String(redirectUri), expected_suffix: callbackPath },
  );
}

/**
 * Step 1: return the provider consent URL. State is a signed JWT binding the
 * provider + tenant slug + initiating user + redirect (CSRF + tenant pinning).
 *
 * ── AND WHAT KIND OF MAILBOX IS BEING CONNECTED ─────────────────────────────
 *
 * `kind`, `catalogue_key` and `department` ride in the state for the same
 * reason the tenant slug does: the callback arrives as a bare browser redirect
 * from Microsoft, with no session, no body and no way to ask the operator
 * anything. Whatever `completeOAuth` needs to classify the mailbox it has to
 * have been TOLD before the redirect, and the state is the only channel that
 * survives the round trip — signed, so a consent begun for `operations@` cannot
 * be replayed into somebody's personal mailbox by editing a query string.
 */
async function startOAuth(client, provider, {
  slug, redirectUri, display_name = null, actor = {},
  kind: rawKind = null, catalogue_key = null, department = null,
  make_default = false,
}) {
  const o = OAUTH[provider];
  if (!o) throw new AppError("PROVIDER_UNSUPPORTED", `Unknown OAuth provider '${provider}'`, 400);
  // P4: "kept and tested but gated off — SERVER-SIDE, not only in the UI." The
  // gate used to sit on `connect()` alone, which the OAuth path does not go
  // through: it inserts its connection directly in `completeOAuth`. So hiding
  // the two buttons was in fact the only thing standing between a caller and a
  // half-supported provider, and a POST from a console or a stale tab walked
  // straight past it. Asked HERE as well so a disabled provider is refused
  // before anyone is redirected to Microsoft, rather than after they have
  // consented and come back.
  await assertProviderEnabled(client, provider);
  // Both adapters resolve their credentials from the platform vault (env as
  // the fallback), so these are async.
  if (!(await o.idp.isConfigured())) throw new AppError("NOT_CONFIGURED", `${provider} OAuth is not configured`, 400);
  if (!slug || !redirectUri) throw new AppError("VALIDATION_ERROR", "slug and redirectUri are required", 422);
  // Before the consent URL is built, so a misconfigured return address is a
  // sentence in the connect dialog rather than a raw 401 the operator meets
  // after they have already typed their password at the provider.
  assertRedirectUriIsCallback(provider, redirectUri, o.callbackPath);
  const kind = rawKind === "SHARED" ? "SHARED" : "PERSONAL";
  // `make_default` rides in the state for the same reason `kind` does: the
  // callback cannot ask. It only means anything for a person's own mailbox.
  const state = jwt.sign(
    {
      purpose: o.purpose, provider, slug, user_id: actor.user_id || null,
      display_name, redirectUri,
      kind,
      catalogue_key: kind === "SHARED" ? catalogue_key || null : null,
      department: kind === "SHARED" ? department || null : null,
      make_default: kind === "PERSONAL" && make_default === true,
    },
    config.JWT_ACCESS_SECRET, { expiresIn: OAUTH_STATE_TTL },
  );
  return { url: await o.idp.authorizeUrl({ state, redirectUri }) };
}

/**
 * What kind of mailbox a consent flow was for, read back WITHOUT throwing.
 *
 * Only ever used to decide which tab the browser lands on after the redirect,
 * including the failure path, where the whole point is that something already
 * went wrong and a second exception would replace a useful error message with a
 * useless one. It verifies the signature — an unverified `jwt.decode` would let
 * a crafted state steer the redirect — and answers `null` for anything it
 * cannot read. Nothing is authorised on the strength of it.
 */
function readOAuthStateKind(state) {
  try {
    const claims = jwt.verify(state, config.JWT_ACCESS_SECRET);
    return claims && claims.kind === "SHARED" ? "SHARED" : "PERSONAL";
  } catch {
    /* @silent:parse an unreadable or expired state has a defined fallback —
       no hint — and the caller only wants one to choose a tab with */
    return null;
  }
}

/**
 * Step 0 for organisations that need it: the Entra admin-consent URL.
 *
 * When a customer's Microsoft 365 tenant forbids user consent, the ordinary
 * flow dies at Microsoft with AADSTS65001/90094 (`MS_CONSENT_REQUIRED`), and no
 * amount of retrying by the operator changes that — only their M365
 * administrator pressing Accept can. This mints the v2 adminconsent URL for
 * them to open; Entra records tenant-wide consent for the app in THEIR
 * directory, then returns to our dedicated callback, which carries only a
 * yes/no — there is no code to exchange on this flow.
 *
 * The state carries its own purpose (`ms_adminconsent`), so it can neither be
 * replayed into a mailbox connection nor confused with one.
 */
async function microsoftAdminConsent(client, { slug, redirectUri, actor = {} }) {
  await assertProviderEnabled(client, "microsoft_graph");
  const creds = await msOAuth.credentials();
  if (!creds.client_id || !creds.client_secret) {
    throw new AppError("NOT_CONFIGURED", "microsoft_graph OAuth is not configured", 400);
  }
  if (!slug || !redirectUri) throw new AppError("VALIDATION_ERROR", "slug and redirectUri are required", 422);
  assertRedirectUriIsCallback("microsoft_graph", redirectUri, "/oauth/microsoft/admin-consent/callback");
  const state = jwt.sign(
    { purpose: "ms_adminconsent", provider: "microsoft_graph", slug, user_id: actor.user_id || null, redirectUri },
    config.JWT_ACCESS_SECRET,
    { expiresIn: OAUTH_STATE_TTL },
  );
  return {
    url: msOAuth.adminConsentUrl({
      tenant: creds.tenant, clientId: creds.client_id, redirectUri, scopes: creds.scopes, state,
    }),
  };
}

/** Step 2: exchange the code, resolve the mailbox, upsert the connection, store
 *  the token bundle in the vault. Runs on the tenant DB resolved from the host. */
async function completeOAuth(client, provider, { code, state, slug, webhookUrl }) {
  const o = OAUTH[provider];
  if (!o) throw new AppError("PROVIDER_UNSUPPORTED", `Unknown OAuth provider '${provider}'`, 400);
  // Again here, and not redundantly: this is the function that WRITES the
  // connection row, and an OAuth state token is valid for its whole TTL — so a
  // consent flow begun while the provider was enabled would otherwise land a
  // mailbox after an administrator turned it off.
  await assertProviderEnabled(client, provider);
  let claims;
  try { claims = jwt.verify(state, config.JWT_ACCESS_SECRET); } catch { throw new AppError("BAD_STATE", "invalid or expired OAuth state", 400); }
  if (claims.purpose !== o.purpose || claims.provider !== provider) throw new AppError("BAD_STATE", "wrong state purpose/provider", 400);
  if (slug && claims.slug && slug !== claims.slug) throw new AppError("TENANT_MISMATCH", "OAuth state is for a different tenant", 400);

  const tokens = await o.idp.exchangeCode({ code, redirectUri: claims.redirectUri });
  const expires_at = Date.now() + (Number(tokens.expires_in) || 3600) * 1000;

  const who = await o.probe(tokens.access_token).verify();
  if (!who.ok || !who.email) throw new AppError("OAUTH_PROBE_FAILED", who.error || "could not read mailbox", 502);

  // A SHARED mailbox is a team address, not the consenting person's own — so it
  // is born SHARED, ownerless, and the operator gets it as a MANAGER grant
  // rather than as `owner_user_id`.
  const kind = claims.kind === "SHARED" ? "SHARED" : "PERSONAL";
  const ownerUserId = kind === "SHARED" ? null : claims.user_id || null;

  // Publish CONNECTED only with its encrypted credential and classification.
  // Provider network calls stay outside this transaction.
  const connected = await atomically(client, async () => {
    let conn = await repo.findByAddress(client, who.email, provider);
    const isNew = !conn;
    // No "you already have a personal mailbox" refusal: a person may connect
    // several (14780). Re-consenting to a mailbox they already own is still the
    // way to refresh a stale token, and lands on the `else` branch below.
    if (!conn) {
      conn = await repo.insertConnection(client, {
        email_address: who.email, provider, display_name: claims.display_name || null,
        owner_user_id: ownerUserId,
        // Stamped on the INSERT, not by `classify` a statement later: 10723
        // gives `kind` a DEFAULT of 'PERSONAL', so a team address inserted
        // without it is for a moment somebody's private mailbox. Same reasoning
        // as `connect()` (tests/unit/mail-shared-mailbox-kind.test.js).
        kind,
        status: "CONNECTED", token_expires_at: new Date(expires_at),
      });
    } else {
      await repo.updateConnection(client, conn.email_connection_id, { status: "CONNECTED", archived_at: null, last_error: null, token_expires_at: new Date(expires_at) });
      // Never onto a team address: `owner_user_id` on a SHARED mailbox is what
      // "this is one person's mailbox" means, and claiming operations@ for
      // whoever happened to reconnect it is how a team address quietly becomes
      // somebody's personal one.
      if (kind !== "SHARED") await repo.claimConnectionIfUnowned(client, conn.email_connection_id, claims.user_id);
    }

    const secret_key = secretKeyFor(conn.email_connection_id);
    await settings.put(client, {
      section: settings.SECRET_SECTION, key: secret_key,
      value: { provider, key_name: "MAIL_CONN", secret: JSON.stringify({ access_token: tokens.access_token, refresh_token: tokens.refresh_token, expires_at }) },
      actor: { user_id: claims.user_id || null },
    });
    await repo.updateConnection(client, conn.email_connection_id, { secret_key });
    // Stamp WHAT this mailbox is — the team slot it fills, its department, its
    // visibility, and (for a shared one) the MANAGER grant that lets the person
    // who just set it up add anybody else to it. `connect()` does exactly this
    // for the password path; the OAuth path wrote a transport row and stopped,
    // which is why a mailbox connected here never appeared against its catalogue
    // slot and had no members at all.
    //
    // ON THE INSERT ONLY. A mailbox that already exists has already been
    // classified, and re-stamping it here would let a RECONNECT rewrite what the
    // mailbox IS: a personal mailbox reconnected through the shared chooser would
    // silently become a team address (exposing one person's correspondence to
    // whoever holds the slot), and a team address reconnected through the
    // personal one would lose its catalogue slot and department. Converting a
    // personal mailbox into a shared one is a deliberate, audited action —
    // `mailbox.handover` — and must not be reachable by picking the other button.
    if (isNew) {
      await mailbox.classify(client, conn.email_connection_id, {
        kind,
        catalogueKey: kind === "SHARED" ? claims.catalogue_key || null : null,
        department: kind === "SHARED" ? claims.department || null : null,
        actor: { user_id: claims.user_id || null },
      });
    }
    // "Which mailbox do I send from by default" is a question about a person's
    // own mailboxes. A team address is not one of them.
    if (kind !== "SHARED") {
      await repo.ensureDefaultConnection(client, claims.user_id);
      // Ticked "Make this my default" before going to Microsoft or Google.
      if (claims.make_default === true && claims.user_id) {
        await repo.setDefaultConnection(client, conn.email_connection_id, claims.user_id);
      }
    }
    return conn;
  });
  await setupPush(client, connected.email_connection_id, provider, { webhookUrl }).catch(() => { /* @silent:storage push optional; polling covers it */ });
  return { email_connection_id: connected.email_connection_id, email_address: who.email, provider, status: "CONNECTED", kind };
}

/** Best-effort push registration after connect. Graph → change subscription to our
 *  webhook; Gmail → Cloud Pub/Sub watch (only if GOOGLE_PUBSUB_TOPIC is set).
 *  Failures are swallowed by the caller — delta polling remains the safety net. */
async function setupPush(client, connId, provider, { webhookUrl } = {}) {
  const conn = await repo.getConnection(client, connId);
  const adapter = await resolveAdapter(client, conn);
  if (provider === "microsoft_graph" && webhookUrl) {
    const sub = await adapter.subscribe({ notificationUrl: webhookUrl, clientState: connId });
    if (sub) await repo.updateConnection(client, connId, { push_subscription_id: sub.subscriptionId, push_expires_at: sub.expiresAt ? new Date(sub.expiresAt) : null });
  } else if (provider === "google_gmail" && config.GOOGLE_PUBSUB_TOPIC) {
    const w = await adapter.watch({ topicName: config.GOOGLE_PUBSUB_TOPIC });
    const patch = { push_subscription_id: w.subscriptionId, push_expires_at: w.expiresAt || null };
    if (w.historyId) patch.sync_cursor = { history_id: String(w.historyId) };
    await repo.updateConnection(client, connId, patch);
  }
}

/** Renew push subscriptions nearing expiry (Graph ~3d, Gmail ~7d). Worker-driven. */
async function renewSubscriptions(client) {
  const due = await repo.listRenewable(client, 24);
  const results = [];
  for (const conn of due) {
    try {

      const adapter = await resolveAdapter(client, conn);

      const r = await adapter.renewSubscription(conn.push_subscription_id, { clientState: conn.email_connection_id });

      // A renewal can hand back a NEW subscription: Graph replaces an
      // Inbox-only one with one on every folder (see the adapter).
      const patch = {};
      if (r && r.expiresAt) patch.push_expires_at = new Date(r.expiresAt);
      if (r && r.subscriptionId && r.subscriptionId !== conn.push_subscription_id) patch.push_subscription_id = r.subscriptionId;
      if (Object.keys(patch).length) await repo.updateConnection(client, conn.email_connection_id, patch);
      results.push({ connection: conn.email_connection_id, ok: true });
    } catch (err) {
      results.push({ connection: conn.email_connection_id, error: err.message });
    }
  }
  return { renewed: results.length, results };
}

/** The project in the name of a Google topic or subscription (`projects/<project>/…`). */
const googleProject = (name) => (/^projects\/([^/]+)\//.exec(name) || [])[1] || null;

/** Gmail Cloud Pub/Sub push → sync the mailbox named in the decoded payload. */
async function handleGmailNotification(client, body, ctx = {}) {
  const dataB64 = body && body.message && body.message.data;
  if (!dataB64) return { ignored: true };
  // G-6: a push names the subscription it came through, never the topic:
  // `projects/<project>/subscriptions/<name>`, while GOOGLE_PUBSUB_TOPIC is
  // `projects/<project>/topics/<name>`. What the two share is the project, and a
  // push from another one is dropped before any decode or lookup. (The topic was
  // looked for inside the subscription, where it can never be: every real notice
  // was acknowledged and dropped.)
  const subscription = (body && body.subscription) || "";
  if (config.GOOGLE_PUBSUB_TOPIC && subscription && googleProject(subscription) !== googleProject(config.GOOGLE_PUBSUB_TOPIC)) {
    logger.warn({ subscription }, "[mail] a Google notice from another project than GOOGLE_PUBSUB_TOPIC was ignored");
    return { ignored: true };
  }
  let payload;
  try { payload = JSON.parse(Buffer.from(dataB64, "base64").toString("utf8")); } catch { return { ignored: true }; }
  const conn = await repo.findByAddress(client, payload.emailAddress, "google_gmail");
  if (!conn) return { ignored: true };
  if (await queueSync(ctx)) return { queued: true };
  return syncConnection(client, conn.email_connection_id, ctx);
}

/**
 * Hand a webhook's sync to the worker and answer at once.
 *
 * Microsoft expects a notification answered within three seconds and slows or
 * drops the subscription of an endpoint that does not; Pub/Sub redelivers one
 * not acknowledged in time. A sync that reads six folders, or a first read
 * resuming its next five hundred messages, is minutes. The per-tenant job id
 * folds a burst of notifications into one sync, the same id the scheduler and
 * IMAP IDLE use. False when there is no worker queue to hand it to (a request
 * without tenant meta, a test), and the caller syncs inline as it always did.
 */
async function queueSync(ctx = {}) {
  const meta = ctx.tenantMeta;
  if (!meta || !meta.db_name) return false;
  try {
    const { enqueue } = require("../../../jobs/queue-producer");
    await enqueue("mail-sync", "sync", { tenantMeta: meta, env: "live" },
      { jobId: `mailsync:${meta.db_name}:live`, removeOnComplete: true, removeOnFail: 100 });
    return true;
  } catch (err) {
    logger.warn({ err }, "[mail] could not queue a webhook sync; syncing inline");
    return false;
  }
}

const startMicrosoftOAuth = (client, opts) => startOAuth(client, "microsoft_graph", opts);
const completeMicrosoftOAuth = (client, opts) => completeOAuth(client, "microsoft_graph", opts);
const startGoogleOAuth = (client, opts) => startOAuth(client, "google_gmail", opts);
const completeGoogleOAuth = (client, opts) => completeOAuth(client, "google_gmail", opts);

/** Graph webhook notifications → sync the affected connections now. `clientState`
 *  we set at subscribe time is the connection id; fall back to a full sync. */
async function handleGraphNotification(client, body, ctx = {}) {
  const notes = (body && body.value) || [];
  const ids = new Set(notes.map((n) => n.clientState).filter(Boolean));
  const results = [];
  if (ids.size) {
    for (const id of ids) {
      // G-6: `clientState` is the connection id we set at subscribe time. Only
      // sync ids that resolve to a real, connected mailbox in THIS tenant — a
      // forged clientState (or a stale one) is skipped instead of triggering
      // work. The per-tenant DB scopes the lookup, so this also proves the
      // connection belongs here. Best-effort: a bad id never aborts the batch.
      let conn = null;
      try { conn = await repo.getConnection(client, id); } catch { /* @silent:storage — a stale/forged connection id in a batch is skipped, not fatal */ }
      if (!conn || conn.status !== "CONNECTED") continue;
      if (await queueSync(ctx)) return { notified: notes.length, queued: true };
      results.push(await syncConnection(client, conn.email_connection_id, ctx));
    }
  }
  return { notified: notes.length, synced: results.length, results };
}

/** Link the conversation to the record it is about when that is certain, and
 *  suggest it when it is not (binding.service). Never throws into the sync
 *  loop or a send; a failure is reported, because one that nobody hears about
 *  looks exactly like mail that matches nothing. */
async function autoLink(client, args) {
  try {
    await binding.suggestOnIngest(client, args);
  } catch (err) {
    captureIfOurs(err, { route: "mail/binding/suggest", extra: { thread_id: args.threadId } });
    logger.warn({ err, threadId: args.threadId }, "[mail] conversation not matched to a record");
  }
}

/**
 * Whose mail is read. HTTP sends no actor and names the signed-in person itself
 * (`user_id`, set by the controller). Through the assistant the question is the
 * model's, so a `user_id` in it is a claim, not a caller, and is not read.
 */
const readerOf = (userId, actor) => (actor ? actor.user_id : userId) || null;

/**
 * Legacy flat message list, kept for the AI catalogue and the 360 timeline.
 *
 * `actor` is the third argument because that is what both AI adapters pass
 * (see action-registrar), and when there is one it is the ONLY word on whose
 * mail this is (`readerOf`), so this read is scoped to the caller whether it
 * arrives over HTTP or through the copilot. `listThreads` applies both the
 * mailbox-access and the visibility predicate, and a null user id matches no
 * mailbox, which is the fail-closed direction.
 */
const listThread = (client, q = {}, actor = null) =>
  threadRepo.listThreads(client, readerOf(q.user_id, actor), {
    connectionId: q.connection_id, limit: q.limit, before: q.before,
  });
const getMessage = (client, id, userId = null) => threadRepo.getMessage(client, userId, id);
/** Mark a message read locally AND propagate to the mail server (G-3). The
 *  adapter's markAsRead is best-effort — a live mailbox must reflect the state,
 *  but a transient provider failure must never block the local read flip. */
async function markRead(client, id, actorUserId = null) {
  const msg = await threadRepo.getMessage(client, null, id);
  if (!msg) throw new AppError("NOT_FOUND", "message not found", 404);
  if (msg.email_connection_id && msg.external_message_id) {
    try {
      const conn = await repo.getConnection(client, msg.email_connection_id);
      if (conn && conn.status === "CONNECTED") {
        const adapter = await resolveAdapter(client, conn);
        await adapter.markAsRead(msg.external_message_id);
      }
    } catch (err) {
      // server mark is best-effort; still record the local read state
      try {
        logger.warn({ err, id }, "[mail] markAsRead propagation skipped");
      } catch { /* @silent:teardown — logging a warn must never mask the original error */ }
    }
  }
  return threadRepo.setThreadRead(client, actorUserId, msg.email_thread_id, true).then(() => ({ email_message_id: id, is_read: true }));
}
const listAttachments = (client, id) => repo.listAttachments(client, id);
/**
 * Mail timeline for a client (Phase 3 CRM). Accepts a client id or an entity_ref.
 *
 * Scoped to the caller for the same reason as `listThread`: this is the read
 * that puts correspondence on a screen OUTSIDE the mailbox, which makes it the
 * easiest place in the product to be shown a thread you were never meant to see
 * (§9.10 criterion 7 names the client timeline explicitly). `actor` is the AI
 * adapter's third argument; `args.user_id` is the HTTP caller's.
 */
const clientTimeline = (client, { client_id, entity_ref, limit, user_id } = {}, actor = null) =>
  threadRepo.timelineByEntity(client, entity_ref || `client:${client_id}`, {
    limit, userId: readerOf(user_id, actor),
  });

/** Manually attach a message to any entity (e.g. 'dossier:<id>' or 'client:<id>'). */
async function linkEntity(client, { inboundId, entity_ref }) {
  if (!inboundId || !entity_ref) throw new AppError("VALIDATION_ERROR", "inboundId and entity_ref are required", 422);
  // Bind the CONVERSATION, not the single message: a dossier reference in one
  // reply is about the whole exchange, and binding message-by-message is how half
  // a thread ends up on a client's timeline.
  const msg = await threadRepo.getMessage(client, null, inboundId);
  const threadId = (msg && msg.email_thread_id) || inboundId;
  await threadRepo.updateThread(client, threadId, { entity_ref });
  return { email_thread_id: threadId, entity_ref };
}

module.exports = {
  listIdentities, listSent, listInbox, updateIdentity, upsertIdentity, archiveIdentity,
  listConnections, setDefaultMailbox, connect, updateImapConnection, testConnection, syncConnection, putRightUnreached, send, reply, listThread, getMessage, markRead, listAttachments,
  clientTimeline, linkEntity, autodiscover, searchRecipients, allowedRecipientSources,
  listConnectMethods, readOAuthStateKind,
  startMicrosoftOAuth, completeMicrosoftOAuth, microsoftAdminConsent, handleGraphNotification,
  startGoogleOAuth, completeGoogleOAuth, handleGmailNotification, renewSubscriptions,
  // Exported for the send-queue flusher, which injects them rather than
  // importing this module — outbox.service must stay loadable, and testable,
  // without dragging in every provider adapter.
  resolveAdapter, recordOutbound, keepInConversation, explainSendError,
  // The one-time re-sort (MBX-03), for its test and the read-only plan script.
  resortConversations,
  repairUnknownSenders,
  // Exported for its test: the third refused sign-in reaches Faults as the
  // organisation's own setting (tests/unit/tell-tenant.test.js).
  syncFailed,
  // Exported for its test: what a synced message's files become in the
  // Library (tests/unit/mail-attachments-library.test.js).
  _internals: { persistAttachments },
};
