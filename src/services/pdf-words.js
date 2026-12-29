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

/** A page with fewer characters than this has no text of its own: a picture of one, or an empty page. */
const HARDLY = 25;
/** And under this, only a heading: with a picture over most of the page, the text is in the picture. Laws are published so, each page a photo under a typed line. */
const HEADING = 200;
/** Letters drawn as shapes make hundreds of these on a page; a frame or a table, a few dozen. */
const SHAPES = 200;
/** Pages looked at before the rest are taken to be like them: a scan is pictures from cover to cover. */
const LOOKED = 40;

const lettersIn = (words) => words.replace(/\s/g, "").length;

/** Whether something is drawn on a page that could be read: an image, or letters drawn as shapes. */
async function drawn(page) {
  const { OPS } = pdfjs;
  const { fnArray } = await page.getOperatorList();
  const images = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask]);
  return fnArray.some((op) => images.has(op)) || fnArray.filter((op) => op === OPS.constructPath).length > SHAPES;
}

/** Whether pictures cover half of a page or more. A scanner may cut one page into bands, so they are added up. */
async function covered(page) {
  const { OPS } = pdfjs;
  const { fnArray, argsArray } = await page.getOperatorList();
  // A picture is drawn in a square of one by one: how much larger that square is by now is all that is followed.
  let size = 1;
  let area = 0;
  const kept = [];
  const grow = (m) => { if (m) size *= Math.abs(m[0] * m[3] - m[1] * m[2]); };
  fnArray.forEach((op, i) => {
    if (op === OPS.save) kept.push(size);
    else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) size = kept.pop() ?? 1;
    else if (op === OPS.transform) grow(argsArray[i]);
    else if (op === OPS.paintFormXObjectBegin) { kept.push(size); grow(argsArray[i][0]); }
    else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageMaskXObject) area += size;
  });
  const [left, bottom, right, top] = page.view;
  return area >= ((right - left) * (top - bottom)) / 2;
}

/**
 * @param {{ pdf: Uint8Array }} input
 * @returns {Promise<{ pages: string[], pictures: number[], chapters: { title: string, page: number, depth: number }[], map: Buffer|null }>}
 *   `pictures`: the numbers of the pages with no text of their own and something on
 *   them, and of those with a heading alone over a picture of the text.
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
    const pictures = [];
    let looked = 0;
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      const words = wordsOf((await page.getTextContent()).items);
      pages.push(words);
      const letters = lettersIn(words);
      if (letters < HEADING) {
        const alike = looked >= LOOKED && pictures.length === looked;
        if (alike || (await (letters < HARDLY ? drawn(page) : covered(page)))) pictures.push(n);
        if (!alike) looked += 1;
      }
      page.cleanup();
    }
    return { pages, pictures, chapters: await chaptersOf(doc), map };
  } finally {
    await doc.destroy();
  }
}

module.exports = { read, wordsOf };
