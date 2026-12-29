/**
 * The words of a page as the reader needs them: to look for some in a PDF that
 * is here whole, to draw a box over each one found, and to read a PDF's own
 * table of contents. What counts as found is `findWords` (packages/shared), the
 * rule the server uses for the Learning texts, so both count alike.
 */
import { findWords } from "@shared";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Chapter, ScanWord } from "@/lib/reading-api";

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
 * place it is printed at: to select, to copy, and to light up when found. The
 * spaces and line ends are the server's, so both count the same matches.
 */
export function layWords(over: HTMLElement, words: readonly ScanWord[], width: number, height: number): { runs: Run[]; spans: HTMLElement[] } {
  const runs: Run[] = [];
  const spans = words.map((w, i) => {
    const next = words[i + 1];
    const ends = !next || next.line !== w.line;
    const str = ends ? w.text : `${w.text} `;
    runs.push({ str, hasEOL: ends });
    const span = document.createElement("span");
    span.textContent = str;
    const size = (w.h / 1e4) * height;
    span.style.cssText = `left:${w.x / 100}%;top:${w.y / 100}%;font:${size}px/1 sans-serif;transform:scaleX(${((w.w / 1e4) * width) / ((widthOf(w.text) * size) / 100)})`;
    return span;
  });
  over.replaceChildren(...spans);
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
