/**
 * Document vault (MOD-64). Capture a document ONCE per entity_ref then keep it in
 * sync; serve bytes for the auth-gated download. SQL lives in the repo.
 */
"use strict";
const crypto = require("crypto");
const nodePath = require("path");
const { moduleNames } = require("@praxis/shared");
const repo = require("./document_vault.repo");
const library = require("./document_vault.library");
const trash = require("./document_vault.trash");
const { TRASH_DAYS } = trash;
const { EXT_BY_MIME, contentTypeForPath } = require("./document_vault.mime");
const { folderSlug } = require("./document_vault.folder");
const events = require("./document_vault.events");
const { assertDocType, moduleKeyForDocType } = require("./document_vault.types");
const storage = require("../../../services/storage.service");
const imagePipeline = require("../../../services/image-pipeline.service");
const originals = require("./document_vault.originals");
const { emitEvent, audit, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { parseDataUrl } = require("../../../utils/data-url");

const EXT = {
  "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg",
  "image/webp": "webp", "text/plain": "txt", "text/csv": "csv",
  "application/msword": "doc",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  // DOC-05: PowerPoint is previewed now, so it keeps its extension instead of
  // being stored as `.bin`.
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/vnd.ms-powerpoint": "ppt",
  // A client's voice note in the portal chat (14170). The chat sniffs these
  // itself; here they only choose the stored extension.
  "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/aac": "aac",
};
const MAX_BYTES = 25 * 1024 * 1024;

/**
 * What the FILE says it is, read from its first bytes.
 *
 * WHY, when the data URL already declares a type. Because the declaration is
 * the uploader's, and the uploader is a browser relaying whatever the operating
 * system guessed from the extension. Legacy sniffed content for exactly this
 * reason (`upload.php:98-105`), and renaming `payload.exe` to `invoice.pdf` is
 * the oldest trick there is. The declared type decides the STORED extension; the
 * sniff decides whether it is stored at all.
 *
 * Deliberately small: the four magic numbers that matter for the formats an
 * operations file accepts. Anything else returns null and is refused by the
 * caller that asked for sniffing, rather than being guessed at.
 */
function sniffContentType(buffer, declaredType = null) {
  if (!buffer || buffer.length < 8) return null;
  // %PDF
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46) return "application/pdf";
  // \x89PNG\r\n\x1a\n
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return "image/png";
  // JPEG SOI + marker
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  // RIFF....WEBP
  if (buffer.length >= 12 && buffer.slice(0, 4).toString("ascii") === "RIFF" && buffer.slice(8, 12).toString("ascii") === "WEBP") return "image/webp";
  /*
   * PK\x03\x04 — a ZIP container, which is what .docx and .xlsx are. The
   * declared OOXML type is still checked against the caller's allowedTypes
   * below; the signature proves the container family rather than guessing its
   * member from an extension.
   */
  if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) return "application/zip";

  // Legacy .doc and .xls share the OLE Compound File signature. The bytes prove
  // the Office container; the declared Office MIME selects the format.
  const ole = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
    .every((v, i) => buffer[i] === v);
  if (ole && ["application/msword", "application/vnd.ms-excel"].includes(declaredType)) {
    return declaredType;
  }
  return null;
}

/** Declared types the ZIP sniff is allowed to satisfy — the OOXML formats,
 *  which are ZIP containers. Anything else declaring itself docx/xlsx has bytes
 *  that are not an archive at all and is refused. */
const ZIP_BACKED = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
]);

// Mirrors the document_vault.status CHECK constraint (migration 0340). Guarding
// here turns a wrong status into a clean 422 instead of a raw 23514 from Postgres
// (which is how issuers passing "DRAFT" used to surface).
const VALID_STATUS = new Set(["PENDING", "VERIFIED", "REJECTED", "ARCHIVED"]);
/**
 * The two contexts a file has (0340): operations or overhead. Several screens
 * give words of their own here ("Payment request receipt"), which the database
 * refused, and the whole file with them. Such a file has no context; what it is,
 * is its `docType` and the record it is on.
 */
