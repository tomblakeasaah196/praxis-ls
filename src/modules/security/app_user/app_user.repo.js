/**
 * app_user is both the generic CRUD resource (list/get/create/update/
 * soft-delete on the app_user table, via the makeRepo/makeService/
 * makeController/makeRouter kit) and the home of auth's data access —
 * login/session lifecycle operate on this same table, so security/auth/
 * was folded in here rather than kept as a separate module directory.
 * See doc/WORK_DONE.md.
 */
"use strict";

const { makeRepo } = require("../../../shared/crud/resource");
const { updateOne, page, TOTAL_COL, listed, sameList } = require("../../../shared/db/query-helpers");
const { sortable } = require("../../../shared/records/changed-at");

const crud = makeRepo({
  // SEC H3. app_user is on the passthrough validator, so PATCH /users/:id reached
  // updateOne with an unfiltered body. password_hash, totp_secret_enc and
  // godmode_pin_hash are all columns of this table.
  //
  // failed_logins and last_login_at are excluded although they are harmless-
  // looking: they are system counters the auth path maintains, and a caller who
  // can reset failed_logins can defeat login throttling.
  writable: ["username", "email", "full_name", "is_2fa_enabled", "employee_id", "status", "whatsapp_number", "avatar_ref"],
  table: "app_user",
  pk: "user_id",
  activeColumn: null,
  searchColumn: null,
  orderBy: "created_at DESC",
  // API F-29: explicit allow-list; anything else is refused, not interpolated.
  sortable: ["created_at"],
  // API F-28: this repo uses makeRepo's list unchanged, which honours only
  // limit/offset/q — any other key was silently ignored. Now it is named.
  filterable: [],
});

async function findByEmail(client, email) {
  const { rows } = await client.query(
    `SELECT user_id, email, full_name, password_hash, status, failed_logins,
            last_failed_login_at, is_2fa_enabled
     FROM app_user
     WHERE email = $1`,
    [email],
  );
  return rows[0] || null;
}

async function recordLoginSuccess(client, userId) {
  await client.query(
    `UPDATE app_user
        SET failed_logins = 0, last_failed_login_at = NULL, last_login_at = now()
      WHERE user_id = $1`,
    [userId],
  );
}

async function recordLoginFailure(client, userId) {
  // SEC-C3: the timestamp is what makes the counter enforceable. Without it the
  // count is monotonic and meaningless — a user who mistyped twice a year ago
  // would be throttled today.
  await client.query(
    `UPDATE app_user
        SET failed_logins = failed_logins + 1,
            last_failed_login_at = now()
      WHERE user_id = $1`,
    [userId],
  );
}

async function createSession(client, { userId, deviceLabel, ip, userAgent, environment, keepSignedIn }) {
  const { rows } = await client.query(
    `INSERT INTO user_session (user_id, device_label, ip, user_agent, environment, keep_signed_in)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING session_id`,
    [userId, deviceLabel || null, ip || null, userAgent || null, environment || "live", keepSignedIn === true],
  );
  return rows[0].session_id;
}

async function getActiveSession(client, sessionId) {
  const { rows } = await client.query(
    `SELECT session_id, user_id, killed_at, last_seen_at, refresh_jti, keep_signed_in, created_at,
            previous_refresh_jti,
            EXTRACT(EPOCH FROM (now() - last_seen_at)) AS idle_seconds,
            EXTRACT(EPOCH FROM (now() - created_at)) AS age_seconds,
            EXTRACT(EPOCH FROM (now() - refresh_rotated_at)) AS rotated_seconds_ago
       FROM user_session WHERE session_id = $1`,
    [sessionId],
  );
  return rows[0] || null;
}

/**
 * Rotate the session's refresh token from `fromJti` to `toJti`, keeping the one
 * it replaces and when (the grace window, migration 15370). Only if the session
 * still holds `fromJti` (NULL for a legacy session): two refreshes that both
 * passed the checks must not both rotate, or the slower one hands its caller a
 * token the session has already moved past. True when this call rotated it.
 */
async function rotateRefreshJti(client, sessionId, fromJti, toJti) {
  const { rowCount } = await client.query(
    `UPDATE user_session
        SET previous_refresh_jti = refresh_jti, refresh_jti = $3, refresh_rotated_at = now()
      WHERE session_id = $1 AND refresh_jti IS NOT DISTINCT FROM $2`,
    [sessionId, fromJti || null, toJti],
  );
  return rowCount > 0;
}

