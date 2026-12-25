/**
 * The file check of a certified copy (mail/certified_copy/file-check.js), on
 * real PDFs in its real process.
 *
 * Two mistakes would each make it worthless: calling a forged copy genuine, and
 * calling a genuine one forged because a phone saved it again. The files here
 * are drawn by pdfkit; the fuller set it was measured on (Ghostscript, Cairo,
 * MuPDF and LibreOffice re-saves, picture patches, outlined digits) is
 * described in doc/MAIL_CERTIFIED_COPY.md.
 */
"use strict";

const PDFDocument = require("pdfkit");
const pdf = require("../../src/services/pdf.service");
const { check } = require("../../src/modules/mail/certified_copy/file-check");
const template = require("../../src/services/documents/templates/mail-copy");

const COPY = { language: "en", count: 2, company: "Littoral Transit SARL", code: "HJ4M7KN7QYD1", host: "site.example" };
const marks = template.marks(COPY);
const [code, page, of, at] = marks.foot;
const TEXT = [
  ["From: Paul Etoundi", "Please pre-finance the customs duties of file LT-2026-118.", "The amount is 4 850 000 XAF, to be repaid within 30 days."],
  ["From: Nadege Mbarga", "We confirm the pre-financing of 4 850 000 XAF.", "Our fee is 2%, as agreed on the telephone this morning."],
];

/** A copy as we would issue it: a heading for each email, a closing line, and our line at the foot of each page. */
function draw({ text = TEXT, headings = marks.emails, end = marks.end, size = [595, 842], move = 0, over = null, drop = [], info = {}, ...options } = {}) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size, margin: 0, autoFirstPage: false, info, ...options });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c)).on("end", () => resolve(Buffer.concat(chunks)));
    const pages = [...text.map((lines, i) => [headings[i], ...lines]), [end, "What was checked, and how to check this copy."]];
    pages.forEach((lines, i) => {
      if (drop.includes(i + 1)) return;
      doc.addPage();
      doc.font("Helvetica").fontSize(12);
      lines.forEach((line, n) => doc.text(line, 50 + move, 80 + move + n * 50, { width: 495 }));
      doc.fontSize(8).text(`${code} ${page}${i + 1}${of}${pages.length} ${at}`, 50 + move, 760 + move, { lineBreak: false });
      if (over && over.page === i + 1) over.draw(doc);
    });
    doc.end();
  });
}

let issued;
const ask = (file) => check({ issued, hash: pdf.contentHash(issued), file, marks });
const swap = (was, is) => TEXT.map((lines) => lines.map((l) => l.replace(was, is)));

beforeAll(async () => { issued = await draw(); });

describe("a genuine copy", () => {
  it("is the exact file, byte for byte", async () => {
    await expect(ask(Buffer.from(issued))).resolves.toEqual({ verdict: "EXACT" });
  });

  it("saved again, or printed on other paper, still says the same", async () => {
    await expect(ask(await draw({ info: { Producer: "A phone" } }))).resolves.toEqual({ verdict: "SAME_WORDS" });
    await expect(ask(await draw({ size: [612, 900], move: 9 }))).resolves.toEqual({ verdict: "SAME_WORDS" });
  });
});

describe("a forged one", () => {
  it("names the email whose words were changed, by its number and never by its words", async () => {
    const found = await ask(await draw({ text: [swap("4 850 000", "4 350 000")[0], TEXT[1]] }));
    expect(found).toEqual({ verdict: "CHANGED", changed: [1], missing: [], around: false });
  });

  it("is caught when a box hides a line and the words under it stay", async () => {
    const over = { page: 1, draw: (doc) => doc.rect(45, 178, 480, 16).fill("#ffffff") };
    await expect(ask(await draw({ over }))).resolves.toEqual({ verdict: "LOOKS_CHANGED", pages: [1] });
  });

  it("is caught when a line is added, or our own closing words are changed", async () => {
    const more = [TEXT[0], [...TEXT[1], "No repayment is due."]];
    await expect(ask(await draw({ text: more }))).resolves.toMatchObject({ verdict: "CHANGED", changed: [2] });
    const headings = [marks.emails[0], marks.emails[1]];
    await expect(ask(await draw({ headings, end: `${marks.end} Paid.` }))).resolves.toMatchObject({ verdict: "CHANGED", changed: [], around: true });
  });

  it("says which pages are missing", async () => {
    await expect(ask(await draw({ drop: [2] }))).resolves.toEqual({ verdict: "INCOMPLETE", missing: [2] });
  });
});

describe("something else", () => {
  it("is not taken for a copy", async () => {
    const letter = [["Dear Sir,", "Please find our quotation for the transport of forty pallets."], ["Yours faithfully,", "The commercial department of another company."]];
    await expect(ask(await draw({ text: letter, headings: ["Quotation", "Terms"], end: "Page of terms" }))).resolves.toEqual({ verdict: "OTHER" });
  });

  it("is said to be locked or unreadable, never genuine", async () => {
    await expect(ask(await draw({ userPassword: "secret", pdfVersion: "1.7" }))).resolves.toEqual({ verdict: "LOCKED" });
    await expect(ask(Buffer.from("not a pdf at all"))).resolves.toEqual({ verdict: "UNREADABLE" });
    await expect(ask(Buffer.concat([issued.subarray(0, 200), Buffer.from("broken")]))).resolves.toEqual({ verdict: "UNREADABLE" });
  });

  it("two files at once, and the third is asked to wait", async () => {
    const file = await draw({ info: { Producer: "x" } });
    const three = await Promise.allSettled([ask(file), ask(file), ask(file)]);
    expect(three.map((r) => r.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
    expect(three[2].reason).toMatchObject({ code: "CHECK_BUSY", status: 503 });
  });
});

describe("when the reader itself dies", () => {
  it("answers that the file could not be read, and the next file is still checked", async () => {
    const processes = require("child_process");
    const { fork } = processes;
    let dies = true;
    jest.isolateModules(() => {
      processes.fork = (...args) => {
        const reader = fork(...args);
        if (dies) reader.kill("SIGKILL"); // what a crash of the drawing library looks like from here
        return reader;
      };
      try {
        const alone = require("../../src/modules/mail/certified_copy/file-check");
        ask.alone = (file) => alone.check({ issued, hash: pdf.contentHash(issued), file, marks });
      } finally {
        processes.fork = fork;
      }
    });
    const again = await draw({ info: { Producer: "A phone" } });
    await expect(ask.alone(again)).resolves.toEqual({ verdict: "UNREADABLE" });
    dies = false;
    await expect(ask.alone(again)).resolves.toEqual({ verdict: "SAME_WORDS" });
  });
});
