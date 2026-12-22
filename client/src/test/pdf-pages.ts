/**
 * Stands in for pdf.js in a test: a PDF of `pages` A4 pages, so a preview
 * (`components/pdf-pages.tsx`) reaches the point where its sheets are on
 * screen. Each sheet is a group named "<title>, Page 1 of 2".
 *
 *     vi.mock("@/lib/pdfjs", async () => (await import("@/test/pdf-pages")).pdfjsMock());
 *
 * A file whose text says "pages: 3" has three, whatever the default; `links`
 * are addresses printed on the first page.
 */
type Data = { data: Uint8Array };

const page = (links: string[]) => ({
  getViewport: ({ scale }: { scale: number }) => ({
    width: 595 * scale,
    height: 842 * scale,
    convertToViewportRectangle: (r: number[]) => r,
  }),
  render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
  getAnnotations: async () => links.map((url, i) => ({ subtype: "Link", url, rect: [60, 100 + i * 20, 160, 112 + i * 20] })),
});

/** A file `pdfjsMock` reads as so many pages. */
export const pdfOf = (pages: number) => new Blob([`%PDF-1.7 pages: ${pages}`], { type: "application/pdf" });

export const pdfjsMock = (pages = 1, links: string[] = []) => ({
  loadPdfjs: async () => ({
    getDocument: ({ data }: Data) => {
      const said = /pages: (\d+)/.exec(new TextDecoder().decode(data));
      return {
        promise: Promise.resolve({
          numPages: said ? Number(said[1]) : pages,
          getPage: async (n: number) => page(n === 1 ? links : []),
          destroy: () => {},
        }),
      };
    },
  }),
  resetPdfjsLoader: () => {},
});