/** Record the jti of the session's current (latest-issued) refresh token, for
 *  rotation reuse-detection. */
async function setRefreshJti(client, sessionId, jti) {
  await client.query(
    `UPDATE user_session SET refresh_jti = $2 WHERE session_id = $1`,
    [sessionId, jti || null],
  );
}

/**
 * Record when the person last did something: `idleSeconds` ago by the client's
 * report (0 when it sent none). `last_seen_at` is the person's last activity,
 * not the tab's last refresh, so the idle rule and the Sessions screen both
 * read it as "last used". GREATEST: a late refresh from a tab that saw older
 * activity never moves it backwards.
 */
async function touchSession(client, sessionId, idleSeconds = 0) {
  const idle = Number.isFinite(Number(idleSeconds)) && Number(idleSeconds) > 0 ? Math.floor(Number(idleSeconds)) : 0;
  await client.query(
    `UPDATE user_session
        SET last_seen_at = GREATEST(last_seen_at, now() - make_interval(secs => $2::int))
      WHERE session_id = $1`,
    [sessionId, idle],
  );
}

async function killSession(client, sessionId, killedBy) {
  await client.query(
    `UPDATE user_session SET killed_at = now(), killed_by = $2 WHERE session_id = $1 AND killed_at IS NULL`,
    [sessionId, killedBy || null],
  );
}

/** 2FA — findByEmail() intentionally omits totp_secret_enc (never needed
 *  until a 2FA-enabled user has already passed the password check). */
async function getTotpSecret(client, userId) {
  const { rows } = await client.query(
    `SELECT user_id, email, full_name, is_2fa_enabled, totp_secret_enc, mfa_frequency
     FROM app_user WHERE user_id = $1`,
    [userId],
  );
  return rows[0] || null;
}

async function setTotpSecret(client, userId, encSecret) {
  await client.query(`UPDATE app_user SET totp_secret_enc = $2 WHERE user_id = $1`, [
    userId,
    encSecret,
  ]);
}

/** Enabling clears nothing; disabling wipes the secret too (re-enrolling
 *  later generates a fresh one — never reactivate an old secret silently). */
async function setTotpEnabled(client, userId, enabled) {
  await client.query(
    `UPDATE app_user SET is_2fa_enabled = $2, totp_secret_enc = CASE WHEN $2 THEN totp_secret_enc ELSE NULL END
     WHERE user_id = $1`,
    [userId, enabled],
  );
}

/** How often the authenticator asks: 'always' | 'daily' | 'monthly' (14401). */
async function setMfaFrequency(client, userId, frequency) {
  await client.query(`UPDATE app_user SET mfa_frequency = $2 WHERE user_id = $1`, [
    userId,
    frequency,
  ]);
}

/* ── Recovery codes (14401) ────────────────────────────────────────────────
 *
 * Ten single-use codes, minted when 2FA is enabled and shown exactly once.
 * Only the argon2id hash is stored. `used_at` BURNS a code rather than
 * deleting it, so "was a recovery code used, and when" is still answerable
 * six months later.
 */

/** Minting is wholesale: a new set replaces the old one, so a code from a
 *  previous enrolment can never be presented against the current secret. */
async function replaceRecoveryCodes(client, userId, hashes) {
  await client.query(`DELETE FROM user_mfa_recovery_code WHERE user_id = $1`, [userId]);
  for (const hash of hashes) {
    await client.query(
      `INSERT INTO user_mfa_recovery_code (user_id, code_hash) VALUES ($1, $2)`,
      [userId, hash],
    );
  }
}

/** The unused codes, newest first. The caller argon2-verifies each in turn —
 *  the code is random and the hash is one-way, so there is nothing to look up
 *  by. Ten rows is the whole set. */
async function liveRecoveryCodes(client, userId) {
  const { rows } = await client.query(
    `SELECT code_id, code_hash FROM user_mfa_recovery_code
      WHERE user_id = $1 AND used_at IS NULL
      ORDER BY created_at DESC`,
    [userId],
  );
  return rows;
}

/** Burn one. The WHERE guards `used_at IS NULL`, so two requests racing on the
 *  same code see exactly one rowCount of 1 — the other is refused. */
