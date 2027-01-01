/**
 * Generic CRUD (list/get/create/update/archive on app_user) plus login/
 * refresh/logout/2FA — formerly security/auth/auth.service.js, folded in
 * here since it's the same table's business logic. See doc/WORK_DONE.md.
 *
 *   - login: real (Argon2id verify, session row, access+refresh JWT). When
 *     is_2fa_enabled, returns a short-lived pending-2FA token instead of
 *     the real pair.
 *   - verifyTotp: exchanges that pending token + a TOTP code for the real
 *     access+refresh pair. Decision taken here (previously an open TODO,
 *     "needs a decision, not invented here"): the pending token is a JWT
 *     signed with the same JWT_ACCESS_SECRET, typ:"2fa_pending", 5-minute
 *     TTL, sub:userId. It carries no session — a session is only created
 *     once the code checks out. This only works as a real security
 *     boundary because middleware/auth.js now rejects any typ other than
 *     "access" (it didn't check typ at all before — see doc/WORK_DONE.md;
 *     that gap meant a refresh token, which already carried typ:"refresh",
 *     could have been replayed as an access token).
 *   - setupTotp/enableTotp/disableTotp: the enrollment lifecycle needed to
 *     ever populate totp_secret_enc in the first place — didn't exist
 *     anywhere before this, so verifyTotp would've been unreachable
 *     without it. setup generates+stores a secret but does NOT flip
 *     is_2fa_enabled; enable requires proving one valid code first.
 *   - refresh: real (verifies the refresh JWT + that its session is alive).
 *   - logout: real (kills the session, invalidates the identity cache).
 */
"use strict";

const crypto = require("crypto");
const argon2 = require("argon2");
const jwt = require("jsonwebtoken");
const { v4: uuid } = require("uuid");
const { authenticator } = require("otplib");

const { config } = require("../../../config/env");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { mirrorUserBestEffort } = require("../../../shared/db/sandbox-user-mirror");
const { atomically } = require("../../../shared/db/tx");
const { asSystem } = require("../../../shared/db/viewer");
const identityCache = require("../../../shared/cache/identity-cache");
const sessionStore = require("../../../shared/cache/session-store");
const encryption = require("../../../services/encryption.service");
const companyWall = require("../../../services/tenant/company-wall.service");
const emailService = require("../../../services/email.service");
const { firstNameOf } = require("../../../shared/text/greeting");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand } = require("../../../services/mail-brand");
const { personLanguage } = require("../../../shared/notifications/mail/language");
const { kit } = require("../../../shared/notifications/mail/format");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const storage = require("../../../services/storage.service");
const imagePipeline = require("../../../services/image-pipeline.service");
const qr = require("../../../services/signatures/qr");
const passwordPolicy = require("../../../shared/security/password-policy");
const notificationRepo = require("../../notification/notification.repo");
const { languageForSignIn } = require("../../preference/preference.service");
const repo = require("./app_user.repo");
const events = require("./app_user.events");
const fromEmployee = require("./app_user.from_employee");
const sessionPolicy = require("./session-policy");
// The device the SERVER remembers — read here only for the MFA trust window
// it carries (14401). known-device.js documents what that window may and may
// not stand in for.
const knownDeviceRepo = require("./known-device.repo");
const governance = require("../../ai/governance/governance.service");
const entitlement = require("../../../services/platform/entitlement.service");
const { quickPin } = require("@praxis/shared");

const TWOFA_PENDING_TTL = "5m";
/** Reset links live for 30 minutes and are single-use (doc plan §1.1). */
const RESET_TTL_MIN = 30;
/*
 * An invitation is not a password reset, and giving it a reset's 30 minutes is
 * how an invitation becomes a support ticket. A new hire is provisioned by HR on
 * a Thursday afternoon and reads their mail on Monday; three days is the window
 * that survives that without being an indefinite standing key to the account.
 */
const INVITE_TTL_MIN = 72 * 60;
/** Feature flag that turns the whole AI surface on/off for a tenant. Drives the
 *  FE global AI gate — see client/src/components/ai-actions.tsx. */
const AI_FEATURE_KEY = "ai.assistant.backend";

/** Resolve the tenant-level AI switch for the login payload. Never throws — if
 *  the flag/table is missing or the read errors, AI is treated as OFF (opt-in),
 *  so a governance hiccup can never block sign-in. */
async function resolveAiEnabled(client) {
  try {
    return await governance.isFeatureEnabled(client, AI_FEATURE_KEY);
  } catch {
    return false;
  }
}

/**
 * AI features with their OWN tenant switch, resolved beside `ai_enabled`
 * (meeting 6, F7). The dictionary's OHADA posting suggestion is on for every
 * tenant and must show on a tenant whose assistant is off, so the client reads
 * this rather than the global AI gate. Never throws — a hiccup is OFF.
 */
async function resolveAiFeatures(client) {
  const read = async (k) => { try { return await governance.isFeatureEnabled(client, k); } catch { return false; } };
  return { dictionary_posting: await read("ai.dictionary_posting") };
}

/** Resolve which comms channels are switched on for the tenant. WhatsApp /
 *  Instagram stay hidden in the UI until enabled (like AI). Never throws. */
async function resolveChannels(client) {
  const read = async (k) => { try { return await governance.isFeatureEnabled(client, k); } catch { return false; } };
  return { comms: await read("comms"), whatsapp: await read("whatsapp"), instagram: await read("instagram") };
}

/**
 * Access tokens now carry `sid` — the session they belong to.
 *
 * Audit SEC-C2 (Critical). Logout is authenticated by the ACCESS token, but the
 * access token carried only `{ sub, jti }`. The server therefore had no way to
 * know which session the caller was in, and `logout()` fell back to
 * `req.body.session_id` — which the client never sends. So logout invalidated
 * the identity cache, emitted a LOGGED_OUT event, returned
 * `{ logged_out: true }`, and left the session row alive and the refresh token
 * valid. Anyone holding that refresh token could mint new access tokens
 * indefinitely, including after the user had "signed out" on a shared machine.
 *
 * Binding the session id into the access token is also the groundwork for
 * SEC-M1 (access tokens are not session-bound, so revocation does not revoke) —
 * `authMiddleware` can now check the session on each request once that is taken
 * on deliberately.
 *
 * Backward compatible: tokens issued before this change have no `sid`. They
 * keep working until they expire (15 minutes), and logout for those callers
 * degrades to the previous body-parameter behaviour rather than erroring.
 */
/*
 * Both tokens take an explicit lifetime in SECONDS, computed by session-policy.
 * An access token minted 5 minutes before the sign-in length is reached lives 5
 * minutes, not 15, so the API asks again at that moment (and lets the person
 * carry on only if they are working). The refresh token lives to the backstop:
 * a person typing across the eight-hour mark refreshes after it.
 */
function signAccessToken({ userId, jti, sessionId, expiresInSeconds }) {
  return jwt.sign(
    { sub: userId, jti, sid: sessionId, typ: "access" },
    config.JWT_ACCESS_SECRET,
    { expiresIn: expiresInSeconds || sessionPolicy.accessTtlFor(sessionPolicy.maxAgeSeconds()) },
  );
}

function signRefreshToken({ userId, sessionId, jti, expiresInSeconds }) {
  return jwt.sign(
    { sub: userId, sid: sessionId, jti, typ: "refresh" },
    config.JWT_REFRESH_SECRET,
    { expiresIn: expiresInSeconds || sessionPolicy.refreshTtlFor(sessionPolicy.hardMaxSeconds()) },
  );
}

/**
 * What the client needs to lock on time, and no earlier. Relative seconds, not
 * a timestamp: the browser's clock is not ours, and a laptop five minutes fast
 * would otherwise lock five minutes early (or, worse, late).
 *
 *   session_expires_in   seconds until the sign-in length (0 once past it)
 *   session_max_age      the sign-in length
 *   session_idle_limit   no activity for this long locks
 *   session_pause_limit  past the length, a pause this long locks
 *
 * The client locks by these numbers and the server refuses by the same ones
 * (session-policy.js), so the API never refuses a person the client thinks is
 * working.
 */
function sessionClock(remaining) {
  return {
    session_expires_in: remaining,
    session_max_age: sessionPolicy.maxAgeSeconds(),
    session_idle_limit: sessionPolicy.idleSeconds(),
    session_pause_limit: sessionPolicy.pauseSeconds(),
  };
}

/** `via` names the first factor ("password" | "pin"), so the audit trail of the
 *  session the code completes says how it began. */
/**
 * The 5-minute challenge token that stands between a passed FIRST factor and a
 * session. `via` names that first factor (password | pin | passkey) so the
 * login event can say how somebody actually got in.
 *
 * `cid` carries the passkey's credential id across the challenge. Without it
 * the device would forget WHICH passkey signed: `knownDevice.remember` runs on
 * the leg that issues tokens, and for a 2FA account that leg is now
 * /2fa/verify, which has no assertion in hand. It is an identifier, not a
 * secret, and the token is signed.
 */
function signPendingTwoFaToken(userId, via = "password", credentialId = null) {
  return jwt.sign(
    { sub: userId, typ: "2fa_pending", via, ...(credentialId ? { cid: String(credentialId) } : {}) },
    config.JWT_ACCESS_SECRET,
    { expiresIn: TWOFA_PENDING_TTL },
  );
}

/** The whole "prove a second factor first" answer, so every first factor
 *  returns the identical shape — the client branches on `pending_2fa` alone. */
function twoFaChallenge(userId, via, credentialId = null) {
  return {
    pending_2fa: true,
    pending_token: signPendingTwoFaToken(userId, via, credentialId),
    expires_in: TWOFA_PENDING_TTL,
  };
}

/** Shared by every way in — password, 2FA, Quick PIN and passkey — the
 *  actual "you're in" step: session row + Redis index + real token pair.
 *
 *  `method` is recorded on the login event so the audit trail says HOW someone
 *  got in, which is the first question after "was it them?". Every session is
 *  created equal: the sign-in length and the idle rule apply whatever the
 *  method (there is no longer a "keep me signed in" exemption; see
 *  session-policy.js). */
async function issueSessionTokens(client, user, { ip, userAgent, environment, method = "password" }) {
  await repo.recordLoginSuccess(client, user.user_id);
  const sessionId = await repo.createSession(client, {
    userId: user.user_id,
    ip,
    userAgent,
    environment,
    keepSignedIn: false,
  });
  await sessionStore.indexSession(sessionId, { userId: user.user_id, ip, userAgent, environment });

  const remaining = sessionPolicy.maxAgeSeconds();
  const jti = uuid();
  // SEC-C2: bind the access token to its session so logout can revoke it.
  const accessToken = signAccessToken({
    userId: user.user_id, jti, sessionId, expiresInSeconds: sessionPolicy.accessTtlFor(remaining),
  });
  const refreshJti = uuid();
  const refreshToken = signRefreshToken({
    userId: user.user_id, sessionId, jti: refreshJti, expiresInSeconds: sessionPolicy.refreshTtlFor(sessionPolicy.hardMaxSeconds()),
  });
  await repo.setRefreshJti(client, sessionId, refreshJti); // for rotation reuse-detection

  await identityCache.invalidateUser(user.user_id); // drop any stale cached (e.g. inactive) entry
  await emitEvent(client, {
    eventTypeKey: events.LOGIN_SUCCEEDED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${user.user_id}`,
    actorUserId: user.user_id,
    payload: { method },
  });
  // Snapshot actor identity (0510) so the Control Tower's self-scoped audit
  // feed can render a card without a cross-schema join back to app_user. The
  // user record is already in hand from findByEmail above.
  await audit(client, {
    actorUserId: user.user_id,
    actorName: user.full_name || user.email || null,
    actorEmail: user.email || null,
    action: events.LOGIN_SUCCEEDED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${user.user_id}`,
    ip,
  });

  const aiEnabled = await resolveAiEnabled(client);
  const aiFeatures = await resolveAiFeatures(client);
  const channels = await resolveChannels(client);
  const hasQuickPin = await quickPinFlag(client, user.user_id);
  const language = await languageForSignIn(client, user.user_id);

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: "Bearer",
    expires_in: config.JWT_ACCESS_TTL,
    ...sessionClock(remaining),
    user: { user_id: user.user_id, email: user.email, display_name: user.full_name, ai_enabled: aiEnabled, ai_features: aiFeatures, channels, has_quick_pin: hasQuickPin, ...language },
  };
}

/**
 * Per-account login cooldown (audit SEC-C3, second half).
 *
 * `failed_logins` has been counted since migration 0100 and never read. The IP
 * limiter added on 2026-08-04 stops one address hammering the endpoint; this
 * stops a distributed attempt on ONE account, which an IP limiter cannot see.
 *
 * Deliberately a decaying cooldown, NOT a lockout:
 *
 *   - A lockout is a denial-of-service lever. Anyone who knows a colleague's
 *     email could disable their account by failing ten logins, and if clearing
 *     it needs an administrator, one attacker takes out the finance team before
 *     lunch. That swaps a brute-force problem for a worse availability one.
 *   - This never latches. The delay is a function of the failure count and the
 *     time since the last failure, so it expires on its own and a successful
 *     login clears it. Nothing needs an admin.
 *   - The first 5 failures cost nothing, so an ordinary mistyped password is
 *     unaffected. Beyond that the wait doubles: 6th → 2s, 8th → 8s, 10th → 32s,
 *     capped at 15 minutes. Against automated guessing that is decisive;
 *     against a human who forgot their password it is barely noticeable.
 *
 * `status = 'LOCKED'` remains the deliberate administrative lockout and is
 * untouched by any of this.
 *
 * @returns {number} seconds the caller must wait; 0 when not throttled.
 */