const FILE_CONTEXTS = new Set(["OPS", "OVH"]);
const contextOf = (given) => (FILE_CONTEXTS.has(given) ? given : null);

/** True once a real stored object backs the row (not the pending placeholder). */
const hasBytes = (storagePath) => Boolean(storagePath) && !String(storagePath).startsWith("pending://");

/**
 * A document may only be VERIFIED once real bytes exist — otherwise the row
 * contradicts fetchBytes()'s NOT_READY-if-pending guard. A placeholder capture
 * (issuer records the doc before it is rendered) stays PENDING until
 * renderAndStore supplies the stored path (GAP_FIXES_PLAN §5.3).
 */
const resolveStatus = (status, storagePath) =>
  (status === "VERIFIED" && !hasBytes(storagePath) ? "PENDING" : status);

async function capture(client, opts) {
  const {
    entityRef, docType = null, storagePath = null, contentHash = null,
    fileContext = null, folderRef = null, dossierId = null, status = null, actor = {},
  } = opts;
  if (!entityRef) throw new AppError("NO_ENTITY_REF", "entityRef is required", 422);
  assertDocType(docType);
  const path = storagePath || "pending://" + entityRef;
  const effStatus = resolveStatus(status, storagePath);
  if (effStatus !== null && effStatus !== undefined && !VALID_STATUS.has(effStatus)) {
    throw new AppError("BAD_STATUS", "document status must be one of " + [...VALID_STATUS].join(", "), 422);
  }

  // Update-in-sync: system docs are captured once per entity_ref, then bumped
  // (e.g. placeholder → rendered bytes). Emit UPDATED + audit the transition.
  const existing = await repo.getByRef(client, entityRef);
  // The version before it, once there is a page to show in its place: until
  // then the replaced one stays in the list.
  const replaces = hasBytes(path) ? await repo.replacedByRef(client, entityRef) : null;
  // A signed file is written once (15950): what happens to the record
  // afterwards leaves it as it is.
  if (existing && existing.sealed_at) return existing;
  if (existing) {
    const row = await repo.updateSync(client, existing.doc_id, { storagePath: path, contentHash, docType, status: effStatus, replaces });
    await emitEvent(client, { eventTypeKey: events.UPDATED, moduleKey: events.MODULE, entityRef: "document_vault:" + existing.doc_id, actorUserId: actor.user_id || null });
    await audit(client, { actorUserId: actor.user_id || null, action: events.UPDATED, moduleKey: events.MODULE, entityRef: "document_vault:" + existing.doc_id, before: existing, after: row });
    return row;
  }

  // First capture — emit CREATED + audit so system-generated docs get the same
  // trail that ad-hoc uploads (createDocument) already record.
  const row = await repo.insert(client, {
    entity_ref: entityRef, doc_type: docType, storage_path: path, content_hash: contentHash,
    file_context: contextOf(fileContext), folder_ref: folderRef, dossier_id: dossierId, ...(effStatus ? { status: effStatus } : {}),
    ...(replaces ? { replaces_doc_id: replaces } : {}),
  });
  await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: "document_vault:" + row.doc_id, actorUserId: actor.user_id || null });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "document_vault:" + row.doc_id, after: row });
  return row;
}

async function fetchBytes(client, docId) {
  const doc = await repo.get(client, docId);
  if (!doc) throw new AppError("NOT_FOUND", "Document not found", 404);
  if (!doc.storage_path || doc.storage_path.startsWith("pending://")) {
    throw new AppError("NOT_READY", "Document not rendered yet", 409);
  }
  const buffer = await storage.get(doc.storage_path);
  return { doc, buffer };
}

const getByRef = (client, ref) => repo.getByRef(client, ref);
const get = (client, id) => repo.get(client, id);


