/**
 * A scanned PDF is stored lighter, and its original stays 30 days (owner
 * decision, 28/12/2026): services/pdf-lighter.js, services/pdf-work.js and
 * document_vault.originals.js.
 *
 * Real PDFs, made here: what matters is what a reader sees afterwards, and that
 * a file which must not change does not.
 */
"use strict";

const crypto = require("crypto");
const PDFKit = require("pdfkit");
const sharp = require("sharp");
const { PDFDocument, PDFName, PDFHexString } = require("@cantoo/pdf-lib");
const { lighten } = require("../../src/services/pdf-lighter");
const pdfWork = require("../../src/services/pdf-work");

const { lighter } = pdfWork;
const { picturesOf } = require("../../src/services/pdf-pictures");

/** A page as a scanner sends it: 300 dpi, paper grain, a red stamp at the top left. */
let photo;
const scanned = async (space = "srgb") => {
  const width = 2480;
  const height = 3508;
  const points = (w, h, extra) => sharp({ create: { width: w, height: h, channels: 3, background: "#c01020", ...extra } }).raw().toBuffer();
  const raw = (w, h) => ({ width: w, height: h, channels: 3 });
  const grain = await points(width, height, { noise: { type: "gaussian", mean: 236, sigma: 12 } });
  const page = sharp(
    await sharp(grain, { raw: raw(width, height) }).composite([{ input: await points(400, 400), raw: raw(400, 400), left: 200, top: 200 }]).removeAlpha().raw().toBuffer(),
    { raw: raw(width, height) },
  );
  return (space === "b-w" ? page.toColourspace("b-w") : page).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
};