const THROTTLE_FREE_ATTEMPTS = 5;
const THROTTLE_MAX_SECONDS = 15 * 60;

function throttleFor(user, now = Date.now()) {
  const failures = Number(user && user.failed_logins) || 0;
  if (failures <= THROTTLE_FREE_ATTEMPTS) return 0;
  if (!user.last_failed_login_at) return 0;

  const required = Math.min(
    2 ** (failures - THROTTLE_FREE_ATTEMPTS),
    THROTTLE_MAX_SECONDS,
  );
  const elapsed = (now - new Date(user.last_failed_login_at).getTime()) / 1000;
  const remaining = Math.ceil(required - elapsed);
  return remaining > 0 ? remaining : 0;
}

/**
 * `deviceTrusted` is resolved by the CONTROLLER from the device cookie
 * (known-device.js) before this runs — the service never sees the request. It
 * is only ever consulted here, AFTER the password has already checked out, so
 * it substitutes for the second factor and never for the first.
 */
async function login(client, { email, password, ip, userAgent, environment, deviceTrusted = false }) {
  const user = await repo.findByEmail(client, String(email || "").toLowerCase());

  // SEC-C3. Checked BEFORE argon2.verify: verification is deliberately
  // expensive (that is the point of argon2), so an unthrottled attacker gets a
  // free CPU-exhaustion vector on top of the guessing.
  //
  // This answers with a distinct code rather than the generic
  // INVALID_CREDENTIALS. It does confirm the account exists — but the IP
  // limiter already caps an enumerator at 10 attempts per 15 minutes, and this
  // path is only reachable after 6 failures against one specific address, so it
  // is a poor enumeration oracle. The trade buys a real answer for the
  // legitimate user who has since remembered their password and would otherwise
  // be told, wrongly, that it is invalid.
  if (user) {
    const wait = throttleFor(user);
    if (wait > 0) {
      await emitEvent(client, {
        eventTypeKey: events.LOGIN_FAILED,
        moduleKey: events.MODULE,
        entityRef: `app_user:${user.user_id}`,
        payload: { email, reason: "throttled", failed_logins: user.failed_logins },
      });
      throw new AppError(
        "LOGIN_THROTTLED",
        `Too many failed attempts. Try again in ${wait} second${wait === 1 ? "" : "s"}.`,
        429,
        { retry_after_seconds: wait },
      );
    }
  }

  // Same error for "no such user" and "wrong password" — don't leak which.
  const fail = async (reason) => {
    if (user) await repo.recordLoginFailure(client, user.user_id);
    await emitEvent(client, {
      eventTypeKey: events.LOGIN_FAILED,
      moduleKey: events.MODULE,
      entityRef: `app_user:${user ? user.user_id : "unknown"}`,
      payload: { email, reason },
    });
    throw new AppError("INVALID_CREDENTIALS", "Invalid email or password", 401);
  };

  if (!user) return fail("no_such_user");
  if (user.status !== "ACTIVE") {
    throw new AppError("USER_INACTIVE", "Account is suspended or locked", 401);
  }

  const passwordOk = await argon2.verify(user.password_hash, password || "").catch(() => false);
  if (!passwordOk) return fail("bad_password");

  if (user.is_2fa_enabled && !deviceTrusted) return twoFaChallenge(user.user_id, "password");

  return issueSessionTokens(client, user, {
    ip,
    userAgent,
    environment,
    // Named in the LOGIN_SUCCEEDED event payload, so "why was no code asked
    // for" is answerable from the record rather than inferred.
    method: user.is_2fa_enabled ? "password+trusted_device" : "password",
  });
}

async function verifyTotp(client, { pendingToken, code, ip, userAgent, environment }) {
  let payload;
  try {
    payload = jwt.verify(pendingToken, config.JWT_ACCESS_SECRET);
  } catch {
    throw new AppError("INVALID_TOKEN", "Invalid or expired 2FA challenge", 401);
  }
  if (payload.typ !== "2fa_pending") {
    throw new AppError("INVALID_TOKEN", "Not a 2FA challenge token", 401);
  }

  const user = await repo.getTotpSecret(client, payload.sub);
  if (!user || !user.is_2fa_enabled || !user.totp_secret_enc) {
    throw new AppError("INVALID_TOKEN", "2FA is not enabled for this account", 401);
  }

  const secret = encryption.decrypt(user.totp_secret_enc);
  const ok = authenticator.verify({ token: String(code || ""), secret });

  /* A recovery code is the SAME door, under the same rate limiter — not a
     quieter one beside it. Tried only once the TOTP has failed, so the common
     path costs no argon2 at all. */
  const viaRecovery = ok ? false : await spendRecoveryCode(client, user.user_id, code);

  if (!ok && !viaRecovery) {
    await repo.recordLoginFailure(client, user.user_id);
    throw new AppError("INVALID_2FA_CODE", "Invalid authentication code", 401);
  }

  // Whatever passed first: password, pin or passkey (14401 + the second-step
  // decision of 9 Oct). An unknown `via` reads as a password, which is the
  // conservative label rather than a crash on an old token.
  const via = ["password", "pin", "passkey"].includes(payload.via) ? payload.via : "password";
  const method = `${via}+${viaRecovery ? "recovery_code" : "totp"}`;
  const tokens = await issueSessionTokens(client, user, { ip, userAgent, environment, method });
  // The passkey that signed on the first leg, so the device can still record
  // which of its passkeys this account uses.
  if (payload.cid) tokens.credential_id = String(payload.cid);

  if (viaRecovery) {
    const left = await repo.countLiveRecoveryCodes(client, user.user_id);
    await audit(client, {
      actorUserId: user.user_id,
      actorName: user.full_name || user.email || null,
      actorEmail: user.email || null,
      action: events.TWOFA_RECOVERY_USED,
      moduleKey: events.MODULE,
      entityRef: `app_user:${user.user_id}`,
      // Somebody got in without the authenticator. That is either the owner
      // after losing a phone or an attacker holding a leaked printout, and
      // both are worth a line a human will see.
      isSensitive: true,
      payload: { codes_remaining: left },
    });
  }

  /* A device only earns its window by proving a factor HERE. A recovery code
     counts: it is the second factor, spent, and refusing to trust the device
     afterwards would ask someone with a lost phone for a code they cannot
     produce at every sign-in until they re-enrol. */
  tokens.mfa_trust_until = mfaTrustUntil(user.mfa_frequency || "always");
  return tokens;
}

/* ── The authenticator, as a person experiences it (14401) ─────────────────
 *
 * How often it asks. 'always' is every sign-in and is the default; 'daily' and
 * 'monthly' let a device that has already proved a code skip the next ones for
 * 24 hours or 30 days. The window is ROLLING from the last code proved, not a
 * calendar day: someone who signs in at 23:50 is not asked again at 00:01.
 */
const MFA_FREQUENCIES = ["always", "daily", "monthly"];
const MFA_TRUST_DAYS = { always: 0, daily: 1, monthly: 30 };

/** When this device may stop being asked, or null for 'always'. */
function mfaTrustUntil(frequency) {
  const days = MFA_TRUST_DAYS[frequency] || 0;
  return days ? new Date(Date.now() + days * 24 * 60 * 60 * 1000) : null;
}

/* Recovery codes — the way back in when the phone is gone.
 *
 * Ten codes of ten characters, from an alphabet with no 0/O and no 1/I/L: these
 * are read off a screenshot or a printout and typed by hand, and a code that
 * cannot be transcribed is not a recovery path. 31^10 is ~2^49.5, which behind
 * argon2id at ~90ms a guess is not brute-forceable offline.
 *
 * Verification walks the (at most ten) live hashes. That is up to ~0.9s on a
 * route that is deliberately slow and the tightest rate-limited in the app, and
 * it is the price of storing no lookup handle for a secret.
 */
const RECOVERY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_LENGTH = 10;

/** `randomInt` rather than `randomBytes % n`: the modulo is biased when the
 *  alphabet does not divide 256, and here it does not. */
function newRecoveryCode() {
  let out = "";
  for (let i = 0; i < RECOVERY_CODE_LENGTH; i += 1) {
    out += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
  }
  // Grouped for the eye; the dash is cosmetic and normalisation drops it.
  return `${out.slice(0, 5)}-${out.slice(5)}`;
}

/** What the user typed, reduced to what was generated: case and the grouping
 *  dash (and any spaces a paste brings) must not decide whether they get in. */