/**
 * The vault's own authorisation rule — C-2.
 *
 * SEC-M3 put this rule in `requireDocumentPermission`, an express middleware in
 * `document_vault.routes.js` keyed on `req.params.id`. That made it correct for
 * the vault's own two routes and UNREACHABLE from anywhere else: a caller in
 * another module could only reach `service.get`, which is a bare id lookup, so
 * the rule may as well not have existed for them.
 *
 * `mail/attachment.service.fromVault` was that caller. It called
 * `documentVault.get(client, id, { actor })` — passing an actor the function
 * does not take — under a comment stating that "`getByRef`/`get` apply the
 * module's own confidentiality rules", which was simply not true. Any MOD-72
 * *create* user could attach ANY document in the tenant vault — HR files, other
 * clients' contracts, bank documents — to a draft and mail it outside. The
 * comment is the interesting part of that finding: the author checked that the
 * rule should be applied and believed it was.
 *
 * So the decision moves here, where any module can call it, and the middleware
 * becomes a thin wrapper over it. One rule, two callers — the same shape as
 * `mail/triage/visibility.js`.
 *
 * TWO CLIENTS, deliberately. The document row lives in the tenant schema
 * (which may be sandbox) and the RBAC grants live in the identity/live schema.
 * Callers that have one connection for both — mail is pinned to live by
 * `req.identityDb` — pass it twice; the vault's own routes pass `req.tenantDb`
 * and `req.identityDb` respectively. Guessing one from the other here is how a
 * sandbox caller would end up checked against no grants at all.
 *
 * Returns the document row on success. Throws PERMISSION_DENIED (403) when the
 * caller may not read it, and returns null when it does not exist — existence
 * is the CALLER's to report, so this does not turn a missing id into a
 * permission error or vice versa.
 */