const pdfOf = (pages, { words = null } = {}) => new Promise((resolve, reject) => {
  const doc = new PDFKit({ size: "A4", margin: 0, autoFirstPage: false });
  const parts = [];
  doc.on("data", (d) => parts.push(d)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
  for (const picture of pages) {
    doc.addPage();
    if (picture) doc.image(picture, 0, 0, { width: 595.28, height: 841.89 });
    if (words) doc.fontSize(12).fillColor("#000").text(words, 60, 700);
  }
  doc.end();
});

const pixel = async (image, left, top) => [...await sharp(image).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];

beforeAll(async () => { photo = await scanned(); }, 60000);
afterAll(() => pdfWork.close());

describe("a heavy scan", () => {
  let heavy;
  let light;
  beforeAll(async () => {
    heavy = await pdfOf([photo, await scanned("b-w")], { words: "Total 90 000 FCFA" });
    light = await lighten(Uint8Array.from(heavy));
  }, 60000);

  test("loses most of its weight and none of its pages", async () => {
    expect(heavy.length).toBeGreaterThan(2 * 1024 * 1024);
    expect(light.kept).toBeUndefined();
    expect(light.pdf.length).toBeLessThan(heavy.length / 2);
    expect(light).toMatchObject({ pages: 2, redrawn: 2 });
  });

  test("still shows the same page: the stamp where it was, in its colour, and its words as text", async () => {
    const { pages } = await picturesOf(Buffer.from(light.pdf), { width: 595 });
    const [r, g, b] = await pixel(pages[0].image, 95, 95);
    expect(r).toBeGreaterThan(170);
    expect(g).toBeLessThan(50);
    expect(b).toBeLessThan(65);
    expect(Math.min(...await pixel(pages[0].image, 400, 400))).toBeGreaterThan(200);
    expect(pages[0].text).toContain("Total 90 000 FCFA");
    // The grey page is still grey: a colour count that no longer matches prints noise.
    const grey = await pixel(pages[1].image, 400, 400);
    expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(6);
  });

  test("keeps 200 dots an inch, so small print is still sharp on paper", async () => {
    const doc = await PDFDocument.load(light.pdf);
    const widths = doc.context.enumerateIndirectObjects()
      .map(([, o]) => o.dict).filter((d) => d && String(d.get(PDFName.of("Subtype"))) === "/Image")
      .map((d) => d.get(PDFName.of("Width")).asNumber());
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(1640);
  });

  test("is not made lighter twice", async () => {
    expect((await lighten(light.pdf)).pdf).toBeUndefined();
  });
});

describe("a file that must stay as it came", () => {
  test("one that is light already", async () => {
    expect(await lighten(Uint8Array.from(await pdfOf([null], { words: "One line" })))).toEqual({ kept: "LIGHT" });
  });

  test("one that is signed: a changed byte breaks the signature", async () => {
    const doc = await PDFDocument.load(await pdfOf([photo]));
    doc.context.register(doc.context.obj({ Type: "Sig", ByteRange: [0, 10, 20, 30], Contents: PDFHexString.of("00") }));
    expect(await lighten(await doc.save({ useObjectStreams: false }))).toEqual({ kept: "SIGNED" });
  });

  test("one that is protected", async () => {
    const doc = await PDFDocument.load(await pdfOf([photo]));
    doc.encrypt({ ownerPassword: "owner", userPassword: "", permissions: { modifying: false } });
    expect((await lighten(await doc.save())).pdf).toBeUndefined();
  });

  test("one that carries other files, as an electronic invoice does", async () => {
    const doc = await PDFDocument.load(await pdfOf([photo]));
    await doc.attach(Buffer.from("<Invoice/>"), "factur-x.xml", { mimeType: "text/xml" });
    expect(await lighten(await doc.save())).toEqual({ kept: "CARRIES_FILES" });
  });

  test("one that does not open is stored whole, and never refuses the upload", async () => {
    const broken = Buffer.concat([Buffer.from("%PDF-1.7\n"), crypto.randomBytes(600 * 1024)]);
    expect((await lighten(Uint8Array.from(broken))).pdf).toBeUndefined();
    await expect(lighter(broken)).resolves.toBeNull();
  });
});

test("an upload stores the lighter copy, fingerprints it, and keeps the original for 30 days", async () => {
  jest.resetModules();
  const stored = new Map();
  jest.doMock("../../src/services/storage.service", () => ({
    put: jest.fn(async (bytes, { key }) => { stored.set(key, bytes); }),
    get: jest.fn(async (key) => stored.get(key)),
    delete: jest.fn(async (key) => { stored.delete(key); }),
  }));
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const originals = require("../../src/modules/vault/document_vault/document_vault.originals");
  const { byteKeysFor } = require("../../src/modules/vault/document_vault/attachment_outbox.service");
  let row = null;
  const client = {
    query: async (sql, params) => {
      const insert = /INSERT INTO "?document_vault"?\s*\(([^)]*)\)/i.exec(sql);
      if (insert) {
        const columns = insert[1].split(",").map((c) => c.trim().replace(/"/g, ""));
        row = { doc_id: "d-1", ...Object.fromEntries(columns.map((c, i) => [c, params[i]])) };
        return { rows: [row] };
      }
      if (/SELECT storage_path, original_until/.test(sql)) return { rows: [row] };
      if (/original_until < \$1/.test(sql)) return { rows: row.original_until && row.original_until < new Date(params[0]) ? [row] : [] };
      if (/SET original_until = NULL/.test(sql)) { row = { ...row, original_until: null, original_bytes: null }; return { rows: [] }; }
      return { rows: [] };
    },
  };
  const heavy = await pdfOf([photo]);
  const upload = (extra) => vault.createDocument(client, { file: { buffer: heavy, mimetype: "application/pdf" }, originalName: "bill.pdf", slug: "acme", ...extra });

  await upload();
  const [kept] = [...stored.keys()].filter((k) => !k.endsWith(".original.pdf"));
  expect(stored.get(kept).length).toBeLessThan(heavy.length / 2);
  // The fingerprint is of what is stored, or every later check of it would fail.
  expect(row.content_hash).toBe(crypto.createHash("sha256").update(stored.get(kept)).digest("hex"));
  expect(row.original_bytes).toBe(heavy.length);
  const days = (row.original_until - Date.now()) / 86400000;
  expect(days).toBeGreaterThan(29.9);
  expect(days).toBeLessThanOrEqual(30);
  expect((await originals.fetchOriginal(client, "d-1")).equals(heavy)).toBe(true);
  // Whatever deletes the file deletes its original too.
  expect(byteKeysFor(kept, [])).toContain(originals.originalKey(kept));

  expect(await originals.purgeExpired(client)).toEqual({ originals: 0, originals_failed: 0 });
  expect(await originals.purgeExpired(client, { now: new Date(Date.now() + 31 * 86400000) })).toEqual({ originals: 1, originals_failed: 0 });
  expect([...stored.keys()]).toEqual([kept]);
  await expect(originals.fetchOriginal(client, "d-1")).rejects.toMatchObject({ code: "ORIGINAL_GONE", status: 410 });

  // An email received, a certificate: the very bytes are the evidence.
  stored.clear();
  await upload({ exact: true });
  expect([...stored.values()].map((b) => b.equals(heavy))).toEqual([true]);
  expect(row.original_until).toBeUndefined();
  require("../../src/services/pdf-work").close();
}, 60000);
