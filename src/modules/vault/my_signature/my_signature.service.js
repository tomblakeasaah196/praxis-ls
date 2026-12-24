/**
 * My Signature (14800): a person's signature, name stamp and the company seals
 * they have been given, kept once and applied with one click.
 *
 * ── THE GUARD ──────────────────────────────────────────────────────────────
 *
 * The evidence on a signed document was never the image: it is the proof made
 * when the signature is APPLIED (signing-proof.service), recorded on
 * document_signature as before. What the image could still do is be the wrong
 * person's: "an assistant uploads the boss's scan". So:
 *
 *   · only the person sets or changes their own marks: every route takes the
 *     user from the session, and nothing takes a user id from a body;
 *   · each change needs a FRESH proof (passkey, password or emailed code)
 *     bound to `signature_mark:<user>`, and never the 5-minute window;
 *   · every change is emailed to them, so a change they did not make is news
 *     the same day.
 *
 * A company seal is stored against the COMPANY. Holders of the signature
 * settings permission (MOD-70 edit) upload it and tick who may apply it; it
 * stays when the person who uploaded it leaves.
 *
 * ── WHERE IT RUNS ──────────────────────────────────────────────────────────
 *
 * The IDENTITY connection (LIVE schema), like passkeys: a person's signature is
 * the same person in TEST. Signing itself runs on the tenant connection; the
 * controller loads `forSigning()` here and hands it to signInternal.
 */
"use strict";

const crypto = require("crypto");
const argon2 = require("argon2");
const repo = require("./my_signature.repo");
const imagePipeline = require("../../../services/image-pipeline.service");
const { normalizeSignature, normalizeSeal, fromDataUrl } = require("../../../services/signatures/mark-normalize");
const brandLogo = require("../../../services/brand-logo.service");
const emailService = require("../../../services/email.service");
const sessionStore = require("../../../shared/cache/session-store");
const identityCache = require("../../../shared/cache/identity-cache");
const appUserRepo = require("../../security/app_user/app_user.repo");
const appUserService = require("../../security/app_user/app_user.service");
const notificationRepo = require("../../notification/notification.repo");
const notificationService = require("../../notification/notification.service");
const { audit } = require("../../../shared/events/emit");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");
const { coarseUserAgent } = require("../../../services/signatures/mask");
const { timezoneOf } = require("../../dashboard/workspace/workspace.time");
const { kit } = require("../../../shared/notifications/mail/format");
const { personLanguage } = require("../../../shared/notifications/mail/language");
const { deviceName } = require("../../../shared/text/device");
const { firstNameOf } = require("../../../shared/text/greeting");
const { systemMailHtml, systemMailText } = require("../../../services/mail-layout");
const { mailBrand, contextOrigin } = require("../../../services/mail-brand");

const MODULE = "MOD-64";
const KINDS = Object.freeze({ signature: "SIGNATURE", "name-stamp": "NAME_STAMP" });
const SOURCES = new Set(["DRAWN", "UPLOADED"]);
// A stamp or signature is copied onto every document it is applied to, so the
// processed master has a ceiling. The brand profile caps the long edge at
// 1024 px; a mark heavier than this after that is a photograph of a mark.
const MAX_MARK_BYTES = 600 * 1024;
const ACCEPTED = new Set(["image/png", "image/jpeg", "image/webp"]);

const markRef = (userId) => "signature_mark:" + userId;
const sealRef = (entityId) => "company_seal:" + entityId;
const dataUrl = (master) => `data:${master.mime_type};base64,${master.buffer.toString("base64")}`;

function kindOf(param) {
  const kind = KINDS[param];
  if (!kind) throw new AppError("UNKNOWN_MARK", "Choose your signature or your name stamp.", 404);
  return kind;
}

/** Run an upload through the engine: profile `brand`, never tonally corrected. */
async function processMark(file, { slug, segmentId, prefix }) {
  if (!file || !file.buffer || !file.buffer.length) throw new AppError("BAD_FILE", "Choose an image to upload.", 400);
  if (!ACCEPTED.has(String(file.mimetype || "").toLowerCase())) {
    throw new AppError("UNSUPPORTED_IMAGE", "Upload a PNG, JPEG or WebP image.", 415);
  }
  const key = `tenant_${slug || "default"}/marks/${segmentId}/${prefix}_${crypto.randomBytes(6).toString("hex")}`;
  const stored = await imagePipeline.storeImage(file, { key, profile: "brand" });
  if (stored.master.bytes > MAX_MARK_BYTES) {
    throw new AppError("IMAGE_TOO_LARGE", "That image is too large to print on a document. Crop it to the mark itself.", 413);
  }
  return { imageRef: dataUrl(stored.master), storageKey: stored.key, contentHash: stored.content_hash };
}

