/**
 * Session policy: how long a session lives, when it locks, and when it is
 * still "fresh".
 *
 * ── THE RULE (owner decision, 3 Dec 2026) ───────────────────────────────────
 *
 * Four numbers, and one principle above them: "Idle must really be idle. No one
 * should ever be working and it locks them out."
 *
 *   SESSION_IDLE_MIN      60   minutes without a real user action (a key, a
 *                              click, a scroll, a touch, a drag, an upload in
 *                              progress, a call, a video playing) in ANY tab of
 *                              the workspace. Then the screen locks.
 *   SESSION_LENGTH_MIN    480  minutes from sign-in (8 hours) after which the
 *                              person signs in again. NEVER while they are
 *                              working: past this point the lock waits for...
 *   SESSION_PAUSE_MIN     10   ...the next pause this long. Working through the
 *                              eighth hour carries on; stepping away for ten
 *                              minutes locks.
 *   SESSION_HARD_MAX_MIN  1440 the absolute backstop. A session in continuous
 *                              use for a whole day signs in again, so a lifted
 *                              refresh token cannot be kept alive for ever by
 *                              claiming activity.
 *
 * WHO KNOWS WHETHER THE PERSON IS WORKING. Only the browser. A tab polls the
 * API whether anybody is at it, so "the last refresh" says nothing about the
 * person; and a person typing a long form for twenty minutes may make no
 * request at all. So the client reports, on every refresh, how many seconds
 * ago the person last did something (`idle_seconds`, relative: the browser's
 * clock is not ours), and the server judges idle by that. A client that sends
 * nothing (a build from before this rule) is judged by the time since its last
 * refresh, as before, and is never given the deferred lock.
 *
 * The names changed with the meaning (they were SESSION_INACTIVITY_MIN, which
 * measured refreshes, and SESSION_MAX_AGE_MIN, a hard two-hour ceiling), so a
 * server .env still carrying the old lines cannot silently keep the old rule.
 *
 * Enforced here, not only in the browser:
 *
 *   1. `verdict()` decides every refresh: past the backstop, idle past the
 *      window, or past the length and not working, the session ends.
 *   2. Every ACCESS token is capped: at the sign-in length while inside it
 *      (so the API re-asks at that moment), and at the pause window after it.
 *      The REFRESH token lives to the backstop, because a person who is typing
 *      across the eight-hour mark refreshes after it and must not find their
 *      refresh token already dead.
 *
 * Unlocking costs one fingerprint or PIN and lands the user where they were.
 *
 * ── FRESH AUTH ──────────────────────────────────────────────────────────────
 *
 * Adding a sign-in credential (a passkey, a Quick PIN device) hands out a
 * PERMANENT way into the account. Allowing it on nothing more than a live
 * access token means a token lifted from a browser (15 minutes of value on its
 * own) can be converted into a key that survives a password change. So it is
 * allowed only within CREDENTIAL_ENROL_WINDOW_MIN of the session's sign-in,
 * which covers the "add a passkey now?" offer straight after signing in, and
 * past that it needs the current password.
 */
"use strict";

const argon2 = require("argon2");
const { config } = require("../../../config/env");
const { AppError } = require("../../../utils/errors");

/** "15m" | "30d" | "3600" | 3600 → seconds. Unparseable → the fallback. */
function ttlSeconds(value, fallback = 15 * 60) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.floor(value);
  const m = /^\s*(\d+)\s*([smhd]?)\s*$/i.exec(String(value || ""));
  if (!m) return fallback;
  const n = Number(m[1]);
  const unit = (m[2] || "s").toLowerCase();
  return n * { s: 1, m: 60, h: 3600, d: 86400 }[unit];
}

/** The sign-in length, in seconds: when the person is next asked to sign in. */
function maxAgeSeconds() {
  return Math.max(60, Number(config.SESSION_LENGTH_MIN) * 60);
}

/** The absolute backstop, in seconds. Never shorter than the sign-in length. */
function hardMaxSeconds() {
  return Math.max(maxAgeSeconds(), Number(config.SESSION_HARD_MAX_MIN) * 60);
}

/** The idle window, in seconds. */
function idleSeconds() {
  return Math.max(60, Number(config.SESSION_IDLE_MIN) * 60);
}

/** Past the sign-in length, a pause this long locks. */
function pauseSeconds() {
  return Math.max(60, Number(config.SESSION_PAUSE_MIN) * 60);
}

/**
 * Seconds until the sign-in length is reached. Never negative. A session whose
 * age is unknown (a NULL created_at cannot happen, the column is NOT NULL, but
 * a mocked row can) is treated as brand new rather than as expired, so a
 * missing value cannot become a mass sign-out.
 */
function remainingSeconds(ageSeconds) {
  const age = Number(ageSeconds);
  if (!Number.isFinite(age) || age < 0) return maxAgeSeconds();
  return Math.max(0, Math.floor(maxAgeSeconds() - age));
}

/** Seconds until the backstop. Never negative; unknown age counts as new. */
function hardRemainingSeconds(ageSeconds) {
  const age = Number(ageSeconds);
  if (!Number.isFinite(age) || age < 0) return hardMaxSeconds();
  return Math.max(0, Math.floor(hardMaxSeconds() - age));
}

