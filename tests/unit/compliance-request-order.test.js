"use strict";

/**
 * The ORDER of a document request from Compliance Flags (tracker row DOC-07,
 * 10/12/2026).
 *
 * In TEST the request row failed to save (a foreign key to a mailbox that only
 * LIVE holds) AFTER its email had been queued, so the person saw an error and
 * the email still went. The rule now: save, then queue, then record. Nothing
 * is queued for a request that could not be saved; a request whose email could
 * not be queued is taken back; a record that fails after the queue takes the
 * queued email back. The real-schema half is in
 * tests/integration/test-schema-requests-and-attachments.test.js.
 */

jest.mock("../../src/modules/vault/compliance_flag/compliance_request.repo", () => ({
  party: jest.fn(async () => ({ name: "Trial Supplier SARL" })),
  documentTypesByIds: jest.fn(async () => [{ document_type_id: "type-1", name: "Trial Licence", applies_to: "BOTH" }]),
  clientHasPortalUsers: jest.fn(async () => false),
  insertRequest: jest.fn(),
  recordFirstSend: jest.fn(),
  deleteUnsentRequest: jest.fn(async () => true),
  requestById: jest.fn(),
  documentGaps: jest.fn(async () => [{ document_type_id: "type-1", rule_key: "party.doc_missing", message: "" }]),
  settledSince: jest.fn(async () => new Set()),
  addSent: jest.fn(async () => true),
  sentThread: jest.fn(async () => null),
}));
jest.mock("../../src/modules/vault/compliance_flag/compliance_flag.repo", () => ({
  documentTypes: jest.fn(async () => [{ document_type_id: "type-1", name: "Trial Licence", applies_to: "BOTH" }]),
}));
jest.mock("../../src/modules/mail/mail/mail.repo", () => ({
  getConnection: jest.fn(async () => ({ email_connection_id: "conn-1", email_address: "docs@example.test" })),
}));
jest.mock("../../src/modules/mail/mail/outbox.service", () => ({
  send: jest.fn(),
  cancel: jest.fn(async () => ({ status: "CANCELLED" })),
}));
jest.mock("../../src/modules/mail/mail/record-conversations", () => ({ open: jest.fn(async () => ({ subject: "Re: Opening the account" })) }));
jest.mock("../../src/shared/events/emit", () => ({
  emitEvent: jest.fn(async () => undefined),
  audit: jest.fn(async () => undefined),
  resolveActorId: jest.fn(async (_c, id) => id || null),
}));
jest.mock("../../src/shared/db/tx", () => ({ atomically: jest.fn(async (_c, fn) => fn()) }));

const repo = require("../../src/modules/vault/compliance_flag/compliance_request.repo");
const outbox = require("../../src/modules/mail/mail/outbox.service");
const { audit } = require("../../src/shared/events/emit");
const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");

const order = [];
const tenantClient = { name: "tenant" };
const identityClient = { name: "identity" };
const db = {
  tenantDb: jest.fn(async (fn) => fn(tenantClient)),
  identityDb: jest.fn(async (fn) => fn(identityClient)),
};
const input = { document_type_ids: ["type-1"], connection_id: "conn-1", to: ["awa@example.test"], cc: [], language: "en" };
const ask = () => requests.request(db, { kind: "supplier", partyId: "party-1", input, actor: { user_id: "user-1" }, env: "sandbox", slug: "trial" });

beforeEach(() => {
  jest.clearAllMocks();
  order.length = 0;
  repo.insertRequest.mockImplementation(async (c, row) => { order.push(["save", c.name, row]); return { request_id: "req-1" }; });
  outbox.send.mockImplementation(async (c, _actor, msg) => {
    order.push(["queue", c.name, msg]);
    return { email_send_queue_id: "q-1", message_id_header: "<m-1@example.test>", release_at: "later", undo_seconds: 10, test_mode: true };
  });
  repo.recordFirstSend.mockImplementation(async (c, id, sent) => { order.push(["record", c.name, id, sent]); });
});