/**
 * A signature is trimmed to its ink and its paper made transparent before it
 * is stored (mark-normalize), so it fills the 14mm × 60mm print box instead of
 * printing a few millimetres wide in a rectangle of paper. A name stamp is a
 * stamp: its frame is part of it, and it is stored as uploaded.
 */
async function trimmedFile(kind, file) {
  if (kind !== "SIGNATURE" || !file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) return file;
  if (!ACCEPTED.has(String(file.mimetype || "").toLowerCase())) return file; // processMark refuses it with the right message
  const png = await normalizeSignature(file.buffer);
  return { ...file, buffer: png, mimetype: "image/png", originalname: "signature.png", size: png.length };
}

/**
 * The one-time trim of a signature saved before 14920, the first time it is
 * loaded. Written as any change to a mark is (a new row, the old one retired),
 * audited, and never emailed: the person changed nothing.
 *
 * It must never stand between a person and a signature they are applying, so
 * a failure keeps the image as it was. An old upload with no ink the trim can
 * find is stamped as checked and left alone; any other failure is logged and
 * tried again next time.
 */
async function trimSaved(client, mark) {
  try {
    const src = fromDataUrl(mark.image_ref);
    if (!src) {
      await repo.stampNormalized(client, mark.mark_id);
      return mark;
    }
    const png = await normalizeSignature(src.buffer);
    const prefix = mark.storage_key ? String(mark.storage_key).replace(/\/[^/]*$/, "") : `tenant_default/marks/${mark.user_id}`;
    const stored = await imagePipeline.storeImage(
      { buffer: png, mimetype: "image/png", originalname: "signature.png", size: png.length },
      { key: `${prefix}/signature_${crypto.randomBytes(6).toString("hex")}`, profile: "brand" },
    );
    const row = await repo.writeNormalized(client, mark, {
      imageRef: dataUrl(stored.master), storageKey: stored.key, contentHash: stored.content_hash,
    });
    if (!row) {
      // Another request trimmed it first, or the person replaced it meanwhile.
      const live = await repo.liveMarks(client, mark.user_id);
      return live.find((m) => m.kind === mark.kind) || null;
    }
    await audit(client, {
      actorUserId: mark.user_id, action: "signature_mark.normalized", moduleKey: MODULE, entityRef: markRef(mark.user_id),
      before: { content_hash: mark.content_hash }, after: { kind: mark.kind, content_hash: row.content_hash }, isSensitive: true,
    });
    return row;
  } catch (err) {
    if (err instanceof AppError && err.code === "EMPTY_SIGNATURE") {
      await repo.stampNormalized(client, mark.mark_id);
    } else {
      logger.warn({ err, mark_id: mark.mark_id }, "[my-signature] could not trim a saved signature; kept as it was");
    }
    return mark;
  }
}

/** The person's live marks, with a signature saved before 14920 trimmed on the way. */
async function liveMarks(client, userId) {
  const marks = await repo.liveMarks(client, userId);
  const out = await Promise.all(marks.map((m) => (m.kind === "SIGNATURE" && !m.normalized_at ? trimSaved(client, m) : m)));
  return out.filter(Boolean);
}

const presentMark = (m) => (m ? {
  mark_id: m.mark_id, kind: m.kind, source: m.source, image: m.image_ref, set_at: m.set_at, proof_method: m.proof_method,
} : null);

/** The page: my signature, my name stamp, the seals I may apply. */
async function overview(client, { userId, canManageSeals = false }) {
  const marks = await liveMarks(client, userId);
  const seals = await repo.sealsHeldBy(client, userId);
  return {
    signature: presentMark(marks.find((m) => m.kind === "SIGNATURE")),
    name_stamp: presentMark(marks.find((m) => m.kind === "NAME_STAMP")),
    seals: await Promise.all(seals.map(async (s) => ({
      entity_id: s.entity_id, legal_name: s.legal_name, image: await brandLogo.resolveLogo(s.image_ref),
    }))),
    can_manage_seals: Boolean(canManageSeals),
  };
}

/**
 * What signInternal needs to apply the person's own marks. Loaded from the
 * session's user, never from a body (document_signature.service resolveMarks).
 */
