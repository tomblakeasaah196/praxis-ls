/**
 * The words of a PDF page over its picture (`pdf-text.ts`): made aside, a few at
 * a time, put on the page in one go, and not made twice (APP-56).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** pdf.js, as far as it matters here: it reads the words as they come, and makes a piece of page for each. */
const made = vi.hoisted(() => ({ layers: 0, onPage: [] as boolean[], read: [] as number[] }));
vi.mock("@/lib/pdfjs", () => ({
  loadPdfjs: async () => ({
    TextLayer: class {
      textDivs: HTMLElement[] = [];
      #from: ReadableStream;
      #into: HTMLElement;
      constructor({ textContentSource, container }: { textContentSource: ReadableStream; container: HTMLElement }) {
        made.layers += 1;
        this.#from = textContentSource;
        this.#into = container;
      }
      async render() {
        const from = this.#from.getReader();
        for (;;) {
          const { value, done } = await from.read();
          if (done) return;
          made.read.push(value.items.length);
          for (const item of value.items) {
            const span = document.createElement("span");
            span.textContent = item.str;
            this.textDivs.push(span);
            this.#into.append(span);
            made.onPage.push(this.#into.isConnected);
          }
        }
      }
    },
  }),
}));

import { clearWords, layWords, placeWords } from "./pdf-text";

const pageOf = (words: string[], font = "g_d0_f1") => ({
  items: words.map((str, i) => ({ str, transform: [10, 0, 0, 10, 50, 800 - i], width: 20, height: 10, fontName: font, hasEOL: false })),
  styles: { [font]: { fontFamily: "sans-serif", ascent: 0.9, vertical: false } },
  lang: null,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`);
const yes = () => true;
let over: HTMLElement;
let turns: number;

beforeEach(() => {
  made.layers = 0;
  made.onPage = [];
  made.read = [];
  over = document.body.appendChild(document.createElement("div"));
  turns = 0;
  vi.stubGlobal("scheduler", {
    postTask: (work: () => void, how: { priority: string }) => {
      expect(how).toEqual({ priority: "background" });
      turns += 1;
      return Promise.resolve().then(work);
    },
  });
  // Each look at the clock finds it five milliseconds later.
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => (now += 5));
});
afterEach(() => {
  over.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the words of a page", () => {
  it("are all there, in order, and none was on the page while they were made", async () => {
    await layWords(over, pageOf(many(300)), {}, yes);
    expect(over.querySelectorAll("span")).toHaveLength(300);
    expect(over.textContent).toBe(many(300).join(""));
    expect(made.onPage).not.toContain(true);
  });

  it("come a few at a time, and the browser has its turn in between", async () => {
    await layWords(over, pageOf(many(300)), {}, yes);
    expect(Math.max(...made.read)).toBeLessThanOrEqual(20);
    expect(turns).toBeGreaterThan(3);
  });

  it("are not made again when the paper is printed anew and this page says the same", async () => {
    await layWords(over, pageOf(many(30), "g_d0_f1"), {}, yes);
    const first = over.querySelector("span");
    // The same page of the next copy of the file, whose fonts go by other names.
    await layWords(over, pageOf(many(30), "g_d1_f1"), {}, yes);
    expect(made.layers).toBe(1);
    expect(over.querySelector("span")).toBe(first);
  });

  it("are made again when one of them changed, and the ones before stay until then", async () => {
    await layWords(over, pageOf(["Driver"]), {}, yes);
    const next = layWords(over, pageOf(["Supervisor"]), {}, yes);
    expect(over.textContent).toBe("Driver");
    await next;
    expect(over.textContent).toBe("Supervisor");
  });

  it("stop, and change nothing, once the page is left", async () => {
    let here = true;
    const laying = layWords(over, pageOf(many(3000)), {}, () => here);
    await Promise.resolve();
    here = false;
    await expect(laying).rejects.toThrow("left before");
    expect(over.textContent).toBe("");
    expect(made.read.reduce((a, b) => a + b, 0)).toBeLessThan(3000);
  });

  it("can be taken away, and laid again after that", async () => {
    await layWords(over, pageOf(["Driver"]), {}, yes);
    clearWords(over);
    expect(over.textContent).toBe("");
    await layWords(over, pageOf(["Driver"]), {}, yes);
    expect(over.textContent).toBe("Driver");
  });

  it("are handed over with a piece for each run, for the reader to light up", async () => {
    const laid = await placeWords(pageOf(["Praxis", "LS"]), {}, yes);
    expect(laid?.spans.map((s) => s.textContent)).toEqual(["Praxis", "LS"]);
    expect(await placeWords(pageOf(["Praxis"]), {}, () => false)).toBeNull();
  });

  it("come without the browser's own turns too, on an older one", async () => {
    vi.stubGlobal("scheduler", undefined);
    await layWords(over, pageOf(many(60)), {}, yes);
    expect(over.querySelectorAll("span")).toHaveLength(60);
  });
});
