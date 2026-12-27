"use strict";
/**
 * A quotation leaves from the mailbox its sender chose, inside the conversation
 * they chose (owner and CEO, 26/12/2026; MAIL-1, MAIL-2): "you cannot come now
 * and send the quotation from sales, unless you don't want it to be in the same
 * thread". Somebody who chooses nothing still sends from the company's address.
 */
jest.mock("../../src/shared/db/tx", () => ({ atomically: (_c, fn) => fn() }));
jest.mock("../../src/shared/events/emit", () => ({ audit: jest.fn(async () => {}), emitEvent: jest.fn(async () => {}), resolveActorId: jest.fn(async (_c, id) => id) }));
jest.mock("../../src/shared/finance/quotation-in-francs", () => ({ fixRate: jest.fn(async () => ({})) }));
jest.mock("../../src/modules/commercial/quotation/quotation.repo", () => {
  let row;
  return { set: (r) => { row = r; }, get: jest.fn(async () => row && { ...row }), update: jest.fn(async (_c, _id, f) => { row = { ...row, ...f }; return { ...row }; }) };
});
jest.mock("../../src/modules/commercial/quotation/quotation.service", () => ({ get: jest.fn(async () => ({ quotation_id: "q1" })), signature: { read: jest.fn(async () => ({ ours: null })) } }));
jest.mock("../../src/modules/commercial/quotation/quotation.document", () => ({ asSent: jest.fn(async () => ({})), signedFile: jest.fn(async () => null), render: jest.fn(async () => ({ html: "<p>q</p>" })) }));
jest.mock("../../src/modules/commercial/quotation/quotation.mail", () => ({
  TITLES: jest.requireActual("../../src/modules/commercial/quotation/quotation.mail").TITLES,
  companyName: jest.fn(async () => "The Company"), requested: jest.fn(async () => ({})), covering: jest.fn(() => ({})), dressed: jest.fn(async () => ({ html: "<p>Our offer</p>", text: "Our offer" })),
}));
jest.mock("../../src/modules/hr/careers/careers.link", () => ({ careersBase: jest.fn(async () => "https://t.example") }));
jest.mock("../../src/services/pdf-cache", () => ({ renderCached: jest.fn(async () => Buffer.from("%PDF")) }));
jest.mock("../../src/services/email.service", () => ({ send: jest.fn(async () => ({ messageId: "m1" })) }));
jest.mock("../../src/modules/mail/mail/record-conversations", () => ({
  open: jest.fn(async (_m, { conversationId }) => (conversationId ? { thread: {}, subject: "Re: Rates for three pumps", mailbox: "info@company.test" } : { thread: null, subject: null, mailbox: "sales@company.test" })),
  send: jest.fn(async () => ({ suppressed: false })),
}));

const { send } = require("../../src/modules/commercial/quotation/quotation.send");
const repo = require("../../src/modules/commercial/quotation/quotation.repo");
const email = require("../../src/services/email.service");
const conversations = require("../../src/modules/mail/mail/record-conversations");
const { AppError } = require("../../src/utils/errors");

const SALES = "00000000-0000-4000-8000-0000000000a1";
const TALK = "00000000-0000-4000-8000-0000000000c1";
const mail = (fn) => fn({});
const go = (input = {}, over = {}) => send({ query: jest.fn(async () => ({ rows: [] })) }, {
  id: "q1", input: { to: "ama@client.test", subject: "Quotation for A client", follow_up: false, ...input }, actor: { user_id: "u1" }, origin: "https://t.example", mail, slug: "t", ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  repo.set({ quotation_id: "q1", status: "SENT", doc_number: "Q-7", client_id: "c1", entity_id: "e1", currency: "XAF", languages: ["EN"], language: "EN", total_ttc: 1, total_ht: 1 });
});

test("from the mailbox chosen: a new email with the PDF, its number, its hidden copies and the sender's signature", async () => {
  const out = await go({ from_connection_id: SALES, bcc: ["file@company.test"] });
  expect(email.send).not.toHaveBeenCalled();
  expect(conversations.send.mock.calls[0][1]).toMatchObject({
    signed: true, slug: "t", sendPoint: "quotation.sent", entityRef: "client:c1",
    message: { to: "ama@client.test", bcc: ["file@company.test"], subject: "Quotation for A client (Q-7)", files: [{ filename: "Q-7-en.pdf", contentType: "application/pdf" }] },
  });
  expect(out.mail).toMatchObject({ delivered: true, attached: true, from: "sales@company.test", conversation: null });
});

test("in a conversation: under its subject, whatever was typed", async () => {
  const out = await go({ from_connection_id: SALES, conversation_id: TALK });
  expect(conversations.open).toHaveBeenCalledWith({}, { actor: { user_id: "u1" }, conversationId: TALK, connectionId: SALES });
  expect(repo.update.mock.calls[0][2].sent_subject).toBe("Re: Rates for three pumps");
  expect(out.mail.conversation).toEqual({ subject: "Re: Rates for three pumps" });
});

test("nothing chosen: the company's address, as before", async () => {
  await go();
  expect(conversations.send).not.toHaveBeenCalled();
  expect(email.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ to: "ama@client.test", sendPoint: "quotation.sent", entityId: "e1", subject: "Quotation for A client (Q-7)" }));
});

test("a mailbox that is not theirs is refused before the quotation changes, and a refusal of the mailbox is said in its words", async () => {
  conversations.open.mockRejectedValueOnce(new AppError("MAILBOX_FORBIDDEN", "You do not have permission to send mail on this mailbox.", 403));
  await expect(go({ from_connection_id: SALES })).rejects.toMatchObject({ code: "MAILBOX_FORBIDDEN" });
  await expect(go({ from_connection_id: SALES }, { mail: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
  expect(repo.update).not.toHaveBeenCalled();
  conversations.send.mockRejectedValueOnce(new AppError("SEND_RATE_LIMIT", "sales@company.test has reached its send limit. Send it again later.", 429));
  await expect(go({ from_connection_id: SALES })).rejects.toMatchObject({ code: "QUOTATION_MAIL_FAILED", message: "sales@company.test has reached its send limit. Send it again later." });
});
