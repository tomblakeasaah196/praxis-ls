/**
 * Every stored file belongs to a company (Empower review, HIR-27).
 *
 * WHAT BROKE. A CV attached by hand, the minutes of a training and a file sent
 * through the website were stored under the literal `tenant_undefined/`, one
 * folder shared by every company on the server: the caller forgot the slug and
 * the vault used what it was given.
 */
"use strict";

const files = new Map();
jest.mock("../../src/services/storage.service", () => ({
  put: jest.fn(),
  get: jest.fn(),
  delete: jest.fn(),
}));
const storage = require("../../src/services/storage.service");
const registry = require("../../src/services/tenant/registry.service");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const { returnLostFiles } = require("../../src/modules/vault/document_vault/document_vault.folder");

const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 0x20)]);
const dataUrl = `data:application/pdf;base64,${PDF.toString("base64")}`;

beforeEach(() => {
  files.clear();
  storage.put.mockImplementation(async (buf, { key }) => { files.set(key, buf); });
  storage.get.mockImplementation(async (key) => {
    if (!files.has(key)) throw Object.assign(new Error("no such file"), { code: "ENOENT" });
    return files.get(key);
  });
  storage.delete.mockImplementation(async (key) => { files.delete(key); });
});
afterEach(() => jest.restoreAllMocks());

const client = () => ({
  async query(sql) {
    if (/^INSERT INTO "?document_vault"?/i.test(String(sql).trim())) return { rows: [{ doc_id: "d1", doc_type: "CV" }] };
    return { rows: [{ id: 1 }] };
  },
});

it("reads the company from the connection when the caller does not name it", async () => {
  jest.spyOn(registry, "resolveById").mockResolvedValue({ slug: "acme" });
  await vault.createDocument(Object.assign(client(), { [registry.TENANT_ID]: "t1" }), { dataUrl, docType: "CV", actor: {} });
  expect([...files.keys()][0]).toMatch(/^tenant_acme\/vault\/doc_/);
});

it("refuses rather than filing under nobody", async () => {
  await expect(vault.createDocument(client(), { dataUrl, docType: "CV", actor: {} }))
    .rejects.toMatchObject({ code: "STORAGE_FOLDER_UNKNOWN" });
  expect(files.size).toBe(0);
});

describe("files already stored under nobody", () => {
  const LOST = "tenant_undefined/vault/doc_1.pdf";
  /** Two schemas over one bucket, as LIVE and TEST are. */
  const schemas = (rows) => {
    const db = { live: rows.live || [], sandbox: rows.sandbox || [] };
    const withEnv = (env, fn) => fn({
      async query(sql, params) {
        if (/^SELECT doc_id/.test(sql.trim())) return { rows: db[env].filter((r) => /^tenant_undefined\//.test(r.storage_path)) };
        if (/^UPDATE document_vault/.test(sql)) {
          db[env].filter((r) => r.doc_id === params[0] && r.storage_path === params[2]).forEach((r) => { r.storage_path = params[1]; });
          return { rows: [] };
        }
        return { rows: db[env].filter((r) => r.storage_path === params[0]) };
      },
    });
    return { db, withEnv };
  };

  it("are moved to the company's own folder, once for both schemas, and the old copy goes", async () => {
    files.set(LOST, PDF);
    const { db, withEnv } = schemas({ live: [{ doc_id: "d1", storage_path: LOST }], sandbox: [{ doc_id: "d1", storage_path: LOST }] });
    const out = await returnLostFiles(withEnv, { slug: "acme", envs: ["live", "sandbox"] });
    expect(out).toEqual({ refiled: 2 });
    expect(db.live[0].storage_path).toBe("tenant_acme/vault/doc_1.pdf");
    expect(db.sandbox[0].storage_path).toBe("tenant_acme/vault/doc_1.pdf");
    expect([...files.keys()]).toEqual(["tenant_acme/vault/doc_1.pdf"]);
  });

  it("stay readable where they are when the store does not answer", async () => {
    files.set(LOST, PDF);
    storage.get.mockRejectedValue(new Error("bucket unreachable"));
    const { db, withEnv } = schemas({ live: [{ doc_id: "d1", storage_path: LOST }] });
    expect(await returnLostFiles(withEnv, { slug: "acme" })).toEqual({ refiled: 0 });
    expect(db.live[0].storage_path).toBe(LOST);
    expect(files.has(LOST)).toBe(true);
  });
});
