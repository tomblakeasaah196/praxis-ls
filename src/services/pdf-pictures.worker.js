/**
 * The thread that draws a PDF's pages (pdf-pictures.js). One message in, one
 * out: the pixels go back as they are, and the caller makes the picture file.
 */
"use strict";

const { parentPort } = require("worker_threads");
const { createCanvas } = require("@napi-rs/canvas");

let pdfjs = null;

/** A page's words in reading order, a line per printed line. A title set in spaced letters is a word again. */
const wordsOf = (items) => items.map((i) => (i.str || "") + (i.hasEOL ? "\n" : "")).join("")
  .replace(/^\S(?: \S){3,}$/gm, (line) => line.replace(/ /g, "")).replace(/\n{3,}/g, "\n\n").trim();

async function draw({ pdf, width, max }) {
  // ESM only since version 4, and the build Node runs (see signatures/barcode.js).
  pdfjs = pdfjs || await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: pdf, isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= Math.min(doc.numPages, max); n += 1) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
      const canvas = createCanvas(Math.round(viewport.width), Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      pages.push({
        width: canvas.width,
        height: canvas.height,
        text: wordsOf((await page.getTextContent()).items),
        pixels: Uint8Array.from(canvas.data()),
      });
    }
    return { total: doc.numPages, pages };
  } finally {
    await doc.destroy();
  }
}

parentPort.on("message", ({ id, ...job }) => {
  draw(job).then(
    (drawn) => parentPort.postMessage({ id, drawn }, drawn.pages.map((p) => p.pixels.buffer)),
    (err) => parentPort.postMessage({ id, error: err.message }),
  );
});
