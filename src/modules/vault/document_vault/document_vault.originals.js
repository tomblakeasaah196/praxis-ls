/**
 * The heavy PDF behind a lighter one (owner decision, 28/12/2026).
 *
 * A PDF of scans is made lighter as it is uploaded (services/pdf-lighter.js),
 * and everybody uses the lighter copy from then on: the previews, the emails,
 * the invoice's package. The file as it was sent stays beside it for 30 days,
 * in case a stamp or small print turns out hard to read, and is then deleted:
 * keeping it for good would save nothing.
 *
 * Its place is worked out from the lighter one's, so whatever deletes a file
 * deletes both (attachment_outbox.service `byteKeysFor`). The row says until
 * when it is there: `original_until` empty means there is none.
 */
"use strict";

const storage = require("../../../services/storage.service");
const { logger } = require("../../../config/logger");
const { AppError } = require("../../../utils/errors");

/** How long the file as it was sent is kept. */
const ORIGINAL_DAYS = 30;

const hasOriginal = (storagePath) => /\.pdf$/i.test(String(storagePath || ""));
const originalKey = (storagePath) => String(storagePath).replace(/\.pdf$/i, ".original.pdf");

/** The lighter copy of an upload, or null when it is stored as it came. */
async function lighterOf(buffer, contentType) {
  if (contentType !== "application/pdf") return null;
  return require("../../../services/pdf-work").lighter(buffer);
}

/** Put the file as it was sent beside its lighter copy. Answers what the row says of it. */
async function keep(buffer, { key, contentType }) {
  await storage.put(buffer, { key: originalKey(key), contentType });
  return { original_bytes: buffer.length, original_until: new Date(Date.now() + ORIGINAL_DAYS * 86400000) };
}

/** The file as it was sent, while it is still there. The caller has checked who reads it. */
async function fetchOriginal(client, docId) {
  const { rows } = await client.query("SELECT storage_path, original_until FROM document_vault WHERE doc_id = $1", [docId]);
  const doc = rows[0];
  if (!doc) throw new AppError("NOT_FOUND", "Document not found", 404);
  if (!doc.original_until) throw new AppError("ORIGINAL_GONE", "The original file is no longer kept. The lighter copy is the one to use.", 410);
  return storage.get(originalKey(doc.storage_path));
}

/** The daily purge: delete the originals whose 30 days are over. One failure does not stop the rest. */
async function purgeExpired(client, { now = new Date(), limit = 500 } = {}) {
  const { rows } = await client.query(
    "SELECT doc_id, storage_path FROM document_vault WHERE original_until < $1 ORDER BY original_until LIMIT $2",
    [now.toISOString(), limit],
  );
  const out = { originals: 0, originals_failed: 0 };
  for (const doc of rows) {
    try {
      // TEST may hold a copy of the row; the file goes with whichever asks first.
      await storage.delete(originalKey(doc.storage_path)).catch((err) => { if (!err || err.code !== "ENOENT") throw err; });
      await client.query("UPDATE document_vault SET original_until = NULL, original_bytes = NULL WHERE doc_id = $1", [doc.doc_id]);
      out.originals += 1;
    } catch (err) {
      out.originals_failed += 1;
      logger.warn({ err, docId: doc.doc_id }, "[vault] an original past its 30 days was not deleted");
    }
  }
  return out;
}

module.exports = { ORIGINAL_DAYS, hasOriginal, originalKey, lighterOf, keep, fetchOriginal, purgeExpired };