async function assertDocumentAccess(docClient, identityClient, docId, user, action = "view") {
  if (!user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
  const doc = await repo.get(docClient, docId);
  if (!doc) return null;
  if (user.is_ceo && !library.isPrivate(doc)) return doc;

  // The same question the library's list asks (document_vault.library.js), so
  // a document that is listed opens and one that is not listed does not: the
  // record's module grant, the uploader, the person a personal document is
  // about, the mailbox for a mail attachment, and the vault administrator
  // (MOD-64 edit) for anything that is neither personal nor mail.
  const reach = await library.reachFor(identityClient, user, action);
  if (await repo.isReadable(docClient, reach, docId)) return doc;
  throw denied(doc);
}

/** A permission by the name the access editor gives it ("Billing: Invoices"), never by its key. */
const permissionOf = (docType) => {
  const key = moduleKeyForDocType(docType);
  return moduleNames.moduleText(key)?.name ?? key;
};

const denied = (doc) => new AppError(
  "PERMISSION_DENIED",
  `You do not have access to this document: it needs the permission "${permissionOf(doc.doc_type)}"`,
  403,
);

/**
 * The same rule as `assertDocumentAccess`, in two steps, for a caller that
 * must not nest one pinned connection inside the other: `readerReach` on the
 * identity schema first, then `assertDocumentReach` on the document's schema.
 *
 * `req.tenantDb` and `req.identityDb` share ONE connection and re-pin its
 * search_path, so a nested pair hands both callbacks the same client, pointed
 * at whichever schema was pinned last. Mail attaching a document from the TEST
 * vault (DOC-12) reads the grants on LIVE, then the document on TEST, one
 * after the other.
 */
const readerReach = (identityClient, user, action = "view") => library.reachFor(identityClient, user, action);

/** Whether this reader may read this document: the same rule as assertDocumentReach, as a yes or no. */
async function mayRead(docClient, reach, docId, user) {
  if (!user) return false;
  if (user.is_ceo && !library.isPrivate(await repo.get(docClient, docId))) return true;
  return Boolean(reach && (await repo.isReadable(docClient, reach, docId)));
}

/** Which of these documents this reader may read: `mayRead` for a whole list, as a Set of ids. */
async function readableAmong(docClient, reach, docIds, user) {
  if (!user || !docIds.length) return new Set();
  if (user.is_ceo) {
    const docs = await repo.refsOf(docClient, docIds);
    const open = docs.filter((doc) => !library.isPrivate(doc)).map((doc) => doc.doc_id);
    const rest = docs.filter((doc) => library.isPrivate(doc)).map((doc) => doc.doc_id);
    return new Set([...open, ...(reach && rest.length ? await repo.readableAmong(docClient, reach, rest) : [])]);
  }
  return new Set(reach ? await repo.readableAmong(docClient, reach, docIds) : []);
}

async function assertDocumentReach(docClient, reach, docId, user) {
  if (!user) throw new AppError("AUTH_REQUIRED", "Authentication required", 401);
  const doc = await repo.get(docClient, docId);
  if (!doc) return null;
  if (user.is_ceo && !library.isPrivate(doc)) return doc;
  if (reach && (await repo.isReadable(docClient, reach, docId))) return doc;
  throw denied(doc);
}

/** A library row as the screen reads it: a name a person recognises, its area, a file name to save it as. */
function shapeLibraryRow(row) {
  const kind = row.category === "mail" ? null : [row.type_label, row.number].filter(Boolean).join(" ");
  const name =
    row.category === "mail"
      ? row.file_name || row.type_label
      : row.number || row.party
        ? [kind, row.party].filter(Boolean).join(" · ")
        : row.title || row.file_name || row.type_label;
  const contentType = contentTypeForPath(row.storage_path);
  const extension = EXT_BY_MIME[contentType] || (nodePath.extname(String(row.storage_path || "")).slice(1).toLowerCase() || "bin");
  const area = library.AREAS.find((a) => a.key === row.area) || null;
  // Where the bytes sit and their fingerprint stay on the server.
  const rest = { ...row };
  delete rest.storage_path;
  delete rest.content_hash;
  return {
    ...rest,
    name,
    belongs_to: row.category === "mail" ? row.mail_subject || null : row.party || null,
    area_label: area ? area.label : null,
    area_label_fr: area ? area.label_fr : null,
    content_type: contentType,
    extension,
    record_url: library.recordUrl(row),
    // A legal record (accounting, payroll, employment, signed) the Remove
    // confirm names, so nobody removes one without being told (10/12/2026).
    legal_record: library.legalRecord(row),
    // In the Trash (DOC-15): whole days left before the daily purge deletes it.
    trash_days_left: row.trashed_at
      ? Math.max(0, TRASH_DAYS - Math.floor((Date.now() - new Date(row.trashed_at).getTime()) / 86400000))
      : null,
    download_name: `${String(name).replace(/[^\p{L}\p{N} ._·-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Document"}.${extension}`,
  };
}

/**
 * One page of the Documents library for one reader (`reach` from
 * library.reachFor): only what they may open, named from its record.
 */
async function listLibrary(client, reach, q = {}) {
  const { rows, total } = await repo.libraryPage(client, reach, q);
  return { rows: rows.map((row) => withRemovable(shapeLibraryRow(row), reach)), total };
}

/**
 * Whether this reader may remove (and so restore) this row: `delete` on the
 * module of the record it belongs to, or on the vault for any file. The same
 * rule the remove route applies (controller removerFor), so the list offers a
 * tick box only where Remove will work (Library audit X-03).
 */
function withRemovable(row, reach = {}) {
  if (library.isPrivate(row)) return { ...row, removable: false };
  if (!reach.removable && !reach.ceo) return row;
  const kinds = trash.kindsFor(reach.ceo ? { all: true } : reach.removable);
  return { ...row, removable: kinds.includes(row.remove_kind || "library") };
}

/**
 * A document's library facts by id, without a reader check: for a route that
 * has already passed `assertDocumentAccess` (the file itself, its details).
 */
async function namedDocument(client, id) {
  const [row] = await repo.libraryRows(client, [id]);
  return row ? shapeLibraryRow(row) : null;
}

/**
 * A file was opened (its preview) or downloaded. Written on the reader's own
 * request, after the route has checked they may read it. An identity that does
 * not exist in this environment is recorded as nobody, as an upload is.
 */
async function recordAccess(client, { docId, userId, action }) {
  return repo.logActivity(client, { docId, userId: await resolveActorId(client, userId), action });
}

/**
 * The Activity view: lines on files this reader may read, each carrying the
 * file's library name so the line reads "Opened · Final Invoice FAC-… · Ada".
 */
async function activityPage(client, reach, q = {}) {
  const { rows, total } = await repo.activityPage(client, reach, q);
  const named = new Map(
    (await repo.libraryRows(client, [...new Set(rows.map((r) => r.doc_id))])).map((r) => [String(r.doc_id), shapeLibraryRow(r)]),
  );
  return {
    rows: rows.map((r) => {
      const doc = named.get(String(r.doc_id));
      return {
        ...r, doc_name: doc ? doc.name : null, doc_category: doc ? doc.category : null,
        // What the name is made of, so the screen can say the type in the reader's language.
        doc: doc && {
          name: doc.name, category: doc.category, type_label: doc.type_label, type_label_fr: doc.type_label_fr,
          doc_type: doc.doc_type, doc_type_ref_id: doc.doc_type_ref_id, number: doc.number, party: doc.party,
        },
      };
    }),
    total,
  };
}

/** One file's activity lines (repo.docActivity). */
const docActivity = (client, docId, q = {}) => repo.docActivity(client, docId, q);

/** The four tiles of the library for one reader (repo.libraryTiles). */
const libraryTiles = (client, reach, q = {}) => repo.libraryTiles(client, reach, q);

/** Every version of a file, newest first. */
const versionsOf = (client, id) => repo.versionsOf(client, id);

/**
 * What a new version inherits from the file it replaces: where it is filed
 * and what it is, so the history reads as one document. The caller has
 * already checked the person may read that file.
 */
async function newVersionOf(client, replacesId) {
  const old = await repo.get(client, replacesId);
  if (!old) throw new AppError("NOT_FOUND", "The file this replaces was not found", 404);
  const newer = await client.query("SELECT 1 FROM document_vault WHERE replaces_doc_id = $1 LIMIT 1", [replacesId]);
  if (newer.rows.length) throw new AppError("ALREADY_REPLACED", "A newer version of this file exists. Replace that one.", 409);
  // No upload takes the place of a signed paper: the paper itself is corrected (SIG-01).
  const paperRules = require("../../../services/signatures/paper-rules");
  const paper = paperRules.split(old.entity_ref);
  if (old.sealed_at) throw paperRules.refusal(paper.docType, { signed: true });
  if (paperRules.ruleOf(paper.docType)) {
    await require("../document_signature/signed_paper.service").assertEditable(client, paper.docType, paper.recordId);
  }
  return {
    entityRef: old.entity_ref, docType: old.doc_type, dossierId: old.dossier_id, docTypeRefId: old.doc_type_ref_id,
    clientId: old.client_id, fileContext: old.file_context, folderRef: old.folder_ref,
    title: old.title, area: old.area, tags: old.tags, expiresOn: old.expires_on,
    replacesDocId: old.doc_id, versionNo: Number(old.version_no || 1) + 1,
  };
}

/** One library row, by id, for a reader who may open it (null otherwise). */
async function getLibraryRow(client, reach, id) {
  if (!(await repo.isReadable(client, reach, id))) return null;
  const [row] = await repo.libraryRows(client, [id]);
  return row ? shapeLibraryRow(row) : null;
}
const list = (client, q) => repo.list(client, q);
const listPaged = (client, q) => repo.listPaged(client, q);

/**
 * Upload a document (base64 data URL) into the vault: store the bytes, record
 * the SHA-256 DNA and storage path. Unlike capture() (create-once by
 * entity_ref for system-generated docs), this inserts a standalone row so
 * ad-hoc uploads can coexist. Status VERIFIED since real bytes + hash exist.
 */
async function createDocument(client, opts) {
  const {
    entityRef = null, docType = null, dataUrl, file = null, fileContext = null, folderRef = null,
    dossierId = null, docTypeRefId = null, clientId = null, originalName = null,
    // A mail attachment filed under the supplier its sender belongs to (DOC-04).
    supplierId = null,
    // Stricter rules for one caller, rather than tightened for all. An
    // operations file accepts what legacy accepted — 5 MB, PDF/PNG/JPG, content
    // sniffed — while the HR and finance paths keep the 25 MB and the wider
    // type list they already had. Narrowing those here would be a silent
    // regression in modules this change has no business touching.
    maxBytes = MAX_BYTES, allowedTypes = null, sniff = false,
    // VERIFIED for everything a member of staff files (they are the check).
    // PENDING for a file a CLIENT sent through the portal (14150): real bytes,
    // but nobody has looked at it yet — staff accept it (→ VERIFIED) or reject it.
    status = "VERIFIED",
    // 14980 — filed on the library: see the migration for each.
    title = null, area = null, tags = null, expiresOn = null, replacesDocId = null, versionNo = null,
    // A file whose very bytes are the evidence (an email as it was received, a
    // certificate a fingerprint is printed on) is never made lighter.
    exact = false,
    // The records this file goes on, where `entityRef` alone does not name one,
    // and `outsider` when somebody without an account here sent it: both for the
    // day those records last changed (shared/records/change.js).
    partOf = null, outsider = false,
    slug, actor = {},
  } = opts;
  if (status !== "VERIFIED" && status !== "PENDING") {
    throw new AppError("BAD_STATUS", "an uploaded document starts VERIFIED or PENDING", 422);
  }
  // Ad-hoc uploads are free-form (scanned contracts, IDs, …) — no registry guard
  // here; the doc_type registry constrains system-generated captures, not uploads.
  // Parameters are legal in a data URL's media type (`;codecs=`, `;charset=`)
  // and the pattern this replaced could not cross them — see utils/data-url.
  // `mimeType` is the bare type, which is what `allowedTypes` compares against.
  // Either transport. `file` is the multipart path (multer-shaped); `dataUrl`
  // is the legacy JSON one, still used by callers that have not migrated and by
  // internal callers that synthesise a document rather than receiving one.
  let contentType;
  let buffer;
  if (file && Buffer.isBuffer(file.buffer)) {
    contentType = String(file.mimetype || "").toLowerCase();
    buffer = file.buffer;
  } else {
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) throw new AppError("BAD_FILE", "Expected a file upload or a base64 data URL", 400);
    contentType = parsed.mimeType;
    buffer = parsed.buffer;
  }
  if (!buffer.length) throw new AppError("EMPTY_FILE", "File is empty", 422);
  if (buffer.length > maxBytes) {
    throw new AppError("FILE_TOO_LARGE", `File exceeds ${Math.round(maxBytes / (1024 * 1024))} MB`, 413);
  }
  if (allowedTypes && !allowedTypes.includes(contentType)) {
    throw new AppError("BAD_FILE_TYPE", `Only ${allowedTypes.join(", ")} are accepted here`, 422);
  }
  // The declared type chooses the extension; the sniffed one decides whether the
  // bytes are stored at all. A .exe renamed .pdf declares application/pdf and
  // sniffs as nothing.
  if (sniff) {
    const actual = sniffContentType(buffer, contentType);
    if (!actual) throw new AppError("BAD_FILE_TYPE", "This file is not a PDF, an image, or an Office document", 422);
    /* A ZIP container satisfies a declared OOXML type and nothing else. */
    const zipAsDeclared = actual === "application/zip" && ZIP_BACKED.has(contentType);
    const effective = zipAsDeclared ? contentType : actual;
    if (allowedTypes && !allowedTypes.includes(effective)) {
      throw new AppError("BAD_FILE_TYPE", `Only ${allowedTypes.join(", ")} are accepted here`, 422);
    }
    // Declared JPEG, actually PNG is harmless mislabelling; declared PDF,
    // actually anything else is not. Refuse the mismatch either way and let the
    // person re-export rather than storing bytes under the wrong name.
    if (effective !== contentType && !(effective === "image/jpeg" && contentType === "image/jpg")) {
      throw new AppError("BAD_FILE_TYPE", `This file says it is ${contentType} but its contents are ${actual}`, 422);
    }
  }
  // Compress AFTER validation and sniffing — so the checks above judge what the
  // user actually sent — and BEFORE hashing, which is the ordering that matters
  // most in this function. document_signature records `artifact_hash` from this
  // row's `content_hash`, and document_verification compares the two back
  // against the stored file; a hash taken over the pre-compression bytes would
  // fail verification on a document nobody had tampered with.
  //
  // The 'document' profile downscales an oversized scan and re-encodes at high
  // quality but applies NO tonal correction: a vault document has to keep
  // matching the paper it came from. See image-pipeline.service.js. A PDF of
  // heavy scans is made lighter the same way, and at the same moment, for the
  // same reason (document_vault.originals.js). Everything else passes through.
  const processed = await imagePipeline.processImage(
    {
      buffer,
      mimetype: contentType,
      originalname: originalName || `upload.${EXT[contentType] || "bin"}`,
    },
    { profile: "document" },
  );
  const lighter = exact ? null : await originals.lighterOf(buffer, contentType);
  const storedBuffer = lighter || processed.master.buffer;
  const storedType = processed.master.mime_type || contentType;
  const ext = EXT[storedType] || EXT[contentType] || "bin";
  const contentHash = crypto.createHash("sha256").update(storedBuffer).digest("hex");
  const key = `tenant_${await folderSlug(client, slug)}/vault/doc_${crypto.randomBytes(8).toString("hex")}.${ext}`;
  await storage.put(storedBuffer, { key, contentType: storedType, ...(maxBytes > MAX_BYTES ? { maxBytes } : {}) });
  await imagePipeline.putDerivatives(key, processed.derivatives);
  const kept = lighter ? await originals.keep(buffer, { key, contentType }) : null;
  const row = await repo.insert(client, {
    entity_ref: entityRef, doc_type: docType, storage_path: key, content_hash: contentHash,
    ...(kept || {}),
    file_context: contextOf(fileContext), folder_ref: folderRef, dossier_id: dossierId, status,
    // 0669: the typed filing. `doc_type` (text) stays populated from the
    // registry code so every existing reader keeps working.
    doc_type_ref_id: docTypeRefId, client_id: clientId,
    ...(supplierId ? { supplier_id: supplierId } : {}),
    original_name: originalName,
    title, area, tags: tags || [], expires_on: expiresOn, replaces_doc_id: replacesDocId,
    ...(versionNo ? { version_no: versionNo } : {}),
    // Through `resolveActorId`, not `actor.user_id` (DATA 2.4). `uploaded_by`
    // REFERENCES app_user, but identity lives in the LIVE schema while this
    // write can land in SANDBOX — where that user does not exist and Postgres
    // answers 23503, failing the whole upload. Losing an attribution is a much
    // smaller harm than losing the document, so it resolves to NULL instead.
    uploaded_by: await resolveActorId(client, actor.user_id),
  });
  await emitEvent(client, { eventTypeKey: events.CREATED, moduleKey: events.MODULE, entityRef: "document_vault:" + row.doc_id, actorUserId: actor.user_id || null });
  await repo.logActivity(client, { docId: row.doc_id, userId: row.uploaded_by, action: replacesDocId ? "NEW_VERSION" : "UPLOADED" });
  await audit(client, { actorUserId: actor.user_id || null, action: events.CREATED, moduleKey: events.MODULE, entityRef: "document_vault:" + row.doc_id, partOf: partOf || library.sitsOn(row), outsider, after: { doc_id: row.doc_id, doc_type: row.doc_type, content_hash: contentHash } });
  return row;
}

/** Soft-delete (archive) — vault evidence is retained; status flips to ARCHIVED. */
async function archiveDocument(client, { id, actor = {} }) {
  const doc = await repo.get(client, id);
  if (!doc) throw new AppError("NOT_FOUND", "Document not found", 404);
  const row = await repo.archive(client, id);
  await repo.logActivity(client, { docId: id, userId: await resolveActorId(client, actor.user_id), action: "ARCHIVED" });
  await audit(client, { actorUserId: actor.user_id || null, action: events.ARCHIVED, moduleKey: events.MODULE, entityRef: "document_vault:" + id, partOf: library.sitsOn(doc), before: doc, after: row });
  return row;
}

module.exports = { capture, fetchBytes, getByRef, get, list, listPaged, listLibrary, withRemovable, getLibraryRow, namedDocument, shapeLibraryRow, libraryTiles, versionsOf, newVersionOf,
  recordAccess, activityPage, docActivity, assertDocumentAccess, readerReach, assertDocumentReach, mayRead, readableAmong, createDocument, archiveDocument, resolveStatus, hasBytes, sniffContentType };
