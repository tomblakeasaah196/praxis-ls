/**
 * Opening the bills of an invoice: what each one is, how many pages it makes,
 * and what is wrong with it when it cannot go in the package.
 *
 *   OK           it opens
 *   MISSING      the vault names it and its file is not there
 *   UNREADABLE   it is damaged
 *   PROTECTED    a password is needed to read it
 *   UNSUPPORTED  a kind of file that has no pages
 *
 * A file is opened once: what was found is kept by its fingerprint, and a
 * changed file has another one. "Try again later" (the converter is busy, the
 * storage does not answer) is not kept and is never said of a good file: it
 * stops the request instead.
 */
"use strict";

const storage = require("../../../services/storage.service");
const pdfWork = require("../../../services/pdf-work");
const { contentTypeForPath } = require("../../vault/document_vault/document_vault.mime");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

// Read when used: the preview brings the Office converter with it.
const preview = () => require("../../vault/document_vault/document_vault.preview");

const KEPT = 2000;
const known = new Map();
function keep(hash, found) {
  if (!hash) return found;
  known.delete(hash);
  known.set(hash, found);
  if (known.size > KEPT) known.delete(known.keys().next().value);
  return found;
}

const isGone = (err) => Boolean(err) && (err.code === "ENOENT" || err.name === "NoSuchKey" || err.name === "NotFound" || (err.$metadata && err.$metadata.httpStatusCode === 404));
const wrong = (state) => ({ state, pages: 0, kind: null, buffer: null });

/** The bytes as they join a package: a PDF, or a picture. An Office file is turned into a PDF, as its preview is. */
async function bytesOf(doc, { slug }) {
  const type = contentTypeForPath(doc.storage_path);
  try {
    if (type === "application/pdf") return { kind: "pdf", buffer: await storage.get(doc.storage_path) };
    if (type.startsWith("image/")) return { kind: "image", buffer: await storage.get(doc.storage_path) };
    if (!preview().officeExtOf(doc)) return wrong("UNSUPPORTED");
    const shown = await preview().previewDocument(doc, { slug });
    if (shown.kind === "pdf") return { kind: "pdf", buffer: shown.buffer };
    if (shown.reason === "busy") {
      throw new AppError("PACKAGE_BUSY", "A Word or Excel file is still being converted. Try again in a minute.", 503);
    }
    return wrong("UNSUPPORTED");
  } catch (err) {
    if (isGone(err)) return wrong("MISSING");
    if (err && err.code === "PREVIEW_UNREADABLE") return wrong("UNREADABLE");
    throw err;
  }
}

/** One document, opened. `buffer` is null once `state` is not OK. */
async function open(doc, { slug = null } = {}) {
  const file = await bytesOf(doc, { slug });
  if (file.state) return file;
  const had = known.get(doc.content_hash);
  if (had) return had.state === "OK" ? { ...had, ...file } : wrong(had.state);
  try {
    const pages = await pdfWork.pagesIn(file.buffer, file.kind);
    return { ...keep(doc.content_hash, { state: "OK", pages }), ...file };
  } catch (err) {
    if (err.code !== "PROTECTED" && err.code !== "UNREADABLE") throw err;
    logger.warn({ doc_id: doc.doc_id, code: err.code, why: err.message }, "[invoice-package] a bill cannot be read");
    keep(doc.content_hash, { state: err.code, pages: 0 });
    return wrong(err.code);
  }
}

/** What each document is, without keeping its bytes: `Map doc_id => { state, pages }`. */
async function check(docs, { slug = null } = {}) {
  const found = new Map();
  for (const doc of docs) {
    if (found.has(doc.doc_id)) continue;
    const had = known.get(doc.content_hash);
    // Its file may have gone since: that is asked every time.
    const there = had ? await storage.stat(doc.storage_path) : null;
    if (had && there) found.set(doc.doc_id, { state: had.state, pages: had.pages });
    else {
      const { state, pages } = await open(doc, { slug });
      found.set(doc.doc_id, { state, pages });
    }
  }
  return found;
}

module.exports = { open, check, forget: () => known.clear() };
