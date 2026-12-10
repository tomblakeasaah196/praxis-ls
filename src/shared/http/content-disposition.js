/**
 * A `Content-Disposition` header for a file name that came from a person.
 *
 * FAULTS 09/12 and 10/12/2026: "Invalid character in header content
 * ["Content-Disposition"]" on a mail attachment download and on Praxis AI's
 * Word export. Node refuses any header character outside Latin-1, so a name
 * holding an em dash, a curly apostrophe or an emoji (a stranger's attachment,
 * a draft titled by the AI) threw inside `setHeader`, after the bytes had been
 * read, and the person got a 500 and no file. Stripping only quotes and
 * newlines, which is what those call sites did, guards the header's structure
 * but not its character set.
 *
 * So the header carries two names (RFC 6266): `filename`, plain ASCII that
 * every browser reads and Node accepts, and `filename*`, the real name in
 * UTF-8, which every current browser prefers. The person still saves the file
 * under its own name, accents included.
 */
"use strict";

/** The name reduced to printable ASCII, without the characters that end or escape a quoted string. */
function asciiName(name, fallback) {
  const out = String(name || "")
    .slice(0, 200)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]+/g, "-")
    .replace(/["\\]+/g, "")
    .replace(/-{2,}/g, "-")
    .trim();
  return out || fallback;
}

/** RFC 5987 encoding: `encodeURIComponent` leaves `'()*` alone, which the grammar does not allow. */
function rfc5987(value) {
  return encodeURIComponent(value).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * @param {string} name             the file name as a person would read it
 * @param {object} [opts]
 * @param {boolean} [opts.inline]   `inline` instead of `attachment`
 * @param {string} [opts.fallback]  used when nothing printable is left
 */
function contentDisposition(name, { inline = false, fallback = "download" } = {}) {
  const real = String(name || "").replace(/[\r\n]+/g, " ").slice(0, 200).trim() || fallback;
  const ascii = asciiName(real, fallback);
  const type = inline ? "inline" : "attachment";
  return ascii === real
    ? `${type}; filename="${ascii}"`
    : `${type}; filename="${ascii}"; filename*=UTF-8''${rfc5987(real)}`;
}

module.exports = { contentDisposition, asciiName };