async function forSigning(client, userId) {
  const marks = await liveMarks(client, userId);
  const sig = marks.find((m) => m.kind === "SIGNATURE");
  const stamp = marks.find((m) => m.kind === "NAME_STAMP");
  const seals = await repo.sealsHeldBy(client, userId);
  return {
    user_id: userId,
    signature: sig ? { image: sig.image_ref } : null,
    name_stamp: stamp ? { image: stamp.image_ref } : null,
    seals: await Promise.all(seals.map(async (s) => ({
      entity_id: s.entity_id, legal_name: s.legal_name, image: await brandLogo.resolveLogo(s.image_ref),
    }))),
  };
}

/** The ticks the signing dialog offers: what the person has, nothing more. */
async function applyOptions(client, userId) {
  const m = await forSigning(client, userId);
  return {
    has_signature: Boolean(m.signature),
    has_name_stamp: Boolean(m.name_stamp),
    seals: m.seals.map((s) => ({ entity_id: s.entity_id, legal_name: s.legal_name })),
  };
}

const CHANGED = {
  SIGNATURE: {
    changed: ["Your signature was changed", "Votre signature a été modifiée"],
    removed: ["Your signature was removed", "Votre signature a été supprimée"],
  },
  NAME_STAMP: {
    changed: ["Your name stamp was changed", "Votre tampon nominatif a été modifié"],
    removed: ["Your name stamp was removed", "Votre tampon nominatif a été supprimé"],
  },
};

/** The email itself: what changed, when, from which device, and where to check it. */
function changeMail({ lang, kind, change, name, at, device, ip, origin }) {
  const fr = lang === "fr";
  const heading = CHANGED[kind][change][fr ? 1 : 0];
  const first = firstNameOf(name);
  return {
    lang, heading,
    preheader: fr ? "Si ce n'est pas vous, changez votre mot de passe." : "If this was not you, change your password.",
    lead: [
      `${[fr ? "Bonjour" : "Hello", first].filter(Boolean).join(" ")},`,
      fr
        ? "Si c'est bien vous, vous n'avez rien à faire. Sinon, changez votre mot de passe sans attendre et prévenez votre administrateur."
        : "If this was you, there is nothing to do. If it was not, change your password now and tell your administrator.",
    ],
    facts: [
      { label: fr ? "Quand" : "When", value: at },
      { label: fr ? "Appareil" : "Device", value: device || (fr ? "Inconnu" : "Unknown") },
      { label: fr ? "Adresse IP" : "IP address", value: ip || (fr ? "Inconnue" : "Unknown") },
    ].filter((f) => f.value),
    action: origin ? { href: `${origin}/workspace/my-signature`, label: fr ? "Vérifier ma signature" : "Check My Signature" } : null,
    secondary: origin ? [{ href: `${origin}/workspace/my-security`, label: fr ? "Changer mon mot de passe" : "Change My Password" }] : [],
  };
}

/**
 * Tell the person their mark changed. Not optional and not a preference: the
 * email is what turns "somebody set my signature" from invisible into news.
 * A send failure is logged, never thrown: the change is committed and audited.
 */
async function emailChange(client, { userId, kind, change, ip, userAgent }) {
  try {
    const u = await repo.userContact(client, userId);
    if (!u || !u.email) return;
    const lang = await personLanguage(client, userId);
    const origin = await contextOrigin();
    const tz = await timezoneOf(client).catch(() => undefined);
    const mail = changeMail({
      lang, kind, change, name: u.full_name, ip, origin,
      at: kit(lang, tz).moment(new Date(), { year: "always" }),
      device: deviceName(userAgent, lang),
    });
    await emailService.send(client, {
      to: u.email,
      subject: mail.heading,
      html: systemMailHtml({ ...mail, brand: await mailBrand(client, { origin }) }),
      text: systemMailText(mail),
      purpose: "NOTIFICATIONS",
      moduleKey: MODULE,
      sendPoint: "notification.security",
      language: lang,
    });
  } catch (err) {
    logger.error({ err, user_id: userId, kind }, "[my-signature] change email failed to send");
  }
}

/** Set or replace the person's signature or name stamp. */
async function setMark(client, { userId, kindParam, source, file, proofMethod, ip, userAgent, slug }) {
  const kind = kindOf(kindParam);
  const src = kind === "NAME_STAMP" ? "UPLOADED" : String(source || "UPLOADED").toUpperCase();
  if (!SOURCES.has(src)) throw new AppError("VALIDATION_ERROR", "A signature is drawn or uploaded.", 422);
  const processed = await processMark(await trimmedFile(kind, file), { slug, segmentId: userId, prefix: kind.toLowerCase() });
  const row = await repo.replaceMark(client, {
    userId, kind, source: src, ...processed, proofMethod, ip, userAgent, normalized: kind === "SIGNATURE",
  });
  await audit(client, {
    actorUserId: userId, action: "signature_mark.set", moduleKey: MODULE, entityRef: markRef(userId),
    after: { kind, source: src, content_hash: processed.contentHash, proof_method: proofMethod }, ip, isSensitive: true,
  });
  await emailChange(client, { userId, kind, change: "changed", ip, userAgent });
  return presentMark(row);
}

