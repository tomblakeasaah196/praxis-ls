"use strict";
/**
 * Where the pages of a PDF are, so a reader opens page 400 without fetching the
 * 399 before it (doc/DOCUMENT_LIBRARY.md §12).
 *
 * A PDF describes each page in a small object, and most files scatter those
 * among the pages' own content. pdf.js reads every one of them before it shows
 * anything, and so fetched a 45 MB code of laws whole to show its cover. This
 * makes a copy of those descriptions, word for word, in the form the PDF format
 * has for changing a file without touching it: an update placed after its last
 * byte. The reader puts it after the file it reads in pieces, and pdf.js finds
 * all the pages in one place.
 *
 * The file itself is never rewritten: what is stored, and what Download gives,
 * is the official one. Without a map a file still opens, only with more to fetch.
 */
const {
  PDFDocument, PDFDict, PDFName, PDFArray, PDFRef,
} = require("@cantoo/pdf-lib");

/** Above this the map would cost a phone more than it saves. */
const MAX_BYTES = 4 * 1024 * 1024;
/** A cycle or a tree deeper than any real one ends here. */
const MAX_NODES = 60_000;

const bytesOf = (object) => {
  const out = new Uint8Array(object.sizeInBytes());
  object.copyBytesInto(out, 0);
  return Buffer.from(out);
};

/** The page tree: every node and every page that is an object of its own. */
function treeOf(doc) {
  const found = new Map();
  const queue = [doc.catalog.get(PDFName.of("Pages"))];
  for (let i = 0; i < queue.length; i += 1) {
    if (found.size > MAX_NODES) return null;
    const ref = queue[i] instanceof PDFRef ? queue[i] : null;
    if (ref && found.has(ref)) continue;
    const node = doc.context.lookup(queue[i]);
    if (!(node instanceof PDFDict)) continue;
    if (ref) found.set(ref, node);
    const kids = doc.context.lookup(node.get(PDFName.of("Kids")));
    if (kids instanceof PDFArray) queue.push(...kids.asArray());
  }
  return found;
}

/** Where the file says its own table of objects is. */
function lastTable(pdf) {
  const tail = pdf.subarray(Math.max(0, pdf.length - 2048)).toString("latin1");
  const at = tail.lastIndexOf("startxref");
  const m = at < 0 ? null : /^startxref\s+(\d+)/.exec(tail.slice(at));
  return m && Number(m[1]) > 0 && Number(m[1]) < pdf.length ? Number(m[1]) : null;
}

/** The entries of the table, in runs of consecutive numbers, as the format asks. */
function tableOf(entries) {
  const rows = [...entries].sort((a, b) => a.number - b.number);
  let out = "xref\n";
  for (let i = 0; i < rows.length;) {
    let j = i;
    while (j + 1 < rows.length && rows[j + 1].number === rows[j].number + 1) j += 1;
    out += `${rows[i].number} ${j - i + 1}\n`;
    for (; i <= j; i += 1) out += `${String(rows[i].at).padStart(10, "0")} ${String(rows[i].generation).padStart(5, "0")} n \n`;
  }
  return out;
}

/**
 * @param {Uint8Array} input the PDF
 * @returns {Promise<Buffer|null>} what to place after its last byte, or null where the file does not allow one
 */
async function mapOf(input) {
  const pdf = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const before = lastTable(pdf);
  if (before === null || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") return null;
  const doc = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false });
  const tree = treeOf(doc);
  if (!tree || !tree.size) return null;

  const parts = [Buffer.from("\n")];
  let size = 1;
  const add = (b) => {
    parts.push(b);
    size += b.length;
  };
  const entries = [];
  for (const [ref, node] of tree) {
    entries.push({ number: ref.objectNumber, generation: ref.generationNumber, at: pdf.length + size });
    add(Buffer.from(`${ref.objectNumber} ${ref.generationNumber} obj\n`));
    add(bytesOf(node));
    add(Buffer.from("\nendobj\n"));
    if (size > MAX_BYTES) return null;
  }
  const table = pdf.length + size;
  add(Buffer.from(tableOf(entries)));
  const { Root, Encrypt, Info, ID } = doc.context.trailerInfo;
  const trailer = [`/Size ${doc.context.largestObjectNumber + 1}`, `/Prev ${before}`];
  for (const [key, value] of Object.entries({ Root, Encrypt, Info, ID })) if (value) trailer.push(`/${key} ${bytesOf(value).toString("latin1")}`);
  add(Buffer.from(`trailer\n<< ${trailer.join(" ")} >>\nstartxref\n${table}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

module.exports = { mapOf };
