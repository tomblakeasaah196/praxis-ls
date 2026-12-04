/**
 * Platform user administration (company-side operators). CRUD over
 * platform.platform_user with the three fixed roles (0030_platform_ops.sql:
 * PLATFORM_ROOT_ADMIN | PLATFORM_SUPPORT | PLATFORM_BILLING). Passwords are
 * Argon2id. Guards protect the platform from locking itself out: you can't
 * delete/deactivate/demote the last active Root Admin, and you can't delete
 * your own account.
 */
"use strict";

const crypto = require("crypto");
const argon2 = require("argon2");
const { AppError } = require("../../utils/errors");
const platformDb = require("./db");
const roles = require("./roles.service");
const passwordPolicy = require("../../shared/security/password-policy");
const { logger } = require("../../config/logger");

// The profile (0131) rides with every read: the Users list, the bottom card and
// the profile all render from one row. `has_avatar`, never the storage key: the
// photo is fetched through GET /users/:id/avatar, which checks the caller.
const SAFE = "platform_user_id, email, full_name, role, is_active, last_login_at, created_at, "
  + "job_title, phone, whatsapp, address, time_zone, avatar_updated_at, (avatar_key IS NOT NULL) AS has_avatar";

/** Profile fields: API name -> column. */
const PROFILE_COLUMNS = {
  job_title: "job_title",
  phone: "phone",
  whatsapp: "whatsapp",
  address: "address",
  time_zone: "time_zone",
};

async function assertRole(role) {
  if (role === undefined || role === null) return;
  if (!(await roles.exists(role))) {
    throw new AppError("BAD_ROLE", `unknown role '${role}'`, 422);
  }
}

async function countActiveRootAdmins(exceptId) {
  const { rows } = await platformDb.query(
    `SELECT count(*)::int AS n FROM platform.platform_user
     WHERE role = 'PLATFORM_ROOT_ADMIN' AND is_active = true
       AND ($1::uuid IS NULL OR platform_user_id <> $1)`,
    [exceptId || null],
  );
  return rows[0].n;
}

function list() {
  return platformDb
    .query(`SELECT ${SAFE} FROM platform.platform_user ORDER BY created_at`)
    .then((r) => r.rows);
}

async function create({ email, fullName, password, role }) {
  const mail = String(email || "").trim().toLowerCase();
  if (!mail || !password) throw new AppError("BAD_INPUT", "email and password are required", 422);
  // SEC H6: the breach check and the email-local-part rule, which zod cannot do.
  await passwordPolicy.assertStrongPassword(password, { email: mail });
  await assertRole(role);
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  try {
    const { rows } = await platformDb.query(
      `INSERT INTO platform.platform_user (email, full_name, role, password_hash, is_active)
       VALUES ($1,$2,$3,$4,true) RETURNING ${SAFE}`,
      [mail, fullName || mail, role || "PLATFORM_SUPPORT", hash],
    );
    return rows[0];
  } catch (e) {
    if (e.code === "23505") throw new AppError("EMAIL_TAKEN", "A platform user with that email already exists", 409);
    throw e;
  }
}

async function getOr404(id) {
  const { rows } = await platformDb.query(
    `SELECT ${SAFE}, role FROM platform.platform_user WHERE platform_user_id = $1`,
    [id],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "Platform user not found", 404);
  return rows[0];
}

async function update(id, { fullName, role, isActive, profile = {}, actorId = null }) {
  const current = await getOr404(id);
  await assertRole(role);
  // Guard: never leave the platform with zero active Root Admins.
  const demoting = role !== undefined && role !== null && role !== "PLATFORM_ROOT_ADMIN" && current.role === "PLATFORM_ROOT_ADMIN";
  const deactivating = isActive === false && current.is_active === true;
  if ((demoting || deactivating) && (await countActiveRootAdmins(id)) === 0) {
    throw new AppError("LAST_ROOT_ADMIN", "Cannot demote or deactivate the last active Root Admin", 409);
  }
  const sets = [];
  const params = [];
  const add = (frag, val) => { params.push(val); sets.push(`${frag} $${params.length}`); };
  if (fullName !== undefined) add("full_name =", fullName);
  if (role !== undefined && role !== null) add("role =", role);
  if (isActive !== undefined) add("is_active =", isActive);
  for (const [field, column] of Object.entries(PROFILE_COLUMNS)) {
    if (profile[field] !== undefined) add(`${column} =`, profile[field]);
  }
  if (sets.length === 0) return getOr404(id);
  params.push(id);
  const { rows } = await platformDb.query(
    `UPDATE platform.platform_user SET ${sets.join(", ")} WHERE platform_user_id = $${params.length} RETURNING ${SAFE}`,
    params,
  );
  // Field NAMES only: the Audit Trail says a phone number changed and who
  // changed it, without copying the number into a second table.
  const changed = Object.keys(profile);
  if (fullName !== undefined) changed.unshift("full_name");
  if (actorId && changed.length) {
    await audit(actorId, "platform_user.profile_updated", id, { fields: changed, by_self: String(actorId) === String(id) });
  }
  return rows[0];
}

/** The profile fields present in a request body, keyed as the API names them. */
function pickProfile(body = {}) {
  const out = {};
  for (const field of Object.keys(PROFILE_COLUMNS)) {
    if (body[field] !== undefined) out[field] = body[field];
  }
  return out;
}

/**
 * A person changing their own profile: name, job title and contact details.
 * Role and active status are not reachable from here (the validator is strict
 * and this passes neither), so editing yourself can never change what you can do.
 */
