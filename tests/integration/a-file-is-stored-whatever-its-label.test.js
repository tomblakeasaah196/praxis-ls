"use strict";

/**
 * A receipt on a payment request, a receipt on a cash advance, the paper behind
 * a leave request, the minutes of a training session, a dictated meeting and a
 * scan signed by hand were all refused by the database: each of those screens
 * gives the file a label of its own, and `document_vault.file_context` holds
 * OPS, OVH or nothing (migration 0340). The upload failed with nothing the
 * person could do about it. Found on 31/12/2026.
 *
 * Runs only with DATABASE_URL and TEST_ENTITY_ID, as CI sets them; everything
 * happens inside one transaction that is rolled back.
 */

const crypto = require("crypto");
const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const photo = () => ({ buffer: PNG, mimetype: "image/png", originalname: "receipt.png" });

d("a file is stored whatever the screen calls it (real Postgres)", () => {
  let pool;
  let raw;
  let c;
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/services/storage.service"), "put").mockImplementation(async (_b, o) => ({ key: o.key }));
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) { await raw.query("ROLLBACK"); raw.release(); }
    if (pool) await pool.end();
  });
  beforeEach(() => raw.query("SAVEPOINT one_file"));
  afterEach(() => raw.query("ROLLBACK TO SAVEPOINT one_file"));

  test.each([
    ["Payment request receipt", null],
    ["Cash advance receipt", null],
    ["Leave evidence", null],
    ["Minutes: first aid", null],
    ["SIGNATURE_INGEST", null],
    [null, null],
    ["OPS", "OPS"],
    ["OVH", "OVH"],
  ])("labelled %s", async (fileContext, kept) => {
    const doc = await vault.createDocument(c, { entityRef: `cash_request:${crypto.randomUUID()}`, docType: "COST_PROOF", file: photo(), fileContext, slug: "citenant" });
    expect(await one("SELECT file_context, original_name, status FROM document_vault WHERE doc_id = $1", [doc.doc_id]))
      .toEqual({ file_context: kept, original_name: null, status: "VERIFIED" });
  });

  test("the receipt a colleague attaches to their own payment request", async () => {
    const { cash_request_id: id } = await one("INSERT INTO cash_request (amount) VALUES (1000) RETURNING cash_request_id");
    const { attachReceipt } = require("../../src/modules/costing/cash_request/cash_request.service");
    const out = await attachReceipt(c, { id, file: photo(), slug: "citenant", actor: {} });
    expect(await one("SELECT entity_ref, original_name FROM document_vault WHERE doc_id = $1", [out.doc_id])).toEqual({ entity_ref: `cash_request:${id}`, original_name: "receipt.png" });
  });
});
