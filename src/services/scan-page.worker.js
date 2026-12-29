/**
 * The thread that draws the pages of a scan to be read (scan-page.js). It keeps
 * the last PDF open: a scan is read a page at a time, for minutes.
 *
 * Two pictures of a page go back, one byte a pixel. `grey` is the page as the
 * eye sees it. `light` takes each pixel's brightest colour: black ink stays
 * black, and the blue of a stamp over it fades.
 */
"use strict";

const { parentPort } = require("worker_threads");
const { createCanvas } = require("@napi-rs/canvas");

let pdfjs = null;
let open = { key: null, doc: null };

/** Dots an inch the reading program was taught on. */
const DPI = 300;
/** The longer side of a page: a business card is drawn larger than life, a poster smaller. */
const LONGEST = [2600, 4600];

async function documentOf(key, pdf) {
  if (open.key === key) return open.doc;
  if (!pdf) return null;
  if (open.doc) await open.doc.destroy();
  open = { key: null, doc: null };
  // ESM only since version 4, and the build Node runs (see signatures/barcode.js).
  pdfjs = pdfjs || await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: pdf, isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  open = { key, doc };
  return doc;
}

async function draw({ key, pdf, n }) {
  const doc = await documentOf(key, pdf);
  if (!doc) return { need: true };
  const page = await doc.getPage(n);
  const one = page.getViewport({ scale: 1 });
  const long = Math.max(one.width, one.height);
  const scale = Math.min(LONGEST[1], Math.max(LONGEST[0], (long * DPI) / 72)) / long;
  const viewport = page.getViewport({ scale });
  const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  page.cleanup();
  const rgba = canvas.data();
  const size = canvas.width * canvas.height;
  const grey = new Uint8Array(size);
  const light = new Uint8Array(size);
  for (let i = 0, j = 0; i < size; i += 1, j += 4) {
    const r = rgba[j];
    const g = rgba[j + 1];
    const b = rgba[j + 2];
    grey[i] = (r * 77 + g * 150 + b * 29) >> 8;
    light[i] = r > g ? (r > b ? r : b) : (g > b ? g : b);
  }
  return { width: canvas.width, height: canvas.height, dpi: Math.round(scale * 72), grey, light };
}

parentPort.on("message", ({ id, ...job }) => {
  draw(job).then(
    (out) => parentPort.postMessage({ id, out }, out.need ? [] : [out.grey.buffer, out.light.buffer]),
    (err) => parentPort.postMessage({ id, error: err.message }),
  );
});
