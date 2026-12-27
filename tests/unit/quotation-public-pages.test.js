/**
 * The client's quotation page (`/public/quotations/:token`): what it says
 * around the document, and the document's own pages (E2E-54: what the client
 * sees is what prints, and seeing it again is not another visit).
 */
"use strict";

const mockRow = { quotation_id: "q1", doc_number: "QT-2026-0004", status: "SENT", valid_until: "2099-12-31", language: "FR", default_output: "EXTRACT", currency: "XAF", version: 1, sent_to: "client@acme.test", share_token_hash: "x", share_expires_at: "2099-12-31T23:59:59Z", share_revoked_at: null };
const mockViews = [];
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => ({
  byShareHash: jest.fn(async (_c, hash) => (hash === require("crypto").createHash("sha256").update("good").digest("hex") ? { ...mockRow } : null)),
  insertView: jest.fn(async (_c, v) => { mockViews.push(v.kind); }),
  stampFirstView: jest.fn(async () => false),
  stampFirstDownload: jest.fn(async () => undefined),
}));
jest.mock("../../src/modules/commercial/quotation/quotation.document", () => ({
  render: jest.fn(async (_c, { language }) => ({ html: `<p>${language}</p>`, data: {}, language })),
  signedFile: jest.fn(async () => null),
  fields: jest.fn(async () => ({
    totals: { service_ht: 4197000, vat_total: 87972.5, total_ttc: 4284972.5 },
    party: { name: "Acme Trading", lines: ["12 Rue du Port"] },
    contact: { name: "Paul Ekambi", email: "sales@carrier.test", phone: "+237 233 00 00 12" },
  })),
}));
jest.mock("../../src/modules/portal/portal_signing", () => ({
  ...jest.requireActual("../../src/modules/portal/portal_signing"),
  signingKit: () => ({ digitalCards: async () => [], signatureOf: async () => null }),
  declineReasons: async () => [],
}));
jest.mock("../../src/services/pdf.service", () => ({ renderHtml: jest.fn(async (html) => Buffer.from(`PDF ${html}`)) }));
jest.mock("../../src/services/pdf-pictures", () => ({
  picturesOf: jest.fn(async (pdf) => ({ total: 1, pages: [{ width: 1588, height: 2246, text: String(pdf), image: Buffer.from("webp") }] })),
}));

const express = require("express");
const request = require("supertest");
const document = require("../../src/modules/commercial/quotation/quotation.document");

const app = express();
app.use((req, _res, next) => {
  req.tenantDbIn = async (_env, fn) => fn({ query: async () => ({ rows: [] }) });
  next();
});
app.use("/public/quotations", require("../../src/modules/commercial/quotation_public/quotation_public.routes").router);
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code, message: err.message } }));

beforeEach(() => { mockViews.length = 0; jest.clearAllMocks(); });

test("the page asks for the facts only: who it is for, what it comes to and whom to call", async () => {
  const { body, headers, status } = await request(app).get("/public/quotations/good?html=0");
  expect(status).toBe(200);
  expect(headers["cache-control"]).toBe("no-store");
  expect(body.data.quotation).toMatchObject({
    doc_number: "QT-2026-0004",
    totals: { ht: 4197000, vat: 87972.5, ttc: 4284972.5 },
    party: { name: "Acme Trading" },
    contact: { name: "Paul Ekambi", email: "sales@carrier.test", phone: "+237 233 00 00 12" },
  });
  expect(body.data.html).toBeUndefined();
  expect(body.data.language).toBe("FR");
  expect(document.render).not.toHaveBeenCalled();
  expect(mockViews).toEqual(["VIEW"]);
});

test("a page opened before the change still gets the document's HTML", async () => {
  const { body } = await request(app).get("/public/quotations/good");
  expect(body.data.html).toBe("<p>FR</p>");
});

test("the pages come as pictures with their words, in the quotation's own language, and are not another visit", async () => {
  const { body, headers, status } = await request(app).get("/public/quotations/good/pages?lang=EN");
  expect(status).toBe(200);
  expect(headers["cache-control"]).toBe("private, no-store");
  expect(body.data.total).toBe(1);
  expect(body.data.pages[0]).toMatchObject({ width: 1588, height: 2246, text: "PDF <p>FR</p>" });
  expect(body.data.pages[0].src).toMatch(/^data:image\/webp;base64,/);
  expect(mockViews).toEqual([]);
});

test("a link that opens nothing shows no page either", async () => {
  for (const path of ["/public/quotations/wrong?html=0", "/public/quotations/wrong/pages"]) {
    const { status, body } = await request(app).get(path);
    expect(status).toBe(404);
    expect(body.error.code).toBe("NOT_FOUND");
  }
  expect(document.render).not.toHaveBeenCalled();
});

test("a signed one shows its signed file, whatever language is asked for (SIG-03)", async () => {
  document.signedFile.mockResolvedValueOnce({ buffer: Buffer.from("PDF as it was signed") });
  const { body, status } = await request(app).get("/public/quotations/good/pages?lang=EN");
  expect(status).toBe(200);
  expect(body.data.pages[0].text).toBe("PDF as it was signed");
  expect(document.render).not.toHaveBeenCalled();
});
