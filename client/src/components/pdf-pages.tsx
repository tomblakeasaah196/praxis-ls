/**
 * PdfPages — a PDF shown the way a desktop PDF reader shows it: every page,
 * white, on a desk, with zoom, "Page 2 of 5" and print.
 *
 * Built for the document View page (`document-view.tsx`), which shows the
 * document exactly as it prints (owner, 16/12/2026) instead of redrawing it.
 * pdf.js paints the pages onto canvases, for the reasons `lib/pdfjs.ts` gives:
 * Chrome's own viewer is a plugin our CSP blocks.
 *
 * Pages render when they come near the screen, so a twelve-page contract costs
 * what the reader looks at. Print paints every page as an image into a print-only
 * layer and prints that, so the paper is the PDF's pages, not this screen.
 */
import * as React from "react";
import { loadPdfjs } from "@/lib/pdfjs";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { ChevronIcon, PlusIcon } from "@/components/ui/icons";

/** The parts of a pdf.js document this file uses. */
type PdfPage = {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }) => {
    promise: Promise<void>;
    cancel: () => void;
  };
};
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; destroy: () => Promise<void> | void };

/** pdf.js draws 1 point as 1 CSS pixel; a printed page at 100% is 96/72 of that. */
const ACTUAL = 96 / 72;
const MIN = 0.5;
const MAX = 3;
const STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
/** Fit Width never blows a page up past this on a very wide screen. */
const FIT_CAP = 1.6;
/** Space around the pages on the desk, each side. */
const GUTTER = 24;

export type PdfPagesHandle = { print: () => Promise<void> };

/** Step to the next zoom stop above or below the current scale (in "actual size" units). */
function step(actual: number, dir: 1 | -1): number {
  const next = dir > 0 ? STEPS.find((s) => s > actual + 0.001) : [...STEPS].reverse().find((s) => s < actual - 0.001);
  return Math.min(MAX, Math.max(MIN, next ?? actual));
}

export const PdfPages = React.forwardRef<
  PdfPagesHandle,
  {
    /** The PDF bytes; null while they are fetched. A new blob reloads the document. */
    blob: Blob | null;
    /** Names the pages for a screen reader: "Invoice FAC-1, page 2". */
    title: string;
    className?: string;
  }
>(function PdfPages({ blob, title, className }, ref) {
  const desk = React.useRef<HTMLDivElement>(null);
  const [doc, setDoc] = React.useState<PdfDoc | null>(null);
  const [sizes, setSizes] = React.useState<{ w: number; h: number }[]>([]);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [width, setWidth] = React.useState(0);
  /** null = Fit Width; otherwise a scale in "actual size" units (1 = 100%). */
  const [zoom, setZoom] = React.useState<number | null>(null);
  const [current, setCurrent] = React.useState(1);

  // Load the document and every page's size, so the desk lays out before any
  // page is painted and nothing jumps as they arrive.
  React.useEffect(() => {
    let live = true;
    let loaded: PdfDoc | null = null;
    setDoc(null);
    setSizes([]);
    setFailed(null);
    if (!blob) return;
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        const data = new Uint8Array(await readBlob(blob));
        loaded = (await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true })
          .promise) as unknown as PdfDoc;
        const all: { w: number; h: number }[] = [];
        for (let n = 1; n <= loaded.numPages; n += 1) {
          const v = (await loaded.getPage(n)).getViewport({ scale: 1 });
          all.push({ w: v.width, h: v.height });
        }
        if (!live) return;
        setSizes(all);
        setDoc(loaded);
        setCurrent(1);
      } catch (err) {
        if (live) setFailed(err instanceof Error && err.message ? err.message : tr("This document could not be shown."));
      }
    })();
    return () => {
      live = false;
      void loaded?.destroy();
    };
  }, [blob]);

  // The desk's width decides Fit Width.
  React.useEffect(() => {
    const el = desk.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const widest = sizes.reduce((m, s) => Math.max(m, s.w), 0) || 595;
  const fit = width > 0 ? Math.min(FIT_CAP * ACTUAL, Math.max(0.3, (width - GUTTER * 2) / widest)) : ACTUAL;
  const scale = zoom === null ? fit : zoom * ACTUAL;
  const percent = Math.round((scale / ACTUAL) * 100);

  // Which page is in view: the last one whose top has passed a third of the desk.
  const onScroll = React.useCallback(() => {
    const el = desk.current;
    if (!el) return;
    const line = el.scrollTop + el.clientHeight / 3;
    const pages = el.querySelectorAll<HTMLElement>("[data-pdf-page]");
    let at = 1;
    pages.forEach((p, i) => {
      if (p.offsetTop <= line) at = i + 1;
    });
    setCurrent(at);
  }, []);

  function goTo(n: number) {
    const el = desk.current;
    const target = el?.querySelector<HTMLElement>(`[data-pdf-page="${n}"]`);
    if (el && target) el.scrollTo({ top: target.offsetTop - GUTTER / 2, behavior: "smooth" });
    setCurrent(n);
  }

  React.useImperativeHandle(ref, () => ({ print: () => (doc ? printPages(doc, title) : Promise.resolve()) }), [doc, title]);

  const total = doc?.numPages || 0;
  const tool =
    "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-[rgb(var(--ink)/0.08)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border border-line", className)}>
      <div
        role="toolbar"
        aria-label={tr("Document View")}
        className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-card px-2 py-1.5"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={tool}
            disabled={!doc || current <= 1}
            onClick={() => goTo(current - 1)}
            aria-label={tr("Previous Page")}
            title={tr("Previous Page")}
          >
            <ChevronIcon width={16} height={16} className="rotate-90" />
          </button>
          <span className="num min-w-[88px] text-center text-[13px] text-muted-foreground" aria-live="polite">
            {total ? tr("Page {n} of {total}").replace("{n}", String(current)).replace("{total}", String(total)) : ""}
          </span>
          <button
            type="button"
            className={tool}
            disabled={!doc || current >= total}
            onClick={() => goTo(current + 1)}
            aria-label={tr("Next Page")}
            title={tr("Next Page")}
          >
            <ChevronIcon width={16} height={16} className="-rotate-90" />
          </button>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={tool}
            disabled={!doc || scale / ACTUAL <= MIN + 0.001}
            onClick={() => setZoom(step(scale / ACTUAL, -1))}
            aria-label={tr("Zoom Out")}
            title={tr("Zoom Out")}
          >
            <span aria-hidden className="text-base leading-none">−</span>
          </button>
          <span className="num w-12 text-center text-[13px] text-muted-foreground">{doc ? `${percent}%` : ""}</span>
          <button
            type="button"
            className={tool}
            disabled={!doc || scale / ACTUAL >= MAX - 0.001}
            onClick={() => setZoom(step(scale / ACTUAL, 1))}
            aria-label={tr("Zoom In")}
            title={tr("Zoom In")}
          >
            <PlusIcon width={15} height={15} />
          </button>
          <button
            type="button"
            className={cn(tool, zoom === null && "text-foreground")}
            disabled={!doc}
            aria-pressed={zoom === null}
            onClick={() => setZoom(null)}
          >
            {tr("Fit Width")}
          </button>
        </div>
      </div>

      <div
        ref={desk}
        onScroll={onScroll}
        className="relative min-h-0 flex-1 overflow-auto bg-[rgb(var(--ink)/0.07)]"
        tabIndex={0}
        aria-label={title}
      >
        {failed ? (
          <div className="mx-auto max-w-md px-6 py-16 text-center text-sm text-muted-foreground">{failed}</div>
        ) : !doc ? (
          <PageSkeleton />
        ) : (
          <div className="flex min-w-fit flex-col items-center gap-4" style={{ padding: GUTTER }}>
            {sizes.map((s, i) => (
              <Page
                key={i}
                doc={doc}
                n={i + 1}
                w={s.w * scale}
                h={s.h * scale}
                scale={scale}
                label={`${title}, ${tr("Page {n} of {total}").replace("{n}", String(i + 1)).replace("{total}", String(total))}`}
                root={desk}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
});

/** FileReader rather than `blob.arrayBuffer()`: jsdom and a few older WebViews lack the promise API. */
function readBlob(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error(tr("This document could not be read.")));
    reader.readAsArrayBuffer(blob);
  });
}

