/**
 * A scanned PDF made lighter (owner decision, 28/12/2026).
 *
 * A scanner at 300 dpi and full quality writes six megabytes a page. The same
 * page at 200 dpi reads and prints the same on paper, and weighs a tenth. So
 * the photographs inside a PDF are drawn again at that size; its text, its
 * lines, its forms and its order are not touched.
 *
 * ── WHAT IS LEFT AS IT CAME ─────────────────────────────────────────────────
 *
 *   · a PDF somebody signed digitally: one changed byte breaks the signature;
 *   · a protected PDF, and one that carries other files inside it (an
 *     electronic invoice carries its figures that way);
 *   · a PDF that does not open, or that would lose less than a sixth;
 *   · inside a PDF, any picture that is not a plain photograph: black and white
 *     scans are already small, and four-colour print would change its colours.
 *
 * This never throws for a file it cannot improve: it answers null, and the
 * caller keeps what it was given.
 *
 * Runs in the thread of pdf-work.js: opening twenty megabytes keeps a processor
 * busy, and nobody else's request should wait for it.
 */
"use strict";

const {
  PDFDocument, PDFName, PDFDict, PDFArray, PDFNumber, PDFRef, PDFRawStream, decodePDFRawStream,
} = require("@cantoo/pdf-lib");
const sharp = require("sharp");

/** Below this a PDF is light already. */
const MIN_BYTES = 400 * 1024;
/** Below this a picture is not what makes a PDF heavy. */
const MIN_PICTURE_BYTES = 40 * 1024;
/** Dots per inch a page keeps: small print and stamps stay sharp on paper. */
const DPI = 200;
const QUALITY = 80;
/** Worth changing the file for: at least a sixth lighter. */
const KEEP_RATIO = 5 / 6;
/** Pictures drawn at once. */
const AT_ONCE = 4;

const name = (key) => PDFName.of(key);

/** Protected or carrying other files: left alone, whatever its weight. */
function untouchable(doc) {
  if (doc.isEncrypted) return "PROTECTED";
  const names = doc.catalog.lookupMaybe(name("Names"), PDFDict);
  if ((names && names.has(name("EmbeddedFiles"))) || doc.catalog.has(name("AF"))) return "CARRIES_FILES";
  return null;
}

/** A digital signature says which bytes it covers, always in clear. */
const isSigned = (pdf) => Buffer.from(pdf.buffer, pdf.byteOffset, pdf.byteLength).includes("/ByteRange", 0, "latin1");

/** The longest side of a page, in inches. */
function inchesOf(page) {
  const { width, height } = page.getMediaBox();
  const unit = page.node.lookupMaybe(name("UserUnit"), PDFNumber);
  return (Math.max(width, height) * (unit ? unit.asNumber() : 1)) / 72;
}

/** Phone scanners make a page as many points as the photo has dots, a sheet a metre high: that is an A4 page. */
const A4_INCHES = 11.69;
const paperInches = (inches, dots) => (Math.abs(inches * 72 - dots) <= dots * 0.02 ? Math.min(inches, A4_INCHES) : inches);

/** Every picture the pages draw, with the longest side of the largest page that draws it. */
function picturesOf(doc) {
  const found = new Map();
  const walk = (resources, inches, seen) => {
    const drawn = resources && resources.lookupMaybe(name("XObject"), PDFDict);
    if (!drawn) return;
    for (const [, ref] of drawn.entries()) {
      if (!(ref instanceof PDFRef) || seen.has(ref.toString())) continue;
      seen.add(ref.toString());
      const x = doc.context.lookup(ref);
      if (!(x instanceof PDFRawStream)) continue;
      const kind = String(x.dict.lookup(name("Subtype")));
      if (kind === "/Image") {
        const held = found.get(ref.toString());
        found.set(ref.toString(), { ref, stream: x, inches: Math.max(inches, held ? held.inches : 0) });
      } else if (kind === "/Form") {
        walk(x.dict.lookupMaybe(name("Resources"), PDFDict), inches, seen);
      }
    }
  };
  for (const page of doc.getPages()) walk(page.node.Resources(), inchesOf(page), new Set());
  return [...found.values()];
}

/** How many colours a picture's own space has: 1 or 3, else null. */
function channelsOf(doc, dict) {
  const space = dict.lookup(name("ColorSpace"));
  if (space instanceof PDFName) return { "/DeviceGray": 1, "/DeviceRGB": 3 }[String(space)] || null;
  if (space instanceof PDFArray && String(space.lookup(0)) === "/ICCBased") {
    const profile = space.lookup(1);
    const n = profile && profile.dict && profile.dict.lookupMaybe(name("N"), PDFNumber);
    return n && [1, 3].includes(n.asNumber()) ? n.asNumber() : null;
  }
  return null;
}