async function removeMark(client, { userId, kindParam, proofMethod, ip, userAgent }) {
  const kind = kindOf(kindParam);
  const row = await repo.retireMark(client, { userId, kind });
  if (!row) throw new AppError("NOT_FOUND", "There is nothing to remove.", 404);
  await audit(client, {
    actorUserId: userId, action: "signature_mark.removed", moduleKey: MODULE, entityRef: markRef(userId),
    before: { kind, content_hash: row.content_hash }, after: { proof_method: proofMethod }, ip, isSensitive: true,
  });
  await emailChange(client, { userId, kind, change: "removed", ip, userAgent });
  return { removed: true, kind };
}

/* ── company seals (MOD-70 edit) ──────────────────────────────────────────── */

async function sealBoard(client) {
  const { entities, holders } = await repo.sealBoard(client);
  const users = await repo.activeUsers(client);
  return {
    companies: await Promise.all(entities.map(async (e) => ({
      entity_id: e.entity_id,
      legal_name: e.legal_name,
      code: e.code,
      seal: e.seal_id ? { seal_id: e.seal_id, image: await brandLogo.resolveLogo(e.image_ref), source: e.source, uploaded_at: e.uploaded_at } : null,
      holders: holders.filter((h) => h.entity_id === e.entity_id).map((h) => ({ user_id: h.user_id, full_name: h.full_name })),
    }))),
    people: users.map((u) => ({ user_id: u.user_id, full_name: u.full_name })),
  };
}

/**
 * A seal with its background made transparent (SIG-01), the colours as
 * scanned. `removed` is false when the background was not one plain colour and
 * the image is kept as uploaded. An unreadable type is passed through for
 * processMark to refuse with the right message.
 */
async function cleanedSeal(file) {
  if (!file || !Buffer.isBuffer(file.buffer) || !file.buffer.length) return { file, removed: false };
  if (!ACCEPTED.has(String(file.mimetype || "").toLowerCase())) return { file, removed: false };
  const { buffer, removed } = await normalizeSeal(file.buffer);
  return {
    file: { ...file, buffer, mimetype: "image/png", originalname: "seal.png", size: buffer.length },
    removed,
  };
}

/**
 * What a seal will look like once saved, without saving it: the same
 * processing as setSeal, returned as a data URL for the preview the owner asked
 * to see before he saves (SIG-01). Nothing is stored and nothing is audited.
 */
async function previewSeal(client, { entityId, file }) {
  const entity = await repo.entityExists(client, entityId);
  if (!entity) throw new AppError("NOT_FOUND", "Company not found", 404);
  if (!file || !file.buffer || !file.buffer.length) throw new AppError("BAD_FILE", "Choose an image to upload.", 400);
  if (!ACCEPTED.has(String(file.mimetype || "").toLowerCase())) {
    throw new AppError("UNSUPPORTED_IMAGE", "Upload a PNG, JPEG or WebP image.", 415);
  }
  const cleaned = await cleanedSeal(file);
  return { image: `data:image/png;base64,${cleaned.file.buffer.toString("base64")}`, background_removed: cleaned.removed };
}

async function setSeal(client, { entityId, file, actor, proofMethod, ip, slug }) {
  const entity = await repo.entityExists(client, entityId);
  if (!entity) throw new AppError("NOT_FOUND", "Company not found", 404);
  // Seals saved before SIG-01 are not touched: only a NEW upload is cleaned.
  const cleaned = await cleanedSeal(file);
  const processed = await processMark(cleaned.file, { slug, segmentId: "seal-" + entityId, prefix: "seal" });
  const row = await repo.replaceSeal(client, { entityId, ...processed, uploadedBy: actor.user_id });
  await audit(client, {
    actorUserId: actor.user_id, action: "company_seal.set", moduleKey: MODULE, entityRef: sealRef(entityId),
    after: { content_hash: processed.contentHash, proof_method: proofMethod }, ip, isSensitive: true,
  });
  return { seal_id: row.seal_id, entity_id: entityId, image: row.image_ref, uploaded_at: row.uploaded_at };
}

