/**
 * The words of a PDF, page by page, with the document's own table of contents.
 * Runs in the PDF thread (pdf-work.js): a code of laws has hundreds of pages.
 */
"use strict";

const { mapOf } = require("./pdf-map");

let pdfjs = null;

/** Deep enough for title, chapter, section, article; a contents list longer than this is not one. */
const MAX_DEPTH = 5;
const MAX_CHAPTERS = 2000;

/** A page's words in reading order, a line per printed line. */
const wordsOf = (items) => items.map((i) => (i.str || "") + (i.hasEOL ? "\n" : "")).join("").split("\0").join("").replace(/\n{3,}/g, "\n\n").trim();

/** The page an outline entry leads to, or null when it leads nowhere. */
async function pageOf(doc, dest) {
  try {
    const to = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(to) || to[0] === null || to[0] === undefined) return null;
    return Number.isInteger(to[0]) ? to[0] + 1 : (await doc.getPageIndex(to[0])) + 1;
  } catch {
    return null; // @silent:probe a broken bookmark is a chapter with no page: it is left out
  }
}

async function chaptersOf(doc) {
  const out = [];
  const walk = async (items, depth) => {
    for (const it of items || []) {
      if (out.length >= MAX_CHAPTERS) return;
      const title = String(it.title || "").split("\0").join("").replace(/\s+/g, " ").trim();
      const page = title ? await pageOf(doc, it.dest) : null;
      if (page) out.push({ title: title.slice(0, 300), page, depth });
      if (depth < MAX_DEPTH) await walk(it.items, depth + 1);
    }
  };
  await walk(await doc.getOutline(), 0);
  return out;
}

/**
 * @param {{ pdf: Uint8Array }} input
 * @returns {Promise<{ pages: string[], chapters: { title: string, page: number, depth: number }[], map: Buffer|null }>}
 *   Throws with `code` PROTECTED for a file that asks for a password.
 */
async function read({ pdf }) {
  // ESM only since version 4, and the build Node runs (see signatures/barcode.js).
  pdfjs = pdfjs || await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Before pdf.js, which takes the bytes for itself.
  const map = await mapOf(pdf).catch(() => null /* @silent:optional the file opens without a map, with more of it to fetch */);
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: pdf, isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  } catch (err) {
    if (err && err.name === "PasswordException") throw Object.assign(new Error("This PDF is protected by a password."), { code: "PROTECTED" });
    throw err;
  }
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      pages.push(wordsOf((await page.getTextContent()).items));
      page.cleanup();
    }
    return { pages, chapters: await chaptersOf(doc), map };
  } finally {
    await doc.destroy();
  }
}

module.exports = { read, wordsOf };
