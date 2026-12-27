"use strict";
/**
 * The Library's preview route (DOC-05).
 *
 * First and most important: a reader who may not open a document is refused
 * the PREVIEW exactly as they are refused the DOWNLOAD. A preview is the file;
 * a route that converted it for anyone holding the vault grant would be the
 * SEC-M3 hole again, reopened one path over.
 *
 * Then what the preview answers, with storage and LibreOffice replaced: the
 * cached PDF on a second look, a conversion stored by content hash on the
 * first, the light preview where LibreOffice is absent, and a 422 (never a
 * 500) for a file nothing can read.
 */
// As server.js does: an async middleware's rejection reaches the error handler.
require("../../src/shared/http/async-safe");
const express = require("express");
const request = require("supertest");

// sanitize-html's ESM parser cannot load under jest (mail-compose.test.js);
// the real library is exercised in office-preview-fallback.test.js.
jest.mock("sanitize-html", () => (html) => String(html || "").replace(/<script[\s\S]*?<\/script>/gi, ""));

jest.mock("../../src/middleware/auth", () => ({
  authMiddleware: (req, res, next) => {
    const id = req.headers["x-test-user"];
    if (!id) return res.status(401).json({ error: { code: "UNAUTHENTICATED" } });
    req.user = { user_id: id, is_ceo: false };
    return next();
  },
}));
// The vault grant (MOD-64 view) is the same first gate on both routes; it is
// the per-record check behind it that this file is about.
jest.mock("../../src/middleware/rbac", () => ({
  requirePermission: () => (_req, _res, next) => next(),
  requireAnyPermission: () => (_req, _res, next) => next(),
}));

const storage = require("../../src/services/storage.service");
const soffice = require("../../src/services/office-preview/soffice");
const service = require("../../src/modules/vault/document_vault/document_vault.service");
const preview = require("../../src/modules/vault/document_vault/document_vault.preview");
const { router } = require("../../src/modules/vault/document_vault/document_vault.routes");
const { errorHandler } = require("../../src/middleware/error-handler");
const { AppError } = require("../../src/utils/errors");

const HASH = "a".repeat(64);
const DOC_ID = "11111111-1111-4111-8111-111111111111";
const PDF = Buffer.from("%PDF-1.7\nconverted\n");
const docRow = (over = {}) => ({
  doc_id: DOC_ID, doc_type: "EMPLOYMENT_CONTRACT", storage_path: "tenant_acme/vault/doc_0011.docx",
  content_hash: HASH, original_name: "Contract.docx", ...over,
});

function app() {
  const a = express();
  a.use((req, _res, next) => {
    req.tenantDb = (fn) => fn({});
    req.identityDb = (fn) => fn({});
    req.tenant = { slug: "acme" };
    next();
  });
  a.use("/documents", router);
  a.use(errorHandler);
  return a;
}

