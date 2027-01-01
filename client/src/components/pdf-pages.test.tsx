/**
 * Which sheets of a document are drawn, and when (APP-56, 01/01/2027): those near
 * the screen, the picture before its words, and nothing twice. An editor prints
 * the whole paper again at each pause in the typing, and every sheet anybody had
 * once scrolled past was drawn and its words laid again, out of sight.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

const log = vi.hoisted(() => ({ steps: [] as string[] }));
vi.mock("@/lib/pdfjs", () => ({
  loadPdfjs: async () => ({
    TextLayer: class {
      textDivs: HTMLElement[] = [];
      constructor(private o: { textContentSource: ReadableStream; container: HTMLElement }) {}
      async render() {
        const from = this.o.textContentSource.getReader();
        for (let r = await from.read(); !r.done; r = await from.read()) {
          for (const item of r.value.items) this.o.container.append(Object.assign(document.createElement("span"), { textContent: item.str }));
        }
      }
    },
    getDocument: ({ data }: { data: Uint8Array }) => {
      const copy = new TextDecoder().decode(data);
      return {
        promise: Promise.resolve({
          numPages: 4,
          destroy: () => {},
          getPage: async (n: number) => ({
            getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }),
            render: () => {
              log.steps.push(`picture ${copy}${n}`);
              return { promise: Promise.resolve(), cancel: () => {} };
            },
            getTextContent: async () => {
              log.steps.push(`words ${copy}${n}`);
              return { items: [{ str: `${copy}${n}` }], styles: {}, lang: null };
            },
          }),
        }),
      };
    },
  }),
}));

import { PdfPages } from "./pdf-pages";

/** What the browser would say of each sheet: near the screen, or not. */
const seen = new Map<Element, (near: boolean) => void>();
const sheet = (n: number) => screen.getByRole("group", { name: `Contract, Page ${n} of 4` });
const scroll = (n: number, near: boolean) => act(async () => seen.get(sheet(n))!(near));
const paper = (copy: string) => new Blob([copy], { type: "application/pdf" });
const steps = () => log.steps.splice(0);

beforeEach(() => {
  log.steps = [];
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private say: (e: { isIntersecting: boolean }[]) => void) {}
    observe(el: Element) { seen.set(el, (near) => this.say([{ isIntersecting: near }])); }
    disconnect() {}
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as never);
});
afterEach(() => {
  seen.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function open() {
  const view = render(<PdfPages blob={paper("A")} title="Contract" />);
  await screen.findByRole("group", { name: "Contract, Page 1 of 4" }, { timeout: 5000 });
  await waitFor(() => expect(sheet(2).textContent).toBe("A2"), { timeout: 5000 });
  await waitFor(() => expect(sheet(1).textContent).toBe("A1"));
  return view;
}

describe("the sheets of a document", () => {
  it("near the screen are drawn, the picture first, and the others wait", async () => {
    await open();
    const did = steps();
    expect(did).toHaveLength(4);
    for (const n of [1, 2]) expect(did.indexOf(`picture A${n}`)).toBeLessThan(did.indexOf(`words A${n}`));
    await scroll(4, true);
    await waitFor(() => expect(sheet(4).textContent).toBe("A4"));
    expect(steps()).toEqual(["picture A4", "words A4"]);
  });

  it("are not drawn again by scrolling away and back", async () => {
    await open();
    steps();
    await scroll(1, false);
    expect(sheet(1).textContent).toBe("A1");
    await scroll(1, true);
    await new Promise((r) => setTimeout(r, 120));
    expect(steps()).toEqual([]);
  });

  it("out of sight when the paper is printed anew are blank, not out of date, until somebody comes back", async () => {
    const { rerender } = await open();
    await scroll(1, false);
    steps();
    rerender(<PdfPages blob={paper("B")} title="Contract" />);
    await waitFor(() => expect(sheet(2).textContent).toBe("B2"), { timeout: 5000 });
    expect(sheet(1).textContent).toBe("");
    expect(steps()).toEqual(["picture B2", "words B2"]);
    await scroll(1, true);
    await waitFor(() => expect(sheet(1).textContent).toBe("B1"));
  });
});