function normaliseRecoveryCode(input) {
  return String(input || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Mint a fresh set, replacing any previous one, and return the PLAINTEXT —
 *  the only moment it exists. Called on enable and on an administrator's
 *  reset-and-re-enrol, never on a read. */
async function mintRecoveryCodes(client, userId) {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  const hashes = await Promise.all(
    codes.map((c) => argon2.hash(normaliseRecoveryCode(c), ARGON)),
  );
  await repo.replaceRecoveryCodes(client, userId, hashes);
  return codes;
}

/**
 * Spend a recovery code. Returns true when one matched and was burned.
 *
 * The burn is guarded in SQL (`used_at IS NULL`), so two requests racing the
 * same code produce exactly one winner — a code presented twice, by whoever,
 * works once.
 */
async function spendRecoveryCode(client, userId, presented) {
  const candidate = normaliseRecoveryCode(presented);
  if (candidate.length !== RECOVERY_CODE_LENGTH) return false;
  const live = await repo.liveRecoveryCodes(client, userId);
  for (const row of live) {
    const ok = await argon2.verify(row.code_hash, candidate).catch(() => false);
    if (ok) return repo.burnRecoveryCode(client, row.code_id);
  }
  return false;
}

/** Generates+stores a secret but does NOT enable 2FA yet — enableTotp()
 *  requires proving one valid code against it first, so a user can't
 *  lock themselves out by fat-fingering enrollment.
 *
 *  Returns the QR as an SVG data URL. The screen used to print the raw
 *  `otpauth://` string and ask the person to "scan the link", which no
 *  authenticator app can do: that URL is what a QR ENCODES, and a camera is
 *  how it is read. `otpauth_url` is still returned for the manual path and for
 *  a client older than this change. */
async function setupTotp(client, userId, { sessionId = null, currentPassword = null } = {}) {
  const user = await repo.getTotpSecret(client, userId);
  if (!user) throw new AppError("NOT_FOUND", "User not found", 404);

  // Same bar as adding a passkey or a PIN: minting a second factor on a
  // session someone walked away from is how an attacker makes one THEIRS.
  await sessionPolicy.assertFreshAuth(client, { sessionId, userId, currentPassword });

  const secret = authenticator.generateSecret();
  await repo.setTotpSecret(client, userId, encryption.encrypt(secret));
  const otpauthUrl = authenticator.keyuri(user.email, "Praxis LS", secret);
  return { secret, otpauth_url: otpauthUrl, qr_svg: await qr.dataUrl(otpauthUrl) };
}

/**
 * `sessionId` is the session doing the enrolling, so it is the one kept alive.
 * Every OTHER live session ends here (owner decision, 9 Oct 2026), for the same
 * reason changing a password ends them: turning on a second factor is usually a
 * reaction to a worry, and a session opened before it was on carries the old,
 * weaker protection until it expires on its own. Leaving one running is leaving
 * the door you just locked propped open.
 */
async function enableTotp(client, userId, code, { frequency = null, sessionId = null } = {}) {
  const user = await repo.getTotpSecret(client, userId);
  if (!user || !user.totp_secret_enc) {
    throw new AppError("SETUP_REQUIRED", "Run 2FA setup before enabling", 400);
  }
  const secret = encryption.decrypt(user.totp_secret_enc);
  if (!authenticator.verify({ token: String(code || ""), secret })) {
    throw new AppError("INVALID_2FA_CODE", "Invalid authentication code", 401);
  }
  await repo.setTotpEnabled(client, userId, true);
  if (frequency) await repo.setMfaFrequency(client, userId, frequency);
  // Every device starts untrusted, whatever the frequency: the window is
  // earned by proving a code at a sign-in, not by enrolling.
  await knownDeviceRepo.revokeMfaTrust(client, userId);
  // Shown once, here, and nowhere else ever again.
  const recoveryCodes = await mintRecoveryCodes(client, userId);
  const signedOut = await repo.killOtherSessionsForUser(client, userId, sessionId, userId);
  await identityCache.invalidateUser(userId);
  await emitEvent(client, {
    eventTypeKey: events.TWOFA_ENABLED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${userId}`,
    actorUserId: userId,
  });
  await audit(client, {
    actorUserId: userId,
    actorName: user.full_name || user.email || null,
    actorEmail: user.email || null,
    action: events.TWOFA_ENABLED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${userId}`,
    // Enabling 2FA is a security-posture change — deserves the badge.
    isSensitive: true,
  });
  return {
    is_2fa_enabled: true,
    mfa_frequency: frequency || user.mfa_frequency || "always",
    recovery_codes: recoveryCodes,
    sessions_signed_out: signedOut,
  };
}

/**
 * Turn the authenticator off.
 *
 * It used to demand a fresh 6-digit code, which locked out the one person who
 * most needs this: someone whose phone is gone cannot produce a code, so their
 * only exit was an administrator. The bar is now the same one that protects
 * every other credential change on this screen — a recent sign-in, or the
 * account password (sessionPolicy.assertFreshAuth) — plus the named,
 * destructive confirmation the UI puts in front of it.
 */
async function disableTotp(client, userId, { sessionId = null, currentPassword = null } = {}) {
  const user = await repo.getTotpSecret(client, userId);
  if (!user || !user.is_2fa_enabled) {
    throw new AppError("NOT_ENABLED", "2FA is not enabled", 400);
  }
  await sessionPolicy.assertFreshAuth(client, { sessionId, userId, currentPassword });
  await repo.setTotpEnabled(client, userId, false);
  // The factor is gone, so everything that stood in for it goes with it: no
  // orphan recovery code, no device still inside a window it earned.
  await repo.deleteRecoveryCodes(client, userId);
  await knownDeviceRepo.revokeMfaTrust(client, userId);
  await identityCache.invalidateUser(userId);
  await emitEvent(client, {
    eventTypeKey: events.TWOFA_DISABLED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${userId}`,
    actorUserId: userId,
  });
  await audit(client, {
    actorUserId: userId,
    actorName: user.full_name || user.email || null,
    actorEmail: user.email || null,
    action: events.TWOFA_DISABLED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${userId}`,
    // Disabling 2FA weakens the account — sensitive.
    isSensitive: true,
  });
  return { is_2fa_enabled: false };
}

/**
 * What the My Security card renders: is it on, how often does it ask, and how
 * many ways back in are left. No secret, no code, nothing that could be used
 * to sign in — this is a GET on an authenticated session.
 */
async function mfaStatus(client, userId) {
  const user = await repo.getTotpSecret(client, userId);
  if (!user) throw new AppError("NOT_FOUND", "User not found", 404);
  return {
    is_2fa_enabled: !!user.is_2fa_enabled,
    mfa_frequency: user.mfa_frequency || "always",
    recovery_codes_remaining: user.is_2fa_enabled
      ? await repo.countLiveRecoveryCodes(client, userId)
      : 0,
  };
}

/**
 * Change how often the authenticator asks.
 *
 * EVERY device's window is dropped, in both directions. Tightening is obvious
 * (a month-long window must not outlive the decision to end it). Loosening
 * matters too: moving to 'monthly' should not silently backdate a window a
 * device earned under 'daily' into one thirty times longer. Either way the
 * next sign-in asks once, and the new rule starts from there.
 */
async function setMfaFrequency(client, userId, frequency) {
  if (!MFA_FREQUENCIES.includes(frequency)) {
    throw new AppError("VALIDATION_ERROR", "Unknown verification frequency", 400);
  }
  const user = await repo.getTotpSecret(client, userId);
  if (!user || !user.is_2fa_enabled) {
    throw new AppError("NOT_ENABLED", "2FA is not enabled", 400);
  }
  await repo.setMfaFrequency(client, userId, frequency);
  await knownDeviceRepo.revokeMfaTrust(client, userId);
  await audit(client, {
    actorUserId: userId,
    actorName: user.full_name || user.email || null,
    actorEmail: user.email || null,
    action: events.TWOFA_FREQUENCY_CHANGED,
    moduleKey: events.MODULE,
    entityRef: `app_user:${userId}`,
    isSensitive: true,
    payload: { mfa_frequency: frequency },
  });
  return { is_2fa_enabled: true, mfa_frequency: frequency };
}

/**
 * An administrator clears somebody else's authenticator — the path for a lost
 * phone with no recovery code left.
 *
 * It does NOT hand out a new secret or a new code: it puts the account back to
 * "no second factor", and the owner re-enrols from their own My Security card.
 * An administrator who could mint a working factor for another person could
 * also mint one for themselves on that account.
 *
 * Guarded by MOD-67 edit at the route, which is the same authority as setting
 * somebody's password — exercised, as there, in the direction where the
 * administrator never learns a credential.
 */
async function resetMfaForUser(client, { id, actor }) {
  const user = await repo.getTotpSecret(client, id);
  if (!user) throw new AppError("NOT_FOUND", "User not found", 404);
  await assertMayTouchCeo(client, { id, actor, what: "reset the two-step sign-in of" });
  if (!user.is_2fa_enabled) return { is_2fa_enabled: false, reset: false };

  await repo.setTotpEnabled(client, id, false);
  await repo.deleteRecoveryCodes(client, id);
  await knownDeviceRepo.revokeMfaTrust(client, id);
  // EVERY session, not every other one: the administrator is not the account
  // holder, and the usual reason for this call is a phone that is now in
  // somebody else's hands. Whoever is signed in as this person signs in again.
  const signedOut = await repo.killAllSessionsForUser(client, id, actor ? actor.user_id : null);
  await identityCache.invalidateUser(id);
  await emitEvent(client, {
    eventTypeKey: events.TWOFA_RESET,
    moduleKey: events.MODULE,
    entityRef: `app_user:${id}`,
    actorUserId: actor ? actor.user_id : null,
  });
  await audit(client, {
    actorUserId: actor ? actor.user_id : null,
    actorName: (actor && (actor.display_name || actor.full_name)) || null,
    actorEmail: (actor && actor.email) || null,
    action: events.TWOFA_RESET,
    moduleKey: events.MODULE,
    entityRef: `app_user:${id}`,
    // One person removing another's second factor. Always sensitive.
    isSensitive: true,
    payload: { subject_email: user.email || null },
  });
  return { is_2fa_enabled: false, reset: true, sessions_signed_out: signedOut };
}

/**
 * The grace window on reuse detection (doc/AUTH_SESSIONS.md, Trap 2; migration
 * 15370). A refresh can be answered and the answer lost: a page load cancels the
 * request, a phone drops its connection. The retry then presents the token the
 * server has just rotated away, which used to read as theft and end the session.
 * For this long after a rotation, that ONE token (the one rotated from) is
 * answered with the session's current refresh token, re-signed and not rotated
 * again, so a retry cannot slide the window forward. After it, or for any older
 * token, it is reuse. Thirty seconds, the same as the platform console's
 * REFRESH_GRACE_MS: a retry after a lost answer comes within seconds, and a
 * token captured from an old request is still useless.
 */
const REFRESH_GRACE_SECONDS = 30;

/**
 * Pure verdict on the presented refresh token (exported for tests):
 *   "current"  it is the session's current token, or the session is a legacy
 *              one with no `refresh_jti` yet (grandfathered until its next
 *              refresh stamps one), or the token carries no jti (defensive);
 *   "grace"    it is the token the session was rotated FROM, at most
 *              `graceSeconds` ago (`rotated_seconds_ago`, read by the repo);
 *   "reused"   anything else: a rotated-away or replayed token.
 */
function refreshTokenState(session, payload, graceSeconds = REFRESH_GRACE_SECONDS) {
  if (!session || !session.refresh_jti || !payload || !payload.jti) return "current";
  if (session.refresh_jti === payload.jti) return "current";
  // No lower bound: `now()` is the reading transaction's start, so a rotation
  // committed by a concurrent refresh can read as slightly in the future. NaN
  // (never rotated) fails the comparison.
  const raw = session.rotated_seconds_ago;
  const ago = raw === null || raw === undefined ? NaN : Number(raw);
  if (session.previous_refresh_jti && session.previous_refresh_jti === payload.jti && ago <= graceSeconds) {
    return "grace";
  }
  return "reused";
}

/** True when the presented refresh token is a rotated-away / replayed one, outside the grace window. */
function refreshTokenReused(session, payload) {
  return refreshTokenState(session, payload) === "reused";
}

/**
 * `idleSeconds` is the client's report of how long ago the person last did
 * something in any tab of the workspace (session-policy.js, "WHO KNOWS WHETHER
 * THE PERSON IS WORKING"). Absent from clients built before it existed.
 */
async function refresh(client, { refreshToken, idleSeconds }) {
  let payload;
  try {
    payload = jwt.verify(refreshToken, config.JWT_REFRESH_SECRET);
  } catch {
    throw new AppError("INVALID_TOKEN", "Invalid or expired refresh token", 401);
  }
  if (payload.typ !== "refresh" || !payload.sid) {
    throw new AppError("INVALID_TOKEN", "Not a refresh token", 401);
  }

  const session = await repo.getActiveSession(client, payload.sid);
  if (!session || session.killed_at || session.user_id !== payload.sub) {
    throw new AppError("SESSION_REVOKED", "Session no longer active", 401);
  }
  // D2: an account that is not Active cannot keep a session alive, whatever
  // the session row says (one opened before the suspension, say).
  const holder = await repo.getUserSafe(client, payload.sub);
  if (!holder || holder.status !== "ACTIVE") {
    await repo.killSession(client, payload.sid, payload.sub);
    await sessionStore.removeSession(payload.sid, payload.sub);
    throw new AppError("SESSION_REVOKED", "This account is not active", 401);
  }

  // Rotation reuse-detection: the presented refresh token must be the session's
  // CURRENT one, or the one it was rotated from within the grace window (a retry
  // after a lost answer, REFRESH_GRACE_SECONDS). Anything else is a rotated-away
  // (old / replayed) token: treat it as a compromise signal and revoke the whole
  // session. Legacy sessions with a NULL refresh_jti (issued before rotation
  // shipped) are grandfathered until their next refresh stamps one.
  const tokenState = refreshTokenState(session, payload);
  if (tokenState === "reused") {
    await repo.killSession(client, payload.sid, payload.sub);
    await sessionStore.removeSession(payload.sid, payload.sub);
    await identityCache.invalidateUser(payload.sub);
    await emitEvent(client, {
      eventTypeKey: events.LOGGED_OUT,
      moduleKey: events.MODULE,
      entityRef: `app_user:${payload.sub}`,
      actorUserId: payload.sub,
      payload: { reason: "refresh_token_reuse" },
    });
    throw new AppError("SESSION_REVOKED", "Refresh token reuse detected; session revoked", 401);
  }

  /**
   * End the session for a reason the client can act on. Kill the row, drop the
   * index entry and the cached identity, record why — then refuse. Shared by
   * the two expiry rules below so they cannot drift in what "ended" means.
   */
  const expire = async (reason, message, extra = {}) => {
    await repo.killSession(client, payload.sid, payload.sub);
    await sessionStore.removeSession(payload.sid, payload.sub);
    await identityCache.invalidateUser(payload.sub);
    await emitEvent(client, {
      eventTypeKey: events.LOGGED_OUT,
      moduleKey: events.MODULE,
      entityRef: `app_user:${payload.sub}`,
      actorUserId: payload.sub,
      payload: { reason, ...extra },
    });
    throw new AppError("SESSION_EXPIRED", message, 401, { reason });
  };

  // The lock rule (session-policy.js): the day-long backstop, then the idle
  // window measured by the person's own activity, then the sign-in length,
  // which ends the session only when the person is not working. Every token is
  // also capped (access at the length, or at the pause window past it), so this
  // is the backstop for a client that did not lock, not the only line.
  const ageSeconds = Number(session.age_seconds);
  const judged = sessionPolicy.verdict({
    ageSeconds: session.age_seconds,
    storedIdleSeconds: session.idle_seconds,
    reportedIdleSeconds: idleSeconds,
  });
  if (!judged.ok) {
    const extra = judged.reason === "inactivity_timeout"
      ? { idle_seconds: Math.round(Number(sessionPolicy.reportedIdle(idleSeconds) ?? session.idle_seconds)) }
      : { age_seconds: Math.round(ageSeconds) };
    await expire(judged.reason, judged.message, extra);
  }

  // Record the person's last activity, not this refresh: a tab that polls with
  // nobody at it must not look busy on the Sessions screen or to the idle rule.
  await repo.touchSession(client, payload.sid, sessionPolicy.reportedIdle(idleSeconds) ?? 0);
  // SEC-C2: carry the session through rotation too. Without this, a client that
  // has refreshed once holds an access token with no `sid` and logout silently
  // reverts to revoking nothing, which is the original bug, reintroduced after
  // fifteen minutes of use.
  const remaining = judged.expiresIn;
  const accessToken = signAccessToken({
    userId: payload.sub, jti: uuid(), sessionId: payload.sid, expiresInSeconds: judged.accessTtl,
  });
  // Refresh-token rotation: mint a fresh refresh token (new jti + sliding exp)
  // bound to the SAME session and return it. The client swaps its stored token
  // for this one (already wired FE-side), so each refresh shortens the window in
  // which any single refresh token is usable. Session identity/validity is still
  // the source of truth (getActiveSession above) — this doesn't create a new
  // session, it re-issues the credential for the existing one.
  //
  // Inside the grace window the caller is answered with the session's CURRENT
  // jti, re-signed: the retry gets what the lost answer carried, and nothing
  // rotates, so retrying cannot keep the window open.
  let refreshJti;
  if (tokenState === "grace") {
    refreshJti = session.refresh_jti;
    logger.info({ sid: payload.sid }, "[auth] refresh within the grace window: current token re-issued");
  } else {
    refreshJti = uuid();
    const rotated = await repo.rotateRefreshJti(client, payload.sid, session.refresh_jti, refreshJti);
    if (!rotated) {
      // Another refresh of this session rotated it between our read and our
      // write. If it rotated from this very token, this is the same retry as
      // above: answer with where it went. Otherwise refuse, without ending the
      // session the other request has just renewed.
      const fresh = await repo.getActiveSession(client, payload.sid);
      if (!fresh || fresh.killed_at || refreshTokenState(fresh, payload) !== "grace") {
        throw new AppError("SESSION_REVOKED", "Session no longer active", 401);
      }
      refreshJti = fresh.refresh_jti;
    }
  }
  const rotatedRefreshToken = signRefreshToken({
    userId: payload.sub, sessionId: payload.sid, jti: refreshJti, expiresInSeconds: judged.refreshTtl,
  });

  // No emitEvent + no audit here on purpose. Silent token refresh happens
  // every ~15 min on every active tab; it is machine noise, not user activity.
  // Recording it drowned the Control Tower's self-scoped "Recent activity"
  // feed in "Auth token refreshed · App user c2d39ee8" rows — the very defect
  // the /audit/my-feed rebuild exists to fix. The `TOKEN_REFRESHED` constant
  // in app_user.events.js is retained (other paths may reference it), we just
  // don't emit it here.
  //
  // The important auth events — login_succeeded, logged_out, login_failed —
  // stay: those are user-initiated and belong in the feed.

  return {
    access_token: accessToken,
    refresh_token: rotatedRefreshToken,
    token_type: "Bearer",
    expires_in: config.JWT_ACCESS_TTL,
    ...sessionClock(remaining),
  };
}

/** Recompute the login user block (ai_enabled/channels) for the already-signed-in
 *  user, without a full re-login. Lets a platform-console feature toggle reflect
 *  on the next poll/refresh instead of forcing sign-out. Same source of truth as
 *  issueSessionTokens (resolveAiEnabled/resolveChannels → effective feature_state). */
async function me(client, user) {
  const ai_enabled = await resolveAiEnabled(client);
  const ai_features = await resolveAiFeatures(client);
  const channels = await resolveChannels(client);
  const roles = await repo.roleNames(client, user.user_id).catch(() => []);
  return {
    user_id: user.user_id,
    email: user.email,
    display_name: user.display_name,
    employee_id: user.employee_id || null,
    // The photo they are shown with: their own picture, else the HR photo
    // (shared/people/shown-avatar.js). has_own_avatar says whether the first
    // is set, so My Security offers Remove only for a picture that is theirs.
    avatar_url: user.avatar_ref || null,
    has_own_avatar: Boolean(await repo.ownAvatar(client, user.user_id)),
    // Primary role for the account menu; "+N" hints at additional roles.
    role: roles.length ? (roles.length > 1 ? `${roles[0]} +${roles.length - 1}` : roles[0]) : null,
    ai_enabled,
    ai_features,
    channels,
    // Field Visibility keys this person's roles hide (`dossier.margin`, …), so a
    // screen that exists only to show one is not offered. The server still masks
    // or refuses on its own: this decides what is drawn, never what is sent.
    hidden_fields: user.is_ceo ? [] : await identityCache.getMaskedFieldKeys(client, user.user_id),
    // The sign-in and lock screens offer the PIN on any device where this is true.
    has_quick_pin: await quickPinFlag(client, user.user_id),
    // EN or FR as they chose it, and what the app is in for them until they do.
    ...(await languageForSignIn(client, user.user_id)),
  };
}

// ── Self-service profile picture ──
const AVATAR_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp", "image/gif": "gif" };
// 5 MB of DECODED image (owner, 7 Dec 2026: a phone photo is 2 to 4 MB). The
// browser normally sends a 512px WebP of a few dozen KB; this is the ceiling for
// what it passes through untouched (a GIF, or a picture its compressor refused).
// The body parser and the validator are sized from this: body-limits.js
// "profile-picture" and app_user.validator.js AVATAR_DATA_URL_MAX.
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/** Store a base64 data-URL avatar and set it on the user. Returns the /media URL. */
async function setAvatar(client, { userId, dataUrl, slug }) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(dataUrl || ""));
  if (!m) throw new AppError("BAD_IMAGE", "Expected a base64 image data URL", 400);
  const contentType = m[1].toLowerCase();
  const ext = AVATAR_EXT[contentType];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", `Unsupported image type: ${contentType}`, 415);
  const buffer = Buffer.from(m[2], "base64");
  if (buffer.length > MAX_AVATAR_BYTES) throw new AppError("IMAGE_TOO_LARGE", "Avatar must be 5 MB or smaller", 413);

  const key = `tenant_${slug || "t"}/avatars/${userId}_${crypto.randomBytes(5).toString("hex")}.${ext}`;
  // 'avatar': square attention crop (which lands on the face far more reliably
  // than a centre crop), plus the enhancement chain — profile photos are taken
  // on phones in offices and are routinely under-exposed.
  const stored = await imagePipeline.storeImage(
    { buffer, mimetype: contentType, originalname: `avatar.${ext}` },
    { key, profile: "avatar" },
  );
  const row = await repo.setAvatar(client, userId, stored.public_url);
  await identityCache.invalidateUser(userId); // so the new avatar shows on next request
  await audit(client, { actorUserId: userId, action: "app_user.avatar_set", moduleKey: events.MODULE, entityRef: "app_user:" + userId });
  return { avatar_url: (row && row.avatar_ref) || stored.public_url, has_own_avatar: true };
}

