/**
 * Several papers made into one PDF: an invoice, its list of bills, then each
 * bill (BIL-05). Runs in the thread of pdf-work.js.
 *
 *   measure  how many pages a file has, or why it cannot be read
 *   join     one PDF of all of them, with a table of contents
 *
 * ── NOTHING IS COVERED, NOTHING IS LEFT OUT ─────────────────────────────────
 *
 * A bill's own page is not touched. The line that says which bill it is stands
 * in a strip ADDED above the page, so a stamp in the corner is never hidden. A
 * photo becomes an A4 page. A file that cannot be read stops the join and is
 * named: a missing page must never be found out by the client.
 */
"use strict";

const {
  PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber, PDFString, PDFHexString, StandardFonts, degrees, rgb,
} = require("@cantoo/pdf-lib");
const sharp = require("sharp");

const name = (key) => PDFName.of(key);
const A4 = [595.28, 841.89];
const MARGIN = 28;
/** A phone's photo at more than this says nothing more on an A4 page. */
const PHOTO = { longest: 2200, quality: 82 };
/** The strip, on a page as wide as an A4 sheet. A wider page has a taller one. */
const STRIP = { height: 20, size: 8.5, side: 14 };
/** What the built-in font can write, beyond plain letters and accents. */
const ALSO = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—™š›œžŸ";

const unreadable = (code, message) => Object.assign(new Error(message), { code });

/** A PDF ends by saying so. One that was cut on its way opens all the same, with fewer pages than it had. */
const END_IN = 2048;
const isWhole = (pdf) => Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).subarray(-END_IN).includes("%%EOF", 0, "latin1");

/** Opened leniently once strictness failed: many a carrier's PDF has a broken object no page uses. */
async function open(pdf) {
  if (!isWhole(pdf)) throw unreadable("UNREADABLE", "This PDF is cut short.");
  const how = { updateMetadata: false, parseSpeed: Infinity, password: "" };
  try {
    return await PDFDocument.load(pdf, { ...how, throwOnInvalidObject: true });
  } catch {
    /* @silent:parse asked again below, less strictly; that answer is the one that counts */
  }
  try {
    return await PDFDocument.load(pdf, how);
  } catch (err) {
    throw /encrypt|password/i.test(`${err.name} ${err.message}`)
      ? unreadable("PROTECTED", "This PDF is protected by a password.")
      : unreadable("UNREADABLE", "This PDF cannot be read.");
  }
}

/** Every page there, each with something on it that can be found. */
function pagesOf(doc) {
  let pages;
  try {
    pages = doc.catalog ? doc.getPages() : [];
  } catch {
    /* @silent:parse a page tree that leads nowhere */
    pages = [];
  }
  if (!pages.length) throw unreadable("UNREADABLE", "This PDF has no page that can be read.");
  const tree = doc.catalog.lookupMaybe(name("Pages"), PDFDict);
  const said = tree && tree.lookup(name("Count"));
  if (said instanceof PDFNumber && said.asNumber() > pages.length) throw unreadable("UNREADABLE", "This PDF is missing some of its pages.");
  for (const page of pages) {
    const drawn = page.node.get(name("Contents"));
    // An empty page is a page; one whose content is named and missing is a cut file.
    if (drawn && !doc.context.lookup(drawn)) throw unreadable("UNREADABLE", "This PDF is cut short.");
  }
  return pages;
}

async function measure({ file, kind }) {
  if (kind === "image") {
    await photo(file);
    return { pages: 1 };
  }
  return { pages: pagesOf(await open(file)).length };
}

