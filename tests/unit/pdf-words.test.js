"use strict";
/**
 * Which pages of a PDF are pictures of a text, to be read as one. A law may be
 * published with each page a photo under a typed heading: the heading is then all
 * the words the page has, and the text was found by nobody (29/12/2026).
 */
const PDFDocument = require("pdfkit");
const sharp = require("sharp");
// In its own thread, as the app reads one: Jest cannot load pdf.js, the thread can.
const { wordsIn } = require("../../src/services/pdf-work");

const HEAD = "UNIFORM ACT ORGANIZING SIMPLIFIED RECOVERY PROCEDURES AND ENFORCEMENT MEASURES  20";
const LONG = "The creditor may ask the court for an order to pay when the debt is certain, of a fixed amount and due. ".repeat(4);

describe("the pages of a PDF that are pictures", () => {
  let photo;
  beforeAll(async () => {
    photo = await sharp({ create: { width: 60, height: 80, channels: 3, background: "#ddd" } }).jpeg().toBuffer();
  });

  /** Each page is drawn by one function. */
  const pdf = (...pages) =>
    new Promise((resolve) => {
      const doc = new PDFDocument({ size: "A4", autoFirstPage: false });
      const parts = [];
      doc.on("data", (x) => parts.push(x)).on("end", () => resolve(new Uint8Array(Buffer.concat(parts))));
      for (const draw of pages) draw(doc.addPage());
      doc.end();
    });
  const image = (doc, x, y, width, height) => doc.image(photo, x, y, { width, height });

  it("are those with a photo and no words, and those with a heading alone over one", async () => {
    const out = await wordsIn(
      await pdf(
        (d) => image(d, 0, 0, 595, 842),
        (d) => { d.text(HEAD); image(d, 50, 120, 500, 650); },
        // The same page, cut into bands by the scanner.
        (d) => { d.text(HEAD); for (let i = 0; i < 5; i += 1) image(d, 50, 120 + i * 130, 500, 130); },
      ),
    );
    expect(out.pictures).toEqual([1, 2, 3]);
    expect(out.pages[1]).toContain("UNIFORM ACT");
  });

  it("are not a title page with a logo, a text over a background, or an empty page", async () => {
    const out = await wordsIn(
      await pdf(
        (d) => { d.text(HEAD); image(d, 200, 300, 150, 150); },
        (d) => { image(d, 0, 0, 595, 842); d.text(LONG); },
        () => undefined,
        (d) => d.text(HEAD),
      ),
    );
    expect(out.pictures).toEqual([]);
  });
});
