/**
 * Print a PDF, page by page. Used by the PDF on screen, and by a record that
 * prints its document without showing it first.
 */
import { tr } from "@/lib/i18n";
import { loadPdfjs } from "@/lib/pdfjs";
import type { PdfText } from "@/lib/pdf-text";

/** The parts of a pdf.js document we use. */
export type PdfViewport = {
  width: number;
  height: number;
  convertToViewportRectangle?: (rect: number[]) => number[];
};
export type PdfPage = {
  getViewport: (o: { scale: number }) => PdfViewport;
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }) => {
    promise: Promise<void>;
    cancel: () => void;
  };
  getAnnotations?: () => Promise<{ subtype?: string; url?: string; rect?: number[] }[]>;
  getTextContent?: () => Promise<PdfText>;
};
export type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; destroy: () => Promise<void> | void };

/** The file's bytes. FileReader where there is no `arrayBuffer()`: jsdom's own blobs, and a few older WebViews. */
export function readBlob(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error(tr("This document could not be read.")));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Print the PDF's own pages. Each page is painted as an image into a layer the
 * print stylesheet shows and the screen never does, and the browser's print
 * dialog prints that: the paper is the document, not the app around it.
 */
export async function printPages(doc: PdfDoc, title: string): Promise<void> {
  const layer = document.createElement("div");
  layer.id = "praxis-print-pages";
  layer.setAttribute("aria-hidden", "true");
  const style = document.createElement("style");
  style.textContent =
    "@media screen{#praxis-print-pages{display:none}}" +
    "@media print{body>*:not(#praxis-print-pages){display:none!important}" +
    "#praxis-print-pages{display:block}#praxis-print-pages img{display:block;width:100%;break-after:page}" +
    "#praxis-print-pages img:last-child{break-after:auto}@page{margin:0}}";
  const urls: string[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n += 1) {
      const page = await doc.getPage(n);
      // 150 dpi: sharp on paper, light enough for a twenty-page contract.
      const viewport = page.getViewport({ scale: 150 / 72 });
      const c = document.createElement("canvas");
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      const ctx = c.getContext("2d");
      if (!ctx) continue;
      await page.render({ canvasContext: ctx, viewport }).promise;
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
      if (!blob) continue;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      const img = document.createElement("img");
      img.src = url;
      img.alt = `${title}, ${n}`;
      layer.appendChild(img);
    }
    document.head.appendChild(style);
    document.body.appendChild(layer);
    await Promise.all(
      Array.from(layer.querySelectorAll("img")).map((img) =>
        img.complete ? Promise.resolve() : new Promise((r) => { img.onload = r; img.onerror = r; }),
      ),
    );
    window.print();
  } finally {
    // `print()` returns once the dialog closes in every current browser.
    layer.remove();
    style.remove();
    urls.forEach((u) => URL.revokeObjectURL(u));
  }
}

/** Print a PDF that is not on screen: a record's document, from the record itself. */
export async function printPdf(blob: Blob, title: string): Promise<void> {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await readBlob(blob));
  const doc = (await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true }).promise) as unknown as PdfDoc;
  try {
    await printPages(doc, title);
  } finally {
    void doc.destroy();
  }
}
