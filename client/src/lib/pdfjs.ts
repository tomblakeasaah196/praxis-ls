/**
 * Lazy pdf.js loader.
 *
 * WHY IT IS SEPARATE. FileDrop used to preview a picked PDF in a sandboxed
 * `<iframe src="data:application/pdf;…">`. That never rendered in Chrome:
 * Helmet's default CSP is `object-src 'none'`, and Chrome's built-in PDF viewer
 * is a plugin subject to that directive — the interstitial is exactly
 * "This content is blocked. Contact the site owner to fix the issue." The empty
 * `sandbox=""` (added so a crafted file could not run script in the frame) also
 * disables plugins, and there is no sandbox token that turns them back on.
 *
 * pdf.js paints pages onto a `<canvas>`. No iframe, no plugin, no object-src,
 * and PDF JavaScript cannot execute (`isEvalSupported: false` at the call site).
 * The library is ~1 MB, so it is imported only when a PDF is actually previewed
 * and is left out of the `vendor` chunk (see ROUTE_LOCAL_VENDOR in
 * vite.config.ts) — a user who never picks a PDF never downloads it.
 *
 * The worker URL is a Vite `?url` asset so it is same-origin and satisfies
 * `script-src 'self'` / the worker-src fallback. A CDN worker would be refused.
 *
 * The `legacy` build is the same library with what older browsers lack
 * (`Promise.withResolvers` and the like), 30 kB more once gzipped. Without it
 * every preview is an error on an iPhone before iOS 17.4 and on Chrome before
 * 119, and the people who sign a document from a link choose their own phone.
 */
import type * as Pdfjs from "pdfjs-dist";
import { reportFailure } from "./fault-capture";

type PdfjsModule = typeof Pdfjs;

let cached: Promise<PdfjsModule> | null = null;

async function importPdfjs(): Promise<PdfjsModule> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}
let importer: () => Promise<PdfjsModule> = importPdfjs;

export function loadPdfjs(): Promise<PdfjsModule> {
  if (!cached) {
    cached = importer().catch((err) => {
      // A failed import must not be remembered: the memo used to keep the
      // rejected promise, so PDF preview stayed broken until a reload even
      // after the network came back (audit 08/12/2026). Forget it, report it.
      cached = null;
      reportFailure(err, { where: "pdfjs", kind: "chunk" });
      throw err;
    });
  }
  return cached;
}

/** Test-only: drop the memo so a suite can stub the next load. */
export function resetPdfjsLoader(): void {
  cached = null;
}

/** Test-only: stand in for the dynamic import. `null` restores the real one. */
export function __setPdfjsImporter(fn: (() => Promise<PdfjsModule>) | null): void {
  importer = fn ?? importPdfjs;
  cached = null;
}
