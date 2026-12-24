/**
 * PdfPreview — paint a local PDF onto a canvas so the operator can confirm
 * they picked the right scan, without going through Chrome's PDF plugin.
 *
 * The strip under FileDrop: one page at a time, small. The document itself,
 * page by page on its desk, is `PdfPages`, which "Expand preview" opens.
 * A render failure falls back to "Open in a new tab" — top-level navigation
 * of a blob URL is not subject to `object-src`, so that path still works even
 * if pdf.js itself cannot load.
 */
import * as React from "react";
import { loadPdfjs } from "@/lib/pdfjs";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import { openBlob, saveBlob } from "@/lib/save-blob";

/** How long "Rendering preview…" may show before it gives way to Open and
 *  Download (REC-02; `pdf-pages.tsx` says why eight seconds). */
const PREVIEW_STALL_MS = 8000;
/** The strip, in CSS pixels. */
const STRIP = { w: 280, h: 112 };

type PdfDocument = {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
    }) => {
      promise: Promise<void>;
      cancel: () => void;
    };
  }>;
  destroy: () => Promise<void> | void;
};

/** FileReader rather than `file.arrayBuffer()`: jsdom's File (and a few older
 *  WebViews) do not implement the promise API. */
function readAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.readAsArrayBuffer(file);
  });
}

export function PdfPreview({
  file,
  stallMs = PREVIEW_STALL_MS,
}: {
  file: File;
  /** Test seam: how long a render may take before Open and Download show. */
  stallMs?: number;
}) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const [page, setPage] = React.useState(1);
  const [pageCount, setPageCount] = React.useState(0);
  const [status, setStatus] = React.useState<
    "loading" | "ready" | "error" | "stalled"
  >("loading");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [file]);

  React.useEffect(() => {
    let live = true;
    let pdf: PdfDocument | null = null;
    let renderTask: { promise: Promise<void>; cancel: () => void } | null =
      null;

    async function draw() {
      setStatus("loading");
      setError(null);
      try {
        const pdfjs = await loadPdfjs();
        if (!live) return;
        const data = new Uint8Array(await readAsArrayBuffer(file));
        if (!live) return;
        const task = pdfjs.getDocument({
          data,
          isEvalSupported: false,
          useSystemFonts: true,
        });
        pdf = (await task.promise) as unknown as PdfDocument;
        if (!live) {
          await pdf.destroy();
          return;
        }
        const total = pdf.numPages || 1;
        setPageCount(total);
        const pageNum = Math.min(Math.max(1, page), total);
        const pdfPage = await pdf.getPage(pageNum);
        if (!live) return;

        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) {
          throw new Error("Canvas is not available in this browser.");
        }

        const unscaled = pdfPage.getViewport({ scale: 1 });
        const fit = Math.min(
          STRIP.w / unscaled.width,
          STRIP.h / unscaled.height,
        );
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({
          scale: Math.max(fit, 0.15) * dpr,
        });

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = `${viewport.width / dpr}px`;
        canvas.style.height = `${viewport.height / dpr}px`;

        renderTask = pdfPage.render({ canvasContext: ctx, viewport });
        await renderTask.promise;
        if (live) setStatus("ready");
      } catch (err) {
        if (!live) return;
        setStatus("error");
        setError(
          err instanceof Error && err.message
            ? err.message
            : tr("Could not render this PDF."),
        );
      }
    }

    void draw();
    // A render that never settles must not hold the page on "Rendering
    // preview…" for good. The render keeps going: if it lands late, the page
    // shows it.
    const stall = window.setTimeout(() => {
      if (live) setStatus((s) => (s === "loading" ? "stalled" : s));
    }, stallMs);
    return () => {
      live = false;
      window.clearTimeout(stall);
      try {
        renderTask?.cancel();
      } catch {
        /* @silent:teardown */
      }
      void pdf?.destroy();
    };
  }, [file, page, stallMs]);

  const fallback = (
    <div className="flex flex-wrap items-center justify-center gap-3">
      <button
        type="button"
        className="text-sm text-primary-ink underline"
        onClick={() => openBlob(file)}
      >
        {tr("Open in a New Tab")}
      </button>
      <button
        type="button"
        className="text-sm text-primary-ink underline"
        onClick={() => saveBlob(file, /\.pdf$/i.test(file.name) ? file.name : `${file.name || "document"}.pdf`)}
      >
        {tr("Download")}
      </button>
    </div>
  );

  return (
    <div className="flex w-full flex-col items-center gap-2">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={
          pageCount
            ? tv("PDF preview, page {{n}} of {{total}}", { n: Math.min(page, pageCount), total: pageCount })
            : tr("PDF preview")
        }
        className={cn(
          "max-h-28 max-w-full rounded-md bg-white",
          status !== "ready" && "hidden",
        )}
      />
      {status === "loading" && (
        <div className="flex h-28 w-full items-center justify-center rounded-md border text-sm text-muted-foreground">
          {tr("Rendering preview…")}
        </div>
      )}
      {status === "stalled" && (
        <div className="flex h-28 w-full flex-col items-center justify-center gap-2 rounded-md border px-3 text-center">
          <p className="text-sm text-muted-foreground">
            {tr("The preview is taking too long.")}
          </p>
          {fallback}
        </div>
      )}
      {status === "error" && (
        <div className="flex h-28 w-full flex-col items-center justify-center gap-2 rounded-md border px-3 text-center">
          <p className="text-sm text-muted-foreground">
            {error && /password|encrypted/i.test(error)
              ? tr("This PDF is password-protected, so it cannot be previewed here.")
              : tr("Could not render this PDF in the page.")}
          </p>
          {fallback}
        </div>
      )}
      {status === "ready" && pageCount > 1 && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <button
            type="button"
            className="underline disabled:no-underline disabled:opacity-40"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            {tr("Previous")}
          </button>
          <span className="num">
            {tv("Page {{n}} of {{total}}", { n: Math.min(page, pageCount), total: pageCount })}
          </span>
          <button
            type="button"
            className="underline disabled:no-underline disabled:opacity-40"
            disabled={page >= pageCount}
            onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
          >
            {tr("Next")}
          </button>
        </div>
      )}
    </div>
  );
}