/**
 * Remove the person's own picture (owner, 17/12/2026). They fall back to the
 * HR photo, the one the company keeps on their staff record, and only to
 * initials when HR has none. The stored file is left where it is: other
 * people's screens may still hold its URL until they next load.
 */
async function removeAvatar(client, { userId }) {
  const before = await repo.ownAvatar(client, userId);
  if (before) {
    await repo.setAvatar(client, userId, null);
    await audit(client, { actorUserId: userId, action: "app_user.avatar_removed", moduleKey: events.MODULE, entityRef: "app_user:" + userId, before: { avatar_ref: before } });
  }
  await identityCache.invalidateUser(userId);
  return { avatar_url: await repo.hrAvatar(client, userId), has_own_avatar: false };
}

/**
 * End the caller's session (audit SEC-C2, Critical).
 *
 * What this used to do: take `sessionId` from `req.body.session_id`, which the
 * client never sends, skip the whole revocation block, and return
 * `{ logged_out: true }`. The session row stayed alive and the refresh token
 * stayed valid — so "sign out" on a shared machine ended nothing, and anyone
 * holding the refresh token kept minting access tokens.
 *
 * The session now comes from the ACCESS TOKEN (`sid`), so the caller cannot
 * fail to supply it and cannot choose someone else's. An explicitly passed
 * session_id is still honoured for "sign out this other device", but it is
 * checked against the caller — see the ownership guard below (SEC-M2 notes the
 * same gap in killSession).
 */
async function logout(client, { actor, sessionId }) {
  // Prefer the session bound to the presented token. Fall back to an explicit
  // id only when the token predates SEC-C2 (issued before this shipped, ≤15
  // minutes) or the caller is deliberately killing another device.
  const target = sessionId || (actor && actor.session_id) || null;

  if (target) {
    // SEC-M2: killSession had no ownership predicate, so a caller could revoke
    // any session id they could guess. Scope the kill to the acting user.
    await repo.killSession(client, target, actor.user_id);
    await sessionStore.removeSession(target, actor.user_id);
  } else {
    // No session identifiable. Previously this path silently returned success;
    // it is the exact shape of the bug, so it is now loud rather than quiet.
    logger.warn(
      { user_id: actor && actor.user_id },
      "logout could not identify a session to revoke — token predates SEC-C2 and no session_id was supplied",
    );
  }
  await identityCache.invalidateUser(actor.user_id);
  await emitEvent(client, {
    eventTypeKey: events.LOGGED_OUT,
    moduleKey: events.MODULE,
    entityRef: `app_user:${actor.user_id}`,
    actorUserId: actor.user_id,
  });
  await audit(client, {
    actorUserId: actor.user_id,
    action: events.LOGGED_OUT,
    moduleKey: events.MODULE,
    entityRef: `app_user:${actor.user_id}`,
  });
  // Report what actually happened rather than an unconditional success.
  return { logged_out: true, session_revoked: Boolean(target) };
}


// ── Self-service password reset (email one-time link) ──
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

const PASTE_LINK = {
  en: "If the button does not work, paste this link into your browser:",
  fr: "Si le bouton ne fonctionne pas, collez ce lien dans votre navigateur\u00a0:",
};

/**
 * An account email as it leaves: the company's look (services/mail-brand.js),
 * its Display Name, logo and primary, the way portal emails already wear it
 * (D7, audit X-01), and the same words as plain text.
 */
const dressed = (mail, brand) => ({ html: systemMailHtml({ ...mail, brand }), text: systemMailText(mail) });

/** "You asked for this": the link that lets somebody choose a new password. */
function resetMail({ lang, name, link, orgName }) {
  const fr = lang === "fr";
  return {
    lang,
    heading: fr ? "Réinitialisez votre mot de passe" : "Reset your password",
    preheader: fr
      ? `Ce lien expire dans ${RESET_TTL_MIN} minutes et ne sert qu'une fois.`
      : `This link expires in ${RESET_TTL_MIN} minutes and works once.`,
    lead: fr
      ? [
        `Bonjour${name ? ` ${name}` : ""}, nous avons reçu une demande de réinitialisation de votre mot de passe ${orgName}. Utilisez le bouton ci-dessous pour en choisir un nouveau.`,
        `Ce lien expire dans ${RESET_TTL_MIN} minutes et ne peut être utilisé qu'une fois.`,
      ]
      : [
        `Hi ${name || "there"}, we received a request to reset your ${orgName} password. Use the button below to set a new one.`,
        `This link expires in ${RESET_TTL_MIN} minutes and can be used once.`,
      ],
    action: { href: link, label: fr ? "Réinitialiser le mot de passe" : "Reset Password" },
    linkIntro: PASTE_LINK[lang],
    notes: [fr
      ? "Vous n'avez rien demandé\u00a0? Ignorez cet e-mail, votre mot de passe ne changera pas."
      : "Did not request this? You can safely ignore this email. Your password will not change."],
  };
}

async function sendResetEmail(client, { to, name, userId = null, token, origin }) {
  const base = origin || `https://app.${config.APP_BASE_DOMAIN}`;
  const link = `${base}/reset-password?token=${encodeURIComponent(token)}`;
  const brand = await mailBrand(client, { origin: base });
  const lang = await personLanguage(client, userId);
  await emailService.send(client, {
    to,
    subject: lang === "fr" ? `Réinitialisez votre mot de passe ${brand.name}` : `Reset your ${brand.name} password`,
    ...dressed(resetMail({ lang, name: firstNameOf(name), link, orgName: brand.name }), brand),
    language: lang,
    purpose: "NOTIFICATIONS",
    moduleKey: events.MODULE,
    // §3.5 — the SEND POINT, not just the broad purpose. `mail_send_point`
    // declares this row `is_wired = true` and until now nothing passed the key,
    // so a tenant who bound "Password reset" to security@ had their choice
    // recorded and ignored. Additive: `sendpoint.service` falls through to the
    // section binding and then the purpose identity exactly as before when no
    // binding exists, so this cannot re-route a tenant who has configured none.
    sendPoint: "auth.password_reset",
  });
}

/**
 * The activation email a newly provisioned employee receives.
 *
 * Deliberately NOT the reset email with different words. A reset says "you asked
 * for this"; an invitation says "somebody has given you an account", which is
 * news, and it has to carry who the account is for and what it is for — a person
 * who was not expecting it should be able to tell whether it is real.
 */
