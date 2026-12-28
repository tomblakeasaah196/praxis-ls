/**
 * Attaching files to a draft — uploaded, or referenced from the vault.
 *
 * ── BYTES GO TO THE VAULT, NOT INTO THE DRAFT ROW ───────────────────────────
 *
 * `email_attachment` holds a REFERENCE. The file itself lives in the document
 * vault, under the same storage, retention and access machinery as every other
 * document in the tenant. Three things follow that are worth having:
 *
 *   · A 20 MB draft does not sit in a Postgres row being copied by every backup.
 *   · A file attached from the vault is not duplicated — it is the same bytes,
 *     referenced twice, so a bill of lading emailed to four people is stored once.
 *   · When the message sends, the attachment's owner moves from the draft to the
 *     message and the vault entry's ref moves with it, so the file remains
 *     findable from the correspondence for as long as the message exists.
 *
 * ── THE CAP IS ON THE SUM, AND IT IS CHECKED BEFORE THE BYTES ARE STORED ────
 *
 * 25 MB for the whole message (Q9), not per file: the recipient's mail host
 * rejects on the total, and five 6 MB files each pass a per-file check. Checked
 * before the vault write, so a file that would breach it is refused rather than
 * stored and then deleted — a failed upload should leave nothing behind.
 */
"use strict";

const repo = require("./outbox.repo");
const outbox = require("./outbox.service");
const documentVault = require("../../vault/document_vault/document_vault.service");
const { contentTypeForPath } = require("../../vault/document_vault/document_vault.mime");
const { AppError } = require("../../../utils/errors");
const storage = require("../../../services/storage.service");
const { emitEvent, resolveActorId } = require("../../../shared/events/emit");

const MODULE = "MOD-72";

/** The draft must exist AND be the caller's. Both, in one lookup. */
async function assertOwnDraft(client, actor, draftId) {
  const draft = await repo.getDraft(client, actor.user_id, draftId);
  if (!draft) throw new AppError("NOT_FOUND", "draft not found", 404);
  return draft;
}

/**
 * `created_by` REFERENCES app_user, and identity lives in the LIVE schema
 * (DATA 2.4). Mail is pinned to live by `req.identityDb`, so in practice the id
 * always resolves — but the guard is a blanket rule for a good reason, and a
 * caller that ever reached this from a sandbox connection would otherwise get a
 * 23503 that fails the whole upload rather than a null column.
 */
const creator = (client, actor) => resolveActorId(client, actor && actor.user_id);

/**
 * A Content-ID for an inline image.
 *
 * Domain-shaped because some clients validate it as an addr-spec, and random
 * because a predictable cid collides the moment someone forwards one message
 * into another.
 */
