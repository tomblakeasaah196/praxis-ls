/**
 * PdfPages — a PDF shown the way a desktop PDF reader shows it: every page,
 * white, on a desk, with zoom, "Page 2 of 5" and print.
 *
 * Built for the document View page (`document-view.tsx`), which shows the
 * document exactly as it prints (owner, 16/12/2026) instead of redrawing it,
 * and used by every preview since 22/12/2026 (`document-preview.tsx`): real
 * margins, real page breaks, on a phone the sheet scaled down whole. pdf.js
 * paints the pages onto canvases, for the reasons `lib/pdfjs.ts` gives:
 * Chrome's own viewer is a plugin our CSP blocks. Over each canvas lies the
 * page's own text, invisible, so it can be selected, copied and read aloud.
 *
 * Pages render when they come near the screen, and again only while they are
 * near it, so a twelve-page contract costs what the reader looks at. The picture
 * comes first; its words follow when the browser has nothing better to do
 * (`lib/pdf-text.ts`). A newer PDF replaces the one on screen only when it is
 * ready to be shown, so an editor's preview never goes blank between two edits
 * and the reader keeps their place. Print paints every page as an image into a
 * print-only layer and prints that, so the paper is the PDF's pages, not this
 * screen.
 *
 * The website shows the same pages as pictures the server draws, so a client
 * downloads no PDF reader (`public-web/src/components/document-pages.tsx`).
 */
import * as React from "react";
import { printPages, readBlob, type PdfDoc, type PdfPage, type PdfViewport } from "@/lib/pdf-print";
import { loadPdfjs } from "@/lib/pdfjs";
import { clearWords, layWords } from "@/lib/pdf-text";
import { cn } from "@/lib/cn";
import { tr } from "@/lib/i18n";
import { percentFmt } from "@/lib/format";
import { openBlob, saveBlob } from "@/lib/save-blob";
import { Button } from "@/components/ui/button";
import { ChevronIcon, PlusIcon } from "@/components/ui/icons";

/** An area of a page that opens something, in shares of the page (0 to 1). */
type Mark = { key: string; x: number; y: number; w: number; h: number };
type Shown = { doc: PdfDoc; sizes: { w: number; h: number }[]; marks: Mark[][] };

/**
 * Links in the PDF that are buttons in the app: the contract editor prints
 * every merged value as one (`previewLinks` in packages/shared), so
 * the quickest way from "this is wrong" to the input that fixes it is a click.
 */
export type PdfLinks = {
  /** What such a link starts with; the rest is its key. */
  prefix: string;
  label: string;
  onOpen: (key: string) => void;
  /** The one being edited: outlined, and brought into view when it changes. */
  active?: string | null;
};

/** Why the pages are not there, in words the reader can act on; pdf.js speaks to developers. */
export function whyNot(err: unknown): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "PasswordException") return tr("This PDF is locked with a password. Download it to open it.");
  if (name === "InvalidPDFException") return tr("This file is damaged or is not a PDF, so its pages cannot be shown.");
  return tr("This document could not be shown.");
}

/** pdf.js draws 1 point as 1 CSS pixel; a printed page at 100% is 96/72 of that. */
const ACTUAL = 96 / 72;
/**
 * How long "Preparing the page…" may show once the file is here before the
 * reader is told, and offered the file itself (REC-02: a CV sat on that line
 * for good when pdf.js never answered). Past any honest wait on a phone, and
 * short enough that nobody has given up on the page. The pages still show if
 * they come late.
 */
const LATE_MS = 8000;
const MIN = 0.5;
const MAX = 3;
const STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
/** Fit Width never blows a page up past this on a very wide screen. */
const FIT_CAP = 1.6;
/** A preview opens no larger than the paper itself, so the sheet is seen and not only its heading. */
export const PAPER_SIZE = 1;
/** The desk around the pages, each side: narrower on a phone. */
const PHONE_GUTTER = 10;
const gutterOf = (width: number) => (width > 0 && width < 560 ? PHONE_GUTTER : 24);
/**
 * Canvas pixels per screen pixel. Never fewer than two: at one, on an ordinary
 * office screen, the figures' dotted zero closed up and 165 000 read as
 * 165 900. And more on a phone, where a whole A4 sheet is a few centimetres
 * wide and is read by pinching into it.
 */
const sharpness = (w: number) => Math.min(4000 / w, Math.max(window.devicePixelRatio || 1, 2, 1200 / w));

export type PdfPagesHandle = { print: () => Promise<void> };