/** An A4-shaped placeholder while the document is prepared. */
function PageSkeleton() {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-6" aria-busy="true">
      <div className="aspect-[210/297] w-full max-w-[760px] animate-pulse rounded-sm bg-[rgb(var(--ink)/0.06)] shadow-sm" />
      <p className="text-[13px] text-muted-foreground">{tr("Preparing the document…")}</p>
    </div>
  );
}

/** One page: sized at once, painted when it comes near the screen. */
function Page({
  doc,
  n,
  w,
  h,
  scale,
  label,
  root,
}: {
  doc: PdfDoc;
  n: number;
  w: number;
  h: number;
  scale: number;
  label: string;
  root: React.RefObject<HTMLDivElement>;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const [near, setNear] = React.useState(n <= 2);

  React.useEffect(() => {
    const el = box.current;
    if (!el || near || typeof IntersectionObserver === "undefined") {
      if (typeof IntersectionObserver === "undefined") setNear(true);
      return;
    }
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), {
      root: root.current,
      rootMargin: "600px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [near, root]);

  React.useEffect(() => {
    if (!near) return;
    let live = true;
    let task: { promise: Promise<void>; cancel: () => void } | null = null;
    // A zoom changes the scale many times a second; paint the one it settles on.
    const timer = window.setTimeout(async () => {
      try {
        const page = await doc.getPage(n);
        const c = canvas.current;
        const ctx = c?.getContext("2d");
        if (!live || !c || !ctx) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: scale * dpr });
        c.width = Math.floor(viewport.width);
        c.height = Math.floor(viewport.height);
        task = page.render({ canvasContext: ctx, viewport });
        await task.promise;
      } catch {
        /* @silent:teardown a render cancelled by the next zoom or by leaving the page */
      }
    }, 60);
    return () => {
      live = false;
      window.clearTimeout(timer);
      try {
        task?.cancel();
      } catch {
        /* @silent:teardown */
      }
    };
  }, [doc, n, scale, near]);

  return (
    <div
      ref={box}
      data-pdf-page={n}
      role="img"
      aria-label={label}
      className="relative shrink-0 bg-white shadow-[0_1px_3px_rgb(0_0_0/0.18),0_8px_24px_rgb(0_0_0/0.12)]"
      style={{ width: w, height: h }}
    >
      <canvas ref={canvas} className="block h-full w-full" />
    </div>
  );
}

/**
 * Print the PDF's own pages. Each page is painted as an image into a layer the
 * print stylesheet shows and the screen never does, and the browser's print
 * dialog prints that: the paper is the document, not the app around it.
 */
async function printPages(doc: PdfDoc, title: string): Promise<void> {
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

export default PdfPages;
