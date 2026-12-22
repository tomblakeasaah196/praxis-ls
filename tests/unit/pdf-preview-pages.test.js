/**
 * Every preview shows the document's real pages (owner, 22/12/2026: what you
 * see is what prints). Two pieces make that quick and safe: the recent prints
 * kept for ten minutes (services/pdf-cache.js), and the answer that gives the
 * database connection back before it prints (shared/http/send-pdf.js). The
 * website shows the same pages as pictures (services/pdf-pictures.js).
 */
"use strict";

const { EventEmitter } = require("events");
const pdf = require("../../src/services/pdf.service");
const drawing = require("../../src/services/pdf-pictures");
const { renderCached, picturesCached } = require("../../src/services/pdf-cache");
const { sendPdf, sendPictures } = require("../../src/shared/http/send-pdf");

let n = 0;
/** HTML no other test has printed. */
const html = () => `<p>document ${(n += 1)}</p>`;
const gone = () => Object.assign(new Error("left"), { name: "AbortError" });
let render;
beforeEach(() => { render = jest.spyOn(pdf, "renderHtml").mockImplementation(async (h) => Buffer.from(`PDF ${h}`)); });
afterEach(() => jest.restoreAllMocks());

describe("recent prints", () => {
  test("the same document is printed once, a changed one again", async () => {
    const h = html();
    await renderCached(h);
    await renderCached(h);
    expect(render).toHaveBeenCalledTimes(1);
    await renderCached(`${h} `);
    expect(render).toHaveBeenCalledTimes(2);
  });

  test("two people opening one document at once share one print", async () => {
    const h = html();
    const [a, b] = await Promise.all([renderCached(h), renderCached(h)]);
    expect(render).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
  });

  test("a preview's clickable pages are never given to someone who downloads", async () => {
    const h = html();
    await renderCached(h, { fieldLinks: true });
    await renderCached(h);
    expect(render.mock.calls.map(([, o]) => o.fieldLinks)).toEqual([true, false]);
  });

  test("a failed print is told and not remembered", async () => {
    const h = html();
    render.mockRejectedValueOnce(new Error("no browser"));
    await expect(renderCached(h)).rejects.toThrow("no browser");
    await expect(renderCached(h)).resolves.toBeInstanceOf(Buffer);
  });

  test("a reader who left does not take the page from the one beside them", async () => {
    const h = html();
    render.mockRejectedValueOnce(gone());
    const first = renderCached(h);
    const second = renderCached(h);
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(second).resolves.toBeInstanceOf(Buffer);
  });
});

describe("the pages as pictures", () => {
  let draw;
  beforeEach(() => {
    draw = jest.spyOn(drawing, "picturesOf").mockImplementation(async (buffer) => ({ total: 1, pages: [{ width: 2, height: 3, text: String(buffer), image: Buffer.from("webp") }] }));
  });

  test("they are drawn from the very PDF a download gives, once", async () => {
    const h = html();
    await renderCached(h);
    const first = await picturesCached(h);
    const again = await picturesCached(h);
    expect(first.pages[0].text).toBe(`PDF ${h}`);
    expect(again).toBe(first);
    expect(render).toHaveBeenCalledTimes(1);
    expect(draw).toHaveBeenCalledTimes(1);
  });

  test("pages that could not be drawn are drawn again for the next reader", async () => {
    const h = html();
    draw.mockRejectedValueOnce(new Error("no canvas"));
    await expect(picturesCached(h)).rejects.toThrow("no canvas");
    await expect(picturesCached(h)).resolves.toMatchObject({ total: 1 });
  });

  test("the answer carries each picture and its words, and is kept nowhere", async () => {
    const order = [];
    render.mockImplementation(async () => { order.push("print"); return Buffer.from("PDF"); });
    const res = response();
    await sendPictures({ releaseDb: () => order.push("release") }, res, { html: html() });
    expect(order).toEqual(["release", "print"]);
    expect(res.headers["Cache-Control"]).toBe("private, no-store");
    expect(res.sent).toEqual({ data: { total: 1, pages: [{ width: 2, height: 3, text: "PDF", src: `data:image/webp;base64,${Buffer.from("webp").toString("base64")}` }] } });
  });
});

