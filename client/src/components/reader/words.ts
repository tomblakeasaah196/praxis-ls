/**
 * The words of a page as the reader needs them: to look for some in a PDF that
 * is here whole, to draw a box over each one found, and to read a PDF's own
 * table of contents. What counts as found is `findWords` (packages/shared), the
 * rule the server uses for the Learning texts, so both count alike.
 */
import { findWords } from "@shared";
import { whichLanguage } from "@praxis/shared/text/which-language";
import { screenLang } from "@/lib/i18n";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Area, Chapter, ScanWord } from "@/lib/reading-api";

export type Run = { str?: string; hasEOL?: boolean };
/** In shares of the page (0 to 1), so a zoom moves nothing. `nth` counts the matches of the page from 0. */
export type Box = { nth: number; x: number; y: number; w: number; h: number };

const MAX_CHAPTERS = 2000;
const MAX_DEPTH = 5;

/** The page's words in one piece, and where each run of them starts in it. */
export function join(runs: readonly Run[]): { text: string; starts: number[] } {
  let text = "";
  const starts: number[] = [];
  for (const r of runs) {
    starts.push(text.length);
    text += (r.str || "") + (r.hasEOL ? "\n" : "");
  }
  return { text, starts };
}

const kept = new WeakMap<PDFDocumentProxy, Map<number, string>>();
/** A page's words, read once. */
export async function wordsOn(doc: PDFDocumentProxy, n: number): Promise<string> {
  const pages = kept.get(doc) ?? new Map<number, string>();
  kept.set(doc, pages);
  const known = pages.get(n);
  if (known !== undefined) return known;
  const page = await doc.getPage(n);
  const { text } = join((await page.getTextContent()).items as Run[]);
  pages.set(n, text);
  return text;
}

/** A page with fewer characters than this has no text of its own (the server's rule, services/pdf-words.js). */
const HARDLY = 25;
export const isPicture = (runs: readonly Run[]): boolean => join(runs).text.replace(/\s/g, "").length < HARDLY;

/** The words of a scan as the page's own: the spaces and line ends are the server's, so both count the same matches. */
const runsOf = (words: readonly ScanWord[]): Run[] =>
  words.map((w, i) => {
    const ends = words[i + 1]?.line !== w.line;
    return { str: ends ? w.text : `${w.text} `, hasEOL: ends };
  });

/** What a page says: its own words, or those read on it when it is a picture. */
export async function pageWords(doc: PDFDocumentProxy, n: number, scan?: (page: number) => Promise<readonly ScanWord[] | null>): Promise<string> {
  const own = await wordsOn(doc, n);
  const read = scan && isPicture([{ str: own }]) ? await scan(n) : null;
  return read ? join(runsOf(read)).text : own;
}

let ruler: CanvasRenderingContext2D | null | undefined;
/** How wide a word is at 100 pixels, in the letters the layer is set in. */
function widthOf(text: string): number {
  if (ruler === undefined) ruler = document.createElement("canvas").getContext("2d");
  if (!ruler) return text.length * 50;
  ruler.font = "100px sans-serif";
  return ruler.measureText(text).width || 1;
}

/**
 * The words read on a scan, laid unseen over its picture, each stretched to the
 * place it is printed at: to select, to copy, and to light up when found.
 */
export function layWords(over: HTMLElement, words: readonly ScanWord[], width: number, height: number): { runs: Run[]; spans: HTMLElement[] } {
  const runs = runsOf(words);
  const spans = words.map((w, i) => {
    const span = document.createElement("span");
    span.textContent = runs[i].str ?? "";
    const size = (w.h / 1e4) * height;
    span.style.cssText = `left:${w.x / 100}%;top:${w.y / 100}%;font:${size}px/1 sans-serif;transform:scaleX(${((w.w / 1e4) * width) / ((widthOf(w.text) * size) / 100)})`;
    return span;
  });
  // A line ends in a `br`, as pdf.js ends one: words selected over two lines are not one word.
  over.replaceChildren(...spans.flatMap((span, i) => (runs[i].hasEOL ? [span, document.createElement("br")] : [span])));
  return { runs, spans };
}

/** Where each match stands on the page: `spans[i]` holds the words of `runs[i]`. */
export function boxesOf(over: HTMLElement, spans: readonly HTMLElement[], runs: readonly Run[], query: string): Box[] {
  const page = over.getBoundingClientRect();
  if (!query || !page.width || !page.height) return [];
  const { text, starts } = join(runs);
  return findWords.occurrences(text, query).flatMap(({ from, to }, nth) => {
    const boxes: Box[] = [];
    for (let i = 0; i < runs.length && starts[i] < to; i += 1) {
      const words = spans[i]?.firstChild;
      const long = runs[i].str?.length ?? 0;
      if (!words || starts[i] + long <= from) continue;
      const range = document.createRange();
      range.setStart(words, Math.max(0, from - starts[i]));
      range.setEnd(words, Math.min(long, to - starts[i]));
      const r = range.getBoundingClientRect();
      if (r.width) boxes.push({ nth, x: (r.left - page.left) / page.width, y: (r.top - page.top) / page.height, w: r.width / page.width, h: r.height / page.height });
    }
    return boxes;
  });
}

/** Words that keep the hyphen they are written with when it falls at the end of a line. */
const HYPHENED = /(?:^|[^\p{L}])(?:peut|ci|là|au|sous|non|vice|celui|celle|ceux|celles|lui|elle|eux|elles|soi|après|avant|mi|semi|demi|plus|moins|non|self|co|pre|sub|cross|third|long|short)$/iu;
const MAX_TAKEN = 2000;

