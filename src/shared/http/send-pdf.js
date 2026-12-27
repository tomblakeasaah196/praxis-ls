/**
 * Answer a request with a document's own pages, kept nowhere: the PDF, or the
 * pictures of its pages.
 *
 * Every preview shows the PDF (owner, 22/12/2026: what you see is what
 * prints). The document is built on the request's database connection; printing
 * it takes a second and needs none, and an organisation has ten of them, so the
 * connection goes back first. A reader who leaves while the document waits its
 * turn is not printed for.
 */
"use strict";

const { contentDisposition } = require("./content-disposition");
const { renderCached, picturesCached, picturesOfFile } = require("../../services/pdf-cache");

/** Give the connection back, then do `work(signal)`; undefined when the reader left meanwhile. */
async function whileThere(req, res, work) {
  if (typeof req.releaseDb === "function") req.releaseDb();
  const left = new AbortController();
  const leave = () => {
    if (!res.writableFinished) left.abort();
  };
  if (res.destroyed) leave();
  else res.on("close", leave);
  try {
    return await work(left.signal);
  } catch (err) {
    if (err && err.name === "AbortError") return undefined; // nobody is there to answer
    throw err;
  } finally {
    res.off("close", leave);
  }
}

/**
 * @param {{ html?: string|null, pdf?: Buffer|null, filename?: string|null, inline?: boolean, fieldLinks?: boolean }} sheet
 *   `pdf`: a file on record, sent as it is: a signed paper is never printed again.
 *   `fieldLinks`: print the values a preview can be clicked on as links
 *   (services/pdf.service.js).
 */
async function sendPdf(req, res, { html, pdf = null, filename = null, inline = true, fieldLinks = false }) {
  const buffer = pdf || await whileThere(req, res, (signal) => renderCached(html, { signal, fieldLinks }));
  if (!buffer) return;
  res.set("Content-Type", "application/pdf");
  res.set("Content-Disposition", contentDisposition(filename, { fallback: "document.pdf", inline }));
  res.set("Cache-Control", "private, no-store");
  res.send(buffer);
}

/**
 * The pages as pictures with their words (services/pdf-pictures.js): the
 * website's documents. `html` is printed first; `pdf` is a file on record,
 * drawn as it is.
 */
async function sendPictures(req, res, { html, pdf = null }) {
  const drawn = await whileThere(req, res, (signal) => (pdf ? picturesOfFile(pdf) : picturesCached(html, { signal })));
  if (!drawn) return;
  res.set("Cache-Control", "private, no-store");
  res.json({
    data: {
      total: drawn.total,
      pages: drawn.pages.map(({ image, ...page }) => ({ ...page, src: `data:image/webp;base64,${image.toString("base64")}` })),
    },
  });
}

module.exports = { sendPdf, sendPictures, whileThere };
