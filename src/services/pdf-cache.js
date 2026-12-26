/**
 * The documents printed in the last ten minutes, for whoever looks again: the
 * PDF, and the pictures of its pages the website shows.
 *
 * Every preview shows the PDF itself, and a reader flips FR/EN, goes Back and
 * comes again. Each of those would print bytes that were printed a minute ago.
 * Keyed on the HTML, so a changed record, seal or language is a new key and
 * can never be served stale: identical HTML prints identical pages. Two people
 * opening one document at once share one print. Small and short-lived on
 * purpose; it saves repeat prints, it is not storage.
 */
"use strict";

const crypto = require("crypto");
const pdf = require("./pdf.service");
const pictures = require("./pdf-pictures");

const MAX = 16;
const KEEP_MS = 10 * 60 * 1000;
const kept = new Map();

/** What `make` made for this HTML (or these bytes), from a moment ago when it did. */
async function keep(kind, html, make) {
  const key = crypto.createHash("sha256").update(kind).update(html).digest("hex");
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) {
    const made = await hit.job.catch(() => null);
    // The print this one leaned on failed or was given up by its own reader.
    if (made) return made;
  }
  const entry = { at: Date.now(), job: make() };
  kept.set(key, entry);
  while (kept.size > MAX) kept.delete(kept.keys().next().value);
  try {
    return await entry.job;
  } catch (err) {
    if (kept.get(key) === entry) kept.delete(key);
    throw err;
  }
}

/** The PDF of this HTML. Options as `pdf.renderHtml` takes them. */
const renderCached = (html, { signal = null, fieldLinks = false } = {}) =>
  keep(fieldLinks ? "fields" : "", html, () => pdf.renderHtml(html, { signal, fieldLinks }));

/** The pictures of its pages, as `pictures.picturesOf` answers them. */
const picturesCached = (html, { signal = null } = {}) =>
  keep("pictures", html, async () => pictures.picturesOf(await renderCached(html, { signal })));

/** The pictures of a PDF that is already printed, such as the one on file. */
const picturesOfFile = (pdfBytes) => keep("file", pdfBytes, () => pictures.picturesOf(pdfBytes));

module.exports = { renderCached, picturesCached, picturesOfFile };
