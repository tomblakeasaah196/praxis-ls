"use strict";

/** What a cost proof may be (13801, owner Q8) — whatever the supplier sent. */
const COST_PROOF_TYPES = [
  "application/pdf", "image/png", "image/jpeg", "image/jpg", "image/webp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];
const path = require("path");
const service = require("./document_vault.service");
const library = require("./document_vault.library");
const trash = require("./document_vault.trash");
const preview = require("./document_vault.preview");
const { DOC_TYPES } = require("./document_vault.types");
const outbox = require("./attachment_outbox.service");
const { asyncHandler, AppError } = require("../../../utils/errors");
const { sendPaged } = require("../../../shared/http/paged");
const { readUpload } = require("../../../shared/http/upload.middleware");
const { logger } = require("../../../config/logger");

// Moved to `document_vault.mime.js` so the public secure-link route can read
// the same table — a controller cannot be required by a service without a
// cycle, and the copy that route kept instead was wrong. Re-exported below,
// because `fileMeta` is already imported by two other controllers.
const { EXT_BY_MIME, contentTypeForPath } = require("./document_vault.mime");

/**
 * PR-07 (CE-11): book a DOCUMENT_SCAN outbox row when an upload's entity_ref
 * names a document row.
 *
 * The document-scan workflow is three requests — create the record, upload
 * the file, PATCH vault_id — and until this hook, the middle request's
 * success left no durable trace: if the PATCH never landed, the register read
 * "no scan" (PENDING) exactly as if nobody had ever picked a file, while the
 * bytes sat in the vault with an entity_ref naming the row they were meant
 * for. The outbox row names that state — record yes, bytes yes (this vault
 * row), link no — so the register can render it and the reconciliation can
 * complete or sweep it.
 *
 * BEST-EFFORT, deliberately. The upload itself has succeeded by the time this
 * runs; the bytes and their entity_ref are already ground truth, and phase 1
 * of the reconciliation heals the link from that ground truth even with no
 * outbox row at all. The row adds retry visibility and lets phase 2 sweep
 * bytes that will never be linked — worth having, never worth failing a
 * completed upload over.
 *
 * The table list is the document-scan part of OWNER_TABLES in
 * attachment_outbox.service.js. An entity_ref naming anything else (an operation, a mail
 * attachment, a site slot) is not a document scan and is left alone.
 */
const SCAN_OWNER_TABLES = new Set(["entity_document", "client_document", "supplier_document"]);

async function bookDocumentScanAttempt(client, entityRef, vaultDocId, actor) {
  const sep = String(entityRef || "").indexOf(":");
  if (sep < 1) return;
  const table = String(entityRef).slice(0, sep);
  const ownerId = String(entityRef).slice(sep + 1);
  if (!SCAN_OWNER_TABLES.has(table)) return;
  try {
    await outbox.recordScanUpload(client, { ownerTable: table, ownerId, vaultDocId, actor });
  } catch (err) {
    logger.warn(
      { err, entityRef, vaultDocId },
      "vault upload: could not book the document-scan outbox row — the link remains healable from entity_ref",
    );
  }
}

/**
 * Uploaded scans are not all PDFs. Vault rows keep the extension selected by
 * the upload service in their storage key, so derive a safe response type from
 * it. This prevents a PNG or JPEG from being sent to the browser as
 * `application/pdf`.
 */
/**
 * A FILENAME SOMEONE CAN FILE.
 *
 * This used to be `${doc_type}-${doc_id}.pdf`, so every download landed in the
 * user's folder as `EMPLOYMENT_CONTRACT-3fa85f64-5717-4562-b3fc-2c963f66afa6.pdf`
 * — a UUID no human recognises, on a document that HAS a reference printed
 * inside it. Two of those in a downloads folder are indistinguishable without
 * opening both.
 *
 * Order of preference, most meaningful first:
 *   1. `doc_number` — the allocated reference. NOT YET carried onto the vault
 *      row for generated documents; read here so the day `capture()` passes it
 *      through, every filename improves with no further change.
 *   2. `original_name` — what an UPLOADED file was called. A scan the user
 *      named "Passport Amina.pdf" should come back as that, not as a UUID.
 *   3. the id fragment — last resort, 8 characters.
 *
 * Never the full UUID. The doc type is title-cased and its underscores opened
 * out, because the type is the first thing a person scans for.
 *
 * `safe()` is not cosmetic: this value goes into a `Content-Disposition`
 * header, so a quote or a newline in a stored title could otherwise forge
 * header structure. Anything outside the allow-list becomes a space, runs are
 * collapsed, and the result is length-capped.
 */
function safe(part) {
  return String(part || "")
    .replace(/[^A-Za-z0-9 ._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function fileMeta(doc) {
  const pathExt = path.extname(String(doc.storage_path || "")).slice(1).toLowerCase();
  const contentType = contentTypeForPath(doc.storage_path);
  const extension = EXT_BY_MIME[contentType] || pathExt || "bin";
  const typeWords = safe(String(doc.doc_type || "document").replace(/_/g, " "));
  const stem = typeWords ? typeWords.charAt(0).toUpperCase() + typeWords.slice(1).toLowerCase() : "Document";
  const uploaded = doc.original_name ? String(doc.original_name).replace(/\.[A-Za-z0-9]{1,8}$/, "") : null;
  const ref = safe(doc.doc_number || uploaded || String(doc.doc_id || "").slice(0, 8));
  const filename = `${[stem, ref].filter(Boolean).join(" ")}.${extension}`.replace(/\s+/g, " ");
  return { contentType, extension, filename };
}

/**
 * `Content-Disposition` for a library file name: an ASCII `filename` every
 * browser reads, and the real name (accents, the · between number and party)
 * in `filename*` (RFC 5987) for those that read it. The name is already held
 * to letters, digits, spaces and `._·-` (shapeLibraryRow), so no quote or
 * newline reaches the header.
 */
function disposition(name) {
  const ascii = String(name)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim() || "document";
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

/**
 * Who may remove (and so restore) a document: they may read it, and they hold
 * `delete` on the vault (MOD-64), or on clients (MOD-03) or suppliers (MOD-04)
 * for a document of theirs. Grants are read on the identity schema first; the
 * returned check runs on the document's schema (the two share a connection,
 * see service.readerReach).
 */
async function removerFor(req) {
  const user = req.user || {};
  const { reach, removable } = await req.identityDb(async (c) => ({
    reach: await library.reachFor(c, user),
    removable: await library.removableFor(c, user),
  }));
  return (c) => async (kind, id) => {
    const module = trash.removeModuleOf(kind);
    const holds = user.is_ceo === true || removable.all || Boolean(module && removable.modules.includes(module));
    return holds && service.mayRead(c, reach, id, user);
  };
}

module.exports = {
  fileMeta,
  disposition,
  // Keep the body contract ({ data: [...] }); X-Total-Count lets the Vault
  // register page without making existing array consumers parse a new shape.
  //
  // Only what this reader may open (document_vault.library.js): their grants
  // are identity data, resolved once, and the rows come from the tenant schema.
  // `tab=mail` lists mail attachments of the mailboxes they read; anything
  // else lists business documents.
  // `trash=1` is the Library Trash (DOC-15): what the reader could open AND
  // may remove, each with the days it has left.
  list: asyncHandler(async (req, res) => {
    const reach = await req.identityDb(async (c) => {
      const r = await library.reachFor(c, req.user);
      // What this reader may remove: the Trash lists by it, and every list
      // marks each row with it so Remove is offered only where it will work
      // (Library audit X-03).
      r.removable = await library.removableFor(c, req.user);
      return r;
    });
    sendPaged(res, await req.tenantDb((c) => service.listLibrary(c, reach, req.query)));
  }),

  // Remove from the Library (owner answers of 10/12/2026): one or several
  // documents to the Trash, each on its own. Any document, legal records
  // included, for whoever may read it and holds `delete` on the vault, or on
  // clients or suppliers for theirs. The answer lists what went and what did not.
  remove: asyncHandler(async (req, res) => {
    const allowed = await removerFor(req);
    res.json({
      data: await req.tenantDb((c) => trash.removeFromLibrary(c, { ids: req.body.ids, actor: req.user || { user_id: null }, allowed: allowed(c) })),
    });
  }),

  // The retired Archive route, kept until its sunset for a tab still on an
  // older build: it now does what Remove does for that one document (to the
  // Trash, same grant check), and a refusal answers as an error, as Archive did.
  removeOne: asyncHandler(async (req, res) => {
    const allowed = await removerFor(req);
    const out = await req.tenantDb((c) =>
      trash.removeFromLibrary(c, { ids: [req.params.id], actor: req.user || { user_id: null }, allowed: allowed(c) }),
    );
    if (!out.removed.length) {
      const why = out.refused[0] || { code: "FAILED", message: "That document could not be removed." };
      const status = { FORBIDDEN: 403, NOT_FOUND: 404 }[why.code] || 409;
      throw new AppError(why.code, why.message, status);
    }
    res.json({ data: { removed: true, id: req.params.id, kind: out.removed[0].kind } });
  }),

  // Restore (DOC-15): for whoever may remove that document (owner answer 6).
  // The route asks only for the Library; the kind is in the row.
  restore: asyncHandler(async (req, res) => {
    const allowed = await removerFor(req);
    res.json({ data: await req.tenantDb((c) => trash.restore(c, { id: req.params.id, actor: req.user || { user_id: null }, mayRemove: allowed(c) })) });
  }),

  // Delete for good (DOC-15): Full on the vault, checked by the route.
  destroy: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => trash.destroy(c, { id: req.params.id, actor: req.user || { user_id: null } })) });
  }),

  // All, Added This Month, Pending Review, Signed: over what this reader may
  // open on the tab asked, before any other filter.
  tiles: asyncHandler(async (req, res) => {
    const reach = await req.identityDb((c) => library.reachFor(c, req.user));
    res.json({ data: await req.tenantDb((c) => service.libraryTiles(c, reach, { tab: req.query.tab })) });
  }),

  // The types a person filters by: the system's own (final invoice, payslip…)
  // and the tenant's Document Type list, each once, by name. Labels only, so
  // the list says nothing about which documents exist.
  types: asyncHandler(async (req, res) => {
    const system = Object.entries(DOC_TYPES)
      .filter(([code]) => !library.OTHER_TYPES.includes(code))
      .map(([code, t]) => ({ code, label: library.titled(t.label), label_fr: t.label_fr || null }));
    const tenantTypes = await req.tenantDb(async (c) =>
      (await c.query(
        "SELECT code, name_en AS label, name_fr AS label_fr FROM dictionary_ref WHERE kind = 'DOCUMENT_TYPE' AND is_active ORDER BY sort_order, name_en",
      )).rows);
    const seen = new Set(system.map((t) => t.code));
    res.json({ data: [...system, ...tenantTypes.filter((t) => !seen.has(t.code))].sort((a, b) => String(a.label).localeCompare(String(b.label))) });
  }),

  // The route has checked the reader may open this file; its versions are the
  // same document, so they share its reader.
  versions: asyncHandler(async (req, res) => {
    res.json({ data: await req.tenantDb((c) => service.versionsOf(c, req.params.id)) });
  }),

  // The route has already checked this reader may open it; the row carries
  // its library name and area beside the stored fields callers already read.
  get: asyncHandler(async (req, res) => {
    const r = await req.tenantDb(async (c) => {
      const doc = await service.get(c, req.params.id);
      return doc ? { ...doc, ...(await service.namedDocument(c, req.params.id)) } : null;
    });
    if (!r) throw new AppError("NOT_FOUND", "Document not found", 404);
    res.json({ data: r });
  }),
  // Saved under the name the library shows ("Final Invoice FAC-2026-0142 ·
  // Dangote Cement.pdf"), with the extension of what is actually stored.
  download: asyncHandler(async (req, res) => {
    const { doc, buffer, named } = await req.tenantDb(async (c) => {
      const out = await service.fetchBytes(c, req.params.id);
      return { ...out, named: await service.namedDocument(c, req.params.id) };
    });
    const meta = fileMeta(doc);
    res.setHeader("Content-Type", meta.contentType);
    res.setHeader("Content-Disposition", named ? disposition(named.download_name) : `inline; filename="${meta.filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.send(buffer);
    // The bytes went to a reader the route let in: their preview (`?as=open`,
    // what every viewer sends) or the Download button. Written after the
    // file is sent and on its own, so a log that fails never costs the file.
    try {
      await req.tenantDb((c) =>
        service.recordAccess(c, { docId: req.params.id, userId: req.user && req.user.user_id, action: req.query.as === "download" ? "DOWNLOADED" : "OPENED" }));
    } catch (err) {
      logger.warn({ err, doc_id: req.params.id }, "[document_vault] access not recorded");
    }
  }),

  // What the preview window shows (DOC-05, document_vault.preview.js): the
  // file itself when the browser draws it, an Office file converted to PDF on
  // this server, or JSON saying it is a light HTML preview or a download. The
  // route has run the same access check as download. Logged as OPENED, as the
  // viewers' `?as=open` download always was.
  preview: asyncHandler(async (req, res) => {
    const doc = await req.tenantDb((c) => preview.loadDocument(c, req.params.id));
    if (!doc) throw new AppError("NOT_FOUND", "Document not found", 404);
    const out = await preview.previewDocument(doc, { slug: req.tenant && req.tenant.slug });
    res.setHeader("X-Praxis-Preview", out.kind);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    if (out.kind === "native" || out.kind === "pdf") {
      const meta = fileMeta(doc);
      const name = out.kind === "pdf" ? meta.filename.replace(/\.[A-Za-z0-9]{1,8}$/, ".pdf") : meta.filename;
      res.setHeader("Content-Type", out.kind === "pdf" ? "application/pdf" : out.contentType);
      res.setHeader("Content-Disposition", `inline; filename="${name}"`);
      res.send(out.buffer);
    } else {
      res.json({ data: { kind: out.kind, html: out.html, truncated: out.truncated, reason: out.reason } });
    }
    try {
      await req.tenantDb((c) =>
        service.recordAccess(c, { docId: req.params.id, userId: req.user && req.user.user_id, action: "OPENED" }));
    } catch (err) {
      logger.warn({ err, doc_id: req.params.id }, "[document_vault] access not recorded");
    }
  }),

  // Activity: every line on a file this reader may read (MOD-64 edit, checked
  // by the route), paged 25 at a time.
  activity: asyncHandler(async (req, res) => {
    const reach = await req.identityDb((c) => library.reachFor(c, req.user));
    sendPaged(res, await req.tenantDb((c) => service.activityPage(c, reach, req.query)));
  }),

  // One file's activity: for the vault administrators, the CEO and whoever
  // uploaded it. Anyone else who may read the file is told it has none to show.
  docActivity: asyncHandler(async (req, res) => {
    const reach = await req.identityDb((c) => library.reachFor(c, req.user));
    const out = await req.tenantDb(async (c) => {
      const doc = await service.get(c, req.params.id);
      const mine = doc && reach.userId && String(doc.uploaded_by) === String(reach.userId);
      if (!doc || !(reach.ceo || reach.admin || mine)) return null;
      return service.docActivity(c, req.params.id, req.query);
    });
    if (!out) throw new AppError("PERMISSION_DENIED", "Only the vault administrators and the uploader see a file's activity", 403);
    sendPaged(res, out);
  }),
  create: asyncHandler(async (req, res) => {
    const b = req.body;
    // A new version may only replace a file this person may read: the same
    // rule as opening it, checked before a byte is stored.
    if (b.replaces_doc_id) {
      // Grants on LIVE, then the file in this environment: never nested (routes.js).
      const reach = await req.identityDb((identityClient) => service.readerReach(identityClient, req.user, "view"));
      const readable = await req.tenantDb((docClient) => service.assertDocumentReach(docClient, reach, b.replaces_doc_id, req.user));
      if (!readable) throw new AppError("NOT_FOUND", "The file this replaces was not found", 404);
    }
    const data = await req.tenantDb(async (c) => {
      const inherited = b.replaces_doc_id ? await service.newVersionOf(c, b.replaces_doc_id) : {};
      // A registry reference decides the stored `doc_type` text, so the two can
      // never drift. A caller that sends only the free-text type still works —
      // that is every pre-0669 caller.
      let docType = b.doc_type || inherited.docType || null;
      if (b.doc_type_ref_id) {
        const { rows } = await c.query(
          "SELECT code FROM dictionary_ref WHERE ref_id = $1 AND kind = 'DOCUMENT_TYPE'",
          [b.doc_type_ref_id],
        );
        if (!rows[0]) throw new AppError("UNKNOWN_DOC_TYPE", "That document type is not in the registry", 422);
        docType = rows[0].code;
      }
      // One call for both transports: multipart lands on req.file, the legacy
      // base64 body on req.body.data_url. See shared/http/upload.middleware.
      const file = readUpload(req);
      // What the person typed wins; a new version takes the rest from the
      // file it replaces.
      const given = (key, from) => (b[key] !== undefined && b[key] !== null ? b[key] : inherited[from] ?? null);
      const uploaded = await service.createDocument(c, {
        entityRef: given("entity_ref", "entityRef"), docType, dataUrl: b.data_url, file,
        fileContext: given("file_context", "fileContext"), folderRef: given("folder_ref", "folderRef"),
        dossierId: given("dossier_id", "dossierId"),
        docTypeRefId: given("doc_type_ref_id", "docTypeRefId"), clientId: given("client_id", "clientId"),
        originalName: b.original_name || (file && file.originalname) || null,
        title: given("title", "title"), area: given("area", "area"), tags: given("tags", "tags"),
        expiresOn: given("expires_on", "expiresOn"),
        replacesDocId: inherited.replacesDocId || null, versionNo: inherited.versionNo || null,
        // An upload attached to an operations file follows legacy's rules —
        // 5 MB, PDF/PNG/JPG, contents checked. Uploads elsewhere (HR files,
        // finance scans) keep the vault's wider defaults untouched.
        //
        // COST_PROOF is the one exception, and it is a deliberate one (13801,
        // owner decision Q8). A cost proof is whatever the supplier actually
        // sent: "pdf or image or word or excel". A carrier's demurrage
        // statement arrives as .xlsx and a clearing agent's breakdown as .docx,
        // and refusing those does not make the money unspent — it makes the
        // evidence live in somebody's inbox instead of on the line it proves.
        // The cap rises with the type list because a multi-page colour scan of
        // a customs file clears 5 MB routinely; contents are still sniffed.
        ...(given("dossier_id", "dossierId")
          ? docType === "COST_PROOF"
            ? { maxBytes: 15 * 1024 * 1024, allowedTypes: COST_PROOF_TYPES, sniff: true }
            : { maxBytes: 5 * 1024 * 1024, allowedTypes: ["application/pdf", "image/png", "image/jpeg", "image/jpg"], sniff: true }
          : {}),
        slug: req.tenant.slug, actor: req.user || { user_id: null },
      });
      // See bookDocumentScanAttempt: names the bytes-behind-a-record state
      // when this upload was a document scan whose link PATCH is still ahead.
      await bookDocumentScanAttempt(c, b.entity_ref, uploaded.doc_id, req.user || { user_id: null });
      return uploaded;
    });
    res.status(201).json({ data });
  }),
};