/** Access token life: its own TTL, or `remaining` if shorter. */
function accessTtlFor(remaining) {
  return Math.max(1, Math.min(ttlSeconds(config.JWT_ACCESS_TTL), remaining));
}

/** Refresh token life: its own TTL, never past `remaining` (the backstop). */
function refreshTtlFor(remaining) {
  return Math.max(1, Math.min(ttlSeconds(config.JWT_REFRESH_TTL, hardMaxSeconds()), remaining));
}

/**
 * The client's report of how long ago the person last did something, as whole
 * seconds, or null when it sent none (or sent nonsense, which is treated the
 * same: no claim of activity).
 */
function reportedIdle(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

/** "8 hours", "90 minutes": the length as a person says it. */
function lengthText() {
  const min = Math.round(maxAgeSeconds() / 60);
  return min >= 60 && min % 60 === 0 ? `${min / 60} hours` : `${min} minutes`;
}

/**
 * Judge one refresh. Pure, so the whole rule is testable as a truth table.
 *
 *   ageSeconds          how long since sign-in (server clock)
 *   storedIdleSeconds   how long since the last recorded activity (server)
 *   reportedIdleSeconds what the client says: seconds since the person last
 *                       did something, in any tab. Absent for old clients.
 *
 * Returns { ok: false, reason, message } or { ok: true, overtime, expiresIn,
 * accessTtl, refreshTtl, idle }. `idle` is what the server now believes, for
 * recording; `expiresIn` is seconds to the sign-in length (0 once past it).
 */
function verdict({ ageSeconds, storedIdleSeconds, reportedIdleSeconds }) {
  const age = Number(ageSeconds);
  const knownAge = Number.isFinite(age) && age >= 0;
  const reported = reportedIdle(reportedIdleSeconds);
  const stored = storedIdleSeconds === null || storedIdleSeconds === undefined ? NaN : Number(storedIdleSeconds);
  // The client knows when the person last touched the app; the server only
  // knows when the tab last refreshed, which a polling tab does unattended and
  // a person typing a long form may not do for twenty minutes.
  const idle = reported !== null ? reported : Number.isFinite(stored) ? Math.max(0, stored) : null;

  if (knownAge && age >= hardMaxSeconds()) {
    return {
      ok: false,
      reason: "session_max_age",
      message: "This session has been open for a full day. Sign in again to continue.",
    };
  }
  if (idle !== null && idle > idleSeconds()) {
    return { ok: false, reason: "inactivity_timeout", message: "Session expired due to inactivity" };
  }
  const softLeft = remainingSeconds(age);
  const refreshTtl = refreshTtlFor(hardRemainingSeconds(age));
  if (softLeft > 0) {
    return { ok: true, overtime: false, expiresIn: softLeft, accessTtl: accessTtlFor(softLeft), refreshTtl, idle };
  }
  // Past the sign-in length: carry on only while the person is working. A
  // client that does not report activity cannot claim it.
  if (reported === null || reported >= pauseSeconds()) {
    return {
      ok: false,
      reason: "session_max_age",
      message: `You have been signed in for ${lengthText()}. Sign in again to continue.`,
    };
  }
  return { ok: true, overtime: true, expiresIn: 0, accessTtl: accessTtlFor(pauseSeconds()), refreshTtl, idle };
}

/**
 * Refuse to enrol a new sign-in credential on a stale session unless the
 * current password is supplied and correct.
 *
 * `sessionId` comes from the access token (`sid`). A token without one predates
 * session binding and is treated as stale — the password route still works.
 *
 * 403 (not 401) on purpose: the client treats a 401 as "token expired" and
 * would refresh-then-lock over what is only a missing password.
 */
async function assertFreshAuth(client, { sessionId, userId, currentPassword }) {
  let fresh = false;
  if (sessionId) {
    const { rows } = await client.query(
      `SELECT EXTRACT(EPOCH FROM (now() - created_at)) AS age_seconds
         FROM user_session
        WHERE session_id = $1 AND user_id = $2 AND killed_at IS NULL`,
      [sessionId, userId],
    );
    const age = rows[0] ? Number(rows[0].age_seconds) : NaN;
    fresh = Number.isFinite(age) && age <= Number(config.CREDENTIAL_ENROL_WINDOW_MIN) * 60;
  }
  if (fresh) return { via: "recent_sign_in" };

  if (!currentPassword) {
    throw new AppError(
      "REAUTH_REQUIRED",
      "For your security, confirm your password to add a new way to sign in.",
      403,
    );
  }
  const { rows } = await client.query(
    "SELECT password_hash, status FROM app_user WHERE user_id = $1",
    [userId],
  );
  const user = rows[0];
  const ok = user && user.status === "ACTIVE"
    ? await argon2.verify(user.password_hash, String(currentPassword)).catch(() => false)
    : false;
  if (!ok) {
    throw new AppError("INVALID_CURRENT_PASSWORD", "That's not your current password.", 403);
  }
  return { via: "password" };
}

module.exports = {
  ttlSeconds,
  maxAgeSeconds,
  hardMaxSeconds,
  idleSeconds,
  pauseSeconds,
  remainingSeconds,
  hardRemainingSeconds,
  accessTtlFor,
  refreshTtlFor,
  reportedIdle,
  lengthText,
  verdict,
  assertFreshAuth,
};
