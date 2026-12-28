"use strict";

/**
 * Several papers made into one PDF (services/pdf-join.js): what is in it, in
 * which order, and that a file which cannot be read is said, never skipped.
 */

const { PDFDocument, PDFName, PDFDict, degrees } = require("@cantoo/pdf-lib");
const sharp = require("sharp");
const { measure, join } = require("../../src/services/pdf-join");

async function pdf(pages = 1, { size = [300, 400], turn = 0 } = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const page = doc.addPage(size);
    page.drawText(`Page ${i + 1}`, { x: 20, y: 200 });
    if (turn) page.setRotation(degrees(turn));
  }
  return Buffer.from(await doc.save());
}
const photo = (width, height) => sharp({ create: { width, height, channels: 3, background: "#88aaff" } }).jpeg().toBuffer();
const part = (file, over = {}) => ({ file, kind: "pdf", title: "Bill", ...over });

test("the invoice, its list, then each bill, with the page each begins on and a table of contents", async () => {
  const out = await join({
    title: "Facture nº 12", language: "fr", parts: [
      part(await pdf(2), { title: "Facture" }), part(await pdf(), { title: "Justificatifs" }),
      part(await pdf(3), { title: "Transporteur", under: true, strip: "1. Transporteur" }), part(await photo(400, 200), { kind: "image", title: "Port", under: true, strip: "2. Port" }),
    ],
  });
  expect(out).toMatchObject({ pages: 7, starts: [1, 3, 4, 7] });
  const doc = await PDFDocument.load(out.pdf);
  expect(doc.getPageCount()).toBe(7);
  expect(doc.getTitle()).toBe("Facture nº 12");
  const outlines = doc.catalog.lookup(PDFName.of("Outlines"), PDFDict);
  expect(outlines.lookup(PDFName.of("First"), PDFDict).lookup(PDFName.of("Title")).decodeText()).toBe("Facture");
});

test("the name of a bill stands in a strip added above its page: nothing on the page is covered", async () => {
  const { pdf: file } = await join({ title: "x", parts: [part(await pdf()), part(await pdf(), { strip: "1. Port" })] });
  const [plain, labelled] = (await PDFDocument.load(file)).getPages().map((p) => p.getCropBox());
  expect(plain).toMatchObject({ width: 300, height: 400 });
  expect(labelled.width).toBe(300);
  expect(labelled.height).toBeGreaterThan(400);
  expect(labelled.y).toBe(0);
});

test.each([[90, "x"], [270, "x"], [180, "y"]])("a page its scanner turned by %i degrees has its strip at the top as it is read", async (turn, axis) => {
  const { pdf: file } = await join({ title: "x", parts: [part(await pdf(1, { turn }), { strip: "1. Port" })] });
  const box = (await PDFDocument.load(file)).getPage(0).getCropBox();
  // The page grew on the side its reader sees as its top.
  expect(axis === "x" ? box.width : box.height).toBeGreaterThan(axis === "x" ? 300 : 400);
  expect(axis === "x" ? box.height : box.width).toBe(axis === "x" ? 400 : 300);
});

test("a photo becomes an A4 page, lying down when it is wider than tall", async () => {
  const { pdf: file } = await join({ title: "x", parts: [part(await photo(900, 400), { kind: "image" }), part(await photo(400, 900), { kind: "image" })] });
  const sizes = (await PDFDocument.load(file)).getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())]);
  expect(sizes).toEqual([[842, 595], [595, 842]]);
});

test("names the built-in font cannot write do not stop a package", async () => {
  await expect(join({ title: "→ Đông 船", parts: [part(await pdf(), { title: "船", strip: "Nº 12 → 14 Đông 船 " + "very long name ".repeat(30) })] })).resolves.toMatchObject({ pages: 1 });
});

describe("a file that cannot be read", () => {
  const cut = async () => { const whole = await pdf(4); return whole.subarray(0, Math.floor(whole.length / 2)); };

  test.each([
    ["cut on its way", cut, "pdf"],
    ["not a PDF at all", async () => Buffer.from("hello"), "pdf"],
    ["not a picture", async () => Buffer.from("hello"), "image"],
  ])("%s is refused when it is measured, and named by its place when it is joined", async (_what, make, kind) => {
    const file = await make();
    await expect(measure({ file, kind })).rejects.toMatchObject({ code: "UNREADABLE" });
    await expect(join({ title: "x", parts: [part(await pdf()), part(file, { kind })] })).rejects.toMatchObject({ code: "PART_1_UNREADABLE" });
  });

  test("a password is said apart: the bill is fine, its lock is not", async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.encrypt({ userPassword: "secret", ownerPassword: "secret" });
    const locked = Buffer.from(await doc.save());
    await expect(measure({ file: locked, kind: "pdf" })).rejects.toMatchObject({ code: "PROTECTED" });
  });

  test("a good one says how many pages it has", async () => {
    await expect(measure({ file: await pdf(3), kind: "pdf" })).resolves.toEqual({ pages: 3 });
    await expect(measure({ file: await photo(40, 40), kind: "image" })).resolves.toEqual({ pages: 1 });
  });
});
