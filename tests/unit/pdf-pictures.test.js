/**
 * The pages of a document as pictures (services/pdf-pictures.js): what the
 * website shows a client is what prints, on a phone too old for a PDF reader
 * as well.
 */
"use strict";

const { EventEmitter } = require("events");
const PDFDocument = require("pdfkit");
const sharp = require("sharp");

/** A small A4 PDF: a red square one inch from the top left of page one, a line of words on each page. */
function sample(pages = 1) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0 });
    const parts = [];
    doc.on("data", (d) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
    for (let n = 1; n <= pages; n += 1) {
      if (n > 1) doc.addPage();
      doc.rect(72, 72, 72, 72).fill("#ff0000");
      doc.fill("#000000").fontSize(12).text("Q U O T A T I O N", 72, 200).text(`Page ${n}: 4 284 973 FCFA`, 72, 240);
    }
    doc.end();
  });
}

describe("a real document, drawn", () => {
  const { picturesOf } = require("../../src/services/pdf-pictures");

  test("each page is a WebP of the sheet, at the width asked for, with its words", async () => {
    const { total, pages } = await picturesOf(await sample(2), { width: 595 });
    expect(total).toBe(2);
    expect(pages.map((p) => [p.width, p.height])).toEqual([[595, 841], [595, 841]]);
    const meta = await sharp(pages[0].image).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 595, height: 841 });
    // A title set in spaced letters is read as a word, not letter by letter.
    expect(pages[1].text).toContain("QUOTATION");
    expect(pages[1].text).toContain("Page 2: 4 284 973 FCFA");
    // The square is where it prints, on white paper.
    const at = async (left, top) => [...await sharp(pages[0].image).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
    const [r, g, b] = await at(100, 100);
    expect(r).toBeGreaterThan(240);
    expect(g + b).toBeLessThan(30);
    expect(Math.min(...await at(20, 20))).toBeGreaterThan(250);
  });

  test("a longer document says how many pages it has, and draws the first ones", async () => {
    const { total, pages } = await picturesOf(await sample(3), { width: 200, max: 2 });
    expect(total).toBe(3);
    expect(pages).toHaveLength(2);
  });

  test("two documents at once each get their own pages", async () => {
    const [one, two] = await Promise.all([picturesOf(await sample(1), { width: 200 }), picturesOf(await sample(2), { width: 300 })]);
    expect([one.total, one.pages[0].width, two.total, two.pages[1].width]).toEqual([1, 200, 2, 300]);
  });

  test("what is not a PDF is told, and the next document is still drawn", async () => {
    await expect(picturesOf(Buffer.from("not a pdf"))).rejects.toThrow(/could not be drawn/);
    await expect(picturesOf(await sample(1), { width: 100 })).resolves.toMatchObject({ total: 1 });
  });
});

describe("the thread that draws", () => {
  const mockThreads = [];
  class FakeWorker extends EventEmitter {
    constructor() { super(); this.asked = []; this.ended = 0; mockThreads.push(this); }
    unref() {}
    postMessage(m) { this.asked.push(m); }
    terminate() { this.ended += 1; return Promise.resolve(1); }
    answer(i = 0) { this.emit("message", { id: this.asked[i].id, drawn: { total: 0, pages: [] } }); }
  }
  let draw;
  beforeEach(() => {
    mockThreads.length = 0;
    jest.resetModules();
    jest.doMock("worker_threads", () => ({ Worker: FakeWorker }));
    jest.useFakeTimers();
    draw = require("../../src/services/pdf-pictures").picturesOf;
  });
  afterEach(() => { jest.useRealTimers(); jest.dontMock("worker_threads"); });

  test("one thread draws for everybody, and rests a minute after the last", async () => {
    const [a, b] = [draw(Buffer.from("a")), draw(Buffer.from("b"))];
    expect(mockThreads).toHaveLength(1);
    mockThreads[0].answer(1);
    mockThreads[0].answer(0);
    await Promise.all([a, b]);
    jest.advanceTimersByTime(59_000);
    expect(mockThreads[0].ended).toBe(0);
    jest.advanceTimersByTime(2_000);
    expect(mockThreads[0].ended).toBe(1);
    const c = draw(Buffer.from("c"));
    expect(mockThreads).toHaveLength(2);
    mockThreads[1].answer();
    await c;
  });

  test("a document that takes too long is given up in words a person can act on, with its thread", async () => {
    const slow = draw(Buffer.from("a"));
    const said = expect(slow).rejects.toMatchObject({ code: "PDF_TIMEOUT", status: 503 });
    jest.advanceTimersByTime(31_000);
    await said;
    expect(mockThreads[0].ended).toBe(1);
    const next = draw(Buffer.from("b"));
    expect(mockThreads).toHaveLength(2);
    mockThreads[1].answer();
    await expect(next).resolves.toEqual({ total: 0, pages: [] });
  });

  test("a thread that dies fails what it was drawing, and nothing after it", async () => {
    const lost = draw(Buffer.from("a"));
    mockThreads[0].emit("error", new Error("out of memory"));
    await expect(lost).rejects.toThrow("out of memory");
    const next = draw(Buffer.from("b"));
    mockThreads[1].answer();
    await expect(next).resolves.toMatchObject({ total: 0 });
  });
});