/** A response that only remembers. */
function response() {
  const res = Object.assign(new EventEmitter(), { headers: {}, sent: null, writableFinished: false, destroyed: false });
  res.set = (k, v) => { res.headers[k] = v; return res; };
  res.send = (b) => { res.sent = b; return res; };
  res.json = res.send;
  return res;
}

describe("answering with the pages", () => {

  test("the database connection goes back before the document is printed", async () => {
    const order = [];
    render.mockImplementation(async () => { order.push("print"); return Buffer.from("PDF"); });
    const res = response();
    await sendPdf({ releaseDb: () => order.push("release") }, res, { html: html(), filename: "Devis Q-1, Client SA.pdf" });
    expect(order).toEqual(["release", "print"]);
    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Disposition"]).toMatch(/^inline; /);
    expect(res.headers["Cache-Control"]).toBe("private, no-store");
    expect(String(res.sent)).toBe("PDF");
  });

  test("a download is an attachment", async () => {
    const res = response();
    await sendPdf({}, res, { html: html(), filename: "x.pdf", inline: false });
    expect(res.headers["Content-Disposition"]).toMatch(/^attachment; /);
  });

  test("a reader who left is not answered, and it is no fault", async () => {
    const res = response();
    render.mockImplementation((_h, { signal }) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(gone()))));
    const answer = sendPdf({}, res, { html: html() });
    res.emit("close");
    await expect(answer).resolves.toBeUndefined();
    expect(res.sent).toBeNull();
  });

  test("a print that fails is told", async () => {
    render.mockRejectedValue(new Error("no browser"));
    await expect(sendPdf({}, response(), { html: html() })).rejects.toThrow("no browser");
  });
});

/**
 * A screen that shows pages asks for the facts beside them with `?html=0`:
 * the page's HTML is half a megabyte, on every pause in typing. A tab opened
 * before the pages came still gets it.
 */
describe("the facts beside the pages", () => {
  const template = require("../../src/modules/documents/template/template.controller");
  const templates = require("../../src/modules/documents/template/template.service");
  const contracts = require("../../src/modules/hr/hr_contract/hr_contract.controller");
  const engine = require("../../src/modules/hr/hr_contract/hr_contract.engine");
  const contractRepo = require("../../src/modules/hr/hr_contract/hr_contract.repo");
  const signing = require("../../src/modules/hr/hr_contract/hr_contract.sign");

  const answer = (handler, req) => new Promise((resolve, reject) => {
    handler({ tenantDb: (fn) => fn({}), protocol: "https", get: () => "app.example", headers: {}, query: {}, body: {}, params: {}, ...req },
      { json: (b) => resolve(b.data) }, reject);
  });

  beforeEach(() => {
    jest.spyOn(templates, "preview").mockResolvedValue({ html: "<html>", entity: { name: "Example SARL" } });
  });

  test("the Document Studio", async () => {
    expect(await answer(template.preview, { params: { docType: "QUOTATION" }, query: { html: "0" } })).toEqual({ entity: { name: "Example SARL" } });
    expect(await answer(template.preview, { params: { docType: "QUOTATION" } })).toHaveProperty("html", "<html>");
  });

  test("a person's own contract, and the sentence they accept in plain words", async () => {
    jest.spyOn(contractRepo, "ownedBy").mockResolvedValue({ hr_contract_id: "c1", status: "ISSUED", kind: "EMPLOYMENT", language: "en" });
    jest.spyOn(engine, "documentData").mockResolvedValue({ data: { language: "en", acceptance: "I accept the terms of the <strong>Company</strong> &amp; its rules." }, entity_id: null });
    jest.spyOn(signing, "state").mockResolvedValue({ company: null, person: null });
    const mine = { params: { id: "c1" }, user: { employee_id: "e1" } };

    const shown = await answer(contracts.mineOne, { ...mine, query: { html: "0" } });
    expect(shown.acceptance).toBe("I accept the terms of the Company & its rules.");
    expect(shown.html).toBeUndefined();
    expect(templates.preview).not.toHaveBeenCalled();
    expect((await answer(contracts.mineOne, mine)).html).toBe("<html>");
  });
});