async function burnRecoveryCode(client, codeId) {
  const { rowCount } = await client.query(
    `UPDATE user_mfa_recovery_code SET used_at = now()
      WHERE code_id = $1 AND used_at IS NULL`,
    [codeId],
  );
  return rowCount === 1;
}

async function countLiveRecoveryCodes(client, userId) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS n FROM user_mfa_recovery_code
      WHERE user_id = $1 AND used_at IS NULL`,
    [userId],
  );
  return rows[0] ? rows[0].n : 0;
}

async function deleteRecoveryCodes(client, userId) {
  await client.query(`DELETE FROM user_mfa_recovery_code WHERE user_id = $1`, [userId]);
}


// ── User administration (safe reads exclude secrets; role assignment) ──
// A CEO's own number is their company's (the company wall, 16503).
const SAFE_COLS = "user_id, username, email, full_name, " +
  "CASE WHEN user_id = ANY ((SELECT live.company_wall_side())::uuid[]) OR NOT user_id = ANY ((SELECT live.company_wall_ceos())::uuid[]) THEN whatsapp_number END AS whatsapp_number, is_2fa_enabled, employee_id, status, failed_logins, last_login_at, created_at, updated_at, archived_at";

/**
 * An address a person could sign in with. The staff file's Work Email is free
 * text to HR, and "none yet" must not be offered as a sign-in email.
 */
const EMAIL_SHAPE = "'^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'";
/**
 * What the linked employee record says (PPL-01, PPL-02), beside the login's own
 * columns, on any query over `app_user`:
 *   employee_name   the name the login carries because the record does
 *   work_email      the record's work email, when it is one
 *   new_work_email  the same, while it is not the sign-in email and no
 *                   administrator has said to keep the one in use
 */
const WORK_EMAIL = "(SELECT lower(btrim(e.email)) FROM employee e WHERE e.employee_id = app_user.employee_id AND btrim(e.email) ~ " + EMAIL_SHAPE + ")";
const NEW_WORK_EMAIL = "NULLIF(NULLIF(" + WORK_EMAIL + ", lower(app_user.email)), lower(app_user.work_email_kept))";
const FROM_EMPLOYEE =
  "(SELECT NULLIF(btrim(e.full_name), '') FROM employee e WHERE e.employee_id = app_user.employee_id) AS employee_name, " +
  WORK_EMAIL + " AS work_email, " +
  NEW_WORK_EMAIL + " AS new_work_email";

async function employeeSide(client, id) {
  const { rows } = await client.query("SELECT " + FROM_EMPLOYEE + " FROM app_user WHERE user_id = $1", [id]);
  return rows[0] || { employee_name: null, work_email: null, new_work_email: null };
}
/** The name and work email of an employee record a login is being linked to. */
async function employeeIdentity(client, employeeId) {
  const { rows } = await client.query(
    "SELECT NULLIF(btrim(full_name), '') AS full_name, CASE WHEN btrim(email) ~ " + EMAIL_SHAPE + " THEN lower(btrim(email)) END AS work_email FROM employee WHERE employee_id = $1",
    [employeeId],
  );
  return rows[0] || null;
}
/**
 * Copy the employee record's name onto the logins linked to it, where it
 * differs (PPL-01). The name and nothing else: see app_user.from_employee.
 */
async function takeEmployeeNames(client, { employeeId = null, userId = null } = {}) {
  const { rows } = await client.query(
    `WITH due AS (
       SELECT u.user_id, u.full_name AS was, btrim(e.full_name) AS full_name, e.employee_id
         FROM app_user u
         JOIN employee e ON e.employee_id = u.employee_id
        WHERE btrim(COALESCE(e.full_name, '')) <> ''
          AND COALESCE(u.full_name, '') <> btrim(e.full_name)
          AND ($1::uuid IS NULL OR e.employee_id = $1::uuid)
          AND ($2::uuid IS NULL OR u.user_id = $2::uuid)
     )
     UPDATE app_user u SET full_name = due.full_name, updated_at = now()
       FROM due
      WHERE u.user_id = due.user_id
     RETURNING u.user_id, due.employee_id, due.was, u.full_name, current_schema()::text AS schema`,
    [employeeId, userId],
  );
  return rows;
}
/** Somebody else's login already using this address (sign-in emails are unique). */
async function emailTaken(client, email, exceptUserId) {
  const { rows } = await client.query("SELECT 1 FROM app_user WHERE lower(email) = lower($1) AND user_id <> $2 LIMIT 1", [email, exceptUserId]);
  return rows.length > 0;
}

async function insertUser(client, data) {
  const keys = Object.keys(data);
  const cols = keys.join(", ");
  const ph = keys.map((_, i) => "$" + (i + 1)).join(", ");
  const { rows } = await client.query(
    "INSERT INTO app_user (" + cols + ") VALUES (" + ph + ") RETURNING " + SAFE_COLS,
    keys.map((k) => data[k]),
  );
  return rows[0];
}
async function getUserSafe(client, id) {
  const { rows } = await client.query("SELECT " + SAFE_COLS + " FROM app_user WHERE user_id = $1", [id]);
  return rows[0] || null;
}
/**
 * The one deliberate exception to getUserSafe: the self-service password change
 * has to VERIFY the current password, so it needs the hash by user_id (login
 * gets it by email, via findByEmail). Kept as its own narrow function — and
 * named for what makes it different — so nothing reaches for it by accident.
 */
async function getUserWithHash(client, id) {
  const { rows } = await client.query(
    "SELECT user_id, email, full_name, status, password_hash FROM app_user WHERE user_id = $1",
    [id],
  );
  return rows[0] || null;
}
const ORDER = sortable("app_user", "app_user", { name: "lower(full_name)", last_login_at: "last_login_at" });

const PICKER_READS = ["full_name", "email"];
const REGISTER_READS = [...PICKER_READS, "username"];
const typed = (columns, at) => "(" + columns.map((col) => col + " ILIKE $" + at).join(" OR ") + ")";

/**
 * Everybody with a login, A to Z.
 *
 * `register` is the Users screen itself, which holds 50 of them at a time: its
 * search reads the username too, and the counts above it come along. A form
 * that picks a colleague gets neither (pick-list.js strips the word).
 */
async function listUsersSafe(client, q = {}) {
  const { limit, offset } = page(q);
  const params = [limit, offset]; const wh = [];
  // D6 (owner, 15/12/2026): a removed person who had signed in is archived,
  // and the list shows them only when asked (the Archived filter).
  wh.push(q.archived ? "archived_at IS NOT NULL" : "archived_at IS NULL");
  if (q.status) { params.push(q.status); wh.push("status = $" + params.length); }
  if (q.new_email) wh.push(NEW_WORK_EMAIL + " IS NOT NULL");
  if (q.with_2fa) wh.push("is_2fa_enabled");
  if (q.q) {
    params.push("%" + q.q + "%");
    wh.push(typed(q.register ? REGISTER_READS : PICKER_READS, params.length));
  }
  // is_ceo: the Users screen does not offer a non-CEO what only a CEO may do
  // to a CEO (D1), so each row says whether it is one.
  const { rows } = await client.query(
    "SELECT " + SAFE_COLS + ", " + FROM_EMPLOYEE + ", EXISTS (SELECT 1 FROM user_role ur JOIN role r ON r.role_id = ur.role_id WHERE ur.user_id = app_user.user_id AND r.code = 'CEO') AS is_ceo, " + ORDER.changed + ", " + TOTAL_COL + " FROM app_user " +
      "WHERE " + wh.join(" AND ") + ` ORDER BY ${ORDER.by(q, "lower(full_name)")}, user_id LIMIT $1 OFFSET $2`,
    params,
  );
  const users = listed(rows, { limit, offset });
  return q.register ? sameList(users, users, await userFigures(client, q.q)) : users;
}
/**
 * The totals above the Users screen, each one a filter: what was typed narrows
 * them with the list, and which of them is pressed does not, so the others can
 * still be pressed. People who were removed are counted under `archived` alone.
 */
async function userFigures(client, search) {
  const here = (test) => "COUNT(*) FILTER (WHERE archived_at IS NULL AND " + test + ")::int AS ";
  const { rows } = await client.query(
    "SELECT " + here("true") + "all, " + here("status = 'ACTIVE'") + "active, " + here("status = 'SUSPENDED'") + "suspended, " +
      here("status = 'LOCKED'") + "locked, " + here("is_2fa_enabled") + "with_2fa, " + here(NEW_WORK_EMAIL + " IS NOT NULL") + "new_email, " +
      "COUNT(*) FILTER (WHERE archived_at IS NOT NULL)::int AS archived FROM app_user" +
      (search ? " WHERE " + typed(REGISTER_READS, 1) : ""),
    search ? ["%" + search + "%"] : [],
  );
  return rows[0];
}
/** D6: archive (signed out separately by the service), or bring back. */
async function setArchived(client, id, { archived, by = null }) {
  const { rows } = await client.query(
    archived
      ? "UPDATE app_user SET archived_at = now(), archived_by = $2, status = 'SUSPENDED', updated_at = now() WHERE user_id = $1 RETURNING " + SAFE_COLS
      : "UPDATE app_user SET archived_at = NULL, archived_by = NULL, status = 'ACTIVE', updated_at = now() WHERE user_id = $1 RETURNING " + SAFE_COLS,
    archived ? [id, by] : [id],
  );
  return rows[0] || null;
}
/**
 * D6: delete a person who never signed in, with their own-access role. Throws
 * the database's 23503 when anything still points at them; the service then
 * archives instead. The caller holds the savepoint.
 */
async function deleteUser(client, id) {
  await client.query("DELETE FROM permission WHERE role_id IN (SELECT role_id FROM role WHERE personal_user_id = $1)", [id]);
  await client.query("DELETE FROM user_role WHERE user_id = $1", [id]);
  await client.query("DELETE FROM role WHERE personal_user_id = $1", [id]);
  const { rowCount } = await client.query("DELETE FROM app_user WHERE user_id = $1", [id]);
  // The TEST copy of the same person (sandbox-user-mirror), if there is one.
  await client.query("DELETE FROM sandbox.app_user WHERE user_id = $1", [id]).catch((err) => {
    if (err && err.code === "42P01") return null; // no sandbox schema: nothing to remove
    throw err;
  });
  return rowCount > 0;
}
async function updateUserFields(client, id, fields) {
  // PERF S19/S20: was a hand-rolled SET builder, which bypassed the
  // identifier validation and writable allow-list in query-helpers.
  if (!Object.keys(fields).length) return getUserSafe(client, id);
  return updateOne(client, "app_user", "user_id", id, fields, SAFE_COLS, null, { touch: "updated_at" });
}
async function employeeExists(client, employeeId) {
  const { rows } = await client.query("SELECT 1 FROM employee WHERE employee_id = $1", [employeeId]);
  return rows.length > 0;
}
/**
 * Employees in THIS (identity/live) schema that a login can be attached to.
 *
 * Live schema only, and that is not a filter this function chose: `app_user`
 * and its employee FK live there, so offering a sandbox employee would produce
 * a 409/EMPLOYEE_NOT_FOUND on save. The caller is `req.identityDb`.
 *
 * ── WHY NOT `is_active = true` ────────────────────────────────────────────
 *
 * That was the filter, and it hid exactly the people this picker exists for.
 * `is_active` is DERIVED from `status` (12763's trigger), so a PENDING
 * employee — "record created, has not started yet", which is what the hire
 * wizard writes and what "Provision account" is clicked on — is `is_active =
 * false` and was absent from the list. The one moment you provision somebody
 * is the one moment they were missing from it.
 *
 * TERMINATED is the only state excluded now: creating a way in for somebody who
 * has left is not an oversight worth accommodating. A SUSPENDED employee stays
 * listed, because suspension is temporary and the account often outlives it.
 *
 * The matricule and both addresses come back with the name because a list of
 * bare names cannot be searched or told apart — two people called Ngo Marie is
 * not a hypothetical in a 400-person tenant. `has_account` says who already has
 * a login, since `app_user.employee_id` carries no unique constraint and
 * nothing else would stop a second one being created by accident.
 */
async function listEmployeesLite(client) {
  const { rows } = await client.query(
    `SELECT e.employee_id, e.full_name, e.staff_no, e.job_title, e.status,
            e.email, e.personal_email,
            EXISTS (SELECT 1 FROM app_user au WHERE au.employee_id = e.employee_id) AS has_account
       FROM employee e
      WHERE COALESCE(e.status, 'ACTIVE') <> 'TERMINATED'
      ORDER BY e.full_name`,
  );
  return rows;
}
/** The person's OWN picture, null when they have none (the HR photo is not it). */
async function ownAvatar(client, id) {
  const { rows } = await client.query("SELECT avatar_ref FROM app_user WHERE user_id = $1", [id]);
  return (rows[0] && rows[0].avatar_ref) || null;
}
/** The photo they are shown with once they have no picture of their own: the HR photo. */
async function hrAvatar(client, id) {
  const { rows } = await client.query(
    "SELECT e.avatar_ref FROM app_user u JOIN employee e ON e.employee_id = u.employee_id WHERE u.user_id = $1",
    [id],
  );
  return (rows[0] && rows[0].avatar_ref) || null;
}
async function setAvatar(client, id, url) {
  const { rows } = await client.query(
    "UPDATE app_user SET avatar_ref = $2, updated_at = now() WHERE user_id = $1 RETURNING avatar_ref",
    [id, url],
  );
  return rows[0] || null;
}
async function setPasswordHash(client, id, hash) {
  const { rows } = await client.query("UPDATE app_user SET password_hash = $2, updated_at = now() WHERE user_id = $1 RETURNING " + SAFE_COLS, [id, hash]);
  return rows[0] || null;
}
async function setStatus(client, id, status) {
  const { rows } = await client.query("UPDATE app_user SET status = $2, updated_at = now() WHERE user_id = $1 RETURNING " + SAFE_COLS, [id, status]);
  return rows[0] || null;
}
/**
 * Replace a person's ASSIGNED roles. Their own-access role (14950) is not one
 * of those: the user form never shows it, so it never sends it, and a save
 * that deleted it would quietly take away every extra they were given. It is
 * left in place; 14950's trigger refuses one named for somebody else.
 */
async function setRoles(client, id, roleIds) {
  await client.query(
    `DELETE FROM user_role ur
      WHERE ur.user_id = $1
        AND NOT EXISTS (SELECT 1 FROM role r WHERE r.role_id = ur.role_id AND r.personal_user_id IS NOT NULL)`,
    [id],
  );
  for (const rid of roleIds || []) {
    /// eslint-disable-next-line no-await-in-loop
    await client.query("INSERT INTO user_role (user_id, role_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, rid]);
  }
}
async function roleCodes(client, id) {
  const { rows } = await client.query("SELECT r.code FROM user_role ur JOIN role r ON r.role_id = ur.role_id WHERE ur.user_id = $1", [id]);
  return rows.map((r) => r.code);
}
/** A person's ASSIGNED roles: never their own-access role (14950), which no
 *  form shows and nobody assigns. Every caller compares these with what a
 *  role picker sends (SEC H4), or shows them as role chips. */
async function roleIds(client, id) {
  const { rows } = await client.query(
    "SELECT ur.role_id FROM user_role ur JOIN role r ON r.role_id = ur.role_id WHERE ur.user_id = $1 AND r.personal_user_id IS NULL",
    [id],
  );
  return rows.map((r) => r.role_id);
}
/** Display names of a user's roles (system roles first), for the account menu. */
async function roleNames(client, id) {
  const { rows } = await client.query(
    "SELECT r.name FROM user_role ur JOIN role r ON r.role_id = ur.role_id WHERE ur.user_id = $1 AND r.personal_user_id IS NULL ORDER BY r.is_system DESC, r.name",
    [id],
  );
  return rows.map((r) => r.name);
}
/**
 * Display names for a list of ROLE ids (not a user id).
 *
 * SEC H4 needs to say "you cannot grant Finance Manager" rather than "you
 * cannot grant 8f3a…". `roleNames` above looks the other way round — role names
 * FOR a user — and passing it an array of role ids silently matches nothing.
 */
/** Code, name and owner of each role id: what a role change is checked against
 *  (CEO is reserved to a CEO; a personal role is one person's own access). */
async function rolesByIds(client, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const { rows } = await client.query(
    "SELECT role_id, code, name, personal_user_id FROM role WHERE role_id = ANY($1::uuid[]) ORDER BY is_system DESC, name",
    [ids],
  );
  return rows;
}
async function roleNamesByIds(client, ids) {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const { rows } = await client.query(
    "SELECT name FROM role WHERE role_id = ANY($1::uuid[]) ORDER BY is_system DESC, name",
    [ids],
  );
  return rows.map((r) => r.name);
}

/** Count ACTIVE users holding the CEO role (for the last-CEO guard). */
async function countActiveCeos(client) {
  const { rows } = await client.query(
    "SELECT COUNT(DISTINCT u.user_id)::int AS n FROM app_user u JOIN user_role ur ON ur.user_id = u.user_id JOIN role r ON r.role_id = ur.role_id WHERE r.code = 'CEO' AND u.status = 'ACTIVE'",
  );
  return rows[0].n;
}

// ── Quick PIN (user_quick_pin, 14230) — one per person, valid on any device ──
/** The person's PIN row (with the hash — for sign-in only), or null. */
async function getQuickPin(client, userId) {
  const { rows } = await client.query("SELECT * FROM user_quick_pin WHERE user_id = $1", [userId]);
  return rows[0] || null;
}
/** What My security shows — never the hash. */
async function quickPinStatus(client, userId) {
  const { rows } = await client.query(
    "SELECT created_at, updated_at, last_used_at FROM user_quick_pin WHERE user_id = $1", [userId]);
  return rows[0] || null;
}
/** Does this person have a Quick PIN? (the sign-in screen offers the PIN on it) */
async function hasQuickPin(client, userId) {
  const r = await client.query("SELECT 1 FROM user_quick_pin WHERE user_id = $1", [userId]);
  return !!(r && r.rows && r.rows[0]);
}
/** Set or replace the PIN. A new PIN starts with a clean slate of attempts. */
async function upsertQuickPin(client, { userId, pinHash }) {
  const { rows } = await client.query(
    `INSERT INTO user_quick_pin (user_id, pin_hash) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET
       pin_hash = EXCLUDED.pin_hash, failed_attempts = 0, window_started_at = NULL,
       window_failures = 0, updated_at = now()
     RETURNING created_at, updated_at, last_used_at, (xmax = 0) AS inserted`,
    [userId, pinHash]);
  return rows[0];
}
/**
 * Count one miss, atomically, against BOTH limits: the run of misses in a row
 * and the misses inside a rolling 30-day window (a window older than that
 * starts again at this miss). The right-hand sides read the row as it was.
 */
async function recordQuickPinFailure(client, userId) {
  const { rows } = await client.query(
    `UPDATE user_quick_pin SET
       failed_attempts = failed_attempts + 1,
       window_failures = CASE WHEN window_started_at IS NULL OR window_started_at < now() - interval '30 days'
                              THEN 1 ELSE window_failures + 1 END,
       window_started_at = CASE WHEN window_started_at IS NULL OR window_started_at < now() - interval '30 days'
                                THEN now() ELSE window_started_at END
     WHERE user_id = $1
     RETURNING failed_attempts, window_failures`,
    [userId]);
  return rows[0] || { failed_attempts: 0, window_failures: 0 };
}
/** A right PIN ends the run of misses. The 30-day window is NOT reset — that is its point. */
async function recordQuickPinSuccess(client, userId) {
  await client.query("UPDATE user_quick_pin SET failed_attempts = 0, last_used_at = now() WHERE user_id = $1", [userId]);
}
async function deleteQuickPin(client, userId) {
  const { rows } = await client.query("DELETE FROM user_quick_pin WHERE user_id = $1 RETURNING user_id", [userId]);
  return rows[0] || null;
}

// ── Per-user email signature (2.1) ──
async function getSignature(client, userId) {
  const { rows } = await client.query("SELECT user_id, html, updated_at FROM email_signature WHERE user_id = $1", [userId]);
  return rows[0] || { user_id: userId, html: "", updated_at: null };
}
async function upsertSignature(client, userId, html) {
  const { rows } = await client.query(
    "INSERT INTO email_signature (user_id, html) VALUES ($1,$2) " +
      "ON CONFLICT (user_id) DO UPDATE SET html = EXCLUDED.html, updated_at = now() RETURNING user_id, html, updated_at",
    [userId, html || ""]);
  return rows[0];
}
/** CEO role_id, for the last-owner guard on role changes (4.3). */
async function ceoRoleId(client) {
  const { rows } = await client.query("SELECT role_id FROM role WHERE code = 'CEO' LIMIT 1");
  return rows[0] ? rows[0].role_id : null;
}

// ── Self-service password reset (password_reset, migration 0471) ──
/** Store a reset token by its SHA-256 hash (never the raw token). */
async function createResetToken(client, { userId, tokenHash, expiresAt, ip }) {
  const { rows } = await client.query(
    `INSERT INTO password_reset (user_id, token_hash, expires_at, requested_ip)
     VALUES ($1,$2,$3,$4) RETURNING reset_id`,
    [userId, tokenHash, expiresAt, ip || null],
  );
  return rows[0].reset_id;
}
/** Look up a reset row by token hash; caller checks used_at/expires_at. */
async function findResetByHash(client, tokenHash) {
  const { rows } = await client.query(
    "SELECT reset_id, user_id, expires_at, used_at FROM password_reset WHERE token_hash = $1",
    [tokenHash],
  );
  return rows[0] || null;
}
/** Single-use: stamp used_at so a token can't be replayed. */
async function markResetUsed(client, resetId) {
  await client.query("UPDATE password_reset SET used_at = now() WHERE reset_id = $1 AND used_at IS NULL", [resetId]);
}
/** Invalidate any outstanding reset tokens for a user (called before issuing a
 *  fresh one, so only the newest link works). */
async function invalidateUserResets(client, userId, { exceptResetId = null } = {}) {
  await client.query(
    "UPDATE password_reset SET used_at = now() WHERE user_id = $1 AND used_at IS NULL AND ($2::uuid IS NULL OR reset_id <> $2::uuid)",
    [userId, exceptResetId],
  );
}
/** Drop a link that was never delivered. */
async function deleteResetToken(client, resetId) {
  await client.query("DELETE FROM password_reset WHERE reset_id = $1", [resetId]);
}
/** Force-logout: kill every live session for a user, returning the killed ids
 *  so the caller can also drop them from the Redis session index. */
async function killAllSessionsForUser(client, userId, killedBy) {
  const { rows } = await client.query(
    "UPDATE user_session SET killed_at = now(), killed_by = $2 WHERE user_id = $1 AND killed_at IS NULL RETURNING session_id",
    [userId, killedBy || null],
  );
  return rows.map((r) => r.session_id);
}
/**
 * Same, but spares one session. The self-service password change keeps the tab
 * the user is standing in signed in — signing them out of the very session they
 * just proved control of teaches nothing and costs them a re-login, while every
 * OTHER session (the phone they lost, the shared machine) is exactly what they
 * are changing the password to evict.
 */
async function killOtherSessionsForUser(client, userId, keepSessionId, killedBy) {
  const { rows } = await client.query(
    `UPDATE user_session SET killed_at = now(), killed_by = $3
      WHERE user_id = $1 AND killed_at IS NULL AND ($2::uuid IS NULL OR session_id <> $2::uuid)
      RETURNING session_id`,
    [userId, keepSessionId || null, killedBy || null],
  );
  return rows.map((r) => r.session_id);
}

module.exports = {
  ...crud,
  NEW_WORK_EMAIL,
  insertUser, employeeSide, employeeIdentity, takeEmployeeNames, emailTaken, getUserSafe, getUserWithHash, listUsersSafe, updateUserFields, setPasswordHash, setAvatar, ownAvatar, hrAvatar, employeeExists, listEmployeesLite, setStatus, setRoles, roleCodes, roleIds, countActiveCeos,
  getSignature, upsertSignature, ceoRoleId, roleNames, roleNamesByIds, rolesByIds, setArchived, deleteUser,
  createResetToken, findResetByHash, markResetUsed, invalidateUserResets,
  deleteResetToken, killAllSessionsForUser, killOtherSessionsForUser,
  getQuickPin, quickPinStatus, hasQuickPin, upsertQuickPin, recordQuickPinFailure, recordQuickPinSuccess, deleteQuickPin,
  findByEmail,
  recordLoginSuccess,
  recordLoginFailure,
  createSession,
  getActiveSession,
  setRefreshJti,
  rotateRefreshJti,
  touchSession,
  killSession,
  getTotpSecret,
  setTotpSecret,
  setTotpEnabled,
  setMfaFrequency,
  replaceRecoveryCodes,
  liveRecoveryCodes,
  burnRecoveryCode,
  countLiveRecoveryCodes,
  deleteRecoveryCodes,
};
