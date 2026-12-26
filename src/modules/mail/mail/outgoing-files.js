/**
 * The files of a queued email, read at the moment it leaves (MLB-01).
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 *
 * The queue froze the attachment ids at Send and moved the rows to the message
 * after it left, so the sender always saw the file on the copy in Sent. Nothing
 * in between ever read the bytes or handed them to the provider: every file
 * added in the composer, or by Send on a document's page, stayed behind, and
 * the message said SENT (20/08/2026 to 26/12/2026).
 *
 * ── A MESSAGE THAT NAMES A FILE NEVER LEAVES WITHOUT IT ─────────────────────
 *
 * "Please find attached" with nothing attached is worse than an email that is
 * late: the recipient sees it, the sender does not. So a file that cannot be
 * read stops the whole message, and the sender is told which file.
 *
 *   ATTACHMENT_MISSING     422  the file is gone. Trying again changes nothing.
 *   ATTACHMENT_UNREADABLE  503  the storage did not answer. The queue tries again.
 *
 * The ids come from the frozen payload, never from the draft: what leaves is
 * what the sender approved (see the header of outbox.service).
 */
"use strict";

const repo = require("./outbox.repo");
const documentVault = require("../../vault/document_vault/document_vault.service");
const { contentTypeForPath, EXT_BY_MIME, FALLBACK_TYPE } = require("../../vault/document_vault/document_vault.mime");
const { AppError } = require("../../../utils/errors");
const { capture } = require("../../../shared/observability/capture");

/** Storage's own words for "there is no such file": the disk's, then the bucket's. */
const GONE = new Set(["ENOENT", "NoSuchKey", "NotFound", "NOT_FOUND", "NOT_READY"]);
const isGone = (err) => Boolean(err) && (GONE.has(err.code) || GONE.has(err.name));

const missing = (file) => new AppError(
  "ATTACHMENT_MISSING",
  `This email was not sent: the file "${file}" could not be found. Open it in Drafts, attach the file again, then send it.`,
  422,
);

/**
 * A name the recipient's computer can open.
 *
 * A document attached from the vault carries the name people gave it ("RCCM"),
 * with no extension: it would arrive as a file nothing knows how to open. Only
 * a name with no extension of its own is touched.
 */
function openableName(filename, contentType) {
  const name = String(filename || "").trim() || "document";
  if (/\.[a-z0-9]*[a-z][a-z0-9]*$/i.test(name)) return name;
  const ext = EXT_BY_MIME[String(contentType || "").split(";")[0].trim().toLowerCase()];
  return ext ? `${name}.${ext}` : name;
}

/**
 * @param {object} client   the connection of the schema the queue row lives in
 * @param {string[]} ids    `payload.attachmentIds`, frozen at Send
 * @returns {Promise<Array<{filename, contentType, content: Buffer, contentDisposition, cid?}>>}
 *          in the order they were attached, in the shape every adapter accepts
 */
async function read(client, ids) {
  const wanted = (ids || []).filter(Boolean);
  if (!wanted.length) return [];
  const rows = new Map((await repo.attachmentsById(client, wanted)).map((r) => [r.email_attachment_id, r]));

  const files = [];
  for (const id of wanted) {
    const row = rows.get(id);
    const label = (row && row.filename) || "document";
    if (!row || !row.vault_id) throw missing(label);

    let stored;
    try {
      stored = await documentVault.fetchBytes(client, row.vault_id);
    } catch (err) {
      if (isGone(err)) {
        // Ours to know about: a file somebody attached is no longer stored.
        capture(err, { route: "mail/outbox/attachment", extra: { attachment_id: id, vault_id: row.vault_id } });
        throw missing(label);
      }
      throw new AppError(
        "ATTACHMENT_UNREADABLE",
        `This email has not left yet: the file "${label}" could not be read.`,
        503, { cause: err && err.message },
      );
    }
    const { doc, buffer } = stored;
    if (!buffer || !buffer.length) throw missing(label);

    const known = row.content_type && row.content_type !== FALLBACK_TYPE;
    const contentType = known ? row.content_type : contentTypeForPath(doc && doc.storage_path);
    const inline = row.disposition === "inline";
    files.push({
      filename: openableName(row.filename, contentType),
      contentType,
      content: buffer,
      contentDisposition: inline ? "inline" : "attachment",
      ...(row.content_id ? { cid: String(row.content_id).replace(/^<|>$/g, "") } : {}),
    });
  }
  return files;
}

module.exports = { read, openableName };