function inviteMail({ lang, name, email, link, base, orgName, hours }) {
  const fr = lang === "fr";
  // Whole days read as days: "3 days", not "72 hours".
  const lasts = hours >= 48 && hours % 24 === 0 ? `${hours / 24} ${fr ? "jours" : "days"}` : `${hours} ${fr ? "heures" : "hours"}`;
  return {
    lang,
    heading: fr ? `Votre compte ${orgName} est prêt` : `Your ${orgName} account is ready`,
    preheader: fr
      ? `Choisissez un mot de passe pour l'activer. Le lien ne sert qu'une fois et expire dans ${lasts}.`
      : `Choose a password to activate it. The link works once and expires in ${lasts}.`,
    lead: fr
      ? [
        `Bonjour${name ? ` ${name}` : ""}, un compte a été créé pour vous. Choisissez un mot de passe pour l'activer.`,
        `Ce lien expire dans ${lasts} et ne peut être utilisé qu'une fois.`,
      ]
      : [
        `Hi ${name || "there"}, an account has been created for you. Choose a password to activate it.`,
        `This link expires in ${lasts} and can be used once.`,
      ],
    // What to keep once the link is used: who to sign in as, and where.
    facts: [
      { label: fr ? "Votre identifiant" : "You sign in with", value: email },
      { label: fr ? "À l'adresse" : "At this address", value: String(base).replace(/^https?:\/\//, ""), href: base },
    ],
    action: { href: link, label: fr ? "Choisir mon mot de passe" : "Set My Password" },
    linkIntro: PASTE_LINK[lang],
    notes: [fr
      ? "Vous ne vous attendiez pas à cet e-mail\u00a0? Prévenez votre administrateur. Le compte ne peut pas servir tant qu'aucun mot de passe n'est choisi."
      : "Not expecting this? Tell your administrator. The account cannot be used until a password is set."],
  };
}

/**
 * Issue (or re-issue) an activation link and mail it.
 *
 * Reuses the `password_reset` table rather than adding an `invitation` one: it
 * is already single-use, already expiry-checked, already stored as a hash so a
 * database read cannot mint a working link, and already consumed by a
 * /reset-password screen that does exactly what an activation screen does. A
 * second table would be the same mechanism with a second set of bugs.
 *
 * Unlike `requestPasswordReset`, this DOES report failure. That endpoint stays
 * silent to avoid confirming which addresses exist; here the caller is an
 * administrator who just typed the address and needs to know it bounced.
 */
async function issueInvite(client, { userId, origin, actor = {} }) {
  const user = await repo.getUserSafe(client, userId);
  if (!user) throw new AppError("NOT_FOUND", "User not found", 404);
  if (actor && actor.user_id) await assertMayTouchCeo(client, { id: userId, actor, what: "send an invitation to" });
  if (user.status !== "ACTIVE") {
    throw new AppError("USER_NOT_ACTIVE", "This account is suspended or locked. Make it Active before sending an invitation.", 422);
  }
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + INVITE_TTL_MIN * 60 * 1000);
  // The new link is made first and the earlier ones are cancelled only once
  // the mail carrying it is out (Control audit U-04, 15/12/2026): cancelling
  // first meant a mail failure left the person with no working link and the
  // administrator with "Something went wrong on our side".
  const resetId = await repo.createResetToken(client, { userId, tokenHash: sha256(token), expiresAt, ip: null });

  const base = origin || `https://app.${config.APP_BASE_DOMAIN}`;
  const link = `${base}/reset-password?token=${encodeURIComponent(token)}`;
  // The company's Display Name, logo and colour (D7, audit X-01). It used to be
  // the first entity's LEGAL name, which is not what staff call the company.
  // mailBrand never throws and falls back to the product name.
  const brand = await mailBrand(client, { origin: base });
  const orgName = brand.name;
  const hours = Math.round(INVITE_TTL_MIN / 60);
  const lang = await personLanguage(client, userId);
  try {
    await emailService.send(client, {
      to: user.email,
      subject: lang === "fr" ? `Activez votre compte ${orgName}` : `Activate your ${orgName} account`,
      ...dressed(inviteMail({ lang, name: firstNameOf(user.full_name), email: user.email, link, base, orgName, hours }), brand),
      language: lang,
      purpose: "NOTIFICATIONS",
      moduleKey: events.MODULE,
      sendPoint: "auth.password_reset",
    });
  } catch (err) {
    logger.error({ err, user_id: userId }, "[auth] invitation email failed to send");
    try {
      await repo.deleteResetToken(client, resetId);
    } catch (cleanupErr) {
      // The undelivered link expires on its own; the useful error is the mail's.
      logger.warn({ err: cleanupErr }, "[auth] could not drop an undelivered invitation link"); // taxonomy: degraded-optional
    }
    throw new AppError(
      "INVITE_NOT_SENT",
      "The invitation email could not be sent. Any link sent before still works. Check the company's email settings and try again.",
      502,
    );
  }
  await repo.invalidateUserResets(client, userId, { exceptResetId: resetId }); // one live link at a time
  await audit(client, { actorUserId: actor.user_id || null, action: events.PASSWORD_RESET_REQUESTED, moduleKey: events.MODULE, entityRef: `app_user:${userId}` });
  return { sent: true, email: user.email, expires_at: expiresAt.toISOString() };
}

/**
 * Begin recovery. ALWAYS resolves to { ok: true } regardless of whether the
 * email maps to an active account — we must not leak which addresses exist
 * (mirrors login()'s "same error for no-such-user vs wrong-password" stance).
 * A live token is created and mailed only for an ACTIVE user.
 */
async function requestPasswordReset(client, { email, ip, origin }) {
  const normalized = String(email || "").toLowerCase();
  const user = await repo.findByEmail(client, normalized);

  if (user && user.status === "ACTIVE") {
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + RESET_TTL_MIN * 60 * 1000);
    await repo.invalidateUserResets(client, user.user_id); // one live link at a time
    await repo.createResetToken(client, { userId: user.user_id, tokenHash: sha256(token), expiresAt, ip });
    await emitEvent(client, { eventTypeKey: events.PASSWORD_RESET_REQUESTED, moduleKey: events.MODULE, entityRef: `app_user:${user.user_id}`, actorUserId: user.user_id });
    await audit(client, { actorUserId: user.user_id, action: events.PASSWORD_RESET_REQUESTED, moduleKey: events.MODULE, entityRef: `app_user:${user.user_id}`, ip });
    try {
      await sendResetEmail(client, { to: user.email, name: user.full_name, userId: user.user_id, token, origin });
    } catch (err) {
      // Mail failure must not change the response (no enumeration) — the token
      // stays valid so a retry/resend can still deliver. Surface it in logs.
      logger.error({ err, user_id: user.user_id }, "[auth] password-reset email failed to send");
    }
  }
  return { ok: true };
}

/**
 * Complete recovery: verify the one-time token, apply the full password policy
 * (length/complexity + HIBP breach check), re-hash with Argon2id, mark the token
 * used, and FORCE-LOGOUT every session the user has (decided behaviour).
 */
async function resetPassword(client, { token, newPassword, ip }) {
  const invalid = () => new AppError("INVALID_RESET_TOKEN", "This reset link is invalid or has expired. Please request a new one.", 400);
  if (!token) throw invalid();

  const row = await repo.findResetByHash(client, sha256(token));
  if (!row || row.used_at || new Date(row.expires_at).getTime() < Date.now()) throw invalid();

  const user = await repo.getUserSafe(client, row.user_id);
  if (!user || user.status !== "ACTIVE") throw invalid();

  // Enforce policy BEFORE opening a transaction (HIBP call can be slow).
  await passwordPolicy.assertStrongPassword(newPassword, { email: user.email });

  await client.query("BEGIN");
  let killed = [];
  try {
    const hash = await argon2.hash(String(newPassword), ARGON);
    await repo.setPasswordHash(client, user.user_id, hash);
    await repo.markResetUsed(client, row.reset_id);
    killed = await repo.killAllSessionsForUser(client, user.user_id, user.user_id);
    // Security notification to the affected user (unconditional — security alerts
    // ignore preferences). They'll see it in their inbox on next sign-in; it's the
    // "your password changed, and if it wasn't you, act now" trail.
    await notificationRepo.insertForUser(client, {
      userId: user.user_id,
      eventTypeKey: events.PASSWORD_RESET_COMPLETED,
      title: "Your password was changed",
      body: "Your password was reset and all sessions were signed out. If this wasn't you, contact your administrator immediately.",
      titleFr: "Votre mot de passe a été changé",
      bodyFr: "Votre mot de passe a été réinitialisé et toutes les sessions ont été fermées. Si ce n'était pas vous, contactez immédiatement votre administrateur.",
      entityRef: `app_user:${user.user_id}`,
      priority: "HIGH",
      category: "security",
    });
    await emitEvent(client, { eventTypeKey: events.PASSWORD_RESET_COMPLETED, moduleKey: events.MODULE, entityRef: `app_user:${user.user_id}`, actorUserId: user.user_id });
    await audit(client, { actorUserId: user.user_id, action: events.PASSWORD_RESET_COMPLETED, moduleKey: events.MODULE, entityRef: `app_user:${user.user_id}`, ip });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  // Best-effort cache/session-index cleanup (outside the txn — a Redis hiccup
  // must not undo a committed password change).
  await identityCache.invalidateUser(user.user_id);
  await Promise.allSettled(killed.map((sid) => sessionStore.removeSession(sid, user.user_id)));
  return { reset: true };
}

/**
 * Self-service change: a SIGNED-IN user replaces their own password by proving
 * the current one. The third leg of the password story — recovery by email
 * covers "locked out", the admin route covers "someone else's account", and
 * neither covers the ordinary "I know my password and want a different one".
 * Without it, a user with no IAM grant (which is most of them: /users/:id/password
 * needs MOD-67 edit) could only change their password by mailing themselves a
 * reset link, and only if outbound mail is working.
 *
 * Rules, all deliberate:
 *   - The current password is verified with the same Argon2id compare login
 *     uses. A live access token is NOT sufficient proof: tokens outlive the
 *     laptop they were minted on, and this endpoint is what someone who
 *     shoulder-surfed a session would use to take the account permanently.
 *   - Full password policy on the new one (length/complexity + HIBP), same
 *     assertStrongPassword as every other write, so this cannot become the soft
 *     way in that dilutes the policy.
 *   - Outstanding reset links are voided. You have just proved control; a link
 *     mailed before that (possibly by an attacker probing the account) must not
 *     survive the change.
 *   - Every OTHER session is force-logged-out, the current one is kept.
 */
async function changeOwnPassword(client, { userId, currentPassword, newPassword, sessionId = null, ip = null }) {
  const user = await repo.getUserWithHash(client, userId);
  // A live token whose user is gone or no longer active: treat as not signed in
  // rather than 404, which would confirm the account's fate to a stolen token.
  if (!user || user.status !== "ACTIVE") throw new AppError("AUTH_REQUIRED", "Authentication required", 401);

  const ok = await argon2.verify(user.password_hash, String(currentPassword || "")).catch(() => false);
  if (!ok) {
    // 403, NOT 401: the client treats 401 as "token expired" and would silently
    // refresh-then-sign-out on a simple typo. Nothing about the session is wrong
    // here — the submitted password is.
    throw new AppError("INVALID_CURRENT_PASSWORD", "That's not your current password.", 403);
  }
  if (String(currentPassword) === String(newPassword)) {
    throw new AppError("SAME_PASSWORD", "Your new password must be different from your current one.", 422);
  }

  // Policy before the transaction — the HIBP call can be slow (same shape as
  // resetPassword, and for the same reason).
  await passwordPolicy.assertStrongPassword(newPassword, { email: user.email });

  await client.query("BEGIN");
  let killed = [];
  try {
    const hash = await argon2.hash(String(newPassword), ARGON);
    await repo.setPasswordHash(client, user.user_id, hash);
    await repo.invalidateUserResets(client, user.user_id);
    killed = await repo.killOtherSessionsForUser(client, user.user_id, sessionId, user.user_id);
    // Unconditional security alert (preferences don't silence these) — the
    // "if this wasn't you, act now" trail, exactly as the reset flow leaves.
    await notificationRepo.insertForUser(client, {
      userId: user.user_id,
      eventTypeKey: events.PASSWORD_CHANGED,
      title: "Your password was changed",
      body: killed.length
        ? `Your password was changed and your other ${killed.length === 1 ? "session was" : `${killed.length} sessions were`} signed out. If this wasn't you, contact your administrator immediately.`
        : "Your password was changed. If this wasn't you, contact your administrator immediately.",
      titleFr: "Votre mot de passe a été changé",
      bodyFr: killed.length
        ? `Votre mot de passe a été changé et ${killed.length === 1 ? "votre autre session a été fermée" : `vos ${killed.length} autres sessions ont été fermées`}. Si ce n'était pas vous, contactez immédiatement votre administrateur.`
        : "Votre mot de passe a été changé. Si ce n'était pas vous, contactez immédiatement votre administrateur.",
      entityRef: `app_user:${user.user_id}`,
      priority: "HIGH",
      category: "security",
    });
    await emitEvent(client, { eventTypeKey: events.PASSWORD_CHANGED, moduleKey: events.MODULE, entityRef: `app_user:${user.user_id}`, actorUserId: user.user_id });
    await audit(client, { actorUserId: user.user_id, action: events.PASSWORD_CHANGED, moduleKey: events.MODULE, entityRef: `app_user:${user.user_id}`, ip });
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }

  // Best-effort cache cleanup, outside the txn — a Redis hiccup must not undo a
  // committed password change.
  await identityCache.invalidateUser(user.user_id);
  await Promise.allSettled(killed.map((sid) => sessionStore.removeSession(sid, user.user_id)));
  return { changed: true, sessions_signed_out: killed.length };
}


// ── User administration (Argon2id password, roles, lifecycle) ──
const ARGON = { type: argon2.argon2id };

async function listUsers(client, q = {}) {
  const yes = (v) => v === true || v === "1" || v === "true";
  return repo.listUsersSafe(client, {
    limit: q.limit, offset: q.offset, status: q.status, q: q.q,
    archived: yes(q.archived), new_email: yes(q.new_email), with_2fa: yes(q.with_2fa), register: yes(q.register), sort: q.sort,
  });
}
async function getUser(client, id) {
  const u = await repo.getUserSafe(client, id);
  if (!u) throw new AppError("NOT_FOUND", "User not found", 404);
  u.role_ids = await repo.roleIds(client, id);
  return { ...u, ...(await repo.employeeSide(client, id)) };
}
/** Employees linkable to a user — always the live/identity schema (see repo). */
const listLinkableEmployees = (client) => repo.listEmployeesLite(client);
/**
 * Create a login.
 *
 * ── TWO WAYS IN, AND WHY THE SECOND ONE EXISTS ────────────────────────────
 *
 * Until now this demanded a `password`, which means provisioning somebody's
 * account requires an administrator to invent a credential and then transmit it
 * — over WhatsApp, on a sticky note, in the mail they never delete. The
 * credential is known to two people from the moment it exists, and the one who
 * did not choose it usually never changes it.
 *
 * `invite: true` is the alternative: no password crosses anybody's hands. The
 * row is created with a random hash nobody holds, and an activation link goes to
 * the address on the record so the person chooses their own. This is what the
 * legacy system did (`must_set_password = 1`, an emailed activation token) and
 * it is what "Provision account" on an employee record calls.
 *
 * The random hash matters: `password_hash` is NOT NULL, and the tempting
 * shortcut of storing an empty string would make the column's meaning
 * "unusable" in one row and "a hash" in the rest — one day something compares
 * against it. 48 random bytes hashed with Argon2id is a password that exists,
 * is valid, and that nobody on earth knows.
 */
async function createUser(client, { data, actor = {}, tenantId = null, origin = null }) {
  const invite = data.invite === true;
  if (!invite && !data.password) {
    throw new AppError("PASSWORD_REQUIRED", "Set a password, or send an invitation instead", 422);
  }
  if (invite && !data.email) {
    throw new AppError("EMAIL_REQUIRED", "An invitation needs an email address to send to", 422);
  }
  if (!invite) await passwordPolicy.assertStrongPassword(data.password, { email: data.email });

  // WS-S3 — seat entitlement.
  //
  // Checked BEFORE the transaction, and with a LIVE count rather than the last
  // metering sweep's. Both matter:
  //
  //   - Before, because the alternative is creating the user and then deciding
  //     they were not allowed, which means either an awkward rollback or a
  //     tenant one seat over their plan every time.
  //   - Live, because this is the one place the accurate number is free — the
  //     tenant connection is already open. Everywhere else `check()` reads
  //     cached usage to stay off the critical path; here it would be silly to.
  //
  // `additional: 1` asks "would ADDING this user exceed the limit", not "are
  // they already over" — checking after the fact permits exactly one breach,
  // every time.
  //
  // A tenant with no seat entitlement configured is unlimited, so this is inert
  // until someone sets a limit on the plan.
  // FAILS CLOSED, changed deliberately.
  //
  //   This previously caught anything that was not an ENTITLEMENT_EXCEEDED and
  //   created the user anyway, so that a platform-side fault could not stop the
  //   fleet onboarding staff. The reasoning was right about the risk and wrong
  //   about the remedy: a check that yields whenever it cannot run looks exactly
  //   like a check that ran and passed, which means the gate was absent in
  //   precisely the conditions that make a gate matter, and absent silently.
  //
  //   `guard` now blocks with ENTITLEMENT_CHECK_UNAVAILABLE (503, distinct from
  //   the 402 a real breach returns) and pages. The old failure mode is still a
  //   real cost — while the platform database is unreachable, nobody can add a
  //   user — but it is now loud, attributable and bounded to one action, rather
  //   than an invisible hole in what will eventually gate revenue.
  //
  //   Note it only ever reaches the throw for a tenant whose plan actually
  //   carries a seat limit; an unconfigured plan is unlimited and returns early.
  if (tenantId) {
    // Every login of the workspace, the ones the reader may not see included.
    const seats = await asSystem(client, () => client.query("SELECT count(*)::int AS n FROM app_user WHERE status = 'ACTIVE'"));
    await entitlement.guard(tenantId, "seats", {
      additional: 1,
      liveUsed: seats.rows[0].n,
      action: "app_user.create",
    });
  }

  /*
   * The employee link, checked before the insert rather than left to the FK.
   *
   * `update` has validated this since it was written; `create` never did, so
   * the failure came back as a raw 23503 that names a constraint and not a
   * cause. The way people actually hit it is specific and worth naming: the
   * "Provision account" button on an employee dossier reads the record through
   * `req.tenantDb`, so in TEST mode it hands over a SANDBOX employee id — and
   * app_user lives in the live schema, where that row does not exist. The
   * message says which of the two mistakes it was.
   */
  await companyWall.assertHasCompany(client, data.employee_id);
  await companyWall.assertNotHeldBehind(client, "app_user.email", data.email);
  await companyWall.assertNotHeldBehind(client, "app_user.username", data.username);
  if (data.employee_id && !(await repo.employeeExists(client, data.employee_id))) {
    throw new AppError(
      "EMPLOYEE_NOT_FOUND",
      "That employee record isn't in your LIVE staff list. Logins are always LIVE, so an employee from TEST can't be linked to one. Switch to LIVE and try again, or create the login without a linked employee.",
      422,
    );
  }

  await client.query("BEGIN");
  try {
    const secret = invite ? crypto.randomBytes(48).toString("hex") : String(data.password);
    const password_hash = await argon2.hash(secret, ARGON);
    const user = await repo.insertUser(client, {
      username: data.username || null, email: String(data.email).toLowerCase(), full_name: data.full_name,
      // An invited user is ACTIVE: the activation link is what they cannot use
      // the account without, and `resetPassword` refuses a non-ACTIVE user — so
      // creating them SUSPENDED would send an invitation that cannot be redeemed.
      password_hash, status: invite ? "ACTIVE" : (data.status || "ACTIVE"), employee_id: data.employee_id || null,
    });
    // Linked to an employee record, the login is called what the record says (D15).
    if (user.employee_id) await fromEmployee.takeNames(client, { userId: user.user_id, actor });
    if (Array.isArray(data.role_ids)) await repo.setRoles(client, user.user_id, data.role_ids);
    await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: "app_user:" + user.user_id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "app_user:" + user.user_id, after: user });
    await client.query("COMMIT");
    // Mirror into the sandbox schema so this user's TEST-mode writes can satisfy
    // the 60+ `REFERENCES app_user(user_id)` actor columns over there (identity is
    // pinned to LIVE, business data is not — see shared/db/sandbox-user-mirror.js).
    // AFTER the commit and best-effort on purpose: a sandbox problem must never
    // roll back or fail a live user create.
    await mirrorUserBestEffort(client, user.user_id);
    const created = await getUser(client, user.user_id);
    if (invite) {
      // AFTER the commit, and non-fatal. The account exists and is correct; a
      // mail outage must not undo it, and "Resend invitation" is one click on
      // the screen the administrator is already looking at.
      try {
        created.invitation = await issueInvite(client, { userId: user.user_id, origin, actor });
      } catch (err) {
        logger.error({ err, user_id: user.user_id }, "[auth] invitation email failed to send");
        created.invitation = { sent: false, error: "The account was created, but the invitation email could not be sent. Send it again with Send Invitation, in the menu on their page." };
      }
    }
    return created;
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}
/**
 * SEC H4 (High). MOD-67 `edit` could take over any account, including the CEO,
 * with no re-authentication.
 *
 * Two routes, both gated only on MOD-67 `edit` — an entirely ordinary
 * delegation to an office manager who needs to onboard staff and reset
 * forgotten passwords:
 *
 *   PATCH /users/:id          replaces role_ids wholesale. The only guard was
 *                             the LAST-CEO check, which stops REMOVING the CEO
 *                             role from the final CEO. Nothing stopped ADDING
 *                             one, and nothing stopped acting on yourself. One
 *                             `PATCH /users/{my own id}` adding the CEO role,
 *                             and because the same call invalidates the identity
 *                             cache, `is_ceo` is true on the very next request —
 *                             at which point every requirePermission,
 *                             requireCapability and requireCeo in the product
 *                             returns early without consulting a grant.
 *
 *   POST /users/:id/password  sets any user's password without knowing it, the
 *                             actor's own, or facing a step-up challenge. The
 *                             quieter takeover: set the CEO's password, sign in
 *                             as them, and the ledger attributes everything that
 *                             follows to the CEO.
 *
 * THREE RULES, and the reasoning for each boundary:
 *
 *   1. YOU MAY NOT GRANT A ROLE YOU DO NOT HOLD. This is the general form of
 *      "no self-elevation to CEO" and it is the one that matters — blocking
 *      only the CEO role would leave every other privileged role open, and
 *      would be trivially circumvented via a role that itself grants MOD-67.
 *      A CEO holds everything, so a CEO can still delegate anything.
 *
 *   2. YOU MAY NOT CHANGE YOUR OWN ROLES AT ALL. Rule 1 already blocks
 *      elevation, but self-editing roles is not a thing an administrator needs
 *      to do, and forbidding it outright removes a whole class of ordering and
 *      race arguments rather than reasoning about each.
 *
 *   3. ONLY A CEO MAY SET A CEO'S PASSWORD. Anything less means the account
 *      that bypasses every check in the system can be captured by a delegated
 *      grant.
 *
 * What this deliberately does NOT do is add a step-up re-authentication
 * challenge, which the audit also suggests. That needs a UI flow and a decision
 * about what re-auth means for an SSO session; these three rules close the
 * escalation path on their own and do not depend on one.
 */
