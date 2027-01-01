/**
 * The words of a PDF page laid over its picture, unseen, to be selected, copied
 * and read aloud: for the sheets on screen (`components/pdf-pages.tsx`) and for
 * the reader (`components/reader`).
 *
 * pdf.js places them, and it is slow in one way only: for each word it writes a
 * piece of the page and then measures, which makes the browser lay the page out
 * again, a thousand times a sheet. So nothing here is laid on the page while it
 * is made (APP-56, 01/01/2027):
 *
 *   aside     the words are placed in a box that is not on the page yet, which
 *             costs the browser nothing, and put over the picture in one go.
 *   slices    a few words at a time, each after what the browser has to do
 *             first: a letter typed or a press never waits for the words.
 *   once      a page whose words are those already over it is left alone. An
 *             editor prints the whole paper again at each pause in the typing,
 *             and one sheet of it changed.
 */
import { loadPdfjs } from "@/lib/pdfjs";

type Piece = { str?: string; transform?: number[]; width?: number; height?: number; fontName?: string; hasEOL?: boolean };
type Style = { fontFamily?: string; ascent?: number; vertical?: boolean };
export type PdfText = { items: readonly unknown[]; styles?: object; lang?: string | null };
type Laid = { box: HTMLElement; spans: HTMLElement[] };

/** Words placed between two looks at the clock. */
const SLICE = 20;
/** How long the work goes on before the browser has its turn, in ms: less than a hand can feel. */
const BUDGET = 12;

type Later = { postTask?: (work: () => void, how: { priority: "background" }) => Promise<unknown> };
/** After whatever the browser has to do first: a letter typed, a press, the next picture of the page. */
const rest = () =>
  new Promise<void>((go) => {
    const { scheduler } = globalThis as { scheduler?: Later };
    if (scheduler?.postTask) void scheduler.postTask(go, { priority: "background" });
    else setTimeout(go, 16);
  });

/** The page's words a few at a time, with a rest in between; it ends when they are no longer wanted. */
function slices(text: PdfText, wanted: () => boolean): ReadableStream {
  let at = 0;
  let until = 0;
  return new ReadableStream({
    async pull(to) {
      if (performance.now() >= until) {
        await rest();
        until = performance.now() + BUDGET;
      }
      if (!wanted()) return to.error(new Error("The page was left before its words were laid."));
      if (at >= text.items.length) return to.close();
      to.enqueue({ items: text.items.slice(at, at + SLICE), styles: text.styles, lang: text.lang ?? null });
      at += SLICE;
    },
  });
}

/** What the page says and where, whatever names this copy of the file gives its fonts. */
function printOf({ items, styles }: PdfText): string {
  const fonts = (styles ?? {}) as Record<string, Style>;
  return (items as Piece[])
    .map((i) => {
      const f = fonts[i.fontName ?? ""];
      return [i.str, i.hasEOL, i.width, i.height, i.transform, f?.fontFamily, f?.ascent, f?.vertical].join("\u0001");
    })
    .join("\u0002");
}

/**
 * The page's words, placed in a box of their own that is not on the page yet.
 * It is `--scale-factor` of whatever it is put in that sizes them, so a zoom is
 * one value and no work. Throws when they were not wanted to the end.
 */
export async function placeWords(text: PdfText, viewport: unknown, wanted: () => boolean): Promise<Laid | null> {
  const { TextLayer } = await loadPdfjs();
  if (!TextLayer || !wanted()) return null;
  const box = document.createElement("div");
  box.style.position = "absolute";
  box.style.inset = "0";
  const layer = new TextLayer({ textContentSource: slices(text, wanted), container: box, viewport: viewport as never });
  await layer.render();
  await rest();
  return wanted() ? { box, spans: layer.textDivs } : null;
}

const over = new WeakMap<Element, string>();

/** Lay a page's words in `into`, unless they are there. */
export async function layWords(into: HTMLElement, text: PdfText, viewport: unknown, wanted: () => boolean): Promise<void> {
  const print = printOf(text);
  if (over.get(into) === print) return;
  const laid = await placeWords(text, viewport, wanted);
  if (!laid) return;
  into.replaceChildren(laid.box);
  over.set(into, print);
}

/** Take them away: the page is out of sight and no longer says this. */
export function clearWords(into: HTMLElement): void {
  into.replaceChildren();
  over.delete(into);
}
