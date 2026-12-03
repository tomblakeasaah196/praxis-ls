/**
 * Quick PIN for the admin console (platform 0132): sign in with the email and
 * four digits instead of the password, from any device.
 *
 * The owner's decisions (3 Dec 2026): the PIN belongs to the PERSON and works
 * on every device, and it is four digits, exactly like the tenant app's Quick
 * PIN (app_user.service setQuickPin / pinLogin, tenant migration 14230). This
 * file is that design on the platform tier.
 *
 * Valid anywhere, an attacker needs only the email, so every miss from every
 * device counts against the ACCOUNT:
 *
 *   · PIN_MAX_FAILS misses IN A ROW switch the PIN off. The person's correct
 *     PIN ends the run, which alone would let a patient attacker keep guessing
 *     four at a time between the owner's own sign-ins, so
 *   · PIN_WINDOW_MAX misses in any PIN_WINDOW_DAYS switch it off as well, and a
 *     correct PIN does NOT reset that count.
 *   · Switched off means DELETED: only a password sign-in, then setting a new
 *     PIN (which asks for the password again), brings one back.
 *
 * The sign-in answer never says whether the email exists. A wrong email, an
 * account without a PIN, a deactivated account, a wrong PIN and the miss that
 * switches the PIN off all get the SAME error, and an unknown email still pays
 * for one argon2 verification so the answer takes the same time. That is why
 * the console cannot say "3 tries left": a count is only there for an account
 * that exists. The person learns of a switch-off from the alert sent to them
 * and from the Audit Trail.
 *
 * Every set, change, removal and switch-off is written to the Audit Trail
 * (platform.platform_audit) and sent to the person as an alert, which also
 * reaches the phones they installed the console on.
 */
"use strict";

const crypto = require("crypto");
const argon2 = require("argon2");
const { quickPin } = require("@praxis/shared");
const { AppError } = require("../../utils/errors");
const { logger } = require("../../config/logger");
const platformDb = require("./db");
const auth = require("./auth.service");

const PIN_MAX_FAILS = 5;
const PIN_WINDOW_MAX = 10;
const PIN_WINDOW_DAYS = 30;
const ARGON = { type: argon2.argon2id };

/** Where an alert about the PIN opens the console. */
const MY_SECURITY_PATH = "/#/my-security";

/**
 * One answer for every failed PIN sign-in, whatever the reason (see the header).
 * The words tell a person who mistyped what happens next without telling a
 * stranger anything about the account.
 */
function noMatch() {
  return new AppError(
    "INVALID_CREDENTIALS",
    "That email and PIN don't match. After five wrong PINs the PIN is switched off: sign in with your password, then set a new one.",
    401,
  );
}

/**
 * A hash to verify against when there is no account or no PIN, so a miss on an
 * unknown email costs the same argon2 work as a miss on a real one. Made once,
 * from random bytes nobody knows.
 */
let decoyHash = null;
function decoy() {
  if (!decoyHash) decoyHash = argon2.hash(crypto.randomBytes(16).toString("hex"), ARGON);
  return decoyHash;
}

/** Audit Trail row. Never throws: a failed audit write must not fail the change it records. */
async function audit(actorId, action, targetId, payload) {
  try {
    await platformDb.query(
      "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,NULL,$2,$3,$4)",
      [actorId || null, action, `platform_user:${targetId}`, payload || {}],
    );
  } catch (err) {
    logger.warn({ err: err && err.message, action }, "[platform quick-pin] audit write failed");
  }
}

/**
 * Tell the person, on the bell and on their installed devices. The change has
 * already happened and is audited, so a notification table having a bad day
 * must not undo it. (taxonomy: degraded-optional)
 */
