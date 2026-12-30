/**
 * The pages of the reader, on their desk.
 *
 * A code of laws has two thousand pages, so only those near the screen exist:
 * each is placed from the sizes known so far (every page is taken for the size
 * of the first until it is opened), and gives its memory back when it leaves.
 * The reader's place is a page and how far down it, never a number of pixels:
 * a zoom, a turned phone or a page that proves to be wider keeps them on the
 * same line.
 *
 * On a dark page the paper is the desk's own dark colour and the ink is light:
 * the picture of the page is inverted and laid over the paper with `screen`,
 * as it is laid with `multiply` on white. What is found is drawn between the
 * two, so the words stay sharp over it.
 */
import * as React from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfjs } from "@/lib/pdfjs";
import { cn } from "@/lib/cn";
import { tr, tv } from "@/lib/i18n";
import type { Highlight, ScanWord } from "@/lib/reading-api";
import { reportFailure } from "@/lib/fault-capture";
import { boxesOf, isPicture, layWords, type Box, type Run } from "./words";

/** pdf.js draws 1 point as 1 CSS pixel; a printed page at 100% is 96/72 of that. */
export const ACTUAL = 96 / 72;
/** Fit Width never blows a page up past this on a wide screen. */
const FIT_CAP = 1.15 * ACTUAL;
const GAP = 16;
const gutterOf = (width: number) => (width < 640 ? 10 : 24);
/** Canvas pixels per screen pixel, as `pdf-pages.tsx`, within what a phone's canvas may hold. */
const sharpness = (w: number) => Math.min(3000 / w, Math.max(window.devicePixelRatio || 1, 2, 1200 / w));

type Size = { w: number; h: number };
export type Match = { page: number; nth: number };
export type Said = { page: number; words: string; nth: number };
/** The words of a page that is a picture, or null when it has none to give. */
export type ScanWords = (page: number) => Promise<readonly ScanWord[] | null>;
/** `share`: how far down the page, from 0 to 1; its top without one. */
export type DeskHandle = { goTo: (page: number, share?: number) => void; focus: () => void };

export type DeskProps = {
  doc: PDFDocumentProxy;
  /** The first page's size, in points. */
  first: Size;
  title: string;
  startAt: number;
  /** null: Fit Width; otherwise 1 is the printed size. */
  zoom: number | null;
  night: boolean;
  query: string;
  match: Match | null;
  scanWords?: ScanWords;
  highlights: readonly Highlight[];
  /** The words being read aloud: lit, and followed down the page by whoever is looking at them. */
  said?: Said | null;
  onPage: (page: number) => void;
  /** The scale in use, 1 being the printed size. */
  onScale: (scale: number) => void;
};

