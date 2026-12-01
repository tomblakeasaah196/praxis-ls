/**
 * A Word CV, as something a browser can show.
 *
 * Browsers render a PDF and an image on their own; a .docx they download. The
 * owner's answer (1 Dec 2026) was to render it IN the page rather than convert
 * every upload to PDF on the server: no office suite in the image, no slower
 * uploads, at the cost of the layout being approximate. Headings, paragraphs,
 * lists, tables, emphasis and embedded photographs come through; exact fonts,
 * columns and spacing do not, and the page says so beside the preview.
 *
 * ── SANITISED, BECAUSE A CV IS A STRANGER'S FILE ────────────────────────────
 *
 * The .docx arrived from the public careers form. mammoth produces markup from
 * the document's structure rather than copying HTML out of it, which already
 * rules out most of what could go wrong, and `sanitize-html` then allows only
 * the structural tags above: no script, no style attribute, no event handler,
 * no link that is not http(s) or mailto, and images only as inline data (the
 * photographs embedded in the file itself) so a preview cannot make a request
 * to anywhere.
 *
 * Legacy .doc (the OLE format) is accepted for storage and offered as a
 * download only: nothing in the Node ecosystem reads it well enough to be
 * worth a recruiter's trust.
 */
"use strict";

// Lazily, for the reason mail/compose.js gives: ESM-only htmlparser2.
const sanitizeHtml = (html, opts) => require("sanitize-html")(html, opts);
const { AppError } = require("../../../utils/errors");

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DOC = "application/msword";

/** A ceiling on what we hand to the browser. A CV is a few pages; a 12 MB
 *  rendering is a file with a scan pasted into it, better downloaded. */
const MAX_HTML = 6 * 1024 * 1024;

const SANITIZE = {
  allowedTags: [
    "h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "strong", "b", "em", "i", "u", "s",
    "sup", "sub", "ul", "ol", "li", "table", "thead", "tbody", "tr", "th", "td",
    "blockquote", "a", "img", "hr", "span",
  ],
  allowedAttributes: {
    // target/rel are written by the transform below; listed so they survive it.
    a: ["href", "target", "rel"],
    img: ["src", "alt"],
    td: ["colspan", "rowspan"],
    th: ["colspan", "rowspan"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: { img: ["data"] },
  transformTags: {
    a: (tagName, attribs) => ({ tagName, attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer" } }),
  },
};

/**
 * @returns {{ kind: "html", html: string } | { kind: "download" } | null}
 *   null when the type is one the browser previews itself.
 */
async function previewOf(buffer, contentType) {
  if (contentType === DOC) return { kind: "download" };
  if (contentType !== DOCX) return null;
  let mammoth;
  try {
    mammoth = require("mammoth");
  } catch {
    // A deployment built without the dependency should say so rather than 500.
    return { kind: "download", reason: "renderer_missing" };
  }
  let out;
  try {
    out = await mammoth.convertToHtml({ buffer });
  } catch {
    throw new AppError("PREVIEW_UNAVAILABLE", "This Word file could not be read. Download it to open it in Word.", 422);
  }
  const html = sanitizeHtml(out.value || "", SANITIZE);
  if (html.length > MAX_HTML) return { kind: "download", reason: "too_large" };
  return { kind: "html", html };
}

module.exports = { previewOf, DOCX, DOC, SANITIZE };