async function assertMayChangeRoles(client, { id, roleIds, actor }) {
  if (!actor || !actor.user_id) {
    throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
  }
  if (String(actor.user_id) === String(id)) {
    // A NO-OP self-edit is allowed. The user-edit form posts the whole record,
    // role_ids included, so refusing outright would 403 an administrator who
    // only changed their own phone number. Compared as SETS: same roles, same
    // count, in any order. Anything that actually differs is still refused,
    // which is the property that matters.
    const currentIds = (await repo.roleIds(client, id)).map(String).sort();
    const nextIds = [...new Set(roleIds.map(String))].sort();
    const unchanged =
      currentIds.length === nextIds.length && currentIds.every((r, i) => r === nextIds[i]);
    if (!unchanged) {
      throw new AppError(
        "SELF_ROLE_CHANGE",
        "You cannot change your own roles. Ask another administrator.",
        403,
      );
    }
    return;
  }
  if (actor.is_ceo) return; // holds everything already

  // USR-01 (owner, 10/12/2026): the CEO's roles are protected. Roles can now be
  // changed from Edit User as well as the Access page, and both screens lock
  // them; this is the same rule where it cannot be stepped around. Like rule 3
  // for passwords: only a CEO changes a CEO. A no-op (the same set) still passes,
  // because a form may post the whole record back.
  const targetCodes = await repo.roleCodes(client, id);
  if (targetCodes.includes("CEO")) {
    const currentIds = (await repo.roleIds(client, id)).map(String).sort();
    const nextIds = [...new Set(roleIds.map(String))].sort();
    const unchanged =
      currentIds.length === nextIds.length && currentIds.every((r, i) => r === nextIds[i]);
    if (!unchanged) {
      throw new AppError("PRIVILEGED_TARGET", "Only a CEO can change a CEO's roles.", 403);
    }
    return;
  }

  // D3 (owner, 15/12/2026): an administrator gives ANY role to someone else,
  // except CEO, which only a CEO gives. Only the roles being ADDED are checked:
  // before this the rule counted every role posted, so keeping Sales on a
  // person while adding Finance was refused as "granting Sales" (audit U-01),
  // and a Super Admin, who holds only Super Admin, could staff nobody (U-02).
  // What a role can DO is changed elsewhere (permission routes, MOD-67
  // approve), where grant-guard.js refuses more than the actor holds.
  const currentIds = new Set((await repo.roleIds(client, id)).map(String));
  const adding = [...new Set(roleIds.map(String))].filter((r) => !currentIds.has(r));
  if (adding.length === 0) return;
  const added = await repo.rolesByIds(client, adding);
  const ceo = added.filter((r) => String(r.code).toUpperCase() === "CEO");
  if (ceo.length) {
    throw new AppError("PRIVILEGED_ROLE", "Only a CEO can give the CEO role.", 403);
  }
  // A personal role is one person's own extra access (14950). It is given
  // through Extra Access, never as a role, and never to somebody else.
  if (added.some((r) => r.personal_user_id)) {
    throw new AppError("PERSONAL_ROLE", "This is one person's own access. Change it on that person.", 409);
  }
  if (added.length !== adding.length) {
    throw new AppError("ROLE_NOT_FOUND", "One of these roles no longer exists. Reload and pick again.", 422);
  }
}

/**
 * D1 (owner, 15/12/2026): only a CEO changes a CEO. A Super Admin could change
 * the CEO's email (seen in the audit, S-01), then send an invitation or a
 * password reset to the new address: a takeover around rule 3 below. The same
 * rule now covers the email, the username, the employee link, the 2FA reset,
 * the status and the invitation. `what` finishes the sentence.
 */
async function assertMayTouchCeo(client, { id, actor, what }) {
  if (actor && actor.is_ceo) return;
  const targetCodes = await repo.roleCodes(client, id);
  if (targetCodes.map((c) => String(c).toUpperCase()).includes("CEO")) {
    throw new AppError("PRIVILEGED_TARGET", `Only a CEO can ${what} a CEO.`, 403);
  }
}

/** SEC H4, rule 3. */
async function assertMaySetPassword(client, { id, actor }) {
  if (!actor || !actor.user_id) {
    throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
  }
  if (String(actor.user_id) === String(id)) return; // your own password is yours
  const targetCodes = await repo.roleCodes(client, id);
  if (targetCodes.includes("CEO") && !actor.is_ceo) {
    throw new AppError(
      "PRIVILEGED_TARGET",
      "Only a CEO can set a CEO's password. Use the password-reset flow so the account holder chooses it.",
      403,
    );
  }
}

/**
 * D1 (owner, 15/12/2026): when anyone's sign-in email changes, the OLD address
 * is told, so a change the person did not make is seen by the one person who
 * can object. And the NEW one (D15 of the year-end review): that is where the
 * person reads which address they sign in with from now on. After the commit
 * and best effort: the change is made and logged either way, and a mail server
 * having a bad day must not undo it.
 */