async function setHolders(client, { entityId, userIds, actor, ip }) {
  const entity = await repo.entityExists(client, entityId);
  if (!entity) throw new AppError("NOT_FOUND", "Company not found", 404);
  const change = await repo.setHolders(client, { entityId, userIds, actorUserId: actor.user_id });
  await audit(client, {
    actorUserId: actor.user_id, action: "company_seal.holders", moduleKey: MODULE, entityRef: sealRef(entityId),
    after: change, ip, isSensitive: true,
  });
  return change;
}

/* ── "That Wasn't Me": what happens on the identity side ──────────────────── */

/**
 * After the signature itself is revoked (document_signature.service disown):
 * sign the person out on every device, make their password unusable so the
 * next sign-in needs a new one (a reset link is emailed), and alert the
 * administrators with the address and device that signed.
 *
 * Each step is independent and best-effort AFTER the first: the revocation has
 * committed, and the person must not be left believing nothing happened
 * because a mail relay was down.
 */
async function afterDisown(client, { user, signature, ip, origin }) {
  const userId = user.user_id;
  // 1. Every session, everywhere, including this one.
  const killed = await appUserRepo.killAllSessionsForUser(client, userId, userId);
  // 2. The password stops working: whoever signed may know it.
  const scrambled = await argon2.hash(crypto.randomBytes(32).toString("hex"), { type: argon2.argon2id });
  await appUserRepo.setPasswordHash(client, userId, scrambled);
  try {
    await appUserService.removeQuickPin(client, { userId });
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== "NOT_FOUND") throw err;
    // No PIN to remove is the ordinary case: nothing to do.
    logger.debug({ user_id: userId }, "[my-signature] no quick pin to remove");
  }
  await audit(client, {
    actorUserId: userId, action: "document_signature.disowned.lockout", moduleKey: MODULE,
    entityRef: "app_user:" + userId,
    after: { signature_id: signature.signature_id, sessions_ended: killed.length }, ip, isSensitive: true,
  });

  await identityCache.invalidateUser(userId);
  await Promise.allSettled(killed.map((sid) => sessionStore.removeSession(sid, userId)));

  // 3. The link to choose a new password.
  try {
    const u = await repo.userContact(client, userId);
    if (u && u.email) await appUserService.requestPasswordReset(client, { email: u.email, ip, origin });
  } catch (err) {
    logger.error({ err, user_id: userId }, "[my-signature] reset email after disown failed");
  }

  // 4. The administrators: who, which document, and the address and device that signed.
  try {
    const admins = await notificationRepo.recipientsWithPermission(client, "MOD-67", "edit");
    const who = user.full_name || user.email || "A user";
    await notificationService.notifyMany(client, admins.filter((id) => String(id) !== String(userId)), {
      eventTypeKey: "document_signature.disowned",
      title: `${who} reported a signature they did not make`,
      about: {
        person: user.full_name || null,
        facts: [
          [["Document", "Document"], (signature.content_payload && signature.content_payload.number) || null],
          [["Signed on", "Signé le"], signature.signed_at ? { moment: new Date(signature.signed_at).toISOString() } : null],
          [["From the address", "Depuis l'adresse"], signature.ip],
          [["Device", "Appareil"], coarseUserAgent(signature.user_agent || "", "en")],
        ],
      },
      body: [
        `Document: ${(signature.content_payload && signature.content_payload.number) || signature.entity_ref} (${signature.doc_type}).`,
        // Figures only, so that the bell can put the sentence in French around them.
        `Signed on ${signature.signed_at ? new Intl.DateTimeFormat("en-GB", { timeZone: await timezoneOf(client), dateStyle: "short", timeStyle: "short" }).format(new Date(signature.signed_at)) : "an unknown day"}`,
        `from IP ${signature.ip || "unknown"}, device: ${signature.user_agent || "unknown"}.`,
        "The signature is revoked, the person is signed out everywhere and must set a new password.",
      ].join(" "),
      entityRef: "app_user:" + userId,
      priority: "HIGH",
      category: "security",
      force: true,
      url: "/security/users",
    });
  } catch (err) {
    logger.error({ err, user_id: userId }, "[my-signature] admin alert after disown failed");
  }
  return { sessions_ended: killed.length, password_reset_sent: true };
}

module.exports = {
  KINDS, MAX_MARK_BYTES, markRef, kindOf,
  overview, forSigning, applyOptions, setMark, removeMark, sealBoard, setSeal, previewSeal, setHolders, afterDisown,
};
