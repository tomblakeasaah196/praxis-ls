/**
 * What the Library's preview window shows for a stored document (DOC-05).
 *
 * `GET /documents/:id/preview` answers with one of four things, named in the
 * `X-Praxis-Preview` header so the client never guesses from the bytes:
 *
 *   native    a PDF, an image or plain text: the stored bytes, as download
 *             sends them. The browser draws these itself.
 *   pdf       an Office file (Word, Excel, CSV, PowerPoint, old or new
 *             format) converted to PDF by LibreOffice ON THIS SERVER
 *             (services/office-preview/soffice.js says why LibreOffice).
 *   html      the light preview, when this machine has no LibreOffice or its
 *             queue is full: .docx through mammoth, .xlsx and .csv as a plain
 *             table (services/office-preview/fallback.js). JSON.
 *   download  nothing worth showing: a type no reader handles, a file over
 *             the size cap, a busy server with no light reader for the type.
 *             JSON, with a `reason` the screen turns into one sentence.
 *
 * A file nobody can read is a 422 with one plain sentence, never a 500.
 *
 * ── CONVERTED ONCE, BY CONTENT ─────────────────────────────────────────────
 *
 * The PDF is stored under `tenant_<slug>/vault/previews/<content_hash>.pdf`:
 * the hash of the bytes the vault holds (document_vault.service createDocument
 * records it). So the second person to open a file reads a cached PDF, two
 * rows holding the same bytes share one conversion, and a NEW VERSION of the
 * file has a new hash and therefore a new preview: nothing ever has to be
 * invalidated. The `vault` segment is private (shared/http/media-guard.js), so
 * the cached PDF is reachable only through this route and its access check.
 *
 * Two people opening the same unconverted file at the same moment wait on ONE
 * conversion (`inFlight`), not two.
 *
 * ── WHO MAY SEE IT ─────────────────────────────────────────────────────────
 *
 * The route runs the very same `requireDocumentPermission("view")` as
 * download: a preview IS the file, so a reader refused one is refused the
 * other (tests/unit/vault-preview-route.test.js pins it).
 *
 * The conversion runs OUTSIDE the tenant database callback: a LibreOffice
 * run of up to a minute must not hold a pooled connection for its whole length.
 */
"use strict";

const crypto = require("crypto");
const path = require("path");
const service = require("./document_vault.service");
const { MIME_BY_EXT, contentTypeForPath } = require("./document_vault.mime");
const storage = require("../../../services/storage.service");
const soffice = require("../../../services/office-preview/soffice");
const { lightPreview, sniffSeparator } = require("../../../services/office-preview/fallback");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/** Files over this are offered as a download rather than converted. */
const MAX_CONVERT_BYTES = 25 * 1024 * 1024;

const HASH_RE = /^[a-f0-9]{64}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_-]*$/i;

const isNative = (type) => type === "application/pdf" || type === "text/plain" || type.startsWith("image/");

/**
 * The Office extension of a stored document, or null.
 *
 * The storage key's extension is the upload service's own choice and is
 * trusted first. A file stored as `.bin` (a type the vault had no extension
 * for when it arrived, which was every PowerPoint before this change) falls
 * back to the name it was uploaded under. LibreOffice reads the format from
 * the bytes either way; the extension only picks the import filter's family.
 */
function officeExtOf(doc) {
  const stored = path.extname(String(doc.storage_path || "")).slice(1).toLowerCase();
  if (soffice.CONVERTIBLE.has(stored)) return stored;
  if (stored === "bin" || !MIME_BY_EXT[stored]) {
    const named = path.extname(String(doc.original_name || "")).slice(1).toLowerCase();
    if (soffice.CONVERTIBLE.has(named)) return named;
  }
  return null;
}

/** Where a file's PDF is cached. Null when either half is not a safe key part. */
function previewKey(slug, hash) {
  if (!SLUG_RE.test(String(slug || "")) || !HASH_RE.test(String(hash || ""))) return null;
  return `tenant_${slug}/vault/previews/${hash}.pdf`;
}