export const Desk = React.forwardRef<DeskHandle, DeskProps>(function Desk({ doc, first, title, startAt, zoom, night, query, match, scanWords, highlights, said = null, onPage, onScale }, ref) {
  const desk = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({ w: 0, h: 0 });
  const [sizes, setSizes] = React.useState<ReadonlyMap<number, Size>>(() => new Map([[1, first]]));
  const [near, setNear] = React.useState<readonly [number, number]>([startAt, startAt]);
  const total = doc.numPages;

  React.useLayoutEffect(() => {
    const el = desk.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const gutter = gutterOf(box.w);
  const room = Math.max(120, box.w - gutter * 2);
  // A wide table fits the desk like every other page, so it does not shrink them all.
  const scaleFor = React.useCallback((s: Size) => (zoom === null ? Math.min(FIT_CAP, room / s.w) : zoom * ACTUAL), [zoom, room]);
  const shown = scaleFor(first) / ACTUAL;
  React.useEffect(() => {
    if (box.w) onScale(shown);
  }, [shown, box.w, onScale]);

  const plan = React.useMemo(() => {
    const tops = new Array<number>(total + 2);
    const pages = new Array<Size>(total + 1);
    let y = gutter;
    let wide = 0;
    for (let n = 1; n <= total; n += 1) {
      const s = sizes.get(n) ?? first;
      const scale = scaleFor(s);
      pages[n] = { w: Math.round(s.w * scale), h: Math.round(s.h * scale) };
      tops[n] = y;
      y += pages[n].h + GAP;
      wide = Math.max(wide, pages[n].w);
    }
    tops[total + 1] = y;
    return { tops, pages, height: y - GAP + gutter, width: wide + gutter * 2 };
  }, [total, sizes, first, scaleFor, gutter]);

  /** The page at a height of the desk. */
  const pageAt = React.useCallback((y: number) => {
    let lo = 1;
    let hi = total;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (plan.tops[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }, [plan, total]);

  /* The reader's place: a page, and how far down it the reading line is. `share` null: the top of the page. */
  const place = React.useRef<{ page: number; share: number | null }>({ page: startAt, share: null });
  const told = React.useRef(0);

  const look = React.useCallback(() => {
    const el = desk.current;
    if (!el || !box.h) return;
    const from = pageAt(el.scrollTop - el.clientHeight);
    const to = pageAt(el.scrollTop + el.clientHeight * 2);
    setNear((was) => (was[0] === from && was[1] === to ? was : [from, to]));
    const { page } = place.current;
    if (told.current !== page) {
      told.current = page;
      onPage(page);
    }
  }, [box.h, pageAt, onPage]);

  const onScroll = React.useCallback(() => {
    const el = desk.current;
    if (!el || !box.h) return;
    const line = el.scrollTop + el.clientHeight / 3;
    // The foot of the last page may never reach the line on a tall screen.
    const page = el.scrollTop + el.clientHeight >= el.scrollHeight - 2 && el.scrollTop > 0 ? pageAt(el.scrollTop + el.clientHeight - gutter - 1) : pageAt(line);
    place.current = { page, share: (line - plan.tops[page]) / plan.pages[page].h };
    look();
  }, [box.h, gutter, pageAt, plan, look]);

  // The pages moved under the reader: put them back on their line.
  const across = React.useRef(0.5);
  React.useLayoutEffect(() => {
    const el = desk.current;
    if (!el || !box.h) return;
    const { page, share } = place.current;
    el.scrollTop = share === null ? plan.tops[page] - gutter / 2 : plan.tops[page] + share * plan.pages[page].h - el.clientHeight / 3;
    el.scrollLeft = Math.max(0, el.scrollWidth * across.current - el.clientWidth / 2);
    look();
  }, [plan, box, gutter, look]);

  const goTo = React.useCallback((to: number, share: number | null = null) => {
    const el = desk.current;
    if (!el) return;
    const page = Math.min(total, Math.max(1, Math.round(to)));
    place.current = { page, share };
    const top = share === null ? plan.tops[page] - gutter / 2 : plan.tops[page] + share * plan.pages[page].h - el.clientHeight / 3;
    el.scrollTop = top;
    look();
  }, [total, plan, gutter, look]);

  React.useImperativeHandle(ref, () => ({ goTo: (n, share) => goTo(n, share), focus: () => desk.current?.focus({ preventScroll: true }) }), [goTo]);

  // The match being looked at comes to the reading line once, when its page has words to point at.
  // Said before the pages answer (their effects run first), or a page already open would be asked for its place too late.
  const sought = React.useRef<Match | null>(null);
  React.useLayoutEffect(() => {
    sought.current = match;
    if (match) goTo(match.page);
    // Only when the match changes: `goTo` follows every change of the pages' sizes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [match]);
  const onBoxes = React.useCallback((page: number, boxes: readonly Box[]) => {
    const want = sought.current;
    if (!want || want.page !== page || !boxes.length) return;
    sought.current = null;
    const at = boxes.find((b) => b.nth === want.nth) ?? boxes[boxes.length - 1];
    goTo(page, at.y);
  }, [goTo]);

  // The voice goes on down the text. Whoever had its last words in sight has the next ones too; whoever went elsewhere is left there.
  const voice = React.useRef<{ page: number; top: number; foot: number } | null>(null);
  const inSight = React.useCallback((v: { page: number; top: number; foot: number }) => {
    const el = desk.current;
    if (!el) return false;
    const y = (share: number) => plan.tops[v.page] + share * plan.pages[v.page].h - el.scrollTop;
    return y(v.foot) > 0 && y(v.top) < el.clientHeight;
  }, [plan]);
  const follow = React.useRef(true);
  React.useEffect(() => {
    if (!said) {
      voice.current = null;
      follow.current = true;
      return;
    }
    follow.current = !voice.current || inSight(voice.current);
    if (follow.current && place.current.page !== said.page) goTo(said.page);
    // Only when other words are said: `goTo` and `inSight` follow every change of the pages' sizes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [said]);
  const onSaid = React.useCallback((page: number, boxes: readonly Box[]) => {
    if (!boxes.length) return;
    const now = { page, top: Math.min(...boxes.map((b) => b.y)), foot: Math.max(...boxes.map((b) => b.y + b.h)) };
    voice.current = now;
    const el = desk.current;
    if (!follow.current || !el) return;
    const top = plan.tops[page] + now.top * plan.pages[page].h - el.scrollTop;
    const foot = plan.tops[page] + now.foot * plan.pages[page].h - el.scrollTop;
    if (top < 0 || foot > el.clientHeight) goTo(page, now.top);
  }, [plan, goTo]);

  const onSize = React.useCallback((n: number, s: Size) => {
    setSizes((was) => {
      const known = was.get(n) ?? first;
      if (Math.abs(known.w - s.w) < 0.5 && Math.abs(known.h - s.h) < 0.5) return was;
      return new Map(was).set(n, s);
    });
  }, [first]);

  const marks = React.useMemo(() => marksOf(highlights), [highlights]);
  const pages = [];
  for (let n = near[0]; box.w > 0 && n <= near[1]; n += 1) {
    const { w, h } = plan.pages[n];
    pages.push(
      <Page
        key={n}
        doc={doc}
        n={n}
        top={plan.tops[n]}
        width={w}
        height={h}
        night={night}
        marks={marks.get(n) ?? NONE}
        query={query}
        lit={match?.page === n ? match.nth : null}
        label={`${title}, ${tv("Page {{n}} of {{total}}", { n, total })}`}
        scanWords={scanWords}
        said={said?.page === n ? said : null}
        onSaid={onSaid}
        onSize={onSize}
        onBoxes={onBoxes}
      />,
    );
  }

  return (
    <div
      ref={desk}
      role="region"
      aria-label={title}
      // Scrolled with the keyboard like any document.
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget;
        across.current = (el.scrollLeft + el.clientWidth / 2) / Math.max(1, el.scrollWidth);
        onScroll();
      }}
      className="h-full w-full overflow-auto overscroll-contain [overflow-anchor:none] bg-[rgb(var(--ink)/0.09)] focus:outline-none"
    >
      <div className="relative" style={{ height: plan.height, width: plan.width, minWidth: "100%" }}>
        {pages}
      </div>
    </div>
  );
});

type Mark = { colour: Highlight["colour"]; x: number; y: number; w: number; h: number };
const NONE: readonly Mark[] = [];
/** What is highlighted on each page, the last made on top. */
function marksOf(highlights: readonly Highlight[]): ReadonlyMap<number, readonly Mark[]> {
  const on = new Map<number, Mark[]>();
  for (const { colour, areas } of highlights) {
    for (const [page, x, y, w, h] of areas) on.set(page, [...(on.get(page) ?? []), { colour, x, y, w, h }]);
  }
  return on;
}

type PageProps = {
  doc: PDFDocumentProxy;
  n: number;
  top: number;
  width: number;
  height: number;
  night: boolean;
  marks: readonly Mark[];
  query: string;
  /** Which match of this page is the one being looked at. */
  lit: number | null;
  label: string;
  scanWords?: ScanWords;
  said: Said | null;
  onSaid: (n: number, boxes: readonly Box[]) => void;
  onSize: (n: number, s: Size) => void;
  onBoxes: (n: number, boxes: readonly Box[]) => void;
};

const Page = React.memo(function Page({ doc, n, top, width, height, night, marks, query, lit, label, scanWords, said, onSaid, onSize, onBoxes }: PageProps) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const over = React.useRef<HTMLDivElement>(null);
  const [painted, setPainted] = React.useState(false);
  const [bad, setBad] = React.useState(false);
  const [words, setWords] = React.useState<{ runs: Run[]; spans: HTMLElement[] } | null>(null);
  const [boxes, setBoxes] = React.useState<readonly Box[]>([]);

  React.useEffect(() => {
    let live = true;
    let task: { promise: Promise<void>; cancel: () => void } | null = null;
    // A quick scroll passes over pages, and a zoom changes the scale many times: paint what it settles on.
    const timer = window.setTimeout(async () => {
      try {
        const page = await doc.getPage(n);
        if (!live) return;
        const { width: w, height: h } = page.getViewport({ scale: 1 });
        onSize(n, { w, h });
        // Painted aside, then shown whole: a zoom never blinks.
        const aside = document.createElement("canvas");
        const ctx = aside.getContext("2d");
        if (!ctx) return;
        const sharp = sharpness(width);
        aside.width = Math.round(width * sharp);
        aside.height = Math.round(height * sharp);
        task = page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: (width / w) * sharp }) });
        await task.promise;
        const c = canvas.current;
        if (!live || !c) return;
        c.width = aside.width;
        c.height = aside.height;
        c.getContext("2d")?.drawImage(aside, 0, 0);
        setPainted(true);
        const content = await page.getTextContent();
        const own = content.items.filter((i) => "str" in i) as Run[];
        const layer = over.current;
        if (!live || !layer) return;
        layer.replaceChildren();
        layer.style.setProperty("--scale-factor", String(width / w));
        const read = scanWords && isPicture(own) ? await scanWords(n).catch((e) => void reportFailure(e, { where: "reader scan words" })) : null;
        if (!live) return;
        if (read) {
          setWords(layWords(layer, read, width, height));
          return;
        }
        const { TextLayer } = await loadPdfjs();
        if (!live) return;
        const text = new TextLayer({ textContentSource: content, container: layer, viewport: page.getViewport({ scale: width / w }) });
        await text.render();
        // One span for each run of words; marked content carries none.
        if (live) setWords({ runs: own, spans: text.textDivs });
      } catch {
        // @silent:teardown a page left, or painted anew at the next zoom, before it was done; any other is said on the page.
        if (live) setBad(true);
      }
    }, 80);
    return () => {
      live = false;
      window.clearTimeout(timer);
      task?.cancel();
    };
  }, [doc, n, width, height, scanWords, onSize]);

  // The browser keeps a canvas that left the page for a while: a phone runs out.
  React.useEffect(() => {
    const c = canvas.current;
    return () => {
      if (c) c.width = c.height = 0;
    };
  }, []);

  React.useEffect(() => {
    const found = words && over.current ? boxesOf(over.current, words.spans, words.runs, query) : [];
    setBoxes((was) => (was.length || found.length ? found : was));
  }, [words, query]);
  React.useEffect(() => onBoxes(n, boxes), [n, boxes, lit, onBoxes]);
  const voiced = React.useMemo(
    () => (said && words && over.current ? boxesOf(over.current, words.spans, words.runs, said.words).filter((b) => b.nth === said.nth) : []),
    [words, said],
  );
  const heard = React.useRef(onSaid);
  heard.current = onSaid;
  React.useEffect(() => heard.current(n, voiced), [n, voiced]);

  return (
    <div
      role="group"
      aria-label={label}
      data-page={n}
      className={cn(
        "absolute left-1/2 isolate -translate-x-1/2 overflow-hidden shadow-[0_1px_3px_rgb(0_0_0/0.18),0_8px_24px_rgb(0_0_0/0.12)]",
        night ? "bg-[rgb(29_35_46)]" : "bg-white",
        !painted && !bad && "animate-pulse",
      )}
      style={{ top, width, height }}
    >
      {marks.map((m, i) => (
        <span
          key={`h${i}`}
          aria-hidden
          data-colour={m.colour}
          className="absolute bg-[var(--marker)]"
          style={{ left: `${m.x / 100}%`, top: `${m.y / 100}%`, width: `${m.w / 100}%`, height: `${m.h / 100}%` }}
        />
      ))}
      {voiced.map((b, i) => (
        <span
          key={`v${i}`}
          aria-hidden
          data-said=""
          className={cn("absolute rounded-[2px]", night ? "bg-[rgb(38_74_104)]" : "bg-[rgb(200_226_250)]")}
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
        />
      ))}
      {boxes.map((b, i) => (
        <span
          key={i}
          aria-hidden
          data-found={b.nth === lit ? "now" : ""}
          className={cn(
            // Underlined: a found word in a yellow highlight is still seen.
            "absolute rounded-[2px] border-b-2 border-[rgb(214_140_20)]",
            night ? "bg-[rgb(108_84_16)]" : "bg-[rgb(255_224_130)]",
            b.nth === lit && (night ? "bg-[rgb(150_78_14)]" : "bg-[rgb(255_178_89)]"),
          )}
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
        />
      ))}
      <canvas ref={canvas} aria-hidden className={cn("relative block h-full w-full", night ? "mix-blend-screen [filter:invert(1)_hue-rotate(180deg)]" : "mix-blend-multiply")} />
      {bad && <p className={cn("absolute inset-x-6 top-16 text-center text-sm", night ? "text-white" : "text-black")}>{tr("This page could not be shown.")}</p>}
      {/* The page's own words, over it and unseen: to select, copy and read aloud. */}
      <div
        ref={over}
        data-words=""
        className="absolute inset-0 overflow-hidden leading-none [&_:is(span,br)]:absolute [&_:is(span,br)]:origin-top-left [&_:is(span,br)]:cursor-text [&_:is(span,br)]:whitespace-pre [&_:is(span,br)]:text-transparent"
      />
    </div>
  );
});