async function updateProfile(id, body = {}) {
  return update(id, { fullName: body.full_name, profile: pickProfile(body), actorId: id });
}

/* ── Profile photo ──────────────────────────────────────────────────────── */

const AVATAR_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg", "image/webp": "webp" };
/** The browser compresses before sending; this is the door's own limit. */
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/**
 * Store a new photo for a platform user, through the one image engine.
 *
 * Profile `avatar`: a square attention crop (it lands on the face far more
 * often than a centre crop) and the enhancement chain, because profile photos
 * are taken on phones in offices and are routinely under-exposed. The master
 * the engine RETURNS is what is recorded, never the bytes received.
 */
async function setAvatar(id, file, actorId) {
  if (!file || !Buffer.isBuffer(file.buffer)) throw new AppError("NO_FILE", "No image in this upload", 400);
  const ext = AVATAR_TYPES[String(file.mimetype || "").toLowerCase()];
  if (!ext) throw new AppError("UNSUPPORTED_IMAGE", "Use a JPEG, PNG or WebP photo", 415);
  if (file.buffer.length > MAX_AVATAR_BYTES) throw new AppError("IMAGE_TOO_LARGE", "That photo is larger than 5 MB", 413);
  const current = await getAvatarRow(id);

  // Required here, not at the top: sharp is a native module, and the user
  // list must not depend on it loading.
  const imagePipeline = require("../image-pipeline.service");
  const key = `platform/avatars/${id}_${crypto.randomBytes(6).toString("hex")}.${ext}`;
  const stored = await imagePipeline.storeImage(
    { buffer: file.buffer, mimetype: file.mimetype, originalname: `avatar.${ext}` },
    { key, profile: "avatar" },
  );
  const { rows } = await platformDb.query(
    `UPDATE platform.platform_user
        SET avatar_key = $2, avatar_mime = $3, avatar_updated_at = now()
      WHERE platform_user_id = $1 RETURNING ${SAFE}`,
    [id, stored.key, stored.content_type || file.mimetype],
  );
  await forget(current.avatar_key);
  await audit(actorId, "platform_user.avatar_set", id, { by_self: String(actorId) === String(id) });
  return rows[0];
}

async function clearAvatar(id, actorId) {
  const current = await getAvatarRow(id);
  const { rows } = await platformDb.query(
    `UPDATE platform.platform_user
        SET avatar_key = NULL, avatar_mime = NULL, avatar_updated_at = now()
      WHERE platform_user_id = $1 RETURNING ${SAFE}`,
    [id],
  );
  await forget(current.avatar_key);
  await audit(actorId, "platform_user.avatar_removed", id, { by_self: String(actorId) === String(id) });
  return rows[0];
}

/** The photo's bytes, for the console. Any signed-in platform user may see a colleague's. */
async function avatarBytes(id) {
  const row = await getAvatarRow(id);
  if (!row.avatar_key) throw new AppError("NOT_FOUND", "No photo for this person", 404);
  const storage = require("../storage.service");
  return { buffer: await storage.get(row.avatar_key), mime: row.avatar_mime || "image/webp" };
}

async function getAvatarRow(id) {
  const { rows } = await platformDb.query(
    "SELECT avatar_key, avatar_mime FROM platform.platform_user WHERE platform_user_id = $1",
    [id],
  );
  if (!rows[0]) throw new AppError("NOT_FOUND", "Platform user not found", 404);
  return rows[0];
}

/** Remove a replaced photo. Best effort: a stray old file costs a few KB, a failed save costs the photo. */
async function forget(key) {
  if (!key) return;
  try {
    await require("../storage.service").delete(key);
  } catch (err) {
    logger.warn({ err: err && err.message, key }, "[platform users] old photo not removed");
  }
}

/** Audit Trail row. Never throws: a failed audit write must not fail the change it records. */
async function audit(actorId, action, targetId, payload) {
  try {
    await platformDb.query(
      "INSERT INTO platform.platform_audit (actor_id, tenant_id, action, entity_ref, payload) VALUES ($1,NULL,$2,$3,$4)",
      [actorId || null, action, `platform_user:${targetId}`, payload || {}],
    );
  } catch (err) {
    logger.warn({ err: err && err.message, action }, "[platform users] audit write failed");
  }
}

async function setPassword(id, password) {
  const target = await getOr404(id);
  // SEC H6. Was a bare `length < 8` on the account tier that administers every
  // tenant on the deployment.
  await passwordPolicy.assertStrongPassword(password, { email: target && target.email });
  const hash = await argon2.hash(password, { type: argon2.argon2id });
  await platformDb.query(
    "UPDATE platform.platform_user SET password_hash = $2 WHERE platform_user_id = $1",
    [id, hash],
  );
  return { platform_user_id: id, updated: true };
}

async function remove(id, actorId) {
  const current = await getOr404(id);
  if (String(id) === String(actorId)) throw new AppError("SELF_DELETE", "You can't delete your own account", 409);
  if (current.role === "PLATFORM_ROOT_ADMIN" && current.is_active && (await countActiveRootAdmins(id)) === 0) {
    throw new AppError("LAST_ROOT_ADMIN", "Cannot delete the last active Root Admin", 409);
  }
  await platformDb.query("DELETE FROM platform.platform_user WHERE platform_user_id = $1", [id]);
  return { platform_user_id: id, deleted: true };
}

module.exports = {
  list, create, update, setPassword, remove,
  get: getOr404, updateProfile, pickProfile, setAvatar, clearAvatar, avatarBytes,
  MAX_AVATAR_BYTES,
};