let accessCheck;
beforeEach(() => {
  // The one rule, decided in the service: `reader` may open the document,
  // `outsider` holds the vault grant but not the record's.
  // Grants first (on LIVE), then the document (in this environment), never
  // nested: `reach` carries the action the route asked for.
  jest.spyOn(service, "readerReach").mockImplementation(async (_i, _user, action) => ({ action }));
  accessCheck = jest.spyOn(service, "assertDocumentReach").mockImplementation(async (_d, _reach, _id, user) => {
    if (user.user_id === "outsider") {
      throw new AppError("PERMISSION_DENIED", "No permission to read this document (EMPLOYMENT_CONTRACT: needs MOD-15)", 403);
    }
    return docRow();
  });
  jest.spyOn(service, "get").mockResolvedValue(docRow());
  jest.spyOn(service, "recordAccess").mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

describe("GET /documents/:id/preview: who may see it", () => {
  it("refuses a reader on preview exactly as on download", async () => {
    const fetchBytes = jest.spyOn(service, "fetchBytes");
    const convert = jest.spyOn(soffice, "convertToPdf");
    const download = await request(app()).get(`/documents/${DOC_ID}/download`).set("x-test-user", "outsider");
    const shown = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "outsider");
    expect(download.status).toBe(403);
    expect(shown.status).toBe(download.status);
    expect(shown.body.error.code).toBe(download.body.error.code);
    expect(shown.body.error.message).toBe(download.body.error.message);
    // Refused before a byte was read or a conversion started.
    expect(fetchBytes).not.toHaveBeenCalled();
    expect(convert).not.toHaveBeenCalled();
    expect(service.recordAccess).not.toHaveBeenCalled();
  });

  it("asks the same question, with the same action, on both routes", async () => {
    jest.spyOn(storage, "stat").mockResolvedValue({ size: PDF.length });
    jest.spyOn(storage, "get").mockResolvedValue(PDF);
    jest.spyOn(service, "fetchBytes").mockResolvedValue({ doc: docRow(), buffer: Buffer.from("x") });
    jest.spyOn(service, "namedDocument").mockResolvedValue(null);
    await request(app()).get(`/documents/${DOC_ID}/download`).set("x-test-user", "reader");
    await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    const calls = accessCheck.mock.calls.map((c) => [c[2], c[3].user_id, c[1].action]);
    expect(calls).toEqual([[DOC_ID, "reader", "view"], [DOC_ID, "reader", "view"]]);
  });

  it("asks for a session first", async () => {
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`);
    expect(res.status).toBe(401);
  });
});

describe("GET /documents/:id/preview: what it shows", () => {
  it("serves the cached PDF on a second look, without converting again", async () => {
    jest.spyOn(storage, "stat").mockResolvedValue({ size: PDF.length });
    const get = jest.spyOn(storage, "get").mockResolvedValue(PDF);
    const convert = jest.spyOn(soffice, "convertToPdf");
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader").buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers["x-praxis-preview"]).toBe("pdf");
    expect(res.headers["content-type"]).toMatch(/^application\/pdf/);
    expect(get).toHaveBeenCalledWith(`tenant_acme/vault/previews/${HASH}.pdf`);
    expect(convert).not.toHaveBeenCalled();
    expect(service.recordAccess).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: "OPENED" }));
  });

  it("converts once and stores the PDF under the file's content hash", async () => {
    jest.spyOn(storage, "stat").mockResolvedValue(null);
    jest.spyOn(storage, "get").mockResolvedValue(Buffer.from("docx bytes"));
    const put = jest.spyOn(storage, "put").mockResolvedValue({});
    const convert = jest.spyOn(soffice, "convertToPdf").mockResolvedValue(PDF);
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.status).toBe(200);
    expect(res.headers["x-praxis-preview"]).toBe("pdf");
    expect(convert).toHaveBeenCalledWith(Buffer.from("docx bytes"), "docx", undefined);
    expect(put).toHaveBeenCalledWith(PDF, { key: `tenant_acme/vault/previews/${HASH}.pdf`, contentType: "application/pdf" });
  });

  it("sends a PDF or an image as itself", async () => {
    service.get.mockResolvedValue(docRow({ storage_path: "tenant_acme/vault/doc_0012.png" }));
    jest.spyOn(storage, "get").mockResolvedValue(Buffer.from("png bytes"));
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.headers["x-praxis-preview"]).toBe("native");
    expect(res.headers["content-type"]).toMatch(/^image\/png/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("falls back to the light preview where LibreOffice is not installed", async () => {
    service.get.mockResolvedValue(docRow({ storage_path: "tenant_acme/vault/doc_0013.csv" }));
    jest.spyOn(storage, "stat").mockResolvedValue(null);
    jest.spyOn(storage, "get").mockResolvedValue(Buffer.from("Item;Amount\nFreight;1250\n"));
    jest.spyOn(soffice, "convertToPdf").mockRejectedValue(new soffice.SofficeError("SOFFICE_MISSING", "absent"));
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.status).toBe(200);
    expect(res.headers["x-praxis-preview"]).toBe("html");
    expect(res.body.data.kind).toBe("html");
    expect(res.body.data.html).toContain("Freight");
  });

  it("is a 422 with one sentence, never a 500, for a file nothing can read", async () => {
    service.get.mockResolvedValue(docRow({ storage_path: "tenant_acme/vault/doc_0014.pptx" }));
    jest.spyOn(storage, "stat").mockResolvedValue(null);
    jest.spyOn(storage, "get").mockResolvedValue(Buffer.from("broken"));
    jest.spyOn(soffice, "convertToPdf").mockRejectedValue(new soffice.SofficeError("SOFFICE_FAILED", "exit 81"));
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe("This file could not be read.");
  });

  it("says busy rather than waiting when the conversion queue is full", async () => {
    service.get.mockResolvedValue(docRow({ storage_path: "tenant_acme/vault/doc_0015.pptx" }));
    jest.spyOn(storage, "stat").mockResolvedValue(null);
    jest.spyOn(storage, "get").mockResolvedValue(Buffer.from("slides"));
    jest.spyOn(soffice, "convertToPdf").mockRejectedValue(new soffice.SofficeError("SOFFICE_BUSY", "full"));
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ kind: "download", reason: "busy" });
  });

  it("does not convert a file over the size cap", async () => {
    jest.spyOn(storage, "stat").mockResolvedValue(null);
    jest.spyOn(storage, "get").mockResolvedValue(Buffer.alloc(preview.MAX_CONVERT_BYTES + 1));
    const convert = jest.spyOn(soffice, "convertToPdf");
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.body.data).toEqual({ kind: "download", reason: "too_large" });
    expect(convert).not.toHaveBeenCalled();
  });

  it("offers a type nothing previews as a download", async () => {
    service.get.mockResolvedValue(docRow({ storage_path: "tenant_acme/vault/doc_0016.bin", original_name: "archive.zip" }));
    const res = await request(app()).get(`/documents/${DOC_ID}/preview`).set("x-test-user", "reader");
    expect(res.body.data).toEqual({ kind: "download", reason: "type" });
  });

  it("previews a PowerPoint stored as .bin before its extension was known, by its uploaded name", () => {
    expect(preview.officeExtOf({ storage_path: "tenant_acme/vault/doc_1.bin", original_name: "Deck.PPTX" })).toBe("pptx");
    expect(preview.officeExtOf({ storage_path: "tenant_acme/vault/doc_1.pdf", original_name: "Deck.pptx" })).toBe(null);
  });

  it("builds no cache key out of anything unsafe", () => {
    expect(preview.previewKey("acme", HASH)).toBe(`tenant_acme/vault/previews/${HASH}.pdf`);
    expect(preview.previewKey("../acme", HASH)).toBe(null);
    expect(preview.previewKey("acme", "../../etc")).toBe(null);
  });
});
