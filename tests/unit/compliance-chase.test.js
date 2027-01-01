"use strict";

/**
 * Chase Again (MAI-41 and MAI-40, tenant test of 31/12/2026): once a day for a
 * request, whoever presses, and in the window every other email has: the mailbox
 * it leaves from, the people in copy, the conversation, the words.
 */

const REQ = {
  request_id: "req-1", status: "OPEN", entity_ref: "client:party-1", party_kind: "client", party_id: "party-1",
  email_connection_id: "conn-1", document_type_ids: ["type-1"], to_addresses: ["awa@example.test"], cc_addresses: ["paul@example.test"],
  subject: "Documents needed: Trial Client", language: "en", message_ids: ["<m-0@example.test>"], chase_count: 1,
};
const AGO = (hours) => new Date(Date.now() - hours * 3600000);

jest.mock("../../src/modules/vault/compliance_flag/compliance_request.repo", () => ({
  party: jest.fn(async () => ({ name: "Trial Client" })),
  contacts: jest.fn(async () => [{ contact_id: "c-1", name: "Awa", email: "awa@example.test", is_primary: true }]),
  clientHasPortalUsers: jest.fn(async () => false),
  requestById: jest.fn(),
  documentGaps: jest.fn(async () => [{ document_type_id: "type-1", rule_key: "party.doc_missing", message: "" }]),
  settledSince: jest.fn(async () => new Set()),
  addSent: jest.fn(async () => true),
  sentThread: jest.fn(async () => ({ email_thread_id: "thr-own" })),
}));
jest.mock("../../src/modules/vault/compliance_flag/compliance_flag.repo", () => ({
  documentTypes: jest.fn(async () => [{ document_type_id: "type-1", name: "Trial Licence", applies_to: "BOTH" }]),
}));
jest.mock("../../src/modules/mail/mail/mail.repo", () => ({
  getConnection: jest.fn(async (_c, id) => ({ email_connection_id: id, email_address: `${id}@example.test` })),
}));
jest.mock("../../src/modules/mail/mail/mailbox.service", () => ({
  listForUser: jest.fn(async () => [
    { email_connection_id: "conn-1", email_address: "docs@example.test", access_role: "OWNER", is_default: false },
    { email_connection_id: "conn-2", email_address: "me@example.test", access_role: "OWNER", is_default: true },
  ]),
}));
jest.mock("../../src/modules/mail/mail/outbox.service", () => ({ send: jest.fn(), cancel: jest.fn(async () => ({ status: "CANCELLED" })) }));
jest.mock("../../src/modules/mail/mail/record-conversations", () => ({
  open: jest.fn(async (_c, { conversationId }) => ({ subject: "Re: Opening the account", connectionId: conversationId === "thr-own" ? "conn-1" : "conn-2" })),
  one: jest.fn(async (_c, { conversationId }) => ({ conversation_id: conversationId, connection_id: "conn-1", reply_subject: "Re: Documents needed: Trial Client" })),
}));
jest.mock("../../src/shared/events/emit", () => ({ emitEvent: jest.fn(async () => undefined), audit: jest.fn(async () => undefined), resolveActorId: jest.fn(async (_c, id) => id || null) }));
jest.mock("../../src/shared/db/tx", () => ({ atomically: jest.fn(async (_c, fn) => fn()) }));
jest.mock("../../src/modules/dashboard/workspace/workspace.time", () => ({ timezoneOf: jest.fn(async () => "Africa/Douala") }));

const { compliance } = require("@praxis/shared");
const repo = require("../../src/modules/vault/compliance_flag/compliance_request.repo");
const outbox = require("../../src/modules/mail/mail/outbox.service");
const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");

const db = { tenantDb: (fn) => fn({ name: "tenant" }), identityDb: (fn) => fn({ name: "identity" }) };
const actor = { user_id: "user-1" };
const chase = (input) => requests.chase(db, { requestId: "req-1", input, actor, env: "live", slug: "trial" });
const sent = () => outbox.send.mock.calls[0][2];

beforeEach(() => {
  jest.clearAllMocks();
  repo.requestById.mockResolvedValue({ ...REQ, last_sent_at: AGO(30) });
  repo.addSent.mockResolvedValue(true);
  outbox.send.mockResolvedValue({ email_send_queue_id: "q-1", message_id_header: "<m-1@example.test>", release_at: new Date(), undo_seconds: 10 });
});

