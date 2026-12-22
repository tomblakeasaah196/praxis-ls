/**
 * The PDFs printed in the last ten minutes, for whoever looks again.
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

const MAX = 16;
const KEEP_MS = 10 * 60 * 1000;
const printed = new Map();

/** The PDF of this HTML, from a moment ago when there is one. Options as `pdf.renderHtml` takes them. */
async function renderCached(html, { signal = null, fieldLinks = false } = {}) {
  const key = crypto.createHash("sha256").update(fieldLinks ? "fields" : "").update(html).digest("hex");
  const hit = printed.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) {
    const buffer = await hit.job.catch(() => null);
    // The print this one leaned on failed or was given up by its own reader.
    if (buffer) return buffer;
  }
  const entry = { at: Date.now(), job: pdf.renderHtml(html, { signal, fieldLinks }) };
  printed.set(key, entry);
  while (printed.size > MAX) printed.delete(printed.keys().next().value);
  try {
    return await entry.job;
  } catch (err) {
    if (printed.get(key) === entry) printed.delete(key);
    throw err;
  }
}

module.exports = { renderCached };
