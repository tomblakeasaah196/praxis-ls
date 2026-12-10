/**
 * Which mail parts are PICTURES IN THE EMAIL rather than files someone sent
 * (Configure review 09/12/2026, tracker DOC-01 and DOC-02).
 *
 * On LIVE, 81% of the inbound attachments stored (25,286 of 31,164, about
 * 3.3 GB) were signature logos, social icons and banners, and one signature
 * image was stored 1,991 times. Each one became a "Mail Attachment" in the
 * Library, burying the invoice that came with it.
 *
 * ── THE RULE ────────────────────────────────────────────────────────────────
 *
 * A part is decorative when it is ALL of:
 *   - an image;
 *   - inline, with a Content-ID the body can point at (`cid:`), which is how a
 *     signature logo travels;
 *   - no larger than DECORATIVE_MAX_BYTES. A photo someone pastes into the
 *     body of an email is inline too, and it is a real photo: a picture of a
 *     damaged container is evidence, not decoration. Logos and icons are a few
 *     kilobytes; a phone photo, even resized by the mail program, is several
 *     hundred.
 *
 * Word, Excel, PDF, and any image sent as an ordinary attachment are never
 * decorative, whatever their size.
 *
 * ── WHAT HAPPENS TO ONE (owner decision, 10/12/2026) ───────────────────────
 *
 * Kept ONCE per distinct picture (by the SHA-256 of its bytes), as a vault row
 * of type MAIL_INLINE_IMAGE that the Library never lists, so the email still
 * draws it from the vault exactly as before (the reading pane resolves each
 * `cid:` to the stored attachment, message-body.ts) and keeps drawing it after
 * the mailbox is disconnected. Every email that carries the logo gets its own
 * `email_attachment` row, pointing at the one stored copy.
 *
 * The same rule, as SQL over an `email_attachment` row, decides which EXISTING
 * rows the Library hides (document_vault.library.js), so old and new mail are
 * judged alike.
 */
"use strict";

/** The largest inline picture still treated as decoration: 256 KB. */
const DECORATIVE_MAX_BYTES = 256 * 1024;

/** The vault type a stored decorative picture carries. */
const INLINE_DOC_TYPE = "MAIL_INLINE_IMAGE";

/** The entity_ref one stored picture is found by: its content, not a message. */
const inlineRef = (checksum) => `mail_inline:${checksum}`;

/**
 * @param {{content_type?:string, disposition?:string, content_id?:string|null, size_bytes?:number}} part
 *   as `persistAttachments` is about to store it (disposition already decided)
 */
function isDecorative(part) {
  if (!part) return false;
  const type = String(part.content_type || "").toLowerCase();
  return type.startsWith("image/")
    && part.disposition === "inline"
    && Boolean(part.content_id)
    && Number(part.size_bytes) > 0
    && Number(part.size_bytes) <= DECORATIVE_MAX_BYTES;
}

/** The same rule as SQL over an `email_attachment` alias. */
const decorativeSql = (a) =>
  `(${a}.disposition = 'inline' AND ${a}.content_id IS NOT NULL AND ${a}.content_type ILIKE 'image/%' AND ${a}.size_bytes <= ${DECORATIVE_MAX_BYTES})`;

module.exports = { isDecorative, decorativeSql, DECORATIVE_MAX_BYTES, INLINE_DOC_TYPE, inlineRef };
