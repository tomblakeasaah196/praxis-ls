/**
 * Email service — per-tenant, PER-PURPOSE SYSTEM-EMAIL sender (nodemailer).
 *
 * There is NO single generic sender. Each sending purpose (BILLING / DOCUMENTS /
 * NOTIFICATIONS / SUPPORT) has its OWN verified identity in `email_identity`
 * (From address + name + domain + SMTP host, SPF/DKIM/DMARC). A module declares
 * its `purpose` when sending; the identity resolves the From + transport host.
 *
 * Resolution (tenant-first, platform-fallback, env last — BUILD_CONVENTIONS §7):
 *   From + host  ← email_identity(purpose) → settings "email".default
 *                → PLATFORM mail.fallback (deploy-wide sender, see
 *                  src/services/platform/mail-fallback.service.js) → env
 *   auth creds   ← settings "email".default (smtp_user/pass) → fallback → env
 *
 * Why a fallback: tenants who have NOT configured their own mail (no identity,
 * no SMTP, DNS not pointed at us) must still receive OTPs, invites, invoices and
 * notifications. Those SYSTEM emails fall back to a Praxis-owned sender
 * (no-reply@praxisls.com / support@praxisls.com) sent through the deploy-wide
 * SMTP, so nothing silently fails. This is distinct from the second config —
 * the per-user MAILBOX (their company-domain professional address, inbound +
 * outbound) which lives in email_connection and is handled by src/modules/mail.
 * See doc/EMAIL_TWO_CONFIGS.md.
 *
 * `send` needs the tenant client to resolve these (the fallback itself is
 * platform-wide and independent of the tenant client).
 */
"use strict";

const { config } = require("../config/env");
const { logger } = require("../config/logger");
const { getSetting } = require("../shared/config/settings");
const settingService = require("../modules/security/setting/setting.service");
const emailRepo = require("./email.repo");
const { mapSmtpError, isSmtpError } = require("../modules/mail/mail/smtp-error.map");
const sendPoints = require("../modules/mail/mail/sendpoint.service");
const routeCheck = require("../modules/mail/deliverability/route-check");
const origin = require("../modules/mail/mail/origin");
const mailFallback = require("./platform/mail-fallback.service");
const registry = require("./tenant/registry.service");
const entitlement = require("./platform/entitlement.service");
const { smtpTimeouts } = require("../shared/mail/smtp-timeouts");
const { AppError } = require("../utils/errors");
const { systemEmail } = require("@praxis/shared");
const metrics = require("../shared/observability/metrics");

const fmtFrom = (id) => (id.from_name ? `"${id.from_name}" <${id.from_address}>` : id.from_address);

/**
 * The tenant's own server is set up and nothing says who the mail is from.
 * Named so the admin can act on it: the fix is a field on one screen.
 */