/** Words as they are said: the lines of the page run on, and one cut at the end of a line is whole again. */
export function asSaid(text: string): string {
  const whole = text.replace(/[\u00ad\u2010-]\s*\n\s*(?=\p{Ll})/gu, (_, at: number) => (HYPHENED.test(text.slice(Math.max(0, at - 12), at)) ? "-" : ""));
  const said = whole.replace(/\s+/g, " ").trim();
  return said.length > MAX_TAKEN ? `${said.slice(0, MAX_TAKEN - 1).trimEnd()}…` : said;
}

/** Between the quotation marks of the language they are in, unless they were selected with their own. */
export function quoted(text: string): string {
  if (/^[“«"]/.test(text) && /[”»"]$/.test(text)) return text;
  return (whichLanguage(text) ?? screenLang()) === "fr" ? `«\u00a0${text}\u00a0»` : `“${text}”`;
}

/** The pieces of a line in one box each, from boxes in reading order. Two columns stay two boxes. */
export function linesOf(boxes: readonly Area[]): Area[] {
  const lines: Area[] = [];
  for (const b of boxes) {
    const was = lines[lines.length - 1];
    const [page, x, y, w, h] = b;
    if (was && was[0] === page) {
      const [, wx, wy, ww, wh] = was;
      const shared = Math.min(wy + wh, y + h) - Math.max(wy, y);
      // As far apart as two lines are: a space between words, never the gap between two columns.
      if (shared > Math.min(wh, h) / 2 && x >= wx && x - (wx + ww) < Math.max(wh, h) * 2) {
        const top = Math.min(wy, y);
        lines[lines.length - 1] = [page, wx, top, Math.max(wx + ww, x + w) - wx, Math.max(wy + wh, y + h) - top];
        continue;
      }
    }
    lines.push(b);
  }
  return lines;
}

const share = (n: number) => Math.min(10_000, Math.max(0, Math.round(n * 10_000)));

export type Selected = {
  text: string;
  page: number;
  /** Where the words stand on their pages, a box for each line. */
  areas: Area[];
  /** Where they stand on the screen. */
  x: number;
  top: number;
  bottom: number;
};

/** The words selected on the pages inside `el`: what they say, the page they start on, and where they stand. */
export function selectedIn(el: HTMLElement): Selected | null {
  const s = document.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const range = s.getRangeAt(0);
  if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null;
  let text = "";
  let page = 0;
  const boxes: Area[] = [];
  // Read word by word, not with `toString`: every run of a page is a box of its own, and would be a line of its own.
  const top = range.commonAncestorContainer;
  const walk = document.createTreeWalker(top.nodeType === 3 && top.parentElement ? top.parentElement : top);
  for (let n: Node | null = walk.currentNode; n; n = walk.nextNode()) {
    const layer = range.intersectsNode(n) && (n instanceof Element ? n : n.parentElement)?.closest("[data-words]");
    if (!layer) continue;
    if (n.nodeName === "BR") text += "\n";
    if (n.nodeType !== 3) continue;
    const words = n.nodeValue ?? "";
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : words.length;
    const own = words.slice(from, to);
    text += own;
    const paper = own.trim() && layer.closest("[data-page]");
    if (!paper) continue;
    const no = Number(paper.getAttribute("data-page"));
    page ||= no;
    const part = document.createRange();
    part.setStart(n, from);
    part.setEnd(n, to);
    const r = part.getBoundingClientRect();
    const p = paper.getBoundingClientRect();
    if (r.width && p.width) boxes.push([no, share((r.left - p.left) / p.width), share((r.top - p.top) / p.height), share(r.width / p.width), share(r.height / p.height)]);
  }
  const said = asSaid(text);
  if (!said || !page) return null;
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
  return { text: said, page, areas: linesOf(boxes), x: last.left + last.width / 2, top: Math.min(last.top, ...rects.map((r) => r.top)), bottom: Math.max(last.bottom, ...rects.map((r) => r.bottom)) };
}

type Entry = { title: string; dest: string | unknown[] | null; items: Entry[] };

/** The PDF's own bookmarks that lead to a page. */
export async function outlineOf(doc: PDFDocumentProxy): Promise<Chapter[]> {
  const out: Chapter[] = [];
  const walk = async (entries: Entry[] | null, depth: number) => {
    for (const e of entries ?? []) {
      if (out.length >= MAX_CHAPTERS) return;
      const title = String(e.title || "").replace(/\s+/g, " ").trim();
      const page = title ? await pageOf(doc, e.dest) : null;
      if (page) out.push({ title, page, depth });
      if (depth < MAX_DEPTH) await walk(e.items, depth + 1);
    }
  };
  await walk((await doc.getOutline()) as Entry[] | null, 0);
  return out;
}

async function pageOf(doc: PDFDocumentProxy, dest: Entry["dest"]): Promise<number | null> {
  try {
    const to = typeof dest === "string" ? await doc.getDestination(dest) : dest;
    const ref = to?.[0];
    if (ref === null || ref === undefined) return null;
    return typeof ref === "number" ? ref + 1 : (await doc.getPageIndex(ref as { num: number; gen: number })) + 1;
  } catch {
    return null; // @silent:probe a broken bookmark is a chapter with no page: it is left out
  }
}

/** The chapter a page belongs to: the last one that starts on it or before it. */
export function chapterAt(chapters: readonly Chapter[], page: number): number {
  let at = -1;
  chapters.forEach((c, i) => {
    if (c.page <= page) at = i;
  });
  return at;
}
