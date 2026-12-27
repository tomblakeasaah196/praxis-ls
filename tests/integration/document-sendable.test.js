"use strict";

/**
 * Whether a document may be emailed as it stands is one rule (OPS-10): the
 * direct send, the composer's prefill and the document's page all read it.
 *
 * The page used to decide for itself from a draft flag most papers do not
 * carry, so a cancelled delivery note could be emailed to the client from its
 * document while its own page refused.
 *
 * Against a real Postgres; only the mail engine and the PDF printer are
 * stand-ins. Needs DATABASE_URL and TEST_ENTITY_ID, as CI's `migrations` job
 * sets them; skipped otherwise, per this directory.
 */

const mockEmails = [];
jest.mock("../../src/services/email.service", () => ({
  ...jest.requireActual("../../src/services/email.service"),
  send: jest.fn(async (_client, message) => { mockEmails.push(message); return { messageId: "m1" }; }),
}));
jest.mock("../../src/services/pdf.service", () => ({
  ...jest.requireActual("../../src/services/pdf.service"),
  renderHtml: jest.fn(async () => Buffer.from("%PDF")),
  renderAndStore: jest.fn(async () => ({ doc_id: "11111111-1111-4111-8111-111111111111", key: "documents/x.pdf", size: 4 })),
}));

const { Pool } = require("pg");
const templates = require("../../src/modules/documents/template/template.service");
const view = require("../../src/modules/documents/template/template.view");
const notes = require("../../src/modules/operations/delivery_note/delivery_note.service");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const TO = "client@example.test";

d("one rule decides whether a document may be emailed", () => {
  let pool;
  let c;
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const entity = process.env.TEST_ENTITY_ID;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
  });
  beforeEach(async () => { mockEmails.length = 0; await c.query("BEGIN"); });
  afterEach(() => c.query("ROLLBACK"));
  afterAll(async () => { c.release(); await pool.end(); });

  const file = async () => (await one(
    "INSERT INTO dossier (ref, entity_id, status, title) VALUES ('F-SENDABLE', $1, 'OPEN', 'A file') RETURNING dossier_id", [entity],
  )).dossier_id;

  /** One of each paper in the state a test asks for. */
  const paper = {
    DELIVERY_NOTE: async (status) => {
      const { delivery_note_id: id } = await notes.create(c, { dossierId: await file(), address: "Gate 4", lines: [{ label: "Crates", qty: 2 }], actor: {} });
      await c.query(
        `UPDATE delivery_note SET status = $2, doc_number = CASE WHEN $2 = 'DRAFT' THEN NULL ELSE 'DN-SENDABLE' END,
                received_by_name = CASE WHEN $2 = 'DELIVERED' THEN 'A. Client' END, received_at = CASE WHEN $2 = 'DELIVERED' THEN now() END
          WHERE delivery_note_id = $1`, [id, status],
      );
      return id;
    },
    TRANSIT_ORDER: async (status) => (await one(
      "INSERT INTO transit_order (dossier_id, entity_id, status, ot_number) VALUES ($1, $2, $3, CASE WHEN $3 = 'DRAFT' THEN NULL ELSE 'TRO-SENDABLE' END) RETURNING transit_order_id",
      [await file(), entity, status],
    )).transit_order_id,
    QUOTATION: async (status) => (await one(
      "INSERT INTO quotation (entity_id, status, currency, total_ht, total_ttc, doc_number) VALUES ($1, $2, 'XAF', 1000, 1193, CASE WHEN $2 = 'DRAFT' THEN NULL ELSE 'QUO-SENDABLE' END) RETURNING quotation_id",
      [entity, status],
    )).quotation_id,
    PAYMENT_RECEIPT: async (status) => (await one(
      "INSERT INTO payment_receipt (method, amount, status) VALUES ('CASH', 1000, $1) RETURNING receipt_id", [status],
    )).receipt_id,
  };

  test.each([
    ["DELIVERY_NOTE", "CANCELLED", "BAD_STATE", "A cancelled delivery note cannot be sent to the client."],
    ["DELIVERY_NOTE", "DRAFT", "PAPER_NOT_ISSUED", "This delivery note is a draft. Send it from its own page, where it gets its number."],
    ["TRANSIT_ORDER", "CANCELLED", "BAD_STATE", "A cancelled transit order cannot be sent to the client."],
    ["TRANSIT_ORDER", "DRAFT", "PAPER_NOT_ISSUED", "This transit order is a draft. Send it from its own page, where it gets its number."],
    ["QUOTATION", "DRAFT", "QUOTATION_NOT_ISSUED", "This quotation is a draft. Send it from its own page, where it gets its number."],
    ["PAYMENT_RECEIPT", "DRAFT", "RECEIPT_NOT_ISSUED", "This receipt is a draft until it is posted. It cannot be sent yet."],
  ])("%s, %s: refused on both routes, and its page says why", async (docType, status, code, message) => {
    const recordId = await paper[docType](status);
    await expect(templates.send(c, { docType, recordId, to: TO })).rejects.toMatchObject({ code, message, status: 422 });
    await expect(templates.composePrefill(c, { docType, recordId })).rejects.toMatchObject({ code, message, status: 422 });
    expect(mockEmails).toEqual([]);
    expect(await view.summary(c, { docType, recordId })).toMatchObject({ draft: status === "DRAFT", unsendable: message });
  });

  test.each([
    ["DELIVERY_NOTE", "DELIVERED"],
    ["QUOTATION", "SENT"],
    ["PAYMENT_RECEIPT", "POSTED_LOCKED"],
  ])("%s, %s: still goes, on both routes", async (docType, status) => {
    const recordId = await paper[docType](status);
    expect(await view.summary(c, { docType, recordId })).toMatchObject({ draft: false, unsendable: null });
    expect(await templates.composePrefill(c, { docType, recordId })).toMatchObject({ record_id: recordId, vault_id: expect.any(String) });
    expect(await templates.send(c, { docType, recordId, to: TO })).toMatchObject({ sent: true, attached: true });
    expect(mockEmails).toEqual([expect.objectContaining({ to: TO })]);
  });

  /** LAN-04: both routes read the style the company picked in Settings, Appearance. */
  test("the subject is in the company's style, on both routes", async () => {
    const branding = require("../../src/modules/branding/branding.service");
    const recordId = await paper.QUOTATION("SENT");
    const subjects = async (emailSubjectStyle) => {
      await branding.setBranding(c, { actorId: null, emailSubjectStyle });
      mockEmails.length = 0;
      const { subject } = await templates.composePrefill(c, { docType: "QUOTATION", recordId, language: "en" });
      await templates.send(c, { docType: "QUOTATION", recordId, to: TO, language: "en" });
      return [subject, mockEmails[0].subject];
    };
    expect(await subjects("SLASHES")).toEqual(Array(2).fill("Quotation // QUO-SENDABLE"));
    expect(await subjects("SENTENCE")).toEqual(Array(2).fill("Quotation QUO-SENDABLE"));
  });
});
