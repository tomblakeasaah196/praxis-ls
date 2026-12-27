"use strict";
/**
 * Record Acceptance asks how the client accepted and keeps what proves it
 * (owner and CEO, 27/12/2026; QUO-8).
 *
 *   · Each way asks for its own proof, and none is recorded without it.
 *   · A file proves it only on the quotation it was uploaded for, as what it
 *     was uploaded as.
 *   · An email proves it only when this person may open it, and a copy of it is
 *     kept: a mailbox can be emptied.
 *   · The proof joins the operations file as soon as the quotation has one.
 *   · Accepting through the link or the portal asks for none of this.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: async (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id),
}));
let mockRow;
let mockDoc;
const mockToFile = jest.fn(async () => {});
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => new Proxy({}, {
  get: (_t, name) => {
    if (name === "get") return async () => (mockRow ? { ...mockRow } : null);
    if (name === "update") return async (_c, _id, patch) => { mockRow = { ...mockRow, ...patch }; return { ...mockRow }; };
    if (name === "listLines" || name === "listViews") return async () => [];
    if (name === "proofDocument") return async (_c, id) => (mockDoc && mockDoc.doc_id === id ? mockDoc : null);
    if (name === "proofsToFile") return mockToFile;
    if (name === "attachAccepted") return async () => [mockRow.quotation_id];
    return async () => null;
  },
}));
jest.mock("../../src/modules/commercial/quotation/quotation.sections", () => ({ read: async () => [] }));
const mockKeep = jest.fn(async () => ({ doc_id: "55555555-5555-4555-8555-555555555555" }));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({ createDocument: (...a) => mockKeep(...a) }));
let mockVisible;
jest.mock("../../src/modules/mail/mail/thread.repo", () => ({
  messageIfVisible: async () => mockVisible,
  messageHead: async (_c, id) => ({ email_message_id: id, subject: "Your quotation", from_address: "buyer@example.test" }),
}));
jest.mock("../../src/modules/mail/mail/body.service", () => ({ getBody: async () => ({ body_html: "<p>We accept.</p>" }) }));

const { quotation: shared } = require("@praxis/shared");
const acceptance = require("../../src/modules/commercial/quotation/quotation.acceptance");
const service = require("../../src/modules/commercial/quotation/quotation.service");
const validator = require("../../src/modules/commercial/quotation/quotation.validator");

const ID = "00000000-0000-4000-8000-000000000042";
const DOC = "44444444-4444-4444-8444-444444444444";
const MAIL = "33333333-3333-4333-8333-333333333333";
const FILE = "22222222-2222-4222-8222-222222222222";
const actor = { user_id: "00000000-0000-4000-8000-000000000009" };
const client = { query: async (sql) => ({ rows: /FOR UPDATE/.test(sql) ? [{ ...mockRow }] : [] }) };
const EMAIL = {
  email_message_id: MAIL, subject: "Re: Your quotation / QTE-2026-0042", from_name: "Ama Buyer", from_address: "buyer@example.test",
  to_address: ["sales@example.test"], received_at: "2026-12-26T17:05:00Z", body_text: "We accept.",
};
const record = (input, extra = {}) => acceptance.record(client, { id: ID, input, actor, ...extra });

beforeEach(() => {
  mockRow = { quotation_id: ID, status: "SENT", client_id: null, dossier_id: null, doc_number: "QTE-2026-0042", language: "EN" };
  mockDoc = { doc_id: DOC, doc_type: "CLIENT_PURCHASE_ORDER", entity_ref: `quotation:${ID}` };
  mockVisible = { email_message_id: MAIL };
  mockToFile.mockClear();
  mockKeep.mockClear();
});

describe("what is asked", () => {
  const missing = (body) => {
    const p = shared.recordAcceptance.safeParse(body);
    return p.success ? [] : p.error.issues.map((i) => i.path.join("."));
  };
  test("each way needs its own proof, and a purchase order its number", () => {
    expect(missing({})).toEqual(["how"]);
    expect(missing({ how: "EMAIL" })).toEqual(["message_id"]);
    expect(missing({ how: "SIGNED_COPY" })).toEqual(["document_id"]);
    expect(missing({ how: "PURCHASE_ORDER" })).toEqual(["document_id", "order_number"]);
    expect(missing({ how: "PURCHASE_ORDER", document_id: DOC, order_number: "  " })).toEqual(["order_number"]);
    expect(missing({ how: "PURCHASE_ORDER", document_id: DOC, order_number: "PO-77" })).toEqual([]);
    expect(missing({ how: "EMAIL", message_id: MAIL })).toEqual([]);
  });

  test("the assistant names a file already uploaded, and never an email", () => {
    const ai = validator.schemas.aiAccept;
    expect(ai.safeParse({ quotation_id: ID, how: "SIGNED_COPY", document_id: DOC }).success).toBe(true);
    expect(ai.safeParse({ quotation_id: ID, how: "EMAIL", message_id: MAIL }).success).toBe(false);
    expect(ai.safeParse({ quotation_id: ID }).success).toBe(false);
  });
});

describe("a file as the proof", () => {
  test("their purchase order is kept with its number", async () => {
    await record({ how: "PURCHASE_ORDER", document_id: DOC, order_number: "PO-77" });
    expect(mockRow).toMatchObject({
      status: "ACCEPTED", answered_via: "STAFF", acceptance_how: "PURCHASE_ORDER", acceptance_document_id: DOC, acceptance_order_number: "PO-77", acceptance_email: null,
    });
    expect(mockToFile).toHaveBeenCalledWith(client, [ID]);
  });

  test.each([
    ["another quotation's", { entity_ref: "quotation:11111111-1111-4111-8111-111111111111" }],
    ["another kind of document", { doc_type: "QUOTATION_SIGNED" }],
  ])("%s is refused, and nothing is recorded", async (_what, over) => {
    mockDoc = { ...mockDoc, ...over };
    await expect(record({ how: "PURCHASE_ORDER", document_id: DOC, order_number: "PO-77" })).rejects.toMatchObject({ code: "ACCEPTANCE_PROOF_MISSING" });
    expect(mockRow.status).toBe("SENT");
  });

  test("it is only taken while the quotation can still be accepted", async () => {
    mockRow.status = "REJECTED";
    await expect(acceptance.keep(client, { id: ID, how: "SIGNED_COPY", file: { buffer: Buffer.from("x"), mimetype: "application/pdf" }, actor })).rejects.toMatchObject({ code: "BAD_STATE" });
    expect(mockKeep).not.toHaveBeenCalled();
  });
});

describe("an email as the proof", () => {
  test("a copy is kept on the quotation, and who wrote it is who accepted", async () => {
    await record({ how: "EMAIL", message_id: MAIL }, { email: EMAIL, copy: Buffer.from("%PDF") });
    expect(mockKeep.mock.calls[0][1]).toMatchObject({
      entityRef: `quotation:${ID}`, docType: "QUOTATION_ACCEPTANCE_EMAIL", originalName: "Re Your quotation QTE-2026-0042.pdf",
    });
    expect(mockRow).toMatchObject({ status: "ACCEPTED", acceptance_how: "EMAIL", answered_by_name: "Ama Buyer", answered_by_email: "buyer@example.test" });
    expect(JSON.parse(mockRow.acceptance_email)).toEqual({ email_message_id: MAIL, subject: EMAIL.subject, from: "buyer@example.test", received_at: EMAIL.received_at });
  });

  test("without its copy nothing is recorded", async () => {
    await expect(record({ how: "EMAIL", message_id: MAIL }, { email: EMAIL })).rejects.toMatchObject({ code: "ACCEPTANCE_PROOF_MISSING" });
    expect(mockRow.status).toBe("SENT");
  });

  test("one this person may not open is refused", async () => {
    expect((await acceptance.readEmail(client, { actor, messageId: MAIL })).body_html).toBe("<p>We accept.</p>");
    mockVisible = null;
    await expect(acceptance.readEmail(client, { actor, messageId: MAIL })).rejects.toMatchObject({ code: "EMAIL_GONE" });
  });

  test("the page says who wrote it, to whom and when, and prints none of their code as ours", () => {
    const page = acceptance.emailPage({ ...EMAIL, subject: "<script>x</script>" }, { language: "FR", timeZone: "Africa/Douala" });
    expect(page).toContain("26/12/2026, 18:05");
    expect(page).toContain("Ama Buyer &lt;buyer@example.test&gt;");
    expect(page).toContain("sales@example.test");
    expect(page).not.toContain("<script>");
  });
});

test("the proof joins the documents of the operations file the acceptance opens", async () => {
  await service.attachToFile(client, { quoteRequestId: "r1", dossierId: FILE });
  expect(mockToFile).toHaveBeenCalledWith(client, [ID]);
});

test("accepting through the link asks for no proof and records none", async () => {
  await service.accept(client, { id: ID, via: "LINK", by: { name: "Ama Buyer", email: "buyer@example.test" } });
  expect(mockRow).toMatchObject({ status: "ACCEPTED", answered_via: "LINK", answered_by_name: "Ama Buyer" });
  expect(mockRow).not.toHaveProperty("acceptance_how");
});
