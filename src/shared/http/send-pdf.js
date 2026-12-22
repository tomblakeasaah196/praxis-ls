/**
 * Answer a request with a document's own pages, kept nowhere.
 *
 * Every preview shows the PDF (owner, 22/12/2026: what you see is what
 * prints). The document is built on the request's database connection; printing
 * it takes a second and needs none, and an organisation has ten of them, so the
 * connection goes back first. A reader who leaves while the document waits its
 * turn is not printed for.
 */
"use strict";

const { contentDisposition } = require("./content-disposition");
const { renderCached } = require("../../services/pdf-cache");

/**
 * @param {{ html: string, filename?: string|null, inline?: boolean, fieldLinks?: boolean }} sheet
 *   `fieldLinks`: print the values a preview can be clicked on as links
 *   (services/pdf.service.js).
 */
async function sendPdf(req, res, { html, filename = null, inline = true, fieldLinks = false }) {
  if (typeof req.releaseDb === "function") req.releaseDb();
  const left = new AbortController();
  const leave = () => {
    if (!res.writableFinished) left.abort();
  };
  if (res.destroyed) leave();
  else res.on("close", leave);
  let buffer;
  try {
    buffer = await renderCached(html, { signal: left.signal, fieldLinks });
  } catch (err) {
    if (err && err.name === "AbortError") return; // nobody is there to answer
    throw err;
  } finally {
    res.off("close", leave);
  }
  res.set("Content-Type", "application/pdf");
  res.set("Content-Disposition", contentDisposition(filename, { fallback: "document.pdf", inline }));
  res.set("Cache-Control", "private, no-store");
  res.send(buffer);
}

module.exports = { sendPdf };