/** Step to the next zoom stop above or below the current scale (in "actual size" units). */
function step(actual: number, dir: 1 | -1): number {
  const next = dir > 0 ? STEPS.find((s) => s > actual + 0.001) : [...STEPS].reverse().find((s) => s < actual - 0.001);
  return Math.min(MAX, Math.max(MIN, next ?? actual));
}

export const PdfPages = React.forwardRef<
  PdfPagesHandle,
  {
    /** The PDF bytes; null while the first ones are fetched. */
    blob: Blob | null;
    /** Names the pages for a screen reader: "Invoice FAC-1, page 2". */
    title: string;
    className?: string;
    links?: PdfLinks;
    /** The largest Fit Width goes, as a share of the printed size. */
    fitCap?: number;
    /** Laid over the pages, top right: "Updating…". */
    note?: React.ReactNode;
    /** A stored file, to open or save as it is where its pages do not show. */
    file?: { name: string; openLabel?: string };
    /** Open these pages in the reader, over the whole screen (components/reader). */
    onFullScreen?: () => void;
    /** Test seam. */
    lateMs?: number;
  }
>(function PdfPages({ blob, title, className, links, fitCap = FIT_CAP, note, file, onFullScreen, lateMs = LATE_MS }, ref) {
  const desk = React.useRef<HTMLDivElement>(null);
  const [shown, setShown] = React.useState<Shown | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [late, setLate] = React.useState(false);
  const [width, setWidth] = React.useState(0);
  /** null = Fit Width; otherwise a scale in "actual size" units (1 = 100%). */
  const [zoom, setZoom] = React.useState<number | null>(null);
  const [current, setCurrent] = React.useState(1);
  const prefix = links?.prefix;

  // Load the document and every page's size, so the desk lays out before any
  // page is painted and nothing jumps as they arrive. What is on screen stays
  // there until the new one is ready.
  React.useEffect(() => {
    if (!blob) {
      setShown(null);
      setFailed(null);
      setCurrent(1);
      return;
    }
    let live = true;
    let loaded: PdfDoc | null = null;
    (async () => {
      try {
        const pdfjs = await loadPdfjs();
        const data = new Uint8Array(await readBlob(blob));
        loaded = (await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true })
          .promise) as unknown as PdfDoc;
        const next: Shown = { doc: loaded, sizes: [], marks: [] };
        for (let n = 1; n <= loaded.numPages; n += 1) {
          const page = await loaded.getPage(n);
          const v = page.getViewport({ scale: 1 });
          next.sizes.push({ w: v.width, h: v.height });
          next.marks.push(prefix ? await marksOf(page, v, prefix) : []);
        }
        if (!live) return void loaded.destroy();
        setFailed(null);
        setShown(next);
        setCurrent((n) => Math.min(n, next.doc.numPages));
      } catch (err) {
        void loaded?.destroy();
        if (live) setFailed(whyNot(err));
      }
    })();
    return () => {
      live = false;
    };
  }, [blob, prefix]);

  React.useEffect(() => {
    setLate(false);
    if (!blob) return;
    const timer = window.setTimeout(() => setLate(true), lateMs);
    return () => window.clearTimeout(timer);
  }, [blob, lateMs]);

  // The one replaced, and the last one, give their memory back.
  React.useEffect(() => () => void shown?.doc.destroy(), [shown]);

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

  const doc = shown?.doc || null;
  const sizes = shown?.sizes || [];
  const gutter = gutterOf(width);
  const widest = sizes.reduce((m, s) => Math.max(m, s.w), 0) || 595;
  const fit = width > 0 ? Math.min(fitCap * ACTUAL, Math.max(0.3, (width - gutter * 2) / widest)) : ACTUAL;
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
    if (el && target) el.scrollTo({ top: target.offsetTop - gutter / 2, behavior: "smooth" });
    setCurrent(n);
  }

  // The value being edited comes into view when the editor moves to it, and
  // not again when the pages are printed anew: that is the reader's place.
  const active = links?.active || null;
  const marks = React.useRef<Mark[][]>([]);
  marks.current = shown?.marks || [];
  React.useEffect(() => {
    const el = desk.current;
    if (!active || !el) return;
    const at = marks.current.findIndex((page) => page.some((m) => m.key === active));
    const page = at < 0 ? null : el.querySelector<HTMLElement>(`[data-pdf-page="${at + 1}"]`);
    if (!page) return;
    const mark = marks.current[at].find((m) => m.key === active) as Mark;
    el.scrollTo({ top: page.offsetTop + mark.y * page.offsetHeight - el.clientHeight / 2, behavior: "smooth" });
  }, [active]);

  React.useImperativeHandle(ref, () => ({ print: () => (doc ? printPages(doc, title) : Promise.resolve()) }), [doc, title]);

  const total = doc?.numPages || 0;
  const tool =
    "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-[rgb(var(--ink)/0.08)] hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

  return (
    <div className={cn("relative flex min-h-0 flex-col overflow-hidden rounded-xl border border-line", className)}>
      <div
        role="toolbar"
        aria-label={tr("Document View")}
        className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-card px-2 py-1.5"
      >
        <div className="flex items-center gap-1">
          {total > 1 && (
            <button
              type="button"
              className={tool}
              disabled={current <= 1}
              onClick={() => goTo(current - 1)}
              aria-label={tr("Previous Page")}
              title={tr("Previous Page")}
            >
              <ChevronIcon width={16} height={16} className="rotate-90" />
            </button>
          )}
          <span className="num min-w-[84px] whitespace-nowrap text-center text-[13px] text-muted-foreground" aria-live="polite">
            {total ? tr("Page {n} of {total}").replace("{n}", String(current)).replace("{total}", String(total)) : ""}
          </span>
          {total > 1 && (
            <button
              type="button"
              className={tool}
              disabled={current >= total}
              onClick={() => goTo(current + 1)}
              aria-label={tr("Next Page")}
              title={tr("Next Page")}
            >
              <ChevronIcon width={16} height={16} className="-rotate-90" />
            </button>
          )}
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
          <span className="num w-12 text-center text-[13px] text-muted-foreground">{doc ? percentFmt(percent) : ""}</span>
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
          {/* On a phone only once the page is zoomed: there it opens fitted, and the bar is one row. */}
          {(zoom !== null || gutter > PHONE_GUTTER) && (
            <button
              type="button"
              className={cn(tool, zoom === null && "text-foreground")}
              disabled={!doc}
              aria-pressed={zoom === null}
              onClick={() => setZoom(null)}
            >
              {tr("Fit Width")}
            </button>
          )}
          {onFullScreen && (
            <Button size="sm" variant="outline" disabled={!doc} onClick={onFullScreen} className="ml-1">
              {tr("Full Screen")}
            </Button>
          )}
        </div>
      </div>

      {note ? <div className="absolute right-3 top-14 z-10">{note}</div> : null}
      <div
        ref={desk}
        onScroll={onScroll}
        className="relative min-h-0 flex-1 overflow-auto bg-[rgb(var(--ink)/0.07)]"
        tabIndex={0}
        aria-label={title}
      >
        {blob && !doc && (failed || late) ? (
          <div className="mx-auto max-w-md px-6 py-16 text-center text-sm text-muted-foreground">
            <p>{failed || tr("The preview is taking too long.")}</p>
            {file && (
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" variant="outline" onClick={() => openBlob(blob)}>
                  {file.openLabel || tr("Open in a New Tab")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => saveBlob(blob, /\.pdf$/i.test(file.name) ? file.name : `${file.name}.pdf`)}>
                  {tr("Download")}
                </Button>
              </div>
            )}
          </div>
        ) : !doc ? (
          <PageSkeleton />
        ) : (
          <div className="flex min-w-fit flex-col items-center gap-4" style={{ padding: gutter }}>
            {sizes.map((s, i) => (
              <Page
                key={i}
                doc={doc}
                n={i + 1}
                size={s}
                width={Math.round(s.w * scale)}
                marks={shown?.marks[i] || NONE}
                links={links}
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

const NONE: Mark[] = [];

/** The areas of a page whose link starts with `prefix`. */
async function marksOf(page: PdfPage, v: PdfViewport, prefix: string): Promise<Mark[]> {
  const found = page.getAnnotations ? await page.getAnnotations() : [];
  return found.flatMap((a) => {
    if (a.subtype !== "Link" || !a.rect || !a.url?.startsWith(prefix) || !v.convertToViewportRectangle) return [];
    const [x1, y1, x2, y2] = v.convertToViewportRectangle(a.rect);
    return [{
      key: decodeURIComponent(a.url.slice(prefix.length)),
      x: Math.min(x1, x2) / v.width,
      y: Math.min(y1, y2) / v.height,
      w: Math.abs(x2 - x1) / v.width,
      h: Math.abs(y2 - y1) / v.height,
    }];
  });
}

/**
 * An A4-shaped placeholder while the document is prepared. Its words are at the
 * top of the sheet: under it they were below the fold, and a quotation on its
 * way read as one that cannot be shown (QUO-13).
 */
function PageSkeleton() {
  return (
    <div className="flex justify-center px-6 py-6" aria-busy="true">
      <div className="relative aspect-[210/297] w-full max-w-[760px]">
        <div className="absolute inset-0 animate-pulse rounded-sm bg-[rgb(var(--ink)/0.06)] shadow-sm" />
        <p role="status" className="relative px-6 pt-16 text-center text-sm text-muted-foreground">{tr("Preparing the page…")}</p>
      </div>
    </div>
  );
}

/** One page: sized at once, drawn while it is near the screen. */
function Page({
  doc,
  n,
  size,
  width,
  marks,
  links,
  label,
  root,
}: {
  doc: PdfDoc;
  n: number;
  /** The page's own size, in points. */
  size: { w: number; h: number };
  /** On screen: whole pixels, so the picture is never stretched by a fraction and blurred. */
  width: number;
  marks: Mark[];
  links?: PdfLinks;
  label: string;
  root: React.RefObject<HTMLDivElement>;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const words = React.useRef<HTMLDivElement>(null);
  const [near, setNear] = React.useState(n <= 2);
  /** What the picture and the words on it were made from. */
  const drawn = React.useRef<{ doc: PdfDoc; width: number } | null>(null);
  const said = React.useRef<PdfDoc | null>(null);
  const scale = width / size.w;
  const height = Math.round(size.h * scale);

  React.useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") return setNear(true);
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), {
      root: root.current,
      rootMargin: "600px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  React.useEffect(() => {
    if (!near) {
      // Out of sight, and printed anew since: what it shows is no longer what
      // the paper says. Blank until somebody comes back to it, like a page
      // nobody has seen yet.
      if (drawn.current && drawn.current.doc !== doc) {
        if (canvas.current) canvas.current.width = canvas.current.height = 0;
        if (words.current) clearWords(words.current);
        drawn.current = said.current = null;
      }
      return;
    }
    if (drawn.current?.doc === doc && drawn.current.width === width && said.current === doc) return;
    let live = true;
    let task: { promise: Promise<void>; cancel: () => void } | null = null;
    // A zoom changes the scale many times a second; paint the one it settles on.
    const timer = window.setTimeout(async () => {
      try {
        const page = await doc.getPage(n);
        if (drawn.current?.doc !== doc || drawn.current.width !== width) {
          // Painted aside, then shown whole: the page before it never blinks out.
          const aside = document.createElement("canvas");
          const ctx = aside.getContext("2d");
          if (!live || !ctx) return;
          const sharp = sharpness(width);
          const viewport = page.getViewport({ scale: scale * sharp });
          aside.width = Math.round(width * sharp);
          aside.height = Math.round(height * sharp);
          task = page.render({ canvasContext: ctx, viewport });
          await task.promise;
          const c = canvas.current;
          if (!live || !c) return;
          c.width = aside.width;
          c.height = aside.height;
          c.getContext("2d")?.drawImage(aside, 0, 0);
          drawn.current = { doc, width };
        }
        // The words of this paper are laid once: a zoom only scales them.
        if (said.current === doc || !page.getTextContent) return;
        const text = await page.getTextContent();
        if (!live || !words.current) return;
        await layWords(words.current, text, page.getViewport({ scale }), () => live);
        if (live) said.current = doc;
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
  }, [doc, n, scale, width, height, near]);

  return (
    <div
      ref={box}
      data-pdf-page={n}
      role="group"
      aria-label={label}
      className="relative shrink-0 bg-white shadow-[0_1px_3px_rgb(0_0_0/0.18),0_8px_24px_rgb(0_0_0/0.12)]"
      style={{ width, height }}
    >
      <canvas ref={canvas} aria-hidden className="block h-full w-full" />
      {/* The page's own words, over it and unseen: to select, copy and read aloud. pdf.js sizes them from `--scale-factor`. */}
      <div
        ref={words}
        style={{ "--scale-factor": scale } as React.CSSProperties}
        className="absolute inset-0 overflow-hidden leading-none [&_:is(span,br)]:absolute [&_:is(span,br)]:origin-top-left [&_:is(span,br)]:cursor-text [&_:is(span,br)]:whitespace-pre [&_:is(span,br)]:text-transparent [&_::selection]:bg-primary/25"
      />
      {links &&
        marks.map((m, i) => (
          <button
            key={`${m.key}:${i}`}
            type="button"
            aria-label={links.label}
            title={links.label}
            onClick={() => links.onOpen(m.key)}
            className={cn(
              "absolute rounded-[2px] outline-offset-2 hover:outline-dashed hover:outline-1 hover:outline-black/40",
              m.key === links.active && "outline outline-2 outline-primary",
            )}
            style={{ left: `${m.x * 100}%`, top: `${m.y * 100}%`, width: `${m.w * 100}%`, height: `${m.h * 100}%` }}
          />
        ))}
    </div>
  );
}

export default PdfPages;
