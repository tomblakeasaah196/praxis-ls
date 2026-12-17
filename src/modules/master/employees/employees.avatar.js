/**
 * Use as Avatar: the Passport photograph on a person's staff file becomes
 * their HR photo, in one click (owner, 17/12/2026).
 *
 * "A button to make the Passport photograph shared by the employee into their
 * avatar in one single click. But they can change at anytime but this is the
 * main retained for them and is always their fallback avatar."
 *
 * So this writes `employee.avatar_ref`, the HR photo, and nothing else. The
 * person's own picture (`app_user.avatar_ref`, My Security) is theirs to set,
 * change or remove; every screen shows their own picture first and this one
 * when they have none (shared/people/shown-avatar.js). Copying the scan into
 * their own picture as well would make "remove my picture" remove the
 * company's copy, which is the opposite of a fallback.
 *
 * The scan is never shown as it is: it goes through the image pipeline's
 * `avatar` profile (a square attention crop that lands on the face, small,
 * enhanced) into the public `avatars` segment, like every other avatar
 * (media-guard.js). The vaulted original is untouched: it is evidence.
 *
 * A PDF scan gives up the photo inside it when there is one (pdf-ocr's
 * extractImages: a scan's page IS a JPEG stream); one we cannot open is
 * refused in words HR can act on.
 */
"use strict";
const crypto = require("crypto");
const repo = require("./employees.repo");
const events = require("./employees.events");
const vault = require("../../vault/document_vault/document_vault.service");
const imagePipeline = require("../../../services/image-pipeline.service");
const { extractImages } = require("../../../services/statements/pdf-ocr");
const identityCache = require("../../../shared/cache/identity-cache");
const { emitEvent, audit } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");

const PHOTO_CODE = "EMP_PHOTO";
const AUDIT_ACTION = "employee.avatar_from_passport";
const IMAGE_EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
/** The same ceiling a profile picture has (app_user.service MAX_AVATAR_BYTES). */
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/**
 * Whether a staff document may become the HR photo. Pure, and the one rule the
 * screen and the server share: a Passport photograph with its scan, still on
 * the file, that HR has not turned down. One the person sent themselves waits
 * for HR's check first (To Check), as everything they send does.
 */
function usable(doc) {
  if (!doc || doc.is_active === false) return false;
  if (doc.document_type_code !== PHOTO_CODE) return false;
  if (!doc.vault_id) return false;
  if (doc.verification_status === "REJECTED" || doc.verification_status === "EXPIRED") return false;
  if (doc.source === "EMPLOYEE" && doc.verification_status === "PENDING") return false;
  return true;
}

/**
 * The picture inside a stored file: the file itself when it is an image, the
 * photo it carries when it is a scanned PDF. Pure.
 */
function pictureFrom(buffer) {
  const type = vault.sniffContentType(buffer);
  if (IMAGE_EXT[type]) return { buffer, mimetype: type, ext: IMAGE_EXT[type] };
  if (type === "application/pdf") {
    const jpeg = extractImages(buffer).images.find((i) => i.mimeType === "image/jpeg");
    if (jpeg) return { buffer: jpeg.data, mimetype: "image/jpeg", ext: "jpg" };
    throw new AppError(
      "PHOTO_PDF_NO_PICTURE",
      "This Passport photograph is a PDF with no photo we can take out of it. Add the photo again as a JPG or PNG, then use it as the avatar.",
      422,
    );
  }
  throw new AppError(
    "PHOTO_NOT_A_PICTURE",
    "This Passport photograph is not a picture file. Add the photo again as a JPG or PNG, then use it as the avatar.",
    422,
  );
}

/**
 * The storage key. Names the scan it came from, so the staff file can say
 * which Passport photograph is the HR photo (`is_avatar` in listDocuments)
 * without a column for it; the random tail keeps it unguessable.
 */
function avatarKey({ slug, employeeId, vaultId, ext }) {
  return `tenant_${slug}/avatars/emp_${employeeId}_${vaultId}_${crypto.randomBytes(5).toString("hex")}.${ext}`;
}

/** The tenant's storage prefix. Each tenant is its own database, tenant_<slug>. */
async function tenantSlug(client, slug) {
  if (slug) return slug;
  const { rows } = await client.query("SELECT current_database() AS db");
  const m = /^tenant_(.+)$/.exec((rows[0] && rows[0].db) || "");
  if (!m) throw new AppError("NO_TENANT", "Cannot tell which company this record belongs to", 500);
  return m[1];
}

/**
 * Make the Passport photograph `documentId` the HR photo of `employeeId`.
 * Returns the HR photo, the photo people now see, and whether the person has
 * a picture of their own (which still shows first).
 */
async function useAsAvatar(client, { employeeId, documentId, slug = null, actor = {} }) {
  const employee = await repo.getBare(client, employeeId);
  if (!employee) throw new AppError("NOT_FOUND", "Employee not found", 404);
  const doc = await repo.getDocumentWithType(client, documentId);
  if (!doc || doc.employee_id !== employeeId || doc.is_active === false) {
    throw new AppError("NOT_FOUND", "Document not found", 404);
  }
  if (doc.document_type_code !== PHOTO_CODE) {
    throw new AppError("NOT_A_PASSPORT_PHOTO", "Only a Passport photograph can become the avatar.", 422);
  }
  if (!doc.vault_id) {
    throw new AppError("PHOTO_NOT_SCANNED", "This Passport photograph has no scan on file. Add the photo first, then use it as the avatar.", 422);
  }
  if (!usable(doc)) {
    throw new AppError("PHOTO_NOT_CHECKED", "Accept this Passport photograph first, then use it as the avatar.", 422);
  }

  const { buffer } = await vault.fetchBytes(client, doc.vault_id);
  const picture = pictureFrom(buffer);
  if (picture.buffer.length > MAX_PHOTO_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", "This Passport photograph is larger than 5 MB. Add a smaller copy, then use it as the avatar.", 413);
  }
  const key = avatarKey({ slug: await tenantSlug(client, slug), employeeId, vaultId: doc.vault_id, ext: picture.ext });
  const stored = await imagePipeline.storeImage(
    { buffer: picture.buffer, mimetype: picture.mimetype, originalname: `avatar.${picture.ext}` },
    { key, profile: "avatar" },
  );

  const before = { avatar_ref: employee.avatar_ref || null };
  const row = await repo.update(client, employeeId, { avatar_ref: stored.public_url });
  const after = { avatar_ref: row.avatar_ref, document_id: documentId };
  const entityRef = "employee:" + employeeId;
  await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: AUDIT_ACTION, moduleKey: events.MODULE, entityRef, before, after });

  // The header reads the photo from the cached signed-in identity; a person
  // with no picture of their own shows this one from their next request.
  const logins = await repo.loginsOf(client, employeeId);
  for (const u of logins) await identityCache.invalidateUser(u.user_id);
  const own = logins.find((u) => u.avatar_ref) || null;

  return {
    employee_id: employeeId,
    avatar_ref: row.avatar_ref,
    shown_avatar_ref: (own && own.avatar_ref) || row.avatar_ref,
    has_own_picture: Boolean(own),
  };
}

module.exports = { useAsAvatar, usable, pictureFrom, avatarKey, PHOTO_CODE, AUDIT_ACTION };