const FROM_MISSING = {
  code: "MAIL_FROM_MISSING",
  message:
    "Your own mail server is set up but has no From address, and its sign-in is not an email address. "
    + "Add a From address in Comms, Setup, System Email.",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The organisation a fallback-tier email is sent for: its name (trading name,
 * the one people know it by, else its legal name) and its public contact
 * email. The corporate entity named by the send, else the oldest active one,
 * which is the same default the invite email and the signature use.
 * Null when nothing is on file or the read fails: the fallback's own name and
 * reply-to then answer, so a missing profile never stops an OTP.
 */
async function organisationSender(client, entityId = null) {
  // A malformed id would make Postgres raise, and a raised query inside the
  // caller's transaction poisons it, so it is dropped here rather than caught.
  if (entityId && !UUID.test(String(entityId))) entityId = null;
  try {
    const { rows } = await client.query(
      entityId
        ? "SELECT trading_name, legal_name, email FROM corporate_entity WHERE entity_id = $1"
        : `SELECT trading_name, legal_name, email FROM corporate_entity
            WHERE is_active IS DISTINCT FROM false ORDER BY created_at LIMIT 1`,
      entityId ? [entityId] : [],
    );
    const row = rows && rows[0];
    if (!row) return null;
    const name = String(row.trading_name || "").trim() || String(row.legal_name || "").trim() || null;
    const email = systemEmail.isEmailAddress(row.email) ? String(row.email).trim() : null;
    return name || email ? { name, email } : null;
  } catch {
    /* @silent:storage the organisation's name only decorates the sender; an
       unreadable profile falls back to the Praxis name and must not fail an OTP. */
    return null;
  }
}

/** Resolve From, SMTP transport and reply-to for a purpose. */
async function resolveMail(client, { purpose = "NOTIFICATIONS", moduleKey = null, sendPoint = null, entityId = null } = {}) {
  let identity = null;
  let settings = {};
  let encPass = null;
  let sendPointWhy = null;
  let sendPointSource = null;
  if (client) {
    // PR-0: a SEND POINT is the most specific answer there is — it names the
    // exact thing being sent ("invoice.issued") rather than a broad purpose, and
    // it can differ per corporate entity so a group sends each company's invoices
    // from that company's address. Asked first; everything below is unchanged and
    // still answers when no binding exists.
    if (sendPoint) {
      const r = await sendPoints.resolve(client, { sendPointKey: sendPoint, entityId });
      sendPointWhy = r.why;
      sendPointSource = r.source;
      if (r.identity) identity = r.identity;
    }
    // WS-E3: a sender BOUND to this section wins; else the legacy purpose-label
    // match (a sender whose own `purpose` equals the key). Then the fallback chain.
    if (!identity) {
      identity = purpose
        ? (await emailRepo.identityForSection(client, purpose)) || (await emailRepo.identityFor(client, purpose))
        : null;
    }
    settings = (await getSetting(client, "email", "default", {})) || {};
    // SMTP password now lives ENCRYPTED in the integration_secret vault; the
    // legacy plaintext settings.smtp_pass is kept only as a back-compat fallback.
    encPass = await settingService.readSecret(client, "email_smtp_pass");
  }
  // ── TIERS: a transport is resolved WHOLE, or not at all ────────────────────
  //
  // A tier answers the entire question — host, port, credentials AND sender —
  // or it does not answer. Nothing is ever borrowed across the boundary.
  //
  // It used to be that host and From fell back together (correctly, for the
  // deliverability reason below) while smtp_user/smtp_pass had a chain of their
  // own: `settings → fallback → env`. Two configurations that occur constantly
  // therefore authenticated to one server with a different server's credentials:
  //
  //   • the tenant saved an SMTP username/password but no host → the Praxis
  //     relay, reached with the TENANT's credentials;
  //   • the tenant has an email_identity carrying smtp_host but never filled in
  //     the `email.default` settings → the TENANT's host, reached with the
  //     PRAXIS RELAY's credentials.
  //
  // Both surface as a 535 the admin cannot act on, because the screen shows the
  // credentials they typed while the rejection came from a host they never
  // named. `smtp_port` split the same way (identity's host, settings' port),
  // and the port is what decides `secure` down in transportFrom.
  //
  // Deliverability is why the tiers exist at all: a tenant-domain From
  // (billing@acme.cm) sent through the deploy relay fails SPF/DKIM/DMARC. A
  // tenant that has not set up their own host has not verified their domain
  // either, so on the fallback transport the From must be the Praxis one. Only
  // once the tenant supplies their own SMTP host do we trust their From.
  const settingsFrom = settings.from ? systemEmail.formatFrom(settings.from, settings.from_name) : null;
  const tenantFrom = (identity && fmtFrom(identity)) || settingsFrom || null;
  const tenantReply = (identity && identity.reply_to) || settings.reply_to || null;
  const idHost = (identity && identity.smtp_host) || null;
  const tenantHost = idHost || settings.smtp_host || null;
  // ── THE TENANT TIER'S FROM, when nothing names one (3 Dec 2026) ──────────
  //
  // A tenant can save host, port, user and password on System Email and no
  // From: the screen had no From field until this date. The final fallback
  // below then handed the tenant's OWN server the Praxis no-reply address, and
  // a server signed in as `support@acme.example` refuses to send as
  // `no-reply@praxisls.com` (Zoho: `550 5.7.1 Sender is not allowed to relay`;
  // Microsoft 365, Gmail and cPanel the same). Every message failed, password
  // resets included. That borrowed the From from the fallback tier, which is
  // exactly what the rule above forbids; it was just not visible as a borrow.
  //
  // So the tier answers its own From: the sign-in, when the sign-in is an
  // address, since that is the one From such a server is sure to accept.
  // When it is not one (an API key, a relay user name) there is no honest
  // answer, and the send fails with MAIL_FROM_MISSING naming the fix instead
  // of going out under somebody else's address.
  const signInFrom = !tenantFrom && tenantHost && systemEmail.isEmailAddress(settings.smtp_user)
    ? systemEmail.formatFrom(String(settings.smtp_user).trim(), settings.from_name)
    : null;
  const tenantTier = tenantHost
    ? {
      sender_source: idHost ? "identity" : "settings",
      from: tenantFrom || signInFrom,
      from_source: tenantFrom ? (identity && fmtFrom(identity) ? "identity" : "settings") : signInFrom ? "smtp_user" : null,
      reply_to: tenantReply,
      smtp_host: tenantHost,
      // The port belongs to whichever record supplied the host. Reading it off
      // the other one is how a leftover 465 in settings came to decide `secure`
      // for an identity host that only speaks 587.
      smtp_port: Number((idHost ? identity.smtp_port : settings.smtp_port) || 587),
      // The tenant's ONE SMTP account (vault first; the plaintext setting is the
      // back-compat path). Null is a legitimate answer — a host that accepts
      // unauthenticated relay from this server — and is now honoured as such
      // rather than topped up from the relay's account.
      smtp_user: settings.smtp_user || null,
      smtp_pass: encPass || settings.smtp_pass || null,
    }
    : null;
  // Resolved ONLY when no tenant tier answered: the deploy-wide sender that
  // keeps OTPs, invites, invoices and notifications flowing for tenants who have
  // configured no mail of their own. mail-fallback.service already folds env in
  // underneath the platform setting, so this one object is both lower tiers.
  // `client` being null is the injectable-transport test path — skip the
  // platform round-trip there.
  const fb = client && !tenantHost ? await mailFallback.resolve() : null;
  const fbAddr = fb ? (purpose === "SUPPORT" && fb.support_from ? fb.support_from : fb.from) : null;
  // ── WHOSE EMAIL IT IS, ON THE FALLBACK SENDER (owner decision, 3 Dec 2026) ─
  //
  // An organisation with no email of its own still sends its password resets,
  // invites and notifications, through the Praxis fallback. Those used to
  // arrive as the fallback's own name ("Praxis Logistics Solutions"), so a
  // SmartLS user was emailed by a company they had never heard of, and a
  // reply went to Praxis. Now the display name is the organisation's
  // ("SmartLS via Praxis LS") and replies go to the organisation's own
  // contact address. The ADDRESS stays the configured fallback From: the
  // fallback host only sends as addresses on its own account, so this changes
  // what the recipient reads, never what the relay is asked to send as.
  // Without an organisation name or contact on file, the fallback's own name
  // and reply-to answer, exactly as before.
  const org = fbAddr ? await organisationSender(client, entityId) : null;
  // G-8: give the fallback sender its display name (e.g. `"Praxis" <no-reply@praxisls.com>`).
  const fbName = (org && systemEmail.viaDisplayName(org.name)) || fb?.from_name || null;
  const fbFrom = fbAddr ? systemEmail.formatFrom(fbAddr, fbName) : null;
  const fbTier = fb && fb.smtp_host
    ? {
      sender_source: fb.source === "env" ? "env" : "fallback",
      from: fbFrom,
      reply_to: (org && org.email) || fb.reply_to || null,
      smtp_host: fb.smtp_host,
      smtp_port: Number(fb.smtp_port || 587),
      smtp_user: fb.smtp_user || null,
      smtp_pass: fb.smtp_pass || null,
    }
    : null;
  // Only reachable on the no-client test path; with a client, env already came
  // through mailFallback above and must not be re-entered here as a third
  // source of half a transport.
  const envTier = !client && config.SMTP_HOST
    ? {
      sender_source: "env",
      from: config.MAIL_DEFAULT_FROM || null,
      reply_to: null,
      smtp_host: config.SMTP_HOST,
      smtp_port: Number(config.SMTP_PORT || 587),
      smtp_user: config.SMTP_USER || null,
      smtp_pass: config.SMTP_PASS || null,
    }
    : null;
  const tier = tenantTier || fbTier || envTier;
  // Credentials with nowhere to go are a misconfiguration the admin cannot see:
  // the settings screen shows what they typed, and it is now — correctly — used
  // by nothing. Say so once, rather than presenting it to a host they never
  // named and leaving them to read the 535 as their own password being wrong.
  if (!tenantTier && (settings.smtp_user || encPass || settings.smtp_pass)) {
    logger.warn(
      { sender_source: tier ? tier.sender_source : "none", has_user: Boolean(settings.smtp_user) },
      "[email] tenant SMTP credentials are configured but no SMTP host is — credentials ignored, sending on the fallback transport",
    );
  }
  // The Praxis default From belongs to the lower tiers only. On the tenant tier
  // a missing From stays missing and is reported (see FROM_MISSING above).
  const defaultFrom = config.MAIL_DEFAULT_FROM || ("no-reply@" + (config.MAIL_FALLBACK_DOMAIN || "praxisls.com"));
  return {
    from: tenantTier ? tenantTier.from : (tier && tier.from) || defaultFrom,
    from_source: tenantTier ? tenantTier.from_source : tier ? "fallback" : "default",
    config_error: tenantTier && !tenantTier.from ? { ...FROM_MISSING } : null,
    reply_to: (tier && tier.reply_to) || null,
    smtp_host: (tier && tier.smtp_host) || null,
    smtp_port: (tier && tier.smtp_port) || Number(config.SMTP_PORT || 587),
    smtp_user: tier ? tier.smtp_user : null,
    smtp_pass: tier ? tier.smtp_pass : null,
    identity_purpose: identity ? identity.purpose : null,
    email_identity_id: identity ? identity.email_identity_id : null,
    module_key: moduleKey,
    // Metadata for logging/UI: which tier answered. Since one tier now answers
    // the whole question, this also names where the credentials came from.
    sender_source: tier ? tier.sender_source : "none",
    // PR-0: which tier chose the sender, and a sentence saying so. "Why did that
    // go out from the wrong address?" is the most-asked email question; this is
    // what lets the admin screen answer it without anyone reading code.
    send_point: sendPoint || null,
    send_point_source: sendPointSource,
    send_point_why: sendPointWhy,
    fallback: fb ? { from: fbFrom || fb.from, domain: fb.fallback_domain, source: fb.source } : null,
  };
}

function transportFrom(cfg) {
   
  const nodemailer = require("nodemailer");
  return nodemailer.createTransport({
    host: cfg.smtp_host,
    port: cfg.smtp_port,
    secure: cfg.smtp_port === 465,
    auth: cfg.smtp_user ? { user: cfg.smtp_user, pass: cfg.smtp_pass } : undefined,
    // Without these a dead mail server hangs the request for two minutes and
    // the proxy answers 504 before the mailer says anything. See the module.
    ...smtpTimeouts("send"),
    // HELO/EHLO. Unset, nodemailer offers the container hostname, which in this
    // deployment resolves to a loopback literal — mail from here was arriving as
    // `helo=[127.0.0.1]`, a spam signal both Microsoft and Google weigh. Only
    // passed when configured, so an unset value keeps nodemailer's own default.
    ...(config.MAIL_HELO_NAME ? { name: config.MAIL_HELO_NAME } : {}),
  });
}

/**
 * Send one message from the given purpose's verified identity. `client` is the
 * tenant connection; `purpose` selects the sender; `from`/`replyTo` override;
 * `entityRef`/`documentVaultId` are recorded on the send-log row (the source
 * document emailed / its vault copy); `tx` is an injectable transport for tests.
 *
 * Every attempt is recorded to email_send_log (G-1): SENT with the provider
 * message-id on success, FAILED with the error on failure, SUPPRESSED when the
 * environment withheld it. When `client` is null (injectable-transport test
 * path) no log is written.
 *
 * RETURNS either nodemailer's `info` (the message left) or, when the send was
 * withheld, `{ suppressed: true, reason, messageId: null, ... }`. A caller that
 * reports an outcome to a human MUST check `suppressed` — it is not an error,
 * so nothing throws, and treating "did not throw" as "delivered" is exactly how
 * a suppressed message came to be reported as sent.
 */
async function send(client, { to, cc = null, bcc = null, subject, html, text, from, replyTo, attachments = null, purpose = "NOTIFICATIONS", moduleKey = null, entityRef = null, documentVaultId = null, sendPoint = null, entityId = null, actorUserId = null, tenantSlug = null, signature = "auto", language = null, partyLanguage = null }, tx = null) {
  if (!to) throw new Error("email: 'to' is required");

  // G2 — sandbox must not send real client emails (PRD §5.5 [RULE]). The env
  // is read off the CONNECTION (registry tags every pooled client at acquire,
  // and the tenant-context lease re-tags it on schema switches), so both the
  // worker path (withTenantConnection) and the direct paths (req.tenantDb)
  // are covered without threading `env` through every caller. Suppressed =
  // no transport resolved, nothing leaves the server; the send-log records
  // SUPPRESSED so the trail shows what would have gone out.
  //
  // THE RETURN VALUE HAS TO SAY SO, and it did not. `{ suppressed: true }` is
  // truthy and throws nothing, so every caller read it as a successful send:
  // the mail-setup wizard reported `ok: true`, and an enquiry reply settled
  // SENT and moved the enquiry to RESPONDED. Nothing left the server and every
  // surface said it had. Callers now branch on `suppressed`; `messageId` is
  // spelled out as null so anything reading only that field also gets nothing
  // rather than a plausible-looking id.
  //
  // The log row is likewise load-bearing and was silently absent: `SUPPRESSED`
  // was not in email_send_log's status CHECK until 12751, so every one of these
  // inserts raised 23514 into a `.catch(() => {})` and the trail this block
  // exists to leave was never written. The catch now says when that happens —
  // a swallowed write inside the caller's transaction is also what poisons it
  // on the pooled sandbox path, where withTenantConnection holds a BEGIN.
  const connEnv = client ? client[Symbol.for("praxis.conn.env")] : null;
  if (connEnv === "sandbox") {
    if (client) {
      await emailRepo.recordSend(client, {
        email_identity_id: null,
        to_address: Array.isArray(to) ? to.join(", ") : to,
        subject: subject || null,
        entity_ref: entityRef || null,
        document_vault_id: documentVaultId || null,
        status: "SUPPRESSED",
        error: "suppressed: sandbox environment (PRD §5.5)",
      }).catch((err) => {
        logger.error({ err, to, subject }, "[email] could not record a SUPPRESSED send — the sandbox trail is incomplete");
      });
    }
    return {
      suppressed: true,
      reason: "sandbox environment (PRD §5.5)",
      messageId: null,
      env: connEnv,
      to,
      subject: subject || null,
    };
  }

  const cfg = await resolveMail(client, { purpose, moduleKey, sendPoint, entityId });
  if (!tx && !cfg.smtp_host) throw new Error("email: no sender configured (add an email_identity or SMTP settings)");
  const mailer = tx || transportFrom(cfg);
  // G-4: honour a caller-supplied `from` override ONLY when the tenant resolved
  // their OWN host (identity/settings). On the fallback sender the transport is
  // the deploy relay, so sending a tenant-domain From would fail SPF/DKIM/DMARC —
  // the fallback sender wins there (same deliverability rule as resolveMail).
  const useOverride = from && (cfg.sender_source === "identity" || cfg.sender_source === "settings");
  // PR-0 origin stamp. Invisible to the recipient, and the only thing that later
  // lets a message be recognised as ours when we read it back off a mail server —
  // matching on subject and timestamp is guesswork. Also carries WHICH part of
  // the product sent it, so "why did the client get this?" is answerable.
  const originHeaders = origin.buildOriginHeaders({
    tenantSlug, userId: actorUserId, sendPoint: sendPoint || purpose || null,
  });
  // Signatures are a BODY concern. They must not touch resolveMail: when the
  // tenant has no SMTP of their own, the Praxis fallback sender is used and
  // the From falls back with the transport (G-4).
  // A mail that signs itself in its own words (`none`) still carries what the law
  // makes its company print, when the caller says which company that is.
  if (client && (signature !== "none" || entityId)) {
    try {
      const baked = await attachSystemSignature(client, {
        html, text, purpose, actorUserId, signature, language, partyLanguage, entityId,
      });
      html = baked.html;
      text = baked.text;
    } catch (err) {
      // The mail still goes: a missing signature must not hold back a sign-in
      // code. But it is said, because a mail without one looks like nothing at
      // all is wrong: every quotation left unsigned for five days unnoticed.
      logger.error({ err, purpose, sendPoint, entityRef, user_id: actorUserId }, "[email] the signature could not be made; the mail goes without one");
      metrics.inc("praxis_mail_signature_failures_total", {}, 1, "Mails sent without a signature because making it failed.");
    }
  }
  const payload = {
    from: useOverride ? from : cfg.from, replyTo: replyTo || cfg.reply_to || undefined, to, subject, html, text,
    // Copies (a quotation's Send, lean revamp §3.4). Absent unless asked for.
    ...(cc && (!Array.isArray(cc) || cc.length) ? { cc } : {}),
    ...(bcc && (!Array.isArray(bcc) || bcc.length) ? { bcc } : {}),
    messageId: origin.generateMessageId(systemEmail.addressOf(useOverride ? from : cfg.from) || (useOverride ? from : cfg.from)),
    headers: originHeaders,
    ...(attachments && attachments.length ? { attachments } : {}),
  };
  const logBase = {
    email_identity_id: cfg.email_identity_id,
    to_address: Array.isArray(to) ? to.join(", ") : to,
    subject: subject || null,
    entity_ref: entityRef || null,
    document_vault_id: documentVaultId || null,
  };
  // The Praxis sender (the deploy-wide relay) is a paid service: when IT
  // refuses, every organisation without mail of its own is affected, which is
  // the owner's to fix (decision 4, service-health.service.js). A tenant's own
  // server refusing is that tenant's settings, and is not counted here.
  const platformTier = !tx && (cfg.sender_source === "fallback" || cfg.sender_source === "env");
  let handedOver = false;
  try {
    // No From on the tenant's own server (MAIL_FROM_MISSING, see resolveMail).
    // Inside the try so the catch records it in email_send_log like any other
    // failure. A caller's own From satisfies the tier, so it is not an error.
    if (cfg.config_error && !useOverride) {
      throw new AppError("MAIL_FROM_MISSING", cfg.config_error.message, 422, { smtp_host: cfg.smtp_host });
    }

    // NEVER REPORT A SWALLOWED MESSAGE AS SENT.
    //
    // A relay that hosts the recipient's domain but is not that domain's mail
    // server delivers to a local mailbox on itself, answers 250, and generates
    // no bounce. That is not a delivery failure the transport can tell us
    // about — it is a success from the transport's point of view, and it is why
    // an entire tenant's mail vanished for weeks while every screen said SENT.
    //
    // So the proof is taken BEFORE the handoff, and a proven-unreachable
    // recipient throws. The throw lands in the catch below, which writes FAILED
    // to email_send_log and re-raises — the caller sees an error, the operator
    // sees a row, and nobody is told a message arrived when it did not.
    //
    // Cached per relay+domain for ten minutes, so this costs no lookups in the
    // steady state; silent on UNKNOWN, so an unproven suspicion never blocks
    // mail; skipped for an injected test transport, which has no real relay.
    if (!tx && cfg.smtp_host) await routeCheck.assertRoutable({ smtpHost: cfg.smtp_host, to });
    handedOver = true;
    const info = await mailer.sendMail(payload);
    if (platformTier) require("./platform/service-health.service").success("email");
    if (client) {
      await emailRepo.recordSend(client, {
        ...logBase,
        status: "SENT",
        provider_message_id: (info && (info.messageId || info.message_id)) || null,
        error: null,
      }).catch(() => { /* log write is best-effort, never masks a sent mail */ });
      // WS-S3 — email volume is WARN-ONLY, and after the send, not before.
      //
      // WHY IT NEVER BLOCKS, even if an operator marks the entitlement `hard`.
      //   This one sender carries invoices, password resets and OTPs. Refusing a
      //   send because a tenant is over an email allowance locks users out of
      //   their own account and breaks the billing that would collect on the
      //   overage — a limit that defends revenue by preventing it. Overage on
      //   email is a conversation; it is not a thing worth an outage for. The
      //   `neverBlock` flag says that explicitly rather than relying on nobody
      //   ever ticking the box.
      //
      // WHY AFTER THE SEND.
      //   A pre-send check would put a platform-database round trip in front of
      //   every message. Since the answer can never stop the send, doing it
      //   first buys nothing and costs latency on the hottest path here.
      //
      // Fire-and-forget, and un-awaited on purpose: mail delivery must never
      // wait on telemetry. `guard` reads a short-TTL cache and the alert is
      // deduplicated to once per tenant/metric/month, so the steady state costs
      // no platform query and no alert — which it must, because this runs on
      // every invoice, reset and OTP the system sends.
      //
      // Wrapped in try/catch as well as `.catch()`: the `.catch` only covers a
      // REJECTED promise, and a synchronous throw here — a partially stubbed
      // registry in a test double, a module load ordering problem — would
      // escape it and fail a mail that has already been delivered. Nothing in
      // this block may turn a sent message into an error.
      try {
        entitlement
          .guard(registry.tenantIdOf?.(client), "emails_month", {
            additional: 1,
            action: `email.send:${purpose}`,
            neverBlock: true,
          })
          ?.catch(() => { /* warn-only by definition; never touches the send */ });
      } catch { /* @silent:storage|parse|teardown — telemetry must never mask a successful send */ }
    }
    return info;
  } catch (err) {
    if (client) {
      await emailRepo.recordSend(client, { ...logBase, status: "FAILED", provider_message_id: null, error: err && err.message })
        .catch(() => { /* log write is best-effort */ });
    }
    // Only the relay's own answer counts: a recipient proven unreachable
    // before the handoff is that address's problem. Never re-sent by itself.
    if (platformTier && handedOver) require("./platform/service-health.service").failure("email", err, { what: purpose || "send" });
    throw err;
  }
}

/**
 * Live SMTP connectivity + auth check for a purpose's resolved transport
 * (nodemailer verify() — opens the connection, runs EHLO/AUTH, sends nothing).
 * Returns { ok, ... }; never throws, so Smart Comms can render a clean result.
 */
async function verifyTransport(client, { purpose = "NOTIFICATIONS" } = {}) {
  const cfg = await resolveMail(client, { purpose });
  if (!cfg.smtp_host) return { ok: false, error: "no SMTP host configured (add an email_identity or SMTP settings)" };
  // A server that would refuse every message is not "connected", however well
  // it answers EHLO. Said before the connection is tried, because no
  // connection can fix it.
  if (cfg.config_error) {
    return { ok: false, smtp_host: cfg.smtp_host, smtp_port: cfg.smtp_port, error: cfg.config_error.message, code: cfg.config_error.code };
  }
  try {
    await transportFrom(cfg).verify();
    return {
      ok: true,
      smtp_host: cfg.smtp_host,
      smtp_port: cfg.smtp_port,
      from: cfg.from,
      from_source: cfg.from_source,
      // false = the From is not the signed-in mailbox. The connection is fine;
      // the server may still refuse to send unless the From is an alias of it,
      // so the screen warns rather than failing the Test.
      // Only about the organisation's own server: the Praxis relay's sign-in
      // is not theirs to change, so a mismatch there is nothing to warn about.
      from_matches_user: ["identity", "settings", "smtp_user"].includes(cfg.from_source)
        ? systemEmail.fromMatchesUser(cfg.from, cfg.smtp_user)
        : null,
    };
  } catch (err) {
    // Classify SMTP verdicts (550 sender verify, 535 auth, 5xx rejections) so
    // the UI can pick the matching fix guide; plain network failures keep their
    // raw message — "could not send" would hide the actual getaddrinfo reason.
    if (isSmtpError(err)) {
      const mapped = mapSmtpError(err);
      return { ok: false, smtp_host: cfg.smtp_host, smtp_port: cfg.smtp_port, error: mapped.message, code: mapped.code };
    }
    return { ok: false, smtp_host: cfg.smtp_host, smtp_port: cfg.smtp_port, error: err.message };
  }
}

/**
 * `transportFrom` is exported so `services/platform/mail.service.js` can build
 * the SAME nodemailer transport for platform mail (escalation alerts), which
 * has no tenant `client` and therefore cannot come through `send()` above.
 *
 * Exported rather than copied deliberately: TLS options, the `secure` port rule
 * and the auth shape are deliverability-critical, and two copies drift silently
 * — the first symptom being mail that sends in one path and bounces in the other.
 */
/**
 * Machine mail (OTP, password reset, notification fan-out) → corporate block,
 * no person. Document mail sent by a named user (invoice, BL) → that user's
 * personal signature over the tenant's BILLING/DOCUMENTS identity.
 *
 * Q17's documented exception: the client has a human to reply to.
 */
const isDocumentPurpose = (purpose) => ["DOCUMENTS", "BILLING"].includes(String(purpose || "").toUpperCase());

async function attachSystemSignature(client, { html, text, purpose, actorUserId, signature, language, partyLanguage, entityId }) {
  const named = signature && signature !== "auto" && signature !== "none"
    ? signature
    : (actorUserId && ["DOCUMENTS", "BILLING"].includes(String(purpose || "").toUpperCase()) ? actorUserId : null);
  const signatures = require("../modules/mail/signature/signature.service");
  if (signature === "none") {
    return signatures.bake(html, text, await signatures.resolveFor(client, {
      system: true, legalOnly: true, identity: { purpose, entity_id: entityId }, language, partyLanguage, writtenText: text,
    }));
  }
  const resolved = await signatures.resolveFor(client, {
    userId: named,
    system: !named,
    // A document (DOCUMENTS or BILLING) sent by a named person signs with the
    // entity on the document, which the caller passes as `entityId` (E2E-26).
    identity: { purpose, entity_id: entityId, document: Boolean(named && entityId && isDocumentPurpose(purpose)) },
    language,
    partyLanguage,
    writtenText: text,
  });
  return signatures.bake(html, text, resolved);
}

module.exports = { send, resolveMail, verifyTransport, transportFrom };