async function tellBothAddresses(client, { user, newEmail, actor = {} }) {
  await tellAddress(client, { user, newEmail, actor, to: "old" });
  await tellAddress(client, { user, newEmail, actor, to: "new" });
}
async function tellAddress(client, { user, newEmail, actor, to }) {
  try {
    const old = to === "old";
    const brand = await mailBrand(client);
    const lang = await personLanguage(client, user.user_id);
    const fr = lang === "fr";
    const name = firstNameOf(user.full_name);
    const heading = fr ? "Votre adresse de connexion a changé" : "Your sign-in email was changed";
    const mail = {
      lang, heading,
      preheader: fr ? "Si vous ne vous y attendiez pas, prévenez votre administrateur." : "If you did not expect this, tell your administrator.",
      lead: fr
        ? [
          old
            ? `Bonjour${name ? ` ${name}` : ""}, l'adresse avec laquelle vous vous connectez à ${brand.name} a été modifiée. Les liens de connexion et de réinitialisation du mot de passe iront désormais à la nouvelle adresse.`
            : `Bonjour${name ? ` ${name}` : ""}, vous vous connectez désormais à ${brand.name} avec cette adresse. Votre mot de passe ne change pas. Les liens de connexion et de réinitialisation du mot de passe arriveront ici.`,
          "Si vous ne vous y attendiez pas, prévenez votre administrateur sans attendre.",
        ]
        : [
          old
            ? `Hi ${name || "there"}, the email you sign in to ${brand.name} with was changed. From now on, sign-in links and password resets go to the new address.`
            : `Hi ${name || "there"}, from now on you sign in to ${brand.name} with this address. Your password stays the same. Sign-in links and password resets come here.`,
          "If you did not expect this, tell your administrator straight away.",
        ],
      facts: [
        old ? { label: fr ? "Nouvelle adresse" : "New email", value: newEmail } : { label: fr ? "Ancienne adresse" : "Old email", value: user.email },
        { label: fr ? "Modifiée par" : "Changed by", value: actor.display_name || actor.full_name || actor.email || (fr ? "Un administrateur" : "An administrator") },
        { label: fr ? "Le" : "On", value: kit(lang, await timezoneOf(client).catch(() => undefined)).moment(new Date(), { year: "always" }) },
      ],
    };
    await emailService.send(client, {
      to: old ? user.email : newEmail,
      subject: heading,
      ...dressed(mail, brand),
      language: lang,
      purpose: "NOTIFICATIONS",
      moduleKey: events.MODULE,
      sendPoint: "auth.email_changed",
    });
  } catch (err) {
    // The change stands and is in the Audit Log; the notice is the extra.
    // (taxonomy: degraded-optional)
    logger.warn({ err, user_id: user.user_id, to }, "[auth] could not tell an address about an email change");
  }
}

/**
 * What a linked employee record decides on this save (D15 of the year-end
 * review). Its name is the login's name, whatever the form sent. Its work
 * email is the only other address the login may move to: a different one typed
 * here would be a third, that HR never wrote down. A record with neither, and
 * a login with no record, decide nothing and stay as typed.
 */
async function applyEmployeeRecord(client, { before, fields }) {
  const relinked = fields.employee_id !== undefined;
  const employeeId = relinked ? fields.employee_id : before.employee_id;
  const record = employeeId ? await repo.employeeIdentity(client, employeeId) : null;
  if (!record) return;
  if (record.full_name) {
    const typed = fields.full_name === undefined ? null : String(fields.full_name).trim();
    if (!relinked && typed !== null && typed !== before.full_name && typed !== record.full_name) {
      throw new AppError("NAME_FROM_EMPLOYEE", "This person's name comes from their employee record. Change it there, in People & HR, and it changes here.", 422, {
        full_name: ["Comes from the employee record"],
      });
    }
    if (record.full_name !== before.full_name) fields.full_name = record.full_name;
    else delete fields.full_name;
  }
  const email = fields.email;
  if (!relinked && record.work_email && email !== undefined && email !== String(before.email).toLowerCase() && email !== record.work_email) {
    throw new AppError("EMAIL_FROM_EMPLOYEE", "This person's email comes from their employee record. Change the work email there, in People & HR, then confirm it here.", 422, {
      email: ["Comes from the employee record"],
    });
  }
}

/**
 * An administrator's answer to "Work Email Changed" on Users (PPL-02): sign in
 * with the new one, or keep the one in use. This is the only way a work email
 * written by HR reaches the sign-in email, and it takes `edit` on Users.
 *
 * `email` is the address the administrator was looking at. HR may have changed
 * it again since, and nobody confirms an address they have not read.
 */
async function decideWorkEmail(client, { id, email, use, actor = {} }) {
  const before = await repo.getUserSafe(client, id);
  if (!before) throw new AppError("NOT_FOUND", "User not found", 404);
  const { work_email: workEmail } = await repo.employeeSide(client, id);
  if (!workEmail) throw new AppError("NO_WORK_EMAIL", "This person's employee record has no work email.", 409);
  if (String(email).trim().toLowerCase() !== workEmail) {
    throw new AppError("WORK_EMAIL_MOVED", `The work email was changed again, to ${workEmail}. Check it and confirm it again.`, 409);
  }
  const current = String(before.email || "").toLowerCase();
  if (use && workEmail === current) return getUser(client, id);
  await assertMayTouchCeo(client, { id, actor, what: "change the email, username or employee of" });
  if (use) await companyWall.assertNotHeldBehind(client, "app_user.email", workEmail);
  if (use && (await repo.emailTaken(client, workEmail, id))) {
    throw new AppError("EMAIL_TAKEN", `Another login already uses ${workEmail}. Change that one first.`, 409);
  }
  const fields = use ? { email: workEmail, work_email_kept: null } : { work_email_kept: workEmail };
  await client.query("BEGIN");
  try {
    await repo.updateUserFields(client, id, fields);
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "app_user:" + id, before, after: fields });
    await client.query("COMMIT");
  } catch (err) { await client.query("ROLLBACK"); throw err; }
  if (use) {
    await identityCache.invalidateUser(id);
    if (before.email) await tellBothAddresses(client, { user: before, newEmail: workEmail, actor });
  }
  return getUser(client, id);
}

async function updateUser(client, { id, patch = {}, actor = {} }) {
  const before = await repo.getUserSafe(client, id);
  if (!before) throw new AppError("NOT_FOUND", "User not found", 404);
  await client.query("BEGIN");
  try {
    const fields = {};
    for (const k of ["username", "full_name", "whatsapp_number"]) if (patch[k] !== undefined) fields[k] = patch[k];
    if (patch.email !== undefined) fields.email = String(patch.email).toLowerCase();
    // employee_id: only apply when it actually CHANGES, so editing other fields
    // never re-touches a now-stale employee link (that would raise a raw FK 409
    // and make the user impossible to edit). When it does change to a real value,
    // validate the target exists and return a clear message instead of a 23503.
    if (patch.employee_id !== undefined && (patch.employee_id || null) !== (before.employee_id || null)) {
      await companyWall.assertHasCompany(client, patch.employee_id);
      if (patch.employee_id && !(await repo.employeeExists(client, patch.employee_id))) {
        throw new AppError("EMPLOYEE_NOT_FOUND", "That employee record no longer exists. Pick another or clear the link.", 422);
      }
      fields.employee_id = patch.employee_id || null;
    }
    await applyEmployeeRecord(client, { before, fields });
    const identityChanged = ["email", "username", "employee_id"].some(
      (k) => fields[k] !== undefined && String(fields[k] ?? "") !== String(before[k] ?? ""),
    );
    if (identityChanged) await assertMayTouchCeo(client, { id, actor, what: "change the email, username or employee of" });
    for (const k of ["email", "username"]) if (fields[k] !== before[k]) await companyWall.assertNotHeldBehind(client, `app_user.${k}`, fields[k]);
    if (Object.keys(fields).length) await repo.updateUserFields(client, id, fields);
    if (Array.isArray(patch.role_ids)) {
      // SEC H4: before the last-owner guard, which only ever looked at REMOVAL.
      await assertMayChangeRoles(client, { id, roleIds: patch.role_ids, actor });
      // Last-owner guard (4.3): don't let a role change strip the CEO role from
      // the last active CEO — that would strand the tenant with no owner. Mirrors
      // the existing last-CEO guard on setStatus.
      const currentCodes = await repo.roleCodes(client, id);
      if (currentCodes.includes("CEO")) {
        const ceoId = await repo.ceoRoleId(client);
        const keepsCeo = ceoId && patch.role_ids.map(String).includes(String(ceoId));
        if (!keepsCeo && (await repo.countActiveCeos(client)) <= 1) {
          throw new AppError("LAST_CEO", "Cannot remove the CEO role from the last active CEO", 409);
        }
      }
      await repo.setRoles(client, id, patch.role_ids);
    }
    await identityCache.invalidateUser(id);
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "app_user:" + id, before, after: fields });
    await client.query("COMMIT");
    // Copies a user created before mirroring existed (whose first TEST write
    // would otherwise 23503) and keeps an existing sandbox row's name in step.
    await mirrorUserBestEffort(client, id);
    if (fields.email !== undefined && before.email && fields.email !== String(before.email).toLowerCase()) {
      await tellBothAddresses(client, { user: before, newEmail: fields.email, actor });
    }
    return getUser(client, id);
  } catch (err) { await client.query("ROLLBACK"); throw err; }
}
/** Admin/self password reset — Argon2id re-hash + drop cached identity. */
async function setPassword(client, { id, newPassword, actor = {} }) {
  const target = await repo.getUserSafe(client, id);
  if (!target) throw new AppError("NOT_FOUND", "User not found", 404);
  await assertMaySetPassword(client, { id, actor }); // SEC H4
  await passwordPolicy.assertStrongPassword(newPassword, { email: target.email });
  const hash = await argon2.hash(String(newPassword), ARGON);
  const row = await repo.setPasswordHash(client, id, hash);
  if (!row) throw new AppError("NOT_FOUND", "User not found", 404);
  await identityCache.invalidateUser(id);
  await audit(client, { actorUserId: actor.user_id || null, action: "app_user.password_set", moduleKey: events.MODULE, entityRef: "app_user:" + id });
  return { updated: true };
}
/** Lifecycle: ACTIVE / SUSPENDED / LOCKED. Cannot suspend/lock the last active CEO. */
async function setStatus(client, { id, status, actor = {} }) {
  if (!["ACTIVE", "SUSPENDED", "LOCKED"].includes(status)) throw new AppError("BAD_STATUS", "status must be ACTIVE/SUSPENDED/LOCKED", 422);
  const before = await repo.getUserSafe(client, id);
  if (!before) throw new AppError("NOT_FOUND", "User not found", 404);
  await assertMayTouchCeo(client, { id, actor, what: "suspend, lock or reactivate" });
  if (status !== "ACTIVE" && before.status === "ACTIVE") {
    const codes = await repo.roleCodes(client, id);
    if (codes.includes("CEO") && (await repo.countActiveCeos(client)) <= 1) {
      throw new AppError("LAST_CEO", "Cannot suspend/lock the last active CEO", 409);
    }
  }
  const row = await repo.setStatus(client, id, status);
  // D2 (owner, 15/12/2026): Suspend and Lock end every session at once. Before
  // this a suspended person's refresh still answered, and reactivating them
  // brought the old session back (audit S-03).
  if (status !== "ACTIVE") {
    const killed = await repo.killAllSessionsForUser(client, id, actor.user_id || null);
    await Promise.allSettled(killed.map((sid) => sessionStore.removeSession(sid, id)));
  }
  await identityCache.invalidateUser(id);
  // Sandbox reads app_user.status too; a suspended user must not stay ACTIVE there.
  await mirrorUserBestEffort(client, id);
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: "app_user:" + id, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: "app_user.status." + status.toLowerCase(), moduleKey: events.MODULE, entityRef: "app_user:" + id, before, after: row });
  return row;
}

/**
 * D6 (owner, 15/12/2026, audit U-03): Remove.
 *
 *   never signed in   deleted, with their roles and own access. If anything in
 *                     the company already points at them (a record they were
 *                     named on), they are archived instead, so nothing loses
 *                     its name.
 *   has signed in     archived: every session ended, the account suspended,
 *                     hidden from the list and the pickers, and Restore brings
 *                     them back. Their name stays on every record and in the
 *                     Audit Log.
 *
 * Never yourself, never the last CEO, and a CEO only by a CEO (D1).
 */
async function removeUser(client, { id, actor = {} }) {
  return atomically(client, () => removeUserInTx(client, { id, actor }));
}
async function removeUserInTx(client, { id, actor }) {
  if (actor.user_id && String(actor.user_id) === String(id)) {
    throw new AppError("SELF_REMOVE", "You cannot remove yourself. Ask another administrator.", 403);
  }
  const before = await repo.getUserSafe(client, id);
  if (!before) throw new AppError("NOT_FOUND", "User not found", 404);
  await assertMayTouchCeo(client, { id, actor, what: "remove" });
  const codes = await repo.roleCodes(client, id);
  if (codes.includes("CEO") && before.status === "ACTIVE" && (await repo.countActiveCeos(client)) <= 1) {
    throw new AppError("LAST_CEO", "Cannot remove the last active CEO", 409);
  }

  if (!before.last_login_at) {
    await client.query("SAVEPOINT remove_user");
    try {
      await repo.deleteUser(client, id);
      await client.query("RELEASE SAVEPOINT remove_user");
      await identityCache.invalidateUser(id);
      await identityCache.invalidateGrants();
      await audit(client, {
        actorUserId: actor.user_id || null, action: "app_user.removed",
        moduleKey: events.MODULE, entityRef: "app_user:" + id, before, isSensitive: true,
      });
      return { user_id: id, removed: "deleted" };
    } catch (err) {
      await client.query("ROLLBACK TO SAVEPOINT remove_user");
      if (!err || err.code !== "23503") throw err;
      // Something already names them: archive, so it keeps its name.
    }
  }

  const killed = await repo.killAllSessionsForUser(client, id, actor.user_id || null);
  await Promise.allSettled(killed.map((sid) => sessionStore.removeSession(sid, id)));
  const row = await repo.setArchived(client, id, { archived: true, by: actor.user_id || null });
  await identityCache.invalidateUser(id);
  await mirrorUserBestEffort(client, id);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "app_user.archived",
    moduleKey: events.MODULE, entityRef: "app_user:" + id, before, after: row, isSensitive: true,
  });
  return { user_id: id, removed: "archived", user: row };
}