describe("once a day for a request", () => {
  test("refused with the day it can be done again, and nothing leaves", async () => {
    repo.requestById.mockResolvedValue({ ...REQ, last_sent_at: "2099-01-04T09:30:00Z" });
    await expect(chase()).rejects.toMatchObject({
      code: "CHASED_RECENTLY", status: 409,
      message: "They were last written to about this on 04/01/2099 10:30. You can chase them again from 05/01/2099 10:30.",
    });
    expect(outbox.send).not.toHaveBeenCalled();
  });

  test("the day counts from the last email about it, the request itself included", () => {
    expect(requests.nextChaseAt(null)).toBeNull();
    expect(requests.nextChaseAt(AGO(25))).toBeNull();
    const at = AGO(1);
    expect(requests.nextChaseAt(at)).toEqual(new Date(at.getTime() + 24 * 3600000));
  });

  test("two people at the same moment: the second one's email is taken back", async () => {
    repo.addSent.mockResolvedValue(false);
    await expect(chase()).rejects.toMatchObject({ code: "CHASED_RECENTLY", status: 409 });
    expect(repo.addSent).toHaveBeenCalledWith(expect.anything(), "req-1", { messageId: "<m-1@example.test>", chase: true, after: 1 });
    expect(outbox.cancel).toHaveBeenCalledWith(expect.anything(), actor, "q-1");
  });
});

describe("the same email window", () => {
  test("opens on the request's own people, mailbox, conversation and words", async () => {
    const open = await requests.chaseOptions(db, { requestId: "req-1", actor });
    expect(open).toMatchObject({
      message: expect.stringContaining("We are still waiting for:\n\n- Trial Licence\n\nYou can simply reply"), to: ["awa@example.test"], cc: ["paul@example.test"], mailbox: "conn-1",
      subject: "Re: Documents needed: Trial Client", conversation: { conversation_id: "thr-own" },
    });
    expect(open.message).toMatch(/^Dear Sir or Madam,\n\n/);
    expect(open.mailboxes).toHaveLength(2);
    expect(open.contacts).toHaveLength(1);
  });

  test("a mailbox the person does not have is not proposed: their own is", async () => {
    repo.requestById.mockResolvedValue({ ...REQ, last_sent_at: AGO(30), email_connection_id: "conn-9" });
    expect(await requests.chaseOptions(db, { requestId: "req-1", actor })).toMatchObject({ mailbox: "conn-2" });
  });

  test("goes from the mailbox, to the people and in the conversation chosen", async () => {
    await chase({ connection_id: "conn-2", conversation_id: "thr-2", to: ["ama@example.test"], cc: ["kofi@example.test"], message: "Dear Ama,\n\nStill waiting for this one." });
    expect(sent()).toMatchObject({
      connectionId: "conn-2", email_thread_id: "thr-2", to: ["ama@example.test"], cc: ["kofi@example.test"], subject: "Re: Opening the account",
    });
    expect(sent().text).toBe("Dear Ama,\n\nStill waiting for this one.");
    expect(sent()).not.toHaveProperty("in_reply_to");
  });

  test("the box unticked is a new email, under its own subject", async () => {
    await chase({ connection_id: "conn-2", to: ["awa@example.test"], bcc: ["boss@example.test"], subject: "Your documents" });
    expect(sent()).toMatchObject({ connectionId: "conn-2", subject: "Your documents", bcc: ["boss@example.test"] });
    expect(sent()).not.toHaveProperty("in_reply_to");
    expect(sent()).not.toHaveProperty("email_thread_id");
  });

  test("nothing changed is a reply to the request, as before", async () => {
    await chase();
    expect(sent()).toMatchObject({ connectionId: "conn-1", in_reply_to: "<m-0@example.test>", email_thread_id: "thr-own", to: ["awa@example.test"], cc: ["paul@example.test"], subject: "Re: Documents needed: Trial Client" });
  });

  test("the form takes all of it, and still takes nothing at all", () => {
    expect(compliance.chase.safeParse({}).success).toBe(true);
    const id = "00000000-0000-4000-8000-0000000000b1";
    expect(compliance.chase.safeParse({ connection_id: id, conversation_id: id, to: ["a@b.test"], cc: ["c@b.test"], message: "Hello" }).success).toBe(true);
    expect(compliance.chase.safeParse({ connection_id: id, to: ["a@b.test"], bcc: ["c@b.test"], subject: "Your documents" }).success).toBe(true);
    expect(compliance.chase.safeParse({ to: [] }).success).toBe(false);
  });
});