async function alert(platformUserId, title, body) {
  try {
    await require("./notifications.service").create({
      toUserId: platformUserId,
      type: "system",
      title,
      body,
      metadata: { path: MY_SECURITY_PATH, kind: "quick_pin" },
    });
  } catch (err) {
    logger.warn({ err: err && err.message, platform_user_id: platformUserId }, "[platform quick-pin] alert not sent");
  }
}

/** What My Security shows: on or off, and when. Never the hash. */
async function getStatus(platformUserId) {
  const { rows } = await platformDb.query(
    "SELECT created_at, updated_at, last_used_at FROM platform.platform_quick_pin WHERE platform_user_id = $1",
    [platformUserId],
  );
  const row = rows[0];
  return row
    ? { enabled: true, created_at: row.created_at, updated_at: row.updated_at, last_used_at: row.last_used_at }
    : { enabled: false, created_at: null, updated_at: null, last_used_at: null };
}

/**
 * Set or change the PIN. Asks for the current password every time: a PIN is a
 * permanent way into the account that administers every organisation, so a
 * console left open on someone's desk must not be enough to add one.
 */
async function setPin(platformUserId, { pin, currentPassword, ip = null }) {
  const weak = quickPin.weakPinReason(pin);
  if (weak) throw new AppError("WEAK_PIN", weak, 422);

  const { rows } = await platformDb.query(
    "SELECT platform_user_id, password_hash, is_active FROM platform.platform_user WHERE platform_user_id = $1",
    [platformUserId],
  );
  const user = rows[0];
  if (!user || !user.is_active) throw new AppError("NOT_FOUND", "User not found", 404);
  const passwordOk = await argon2.verify(user.password_hash, String(currentPassword || "")).catch(() => false);
  // 403, not 401: the console reads a 401 as "the sign-in expired" and would
  // sign the person out for mistyping their password.
  if (!passwordOk) throw new AppError("INVALID_CURRENT_PASSWORD", "That's not your current password.", 403);

  const pinHash = await argon2.hash(String(pin), ARGON);
  // A new PIN starts with a clean slate of attempts.
  const saved = (await platformDb.query(
    `INSERT INTO platform.platform_quick_pin (platform_user_id, pin_hash) VALUES ($1, $2)
     ON CONFLICT (platform_user_id) DO UPDATE SET
       pin_hash = EXCLUDED.pin_hash, failed_attempts = 0, window_started_at = NULL,
       window_failures = 0, updated_at = now()
     RETURNING created_at, updated_at, last_used_at, (xmax = 0) AS inserted`,
    [platformUserId, pinHash],
  )).rows[0];
  const changed = saved && saved.inserted === false;

  await audit(platformUserId, changed ? "platform_user.quick_pin.changed" : "platform_user.quick_pin.set", platformUserId, { ip });
  await alert(
    platformUserId,
    changed ? "Your Quick PIN was changed" : "A Quick PIN was set up on your account",
    changed
      ? "Your Quick PIN for Praxis LS Admin was changed. The old one no longer works on any device. If this wasn't you, turn it off in My Security and tell a Root Admin."
      : "A Quick PIN now signs you in to Praxis LS Admin on any device. If this wasn't you, turn it off in My Security and tell a Root Admin.",
  );
  return { enabled: true, created_at: saved.created_at, updated_at: saved.updated_at, last_used_at: saved.last_used_at };
}

/** Turn the PIN off. No password needed: taking a way in away cannot hurt the account. */
async function removePin(platformUserId, { ip = null } = {}) {
  const { rows } = await platformDb.query(
    "DELETE FROM platform.platform_quick_pin WHERE platform_user_id = $1 RETURNING platform_user_id",
    [platformUserId],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "No Quick PIN is set up", 404);
  await audit(platformUserId, "platform_user.quick_pin.removed", platformUserId, { ip });
  await alert(
    platformUserId,
    "Your Quick PIN was turned off",
    "Your Quick PIN no longer signs you in to Praxis LS Admin on any device. Your password still works.",
  );
  return { enabled: false, created_at: null, updated_at: null, last_used_at: null };
}