/** D6: Restore an archived person. They come back Active with what they held. */
async function restoreUser(client, { id, actor = {} }) {
  const before = await repo.getUserSafe(client, id);
  if (!before) throw new AppError("NOT_FOUND", "User not found", 404);
  if (!before.archived_at) throw new AppError("NOT_ARCHIVED", "This person has not been removed.", 409);
  await assertMayTouchCeo(client, { id, actor, what: "restore" });
  const row = await repo.setArchived(client, id, { archived: false });
  await identityCache.invalidateUser(id);
  await mirrorUserBestEffort(client, id);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "app_user.restored",
    moduleKey: events.MODULE, entityRef: "app_user:" + id, before, after: row,
  });
  return row;
}

// ── Per-user email signature (2.1) ──
async function getSignature(client, userId) {
  const u = await repo.getUserSafe(client, userId);
  if (!u) throw new AppError("NOT_FOUND", "User not found", 404);
  return repo.getSignature(client, userId);
}
async function setSignature(client, { id, html, actor = {} }) {
  const u = await repo.getUserSafe(client, id);
  if (!u) throw new AppError("NOT_FOUND", "User not found", 404);
  const row = await repo.upsertSignature(client, id, html || "");
  await audit(client, { actorUserId: actor.user_id || null, action: "app_user.email_signature.set", moduleKey: events.MODULE, entityRef: "app_user:" + id, after: row });
  return row;
}

// ── Quick PIN — one per person, on any device (14230) ──
//
// Owner decision, 29 Sep 2026: the PIN belongs to the PERSON. Set once, it
// signs them in on their phone, their laptop, anywhere; the passkey is the one
// credential that belongs to a device.
//
// Four digits were safe on ONE device because an attacker needed the device.
// Valid anywhere, an attacker needs only the email — so the limits that used to
// be per device are now per account, and they count every miss from everywhere:
//
//   · PIN_MAX_FAILS misses IN A ROW switch the PIN off. The owner's correct PIN
//     ends the run, which alone would let a patient attacker keep guessing four
//     at a time between the owner's own sign-ins — so
//   · PIN_WINDOW_MAX misses in any PIN_WINDOW_DAYS switch it off as well, and
//     the owner's success does NOT reset that. Ten guesses a month against a
//     10,000-code space (less the refused patterns) is ~0.1%, and the owner is
//     told at the first switch-off.
//   · Switched off means DELETED: the person signs in another way and sets a
//     new PIN. Nothing re-enables the old one.
//
// And the PIN stands in for the PASSWORD, never for the second factor: an
// account with an authenticator app is asked for its code after the PIN, the
// same as after the password. (Before, the device binding was the second
// factor; there is no device binding now.) A passkey is still the one-touch way
// in for those accounts — it is two factors on its own.
//
// Setting or changing the PIN requires a FRESH sign-in (or the current password
// — session-policy.assertFreshAuth), because it hands out a permanent way in.
const PIN_MAX_FAILS = 5;
const PIN_WINDOW_MAX = 10;
const PIN_WINDOW_DAYS = 30;

/** The one security alert every new way into an account raises (unconditional). */
async function notifyCredentialChange(client, { userId, title, body, titleFr, bodyFr, entityRef }) {
  try {
    await notificationRepo.insertForUser(client, {
      userId,
      eventTypeKey: null,
      title,
      body,
      titleFr,
      bodyFr,
      entityRef,
      priority: "HIGH",
      category: "security",
      linkUrl: "/security/my-security",
    });
  } catch (err) {
    // The credential change already happened and is audited; failing it over
    // the bell icon would leave the user unable to set a PIN when the
    // notification table is having a bad day. (taxonomy: degraded-optional)
    logger.warn({ err, user_id: userId }, "[auth] credential-change notification failed");
  }
}

/** Is a Quick PIN set for this person? Rides on every user block the client caches. */
async function quickPinFlag(client, userId) {
  try {
    return await repo.hasQuickPin(client, userId);
  } catch (err) {
    // The flag only decides whether the sign-in screen OFFERS the PIN; a
    // wrong "false" costs a tap on "Use password", never a sign-in.
    // (taxonomy: degraded-optional)
    logger.warn({ err, user_id: userId }, "[auth] quick-pin flag unavailable");
    return false;
  }
}

async function setQuickPin(client, { userId, pin, sessionId = null, currentPassword = null }) {
  const user = await repo.getUserSafe(client, userId);
  if (!user) throw new AppError("NOT_FOUND", "User not found", 404);

  const weak = quickPin.weakPinReason(pin);
  if (weak) throw new AppError("WEAK_PIN", weak, 422);

  await sessionPolicy.assertFreshAuth(client, { sessionId, userId, currentPassword });

  const pinHash = await argon2.hash(String(pin), ARGON);
  const row = await repo.upsertQuickPin(client, { userId, pinHash });
  const changed = row && row.inserted === false;
  await audit(client, {
    actorUserId: userId,
    action: changed ? "app_user.quick_pin.changed" : "app_user.quick_pin.set",
    moduleKey: events.MODULE,
    entityRef: "app_user:" + userId,
    isSensitive: true,
  });
  await notifyCredentialChange(client, {
    userId,
    title: changed ? "Your Quick PIN was changed" : "A Quick PIN was set up on your account",
    body: changed
      ? "Your Quick PIN was changed. The old one no longer works on any device. If this wasn't you, change your password now."
      : "A Quick PIN now signs you in on any device. If this wasn't you, turn it off in My security and change your password.",
    titleFr: changed ? "Votre code PIN rapide a été changé" : "Un code PIN rapide a été créé sur votre compte",
    bodyFr: changed
      ? "Votre code PIN rapide a été changé. L'ancien ne fonctionne plus sur aucun appareil. Si ce n'était pas vous, changez votre mot de passe maintenant."
      : "Un code PIN rapide permet désormais de vous connecter sur n'importe quel appareil. Si ce n'était pas vous, désactivez-le dans Ma sécurité et changez votre mot de passe.",
    entityRef: "app_user:" + userId,
  });
  return { enabled: true, created_at: row.created_at, updated_at: row.updated_at, last_used_at: row.last_used_at };
}

async function getQuickPinStatus(client, userId) {
  const row = await repo.quickPinStatus(client, userId);
  return row ? { enabled: true, ...row } : { enabled: false, created_at: null, updated_at: null, last_used_at: null };
}

async function removeQuickPin(client, { userId }) {
  const row = await repo.deleteQuickPin(client, userId);
  if (!row) throw new AppError("NOT_FOUND", "No Quick PIN is set up", 404);
  await audit(client, { actorUserId: userId, action: "app_user.quick_pin.removed", moduleKey: events.MODULE, entityRef: "app_user:" + userId, isSensitive: true });
  await notifyCredentialChange(client, {
    userId,
    title: "Your Quick PIN was turned off",
    body: "Your Quick PIN no longer signs you in on any device. If this wasn't you, change your password.",
    titleFr: "Votre code PIN rapide a été désactivé",
    bodyFr: "Votre code PIN rapide ne permet plus de vous connecter, sur aucun appareil. Si ce n'était pas vous, changez votre mot de passe.",
    entityRef: "app_user:" + userId,
  });
  return { enabled: false };
}

/**
 * Sign in with the email and the PIN, from any device. `deviceId` is accepted
 * and ignored: a client from before 14230 still sends one.
 *
 * Returns the token pair, or `{ pending_2fa }` for an account with an
 * authenticator app — the PIN replaced the password, not the code.
 */
async function pinLogin(client, { email, pin, ip, userAgent, environment, deviceTrusted = false }) {
  const unavailable = new AppError(
    "PIN_LOGIN_UNAVAILABLE",
    "Quick PIN isn't set up for this account. Sign in with your password.",
    401,
  );
  const user = await repo.findByEmail(client, String(email || "").toLowerCase());
  if (!user || user.status !== "ACTIVE") throw unavailable;
  const row = await repo.getQuickPin(client, user.user_id);
  if (!row) throw unavailable;

  const ok = await argon2.verify(row.pin_hash, String(pin || "")).catch(() => false);
  if (!ok) {
    const { failed_attempts: inRow, window_failures: inWindow } = await repo.recordQuickPinFailure(client, user.user_id);
    const left = Math.max(0, Math.min(PIN_MAX_FAILS - inRow, PIN_WINDOW_MAX - inWindow));
    const lockedOut = left === 0;
    if (lockedOut) {
      await repo.deleteQuickPin(client, user.user_id);
      await audit(client, {
        actorUserId: user.user_id,
        action: "app_user.quick_pin.locked_out",
        moduleKey: events.MODULE,
        entityRef: "app_user:" + user.user_id,
        after: { in_a_row: inRow, in_window: inWindow },
        ip,
        isSensitive: true,
      });
      await notifyCredentialChange(client, {
        userId: user.user_id,
        title: "Your Quick PIN was switched off after too many wrong attempts",
        body:
          inRow >= PIN_MAX_FAILS
            ? `Someone entered a wrong Quick PIN ${PIN_MAX_FAILS} times in a row, so it was switched off on every device. If this wasn't you, change your password, then set a new PIN.`
            : `Your Quick PIN was entered wrongly ${PIN_WINDOW_MAX} times in ${PIN_WINDOW_DAYS} days, so it was switched off on every device. If this wasn't you, change your password, then set a new PIN.`,
        titleFr: "Votre code PIN rapide a été désactivé après trop d'essais incorrects",
        bodyFr:
          inRow >= PIN_MAX_FAILS
            ? `Quelqu'un a saisi un mauvais code PIN rapide ${PIN_MAX_FAILS} fois de suite\u00a0: il a été désactivé sur tous les appareils. Si ce n'était pas vous, changez votre mot de passe, puis créez un nouveau code.`
            : `Votre code PIN rapide a été mal saisi ${PIN_WINDOW_MAX} fois en ${PIN_WINDOW_DAYS} jours\u00a0: il a été désactivé sur tous les appareils. Si ce n'était pas vous, changez votre mot de passe, puis créez un nouveau code.`,
        entityRef: "app_user:" + user.user_id,
      });
    }
    await emitEvent(client, { eventTypeKey: events.LOGIN_FAILED, moduleKey: events.MODULE, entityRef: "app_user:" + user.user_id, payload: { method: "pin", reason: lockedOut ? "pin_lockout" : "bad_pin" } });
    throw new AppError(
      lockedOut ? "PIN_LOCKED" : "INVALID_PIN",
      lockedOut
        ? "Too many wrong PINs: your Quick PIN is now off. Sign in with your password, then set a new one."
        : `That PIN isn't right. ${left} attempt${left === 1 ? "" : "s"} left before your Quick PIN is switched off.`,
      401,
      lockedOut ? null : { attempts_left: left },
    );
  }
  await repo.recordQuickPinSuccess(client, user.user_id);

  if (user.is_2fa_enabled && !deviceTrusted) return twoFaChallenge(user.user_id, "pin");
  return issueSessionTokens(client, user, {
    ip,
    userAgent,
    environment,
    method: user.is_2fa_enabled ? "pin+trusted_device" : "pin",
  });
}

module.exports = {
  removeUser,
  restoreUser,
  assertMayTouchCeo,
  tellBothAddresses,
  decideWorkEmail,
  listUsers, getUser, listLinkableEmployees, createUser, updateUser, setPassword, setStatus,
  // Exported for tests: who may change whose roles (SEC H4, USR-01).
  assertMayChangeRoles,
  getSignature, setSignature,
  setQuickPin, getQuickPinStatus, removeQuickPin, pinLogin,
  PIN_MAX_FAILS, PIN_WINDOW_MAX,
  issueSessionTokens,
  login,
  // Exported for tests: the throttle curve is the security-relevant decision
  // here, and it should be assertable without standing up a database.
  throttleFor,
  verifyTotp,
  twoFaChallenge,
  setupTotp,
  enableTotp,
  disableTotp,
  mfaStatus,
  setMfaFrequency,
  resetMfaForUser,
  // Exported for tests: the trust window and the recovery-code alphabet are
  // the security-relevant decisions here, and both should be assertable
  // without standing up a database.
  mfaTrustUntil,
  normaliseRecoveryCode,
  MFA_FREQUENCIES,
  refresh,
  refreshTokenReused,
  refreshTokenState,
  REFRESH_GRACE_SECONDS,
  me,
  logout,
  setAvatar,
  removeAvatar,
  requestPasswordReset,
  resetPassword,
  issueInvite,
  changeOwnPassword,
};
