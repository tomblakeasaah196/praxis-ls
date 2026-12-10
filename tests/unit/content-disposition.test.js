/**
 * Faults b9c26282 (mail attachment download) and d8e69a56 (Praxis AI Word
 * export), 09/12 and 10/12/2026: "Invalid character in header content
 * ["Content-Disposition"]". A file name with a character outside Latin-1 (an em
 * dash, a curly apostrophe, an emoji) made Node's `setHeader` throw, so the
 * person got a 500 and no file. The browser side of the same failure was
 * recorded as a8ab9d58 and 5812cf59 (500 DOWNLOAD_FAILED).
 *
 * `res.setHeader` here runs Node's own header check, so a test passes only if
 * the header Node would actually send is valid.
 */
"use strict";

const http = require("http");

jest.mock("../../src/modules/documents/template/template.service", () => ({
  reportFile: jest.fn(async () => Buffer.from("report")),
}));
jest.mock("../../src/services/spreadsheet", () => {
  const actual = jest.requireActual("../../src/services/spreadsheet");
  return { ...actual, resolveContext: jest.fn(async () => ({ tenant: {}, entity: {}, timezone: "Africa/Douala", env: "live" })) };
});
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({
  fetchBytes: jest.fn(async () => ({ buffer: Buffer.from("file") })),
}));

const { contentDisposition } = require("../../src/shared/http/content-disposition");

/** A response whose setHeader enforces what Node enforces. */
function fakeRes() {
  const headers = {};
  return {
    headers,
    setHeader(name, value) {
      http.validateHeaderValue(name, value);
      headers[name.toLowerCase()] = value;
    },
    send: jest.fn(),
  };
}

/** The real name a browser reads back from `filename*`. */
function starName(header) {
  const m = /filename\*=UTF-8''([^;]+)/.exec(header);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Run an asyncHandler-wrapped handler; resolves to the error it passed to next, if any. */
async function run(handler, req, res) {
  let failure = null;
  await handler(req, res, (err) => {
    failure = err || null;
  });
  return failure;
}

describe("contentDisposition", () => {
  test.each([
    "Rapport — août 2026.pdf",
    "Client’s invoice.pdf",
    "Scan 📎 final.png",
    'He said "hi".txt',
    "Ligne\r\nInjectée.txt",
  ])("%j gives a header Node accepts, and keeps the real name", (name) => {
    const header = contentDisposition(name);
    expect(() => http.validateHeaderValue("Content-Disposition", header)).not.toThrow();
    expect(header.startsWith("attachment; filename=\"")).toBe(true);
    expect(starName(header)).toBe(name.replace(/[\r\n]+/g, " "));
  });

  test("a plain ASCII name stays a plain header", () => {
    expect(contentDisposition("invoice-2026.pdf")).toBe('attachment; filename="invoice-2026.pdf"');
  });

  test("inline, and a fallback when nothing printable is left", () => {
    expect(contentDisposition("", { inline: true, fallback: "attachment" })).toBe('inline; filename="attachment"');
  });
});

describe("Praxis AI Word export (fault d8e69a56)", () => {
  const controller = require("../../src/modules/ai/assistant/assistant.controller");

  test("a report titled with an em dash and accents downloads under its own name", async () => {
    const res = fakeRes();
    const req = {
      // The file is named by the REPORT's title, which a heading gives (AI-06).
      body: { title: "Rapport — août", markdown: "# Rapport — août\n\nLes dossiers en cours." },
      env: "live",
      user: { user_id: "u1", full_name: "Test Person" },
      tenantDb: (fn) => fn({}),
    };
    const failure = await run(controller.exportDocument, req, res);
    expect(failure).toBeNull();
    expect(res.send).toHaveBeenCalled();
    expect(starName(res.headers["content-disposition"])).toMatch(/^Rapport-—-août-\d{4}-\d{2}-\d{2}\.docx$/);
  });

  test("the PDF choice downloads a PDF under the same name", async () => {
    const res = fakeRes();
    const req = {
      body: { markdown: "# Rapport d’activité, été\n\nTexte.", format: "pdf" },
      env: "live",
      user: { user_id: "u1", full_name: "Test Person" },
      tenantDb: (fn) => fn({}),
    };
    const failure = await run(controller.exportDocument, req, res);
    expect(failure).toBeNull();
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(starName(res.headers["content-disposition"])).toMatch(/^Rapport-d’activité,-été-\d{4}-\d{2}-\d{2}\.pdf$/);
  });
});

describe("mail attachment download (fault b9c26282)", () => {
  const controller = require("../../src/modules/mail/mail/mail.controller");

  test("an attachment named with characters outside Latin-1 downloads", async () => {
    const res = fakeRes();
    const req = {
      mailAttachment: { vault_id: "v1", filename: "Facture – Client’s copy.pdf", content_type: "application/pdf" },
      identityDb: (fn) => fn({}),
    };
    const failure = await run(controller.downloadAttachment, req, res);
    expect(failure).toBeNull();
    expect(res.send).toHaveBeenCalled();
    expect(starName(res.headers["content-disposition"])).toBe("Facture – Client’s copy.pdf");
  });
});