/**
 * Count one miss, atomically, against BOTH limits: the run of misses in a row
 * and the misses inside a rolling 30-day window (a window older than that
 * starts again at this miss). The right-hand sides read the row as it was.
 * '30 days' is PIN_WINDOW_DAYS, written out so the statement stays one literal.
 */
async function recordFailure(platformUserId) {
  const { rows } = await platformDb.query(
    `UPDATE platform.platform_quick_pin SET
       failed_attempts = failed_attempts + 1,
       window_failures = CASE WHEN window_started_at IS NULL OR window_started_at < now() - interval '30 days'
                              THEN 1 ELSE window_failures + 1 END,
       window_started_at = CASE WHEN window_started_at IS NULL OR window_started_at < now() - interval '30 days'
                                THEN now() ELSE window_started_at END
     WHERE platform_user_id = $1
     RETURNING failed_attempts, window_failures`,
    [platformUserId],
  );
  return rows[0] || { failed_attempts: 0, window_failures: 0 };
}

/**
 * Sign in with the email and the PIN, from any device. Returns what password
 * sign-in returns (the token pair and the person), through the same
 * auth.issueTokens.
 */
async function pinLogin({ email, pin, ip = null, userAgent = null }) {
  const { rows } = await platformDb.query(
    `SELECT u.platform_user_id, u.email, u.full_name, u.role, u.is_active, u.totp_secret_enc,
            q.pin_hash
       FROM platform.platform_user u
       LEFT JOIN platform.platform_quick_pin q ON q.platform_user_id = u.platform_user_id
      WHERE u.email = $1`,
    [String(email || "").trim().toLowerCase()],
  );
  const user = rows[0];
  const usable = !!(user && user.is_active && user.pin_hash);

  // Verified even when there is nothing to verify against, so the time taken
  // says nothing about whether the email exists.
  const hash = usable ? user.pin_hash : await decoy();
  const ok = (await argon2.verify(hash, String(pin || "")).catch(() => false)) && usable;
  if (!usable) throw noMatch();

  if (!ok) {
    const { failed_attempts: inRow, window_failures: inWindow } = await recordFailure(user.platform_user_id);
    if (inRow >= PIN_MAX_FAILS || inWindow >= PIN_WINDOW_MAX) {
      await platformDb.query("DELETE FROM platform.platform_quick_pin WHERE platform_user_id = $1", [user.platform_user_id]);
      await audit(user.platform_user_id, "platform_user.quick_pin.locked_out", user.platform_user_id, {
        in_a_row: inRow,
        in_window: inWindow,
        ip,
      });
      await alert(
        user.platform_user_id,
        "Your Quick PIN was switched off after too many wrong attempts",
        inRow >= PIN_MAX_FAILS
          ? `Someone entered a wrong Quick PIN ${PIN_MAX_FAILS} times in a row, so it was switched off on every device. Sign in with your password, then set a new PIN in My Security. If this wasn't you, tell a Root Admin.`
          : `Your Quick PIN was entered wrongly ${PIN_WINDOW_MAX} times in ${PIN_WINDOW_DAYS} days, so it was switched off on every device. Sign in with your password, then set a new PIN in My Security. If this wasn't you, tell a Root Admin.`,
      );
    }
    throw noMatch();
  }

  // A right PIN ends the run of misses. The 30-day window is NOT reset: that is its point.
  await platformDb.query(
    "UPDATE platform.platform_quick_pin SET failed_attempts = 0, last_used_at = now() WHERE platform_user_id = $1",
    [user.platform_user_id],
  );
  auth.assertNoSecondFactor(user);
  return auth.issueTokens(user, { ip, userAgent });
}

module.exports = {
  getStatus,
  setPin,
  removePin,
  pinLogin,
  PIN_MAX_FAILS,
  PIN_WINDOW_MAX,
  PIN_WINDOW_DAYS,
};