/** A photo as it is meant to be looked at, on white, no larger than a page needs. */
async function photo(file) {
  try {
    const { data, info } = await sharp(file, { failOn: "error" }).rotate().flatten({ background: "#ffffff" })
      .resize({ width: PHOTO.longest, height: PHOTO.longest, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: PHOTO.quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch {
    /* @silent:parse sharp says it in terms of its codecs; the caller names the file */
    throw unreadable("UNREADABLE", "This picture cannot be read.");
  }
}

/** What a page of a bill brings along that means nothing in another document. */
function detach(doc) {
  try {
    if (doc.catalog.has(name("AcroForm"))) doc.getForm().flatten();
  } catch {
    /* @silent:parse a form that cannot be drawn into its page keeps its fields, and still shows what they hold */
  }
  for (const page of doc.getPages()) {
    for (const key of ["StructParents", "B", "Thumb", "AA"]) page.node.delete(name(key));
    const annots = page.node.lookupMaybe(name("Annots"), PDFArray);
    if (!annots) continue;
    // A link to another page of its own document would carry that whole document with it.
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const a = doc.context.lookup(annots.get(i));
      if (!(a instanceof PDFDict)) { annots.remove(i); continue; }
      a.delete(name("P"));
      a.delete(name("Popup"));
      const action = a.lookup(name("A"));
      if (a.has(name("Dest")) || (action instanceof PDFDict && String(action.get(name("S"))) !== "/URI")) annots.remove(i);
    }
  }
}

/** In letters the built-in font has: "Nº 12 → 14" must not stop a package. */
function plain(text) {
  return [...String(text || "").replace(/[\u202f\u00a0\s]+/g, " ").replace(/→/g, "-")]
    .map((c) => (/[\x20-\x7e\u00a1-\u00ff]/.test(c) || ALSO.includes(c) ? c : c.normalize("NFKD").replace(/[^\x20-\x7e]/g, "")))
    .join("").trim();
}

/** `text` in `width`, ending in "…" when it does not fit. */
function fitting(text, font, size, width) {
  let said = plain(text);
  if (font.widthOfTextAtSize(said, size) <= width) return said;
  while (said.length > 1 && font.widthOfTextAtSize(`${said}…`, size) > width) said = said.slice(0, -1);
  return `${said.trimEnd()}…`;
}

/** The strip above a page as it is READ: a page turned by its scanner has its top on another side. */
function label(page, { left, right }, fonts) {
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const box = page.getCropBox();
  const lying = turn === 90 || turn === 270;
  const width = lying ? box.height : box.width;
  const scale = Math.max(0.5, width / A4[0]);
  const h = STRIP.height * scale;
  const next = { ...box };
  if (turn === 0) next.height += h;
  else if (turn === 180) { next.y -= h; next.height += h; }
  else if (turn === 90) { next.x -= h; next.width += h; }
  else next.width += h;
  const media = page.getMediaBox();
  const x0 = Math.min(media.x, next.x);
  const y0 = Math.min(media.y, next.y);
  page.setMediaBox(x0, y0, Math.max(media.x + media.width, next.x + next.width) - x0, Math.max(media.y + media.height, next.y + next.height) - y0);
  page.setCropBox(next.x, next.y, next.width, next.height);

  /** A point of the strip, from its left end and its foot as it is read, on the page as it is stored. */
  const at = (along, up) => ({
    0: { x: box.x + along, y: box.y + box.height + up },
    90: { x: box.x - up, y: box.y + along },
    180: { x: box.x + box.width - along, y: box.y - up },
    270: { x: box.x + box.width + up, y: box.y + box.height - along },
  })[turn];
  const from = at(0, 0);
  const to = at(width, h);
  const strip = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
  page.drawRectangle({ ...strip, color: rgb(1, 1, 1) });
  page.drawLine({ start: from, end: at(width, 0), thickness: 0.6 * scale, color: rgb(0.72, 0.74, 0.78) });
  const size = STRIP.size * scale;
  const side = STRIP.side * scale;
  const ink = rgb(0.25, 0.28, 0.33);
  const end = plain(right);
  const endWidth = fonts.regular.widthOfTextAtSize(end, size);
  const write = (text, font, along) => page.drawText(text, { ...at(along, h * 0.34), size, font, color: ink, rotate: degrees(turn) });
  write(end, fonts.regular, width - side - endWidth);
  write(fitting(left, fonts.bold, size, width - 3 * side - endWidth), fonts.bold, side);
}

/** The table of contents a reader opens beside the pages. `entries`: { title, page, under }. */
function contents(doc, entries) {
  if (!entries.length) return;
  const { context } = doc;
  const pages = doc.getPages();
  const root = context.nextRef();
  const refs = entries.map(() => context.nextRef());
  const parentOf = entries.map((e, i) => {
    if (!e.under) return null;
    for (let j = i - 1; j >= 0; j -= 1) if (!entries[j].under) return j;
    return null;
  });
  const childrenOf = (p) => entries.map((_, i) => i).filter((i) => parentOf[i] === p);
  entries.forEach((e, i) => {
    const row = childrenOf(parentOf[i]);
    const here = row.indexOf(i);
    const below = childrenOf(i);
    const item = context.obj({ Title: PDFHexString.fromText(String(e.title || "")), Parent: parentOf[i] === null ? root : refs[parentOf[i]] });
    item.set(name("Dest"), context.obj([pages[e.page].ref, name("XYZ"), null, null, null]));
    if (here > 0) item.set(name("Prev"), refs[row[here - 1]]);
    if (here < row.length - 1) item.set(name("Next"), refs[row[here + 1]]);
    if (below.length) {
      item.set(name("First"), refs[below[0]]);
      item.set(name("Last"), refs[below[below.length - 1]]);
      item.set(name("Count"), context.obj(below.length));
    }
    context.assign(refs[i], item);
  });
  const top = childrenOf(null);
  context.assign(root, context.obj({ Type: "Outlines", First: refs[top[0]], Last: refs[top[top.length - 1]], Count: entries.length }));
  doc.catalog.set(name("Outlines"), root);
  doc.catalog.set(name("PageMode"), name("UseOutlines"));
}

/**
 * @param {{ title: string, language: string, parts: Array<{ file: Uint8Array, kind: "pdf" | "image", title: string, under?: boolean, strip?: string }> }} input
 *   `strip` is written above each page of the part, with "page 7 of 25" at its end
 */
async function join({ title, author = "", language = "en", parts }) {
  const out = await PDFDocument.create();
  const fonts = { regular: await out.embedFont(StandardFonts.Helvetica), bold: await out.embedFont(StandardFonts.HelveticaBold) };
  const entries = [];
  const strips = [];
  for (const [i, part] of parts.entries()) {
    const first = out.getPageCount();
    try {
      if (part.kind === "image") {
        const { data, width, height } = await photo(part.file);
        const picture = await out.embedJpg(data);
        const [w, h] = width > height ? [A4[1], A4[0]] : A4;
        const fit = Math.min((w - 2 * MARGIN) / width, (h - 2 * MARGIN) / height);
        out.addPage([w, h]).drawImage(picture, { x: (w - width * fit) / 2, y: (h - height * fit) / 2, width: width * fit, height: height * fit });
      } else {
        const doc = await open(part.file);
        pagesOf(doc);
        detach(doc);
        for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
      }
    } catch (err) {
      throw Object.assign(new Error(err.message), { code: err.code ? `PART_${i}_${err.code}` : `PART_${i}_UNREADABLE` });
    }
    entries.push({ title: part.title, page: first, under: Boolean(part.under) });
    if (part.strip) for (let p = first; p < out.getPageCount(); p += 1) strips.push({ p, left: part.strip });
  }
  const total = out.getPageCount();
  for (const { p, left } of strips) {
    label(out.getPage(p), { left, right: language === "fr" ? `page ${p + 1} sur ${total}` : `page ${p + 1} of ${total}` }, fonts);
  }
  contents(out, entries);
  out.setTitle(plain(title), { showInWindowTitleBar: true });
  if (author) out.setAuthor(author);
  out.catalog.set(name("Lang"), PDFString.of(language === "fr" ? "fr" : "en"));
  const pdf = await out.save({ useObjectStreams: true, objectsPerTick: Infinity });
  return { pdf, pages: total, starts: entries.map((e) => e.page + 1) };
}

module.exports = { measure, join };