const newContentId = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}@praxis`;

/**
 * Upload a file and stage it on a draft.
 *
 * The vault sniffs the real content type rather than trusting the declared one,
 * which matters more here than for an ordinary upload: an attachment is about to
 * be posted to a third party, and a file whose name says PDF and whose bytes say
 * something else is how a tenant's domain ends up on a blocklist.
 */
async function upload(client, actor, input = {}, { source = "upload" } = {}) {
  const draft = await assertOwnDraft(client, actor, input.email_draft_id);

  const file = input.file;
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new AppError("BAD_FILE", "Choose a file to attach", 400);
  }
  if (!file.buffer.length) throw new AppError("EMPTY_FILE", "That file is empty", 422);
  const filename = String(file.originalname || "").trim();
  if (!filename || filename.length > 255) {
    throw new AppError("BAD_FILE", "The attachment filename must be between 1 and 255 characters", 422);
  }
  const contentType = String(file.mimetype || "application/octet-stream").toLowerCase();

  // Before the vault write, so a refused upload leaves nothing behind.
  const room = await outbox.assertRoomFor(client, draft.email_draft_id, file.buffer.length);

  const doc = await documentVault.createDocument(client, {
    file,
    slug: input.slug,
    entityRef: `email_draft:${draft.email_draft_id}`,
    docType: null,
    originalName: filename,
    maxBytes: outbox.ATTACH_MAX_BYTES,
    sniff: true,
    exact: true, // the reader receives the file its sender chose
    actor,
  });

  const inline = input.disposition === "inline";
  const row = await repo.addAttachment(client, {
    email_draft_id: draft.email_draft_id,
    vault_id: doc.doc_id,
    filename,
    content_type: contentType,
    size_bytes: file.buffer.length,
    direction: "OUT",
    disposition: inline ? "inline" : "attachment",
    content_id: inline ? (input.content_id || newContentId()) : null,
    created_by: await creator(client, actor),
  });

  await emitEvent(client, {
    eventTypeKey: "email.attachment.added", moduleKey: MODULE,
    entityRef: `email_draft:${draft.email_draft_id}`, actorUserId: actor.user_id || null,
    payload: { filename, bytes: file.buffer.length, source },
  }).catch(() => { /* @silent:storage the attachment row is the outcome */ });

  return { ...row, total_bytes: room.total_bytes, offer_secure_link: room.offer_secure_link };
}

/**
 * Attach a file the tenant already holds. The internal document picker.
 *
 * Nothing is copied: the same `vault_id` is referenced a second time. The
 * caller's right to it is the vault's decision — `assertDocumentAccess` applies
 * the module's own confidentiality rules, so a document somebody may not open
 * is one they may not attach either. That sentence was in this comment before
 * C-2 and was not true of the code beneath it; it is now.
 */
/**
 * The size of a vaulted file, from storage. `document_vault` has no size
 * column, so a generated document (an invoice, a contract) attached with a
 * size of 0: the composer showed "0.0 MB" and the draft's size limit counted
 * it as nothing. 0 when the file is not there to measure.
 */
async function storedSize(doc) {
  const key = doc && doc.storage_path;
  if (!key || String(key).startsWith("pending://")) return 0;
  try {
    const st = await storage.stat(key);
    return st && Number(st.size) > 0 ? Number(st.size) : 0;
  } catch {
    /* @silent:storage the size is a label and a limit check; the attachment
       itself is still the vault's bytes, so an unmeasurable file attaches as
       it did before this check existed, with no size. */
    return 0;
  }
}

async function fromVault(client, actor, input = {}) {
  const draft = await assertOwnDraft(client, actor, input.email_draft_id);

  // C-2. This used to be `documentVault.get(client, input.vault_id, { actor })`
  // — a bare id lookup, passing an `actor` the function does not take, under a
  // comment asserting that `get` applies the vault's confidentiality rules. It
  // did not: the rule lived in an express middleware on the vault's own router
  // and nothing outside that router could reach it. So any MOD-72 *create* user
  // could attach ANY document in the tenant vault — HR files, other clients'
  // contracts, bank documents — to a draft and send it outside the company.
  //
  // `assertDocumentAccess` is that rule, moved into the vault service so it has
  // more than one caller. Mail is pinned to live by `req.identityDb`, so the
  // document row and the RBAC grants are both reachable on this one client.
  //
  // It throws PERMISSION_DENIED (403) when the caller may not read the
  // document, and returns null when there is no such document — so a document
  // the caller cannot see is refused, not silently attached, and a bad id is
  // still an honest 404.
  const doc = await documentVault.assertDocumentAccess(client, client, input.vault_id, actor, "view");
  if (!doc) throw new AppError("NOT_FOUND", "document not found", 404);

  const bytes = Number(doc.size_bytes || doc.bytes || 0) || (await storedSize(doc));
  const room = await outbox.assertRoomFor(client, draft.email_draft_id, bytes);

  const inline = input.disposition === "inline";
  const row = await repo.addAttachment(client, {
    email_draft_id: draft.email_draft_id,
    vault_id: input.vault_id,
    filename: input.filename || doc.original_name || doc.filename || "document",
    content_type: doc.content_type || contentTypeForPath(doc.storage_path),
    size_bytes: bytes || null,
    direction: "OUT",
    disposition: inline ? "inline" : "attachment",
    content_id: inline ? (input.content_id || newContentId()) : null,
    created_by: await creator(client, actor),
  });

  await emitEvent(client, {
    eventTypeKey: "email.attachment.added", moduleKey: MODULE,
    entityRef: `email_draft:${draft.email_draft_id}`, actorUserId: actor.user_id || null,
    payload: { filename: row.filename, bytes, source: "vault", vault_id: input.vault_id },
  }).catch(() => { /* @silent:storage the attachment row is the outcome */ });

  return { ...row, total_bytes: room.total_bytes, offer_secure_link: room.offer_secure_link };
}

/**
 * TEST: the document to attach is in the TEST vault, not the LIVE one (DOC-12).
 *
 * Mail is identity data and lives in LIVE, so `fromVault` looks the id up
 * there. A document made in TEST (a payslip, an invoice: anything the
 * template engine renders for "send by email") is vaulted in the TEST schema,
 * so the lookup found nothing and the composer said "document not found" with
 * nothing attached.
 *
 * Called by the controller BEFORE it enters the identity schema, never nested
 * inside it (the two share one connection; see document_vault.service
 * `assertDocumentReach`). Returns null whenever the ordinary path applies: the
 * request is not in TEST, or the id IS in the LIVE vault (a file received by
 * mail, which lives there). Otherwise it applies the vault's own access rule
 * to the TEST row (grants read on LIVE, the document on TEST) and returns its
 * bytes for `fromTestVault` to stage.
 *
 * @param {{ tenantDb: Function, identityDb: Function, env: string }} db
 * @returns {Promise<null | { doc: object, buffer: Buffer }>}
 */
async function readTestDocument(db, actor, vaultId) {
  if (db.env !== "sandbox" || !vaultId) return null;
  const live = await db.identityDb(async (c) => {
    if (await documentVault.get(c, vaultId)) return { inLive: true };
    return { inLive: false, reach: await documentVault.readerReach(c, actor, "view") };
  });
  if (live.inLive) return null;
  return db.tenantDb(async (c) => {
    const doc = await documentVault.assertDocumentReach(c, live.reach, vaultId, actor);
    // Not in TEST either: `fromVault` gives the honest 404.
    if (!doc) return null;
    const { buffer } = await documentVault.fetchBytes(c, vaultId);
    return { doc, buffer };
  });
}

/**
 * Stage a TEST vault document on the draft as an upload would: a mail-owned
 * copy under the draft, in the LIVE vault where every attachment of a draft
 * lives, so the message in the test sink carries the file. LIVE never comes
 * here (it references the same vault_id and copies nothing).
 */
async function fromTestVault(client, actor, input = {}, { doc, buffer }) {
  const filename = String(input.filename || doc.original_name || doc.filename || "").trim()
    || require("path").basename(String(doc.storage_path || "document"));
  return upload(client, actor, {
    email_draft_id: input.email_draft_id,
    disposition: input.disposition,
    slug: input.slug,
    file: {
      buffer,
      originalname: filename,
      mimetype: doc.content_type || contentTypeForPath(doc.storage_path),
      size: buffer.length,
    },
  }, { source: "test_vault" });
}

async function list(client, actor, draftId) {
  await assertOwnDraft(client, actor, draftId);
  const rows = await repo.listDraftAttachments(client, draftId);
  const total = rows.reduce((n, r) => n + Number(r.size_bytes || 0), 0);
  return {
    attachments: rows,
    total_bytes: total,
    limit_bytes: outbox.ATTACH_MAX_BYTES,
    offer_secure_link: total > outbox.SECURE_LINK_HINT_BYTES,
  };
}

/**
 * Detach.
 *
 * The vault entry is deliberately LEFT. The same bytes may be referenced by
 * another draft or by a message already sent — the whole point of referencing
 * rather than copying — so deleting them here would remove a file from
 * correspondence that has already gone out. Vault retention reaps what nothing
 * references; that is its job, not this one's.
 */
async function remove(client, actor, draftId, attachmentId) {
  await assertOwnDraft(client, actor, draftId);
  const gone = await repo.removeDraftAttachment(client, actor.user_id, draftId, attachmentId);
  if (!gone) throw new AppError("NOT_FOUND", "attachment not found on that draft", 404);
  return { email_attachment_id: attachmentId, removed: true };
}

module.exports = { upload, fromVault, readTestDocument, fromTestVault, list, remove, newContentId, assertOwnDraft };
