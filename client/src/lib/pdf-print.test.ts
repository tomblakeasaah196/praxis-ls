/** A record's document is printed page by page, and nothing of it stays on the screen. */
import { afterEach, expect, it, vi } from "vitest";
import { __setPdfjsImporter, resetPdfjsLoader } from "./pdfjs";
import { printPdf } from "./pdf-print";

afterEach(() => {
  __setPdfjsImporter(null);
  resetPdfjsLoader();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("prints every page once, then takes them away and lets the document go", async () => {
  const destroy = vi.fn();
  const page = { getViewport: () => ({ width: 100, height: 140 }), render: () => ({ promise: Promise.resolve(), cancel: () => {} }) };
  __setPdfjsImporter(async () => ({ getDocument: () => ({ promise: Promise.resolve({ numPages: 2, getPage: async () => page, destroy }) }) }) as never);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({} as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["page"])));
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:page", revokeObjectURL: () => {} }));
  const printed: string[][] = [];
  vi.stubGlobal("print", () => printed.push(Array.from(document.querySelectorAll<HTMLImageElement>("#praxis-print-pages img"), (i) => i.alt)));

  await printPdf(new Blob(["%PDF"]), "TRO-1");

  expect(printed).toEqual([["TRO-1, 1", "TRO-1, 2"]]);
  expect(document.getElementById("praxis-print-pages")).toBeNull();
  expect(destroy).toHaveBeenCalledTimes(1);
});