describe("Request: save, then queue, then record", () => {
  test("the row is saved on the tenant schema before the email is queued on the identity one", async () => {
    const out = await ask();
    expect(order.map(([step, on]) => `${step}@${on}`)).toEqual(["save@tenant", "queue@identity", "record@tenant"]);
    // Saved with no Message-ID yet; recorded with the one the outbox gave.
    expect(order[0][2]).toEqual(expect.objectContaining({ email_connection_id: "conn-1", message_ids: [], from_address: null }));
    expect(order[2][2]).toBe("req-1");
    expect(order[2][3]).toEqual({ fromAddress: "docs@example.test", messageId: "<m-1@example.test>", clientRequestIds: [] });
    expect(order[1][2]).toEqual(expect.objectContaining({ environment: "sandbox", sendPoint: "compliance.request" }));
    expect(out).toEqual(expect.objectContaining({ request_id: "req-1", test_mode: true }));
  });

  test("nothing is queued when the save fails", async () => {
    const fk = Object.assign(new Error("insert or update violates foreign key constraint"), { code: "23503" });
    repo.insertRequest.mockRejectedValueOnce(fk);
    await expect(ask()).rejects.toBe(fk);
    expect(outbox.send).not.toHaveBeenCalled();
    expect(db.identityDb).not.toHaveBeenCalled();
    expect(repo.recordFirstSend).not.toHaveBeenCalled();
  });

  test("a request whose email cannot be queued is taken back", async () => {
    outbox.send.mockRejectedValueOnce(Object.assign(new Error("That mailbox is no longer connected."), { code: "NOT_FOUND" }));
    await expect(ask()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(repo.deleteUnsentRequest).toHaveBeenCalledWith(tenantClient, "req-1");
    expect(repo.recordFirstSend).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  test("a record that fails after the queue cancels the queued email and takes the row back", async () => {
    repo.recordFirstSend.mockRejectedValueOnce(new Error("connection lost"));
    await expect(ask()).rejects.toThrow("connection lost");
    expect(outbox.cancel).toHaveBeenCalledWith(identityClient, { user_id: "user-1" }, "q-1");
    expect(repo.deleteUnsentRequest).toHaveBeenCalledWith(tenantClient, "req-1");
  });
});

describe("Request: in a conversation already open (MAIL-1)", () => {
  const conversations = require("../../src/modules/mail/mail/record-conversations");
  const within = { ...input, conversation_id: "talk-1", subject: "Documents needed", bcc: ["file@example.test"] };
  const send = (body) => requests.request(db, { kind: "supplier", partyId: "party-1", input: body, actor: { user_id: "user-1" }, env: "live", slug: "trial" });

  test("it leaves under the conversation's subject, inside it, with nobody hidden", async () => {
    await send(within);
    expect(conversations.open).toHaveBeenCalledWith(identityClient, { actor: { user_id: "user-1" }, conversationId: "talk-1", connectionId: "conn-1" });
    expect(order[0][2]).toEqual(expect.objectContaining({ subject: "Re: Opening the account" }));
    expect(order[1][2]).toEqual(expect.objectContaining({ email_thread_id: "talk-1", subject: "Re: Opening the account" }));
    expect(order[1][2]).not.toHaveProperty("bcc");
  });

  test("a conversation that is not theirs saves nothing", async () => {
    conversations.open.mockRejectedValueOnce(Object.assign(new Error("gone"), { code: "CONVERSATION_GONE" }));
    await expect(send(within)).rejects.toMatchObject({ code: "CONVERSATION_GONE" });
    expect(repo.insertRequest).not.toHaveBeenCalled();
  });

  test("a new email keeps its own subject and its hidden copies", async () => {
    await send({ ...within, conversation_id: null });
    expect(conversations.open).not.toHaveBeenCalled();
    expect(order[1][2]).toEqual(expect.objectContaining({ subject: "Documents needed", bcc: ["file@example.test"] }));
    expect(order[1][2]).not.toHaveProperty("email_thread_id");
  });
});

describe("Chase: a record that fails takes the queued chase back", () => {
  beforeEach(() => {
    repo.requestById.mockResolvedValue({
      request_id: "req-1", status: "OPEN", entity_ref: "supplier:party-1", party_kind: "supplier", party_id: "party-1",
      email_connection_id: "conn-1", document_type_ids: ["type-1"], to_addresses: ["awa@example.test"], cc_addresses: [],
      subject: "Documents needed: Trial Supplier SARL", language: "en", message_ids: ["<m-0@example.test>"],
    });
  });

  test("queued in the same conversation, then the Message-ID is kept", async () => {
    await requests.chase(db, { requestId: "req-1", actor: { user_id: "user-1" }, env: "live", slug: "trial" });
    expect(order[0][2]).toEqual(expect.objectContaining({ in_reply_to: "<m-0@example.test>", sendPoint: "compliance.chase" }));
    expect(repo.addSent).toHaveBeenCalledWith(tenantClient, "req-1", { messageId: "<m-1@example.test>", chase: true, after: undefined });
    expect(outbox.cancel).not.toHaveBeenCalled();
  });

  test("the chase is cancelled when its Message-ID cannot be kept", async () => {
    repo.addSent.mockRejectedValueOnce(new Error("connection lost"));
    await expect(requests.chase(db, { requestId: "req-1", actor: { user_id: "user-1" }, env: "live", slug: "trial" })).rejects.toThrow("connection lost");
    expect(outbox.cancel).toHaveBeenCalledWith(identityClient, { user_id: "user-1" }, "q-1");
  });
});
