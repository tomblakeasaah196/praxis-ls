/** One page of a long PDF without the rest of it (src/services/pdf-map.js), as the reader reads it. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { randomBytes } = require("crypto");
const PDFKit = require("pdfkit");
const { mapOf } = require("../../src/services/pdf-map");

/** Pages with a heavy attachment each, so their descriptions lie far apart in the file. */
const made = (pages) =>
  new Promise((resolve) => {
    const doc = new PDFKit({ size: "A4", compress: false });
    const out = [];
    doc.on("data", (b) => out.push(b)).on("end", () => resolve(Buffer.concat(out)));
    for (let n = 1; n <= pages; n += 1) {
      if (n > 1) doc.addPage();
      doc.text(`Article ${n} of the code`);
      doc.ref({}).end(randomBytes(96 * 1024));
    }
    doc.end();
  });

/** Open it in pieces and read one page: its words, and how much of the FILE was asked for. A process of its own: pdf.js is a module jest cannot load. */
const script = `(async () => {
  const fs = require("fs");
  const [, file, map, n] = process.argv.map((a, i) => (i === 1 || i === 2 ? (a === "none" ? Buffer.alloc(0) : fs.readFileSync(a)) : a));
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const all = Buffer.concat([file, map]);
  let asked = 0;
  const range = new pdfjs.PDFDataRangeTransport(all.length, null);
  range.requestDataRange = (from, to) => {
    asked += Math.max(0, Math.min(to, file.length) - from);
    setImmediate(() => range.onDataRange(from, new Uint8Array(all.subarray(from, to))));
  };
  const doc = await pdfjs.getDocument({ range, length: all.length, rangeChunkSize: 65536, disableAutoFetch: true, disableStream: true, verbosity: 0 }).promise;
  const { items } = await (await doc.getPage(Number(n))).getTextContent();
  console.log(JSON.stringify({ pages: doc.numPages, words: items.map((i) => i.str).join(""), asked }));
  process.exit(0);
})();`;
function readPage(file, map, n) {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-map-"));
  try {
    fs.writeFileSync(path.join(at, "file"), file);
    if (map) fs.writeFileSync(path.join(at, "map"), map);
    const out = spawnSync(process.execPath, ["-e", script, path.join(at, "file"), map ? path.join(at, "map") : "none", String(n)], { encoding: "utf8", timeout: 30000, cwd: path.join(__dirname, "../..") });
    return JSON.parse(out.stdout.trim().split("\n").pop());
  } finally {
    fs.rmSync(at, { recursive: true, force: true });
  }
}

describe("the map of a PDF's pages", () => {
  let file;
  let map;
  beforeAll(async () => {
    file = await made(40);
    map = await mapOf(new Uint8Array(file));
  });

  it("opens any page for a small part of the file", () => {
    const without = readPage(file, null, 30);
    const withMap = readPage(file, map, 30);
    expect(withMap).toMatchObject({ pages: 40, words: "Article 30 of the code" });
    expect(without.words).toBe(withMap.words);
    expect(without.asked).toBeGreaterThan(file.length * 0.5);
    expect(withMap.asked).toBeLessThan(file.length * 0.15);
  }, 70000);

  it("leaves the file as it was, and is small beside it", () => {
    expect(map.length).toBeLessThan(file.length / 100);
    expect(map.toString("latin1")).toMatch(/^\n\d+ 0 obj\n[\s\S]*startxref\n\d+\n%%EOF\n$/);
  });

  it("gives none for a file cut short or not a PDF", async () => {
    expect(await mapOf(new Uint8Array(file.subarray(0, 5000)))).toBeNull();
    expect(await mapOf(new Uint8Array(Buffer.from("not a pdf, startxref 12")))).toBeNull();
  });
});
