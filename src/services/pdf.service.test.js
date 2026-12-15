/** Unit tests for the doc_type registry. The raw-template resolver (renderDocType) was removed as dead code (DT-16). */
"use strict";

// Isolate the resolver from env/storage/DB so the suite is hermetic.
jest.mock("../config/env", () => ({ config: {} }));
jest.mock("./storage.service", () => ({
  put: async (buffer, { key }) => ({ key, public_url: "/media/" + key, size: buffer.length, content_type: "application/pdf" }),
  get: async () => Buffer.from("PDF"),
}));
jest.mock("./documents/document.service", () => ({ capture: async () => ({ doc_id: "d1" }) }));

const { assertDocType, isDocType } = require("../modules/vault/document_vault/document_vault.types");

describe("doc_type registry", () => {
  test("known types pass, null passes (placeholder), unknown throws", () => {
    expect(assertDocType("FINAL_INVOICE")).toBe("FINAL_INVOICE");
    expect(assertDocType(null)).toBeNull();
    expect(isDocType("QUOTATION")).toBe(true);
    expect(() => assertDocType("NOPE")).toThrow(/Unknown doc_type/);
  });
});