const filtersOf = (dict) => {
  const f = dict.lookup(name("Filter"));
  if (f instanceof PDFArray) return f.asArray().map(String);
  return f ? [String(f)] : [];
};

/** The bytes under the filters that only pack them. */
function unpacked(doc, stream, filters) {
  if (!filters.length) return stream.contents;
  const dict = doc.context.obj({ Filter: filters.map((f) => f.slice(1)) });
  return decodePDFRawStream(PDFRawStream.of(dict, stream.contents)).decode();
}

/** What sharp reads a picture from, or null when it is not a plain photograph. */
function sourceOf(doc, stream) {
  const { dict } = stream;
  const whole = (key) => { const n = dict.lookupMaybe(name(key), PDFNumber); return n ? n.asNumber() : 0; };
  if (dict.has(name("ImageMask")) || dict.has(name("Mask")) || dict.has(name("Decode"))) return null;
  if (whole("BitsPerComponent") !== 8) return null;
  const channels = channelsOf(doc, dict);
  const [width, height] = [whole("Width"), whole("Height")];
  if (!channels || width < 2 || height < 2) return null;
  const filters = filtersOf(dict);
  if (filters[filters.length - 1] === "/DCTDecode") {
    const jpeg = unpacked(doc, stream, filters.slice(0, -1));
    return { channels, width, height, open: () => sharp(jpeg, { ignoreIcc: true, failOn: "error" }) };
  }
  // Stored point by point, as some scanners do. One packed against its neighbours is left alone.
  if (filters.length !== 1 || filters[0] !== "/FlateDecode" || dict.has(name("DecodeParms"))) return null;
  const raw = Buffer.from(unpacked(doc, stream, filters));
  if (raw.length < width * height * channels) return null;
  return { channels, width, height, open: () => sharp(raw.subarray(0, width * height * channels), { raw: { width, height, channels } }) };
}

/** One picture drawn again, or false when that would gain nothing. */
async function redraw(doc, { ref, stream, inches }) {
  if (stream.contents.length < MIN_PICTURE_BYTES) return false;
  const from = sourceOf(doc, stream);
  if (!from) return false;
  const longest = Math.max(from.width, from.height);
  const scale = Math.min(1, (DPI * paperInches(inches, longest)) / longest);
  let picture = from.open();
  const { channels } = from;
  if ((await picture.metadata()).channels !== channels) return false;
  if (scale < 0.95) picture = picture.resize({ width: Math.max(1, Math.round(from.width * scale)) });
  if (channels === 1) picture = picture.toColourspace("b-w");
  const { data, info } = await picture.jpeg({ quality: QUALITY, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  if (info.channels !== channels || data.length > stream.contents.length * KEEP_RATIO) return false;
  const { dict } = stream;
  dict.set(name("Filter"), name("DCTDecode"));
  dict.set(name("Width"), doc.context.obj(info.width));
  dict.set(name("Height"), doc.context.obj(info.height));
  dict.set(name("Length"), doc.context.obj(data.length));
  dict.delete(name("DecodeParms"));
  doc.context.assign(ref, PDFRawStream.of(dict, data));
  return true;
}

/**
 * @param {Uint8Array} pdf
 * @returns {Promise<{ pdf: Uint8Array, pages: number, redrawn: number } | { kept: string }>}
 *   the lighter file, or why this one stays as it is
 */
async function lighten(pdf) {
  if (pdf.length < MIN_BYTES) return { kept: "LIGHT" };
  if (isSigned(pdf)) return { kept: "SIGNED" };
  let doc;
  try {
    doc = await PDFDocument.load(pdf, { updateMetadata: false, parseSpeed: Infinity, throwOnInvalidObject: true });
  } catch {
    /* @silent:parse protected or damaged: stored as it came, and it is the reader who says so */
    return { kept: "UNREADABLE" };
  }
  if (!doc.catalog) return { kept: "UNREADABLE" };
  const why = untouchable(doc);
  if (why) return { kept: why };
  const pages = doc.getPageCount();
  const waiting = picturesOf(doc);
  let redrawn = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        if (await redraw(doc, next)) redrawn += 1;
      } catch {
        /* @silent:parse one picture sharp cannot read stays as it is; the others are still drawn again */
      }
    }
  }));
  if (!redrawn) return { kept: "NO_PHOTOGRAPHS" };
  const lighter = await doc.save({ useObjectStreams: true, objectsPerTick: Infinity });
  if (lighter.length > pdf.length * KEEP_RATIO) return { kept: "LITTLE_TO_GAIN" };
  // Opened again before anybody relies on it.
  const again = await PDFDocument.load(lighter, { updateMetadata: false, parseSpeed: Infinity });
  if (again.getPageCount() !== pages) return { kept: "PAGES_DIFFER" };
  return { pdf: lighter, pages, redrawn };
}

module.exports = { lighten, MIN_BYTES, DPI };