async function readCache(key) {
  if (!key) return null;
  try {
    if (!(await storage.stat(key))) return null;
    return await storage.get(key);
  } catch (err) {
    // A cache that cannot be read costs a conversion, never the preview.
    logger.warn({ err, key }, "[document_vault] preview cache not read");
    return null;
  }
}

async function writeCache(key, pdf) {
  if (!key) return;
  try {
    await storage.put(pdf, { key, contentType: "application/pdf" });
  } catch (err) {
    logger.warn({ err, key, bytes: pdf.length }, "[document_vault] preview not cached; it will be converted again next time");
  }
}

const inFlight = new Map();

/** One conversion per key at a time; whoever asks while it runs waits on it. */
function convertOnce(key, buffer, ext, opts) {
  const run = async () => {
    const pdf = await soffice.convertToPdf(buffer, ext, opts);
    await writeCache(key, pdf);
    return pdf;
  };
  if (!key) return run();
  if (!inFlight.has(key)) {
    inFlight.set(key, run().finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

/**
 * The row the preview is of. Null when it does not exist (the route answers
 * 404); NOT_READY (409) when it is a placeholder with no bytes yet, exactly as
 * download says.
 */
async function loadDocument(client, docId) {
  const doc = await service.get(client, docId);
  if (!doc) return null;
  if (!doc.storage_path || String(doc.storage_path).startsWith("pending://")) {
    throw new AppError("NOT_READY", "Document not rendered yet", 409);
  }
  return doc;
}

/**
 * @param {object} doc the vault row (from loadDocument)
 * @param {{ slug: string }} ctx
 * @returns {Promise<
 *   { kind: "native", contentType: string, buffer: Buffer }
 *   | { kind: "pdf", buffer: Buffer, cached: boolean }
 *   | { kind: "html", html: string, truncated?: boolean }
 *   | { kind: "download", reason: string }>}
 */
async function previewDocument(doc, { slug }) {
  const ext = officeExtOf(doc);
  if (!ext) {
    const type = contentTypeForPath(doc.storage_path);
    if (isNative(type)) return { kind: "native", contentType: type, buffer: await storage.get(doc.storage_path) };
    return { kind: "download", reason: "type" };
  }

  let buffer = null;
  let hash = HASH_RE.test(String(doc.content_hash || "")) ? doc.content_hash : null;
  if (!hash) {
    // A captured row with no recorded hash: hash what is stored, so it caches too.
    buffer = await storage.get(doc.storage_path);
    hash = crypto.createHash("sha256").update(buffer).digest("hex");
  }
  const key = previewKey(slug, hash);
  const cached = await readCache(key);
  if (cached) return { kind: "pdf", buffer: cached, cached: true };

  if (!buffer) buffer = await storage.get(doc.storage_path);
  if (buffer.length > MAX_CONVERT_BYTES) return { kind: "download", reason: "too_large" };

  try {
    // A CSV is imported with the separator it actually uses (`;` from a French export).
    const opts = ext === "csv" ? { csvSeparator: sniffSeparator(buffer.subarray(0, 8192).toString("utf8")) } : undefined;
    return { kind: "pdf", buffer: await convertOnce(key, buffer, ext, opts), cached: false };
  } catch (err) {
    if (!(err instanceof soffice.SofficeError)) throw err;
    // Missing is the expected state of a developer PC; anything else is worth a line.
    if (err.code !== "SOFFICE_MISSING") {
      logger.warn({ err, doc_id: doc.doc_id, ext, code: err.code }, "[document_vault] office conversion fell back");
    }
    const light = await lightPreview(buffer, ext);
    if (light.kind !== "download") return light;
    if (err.code === "SOFFICE_FAILED") {
      throw new AppError("PREVIEW_UNREADABLE", "This file could not be read.", 422);
    }
    if (err.code === "SOFFICE_BUSY" || err.code === "SOFFICE_TIMEOUT") return { kind: "download", reason: "busy" };
    return light;
  }
}

module.exports = {
  loadDocument, previewDocument, officeExtOf, previewKey, MAX_CONVERT_BYTES,
};
