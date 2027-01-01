"use strict";
/**
 * Send to Client for a transit order and a delivery note (owner, 23/12/2026:
 * "then sending via email as we do with quotations"), and the client's online
 * signature on an order.
 *
 *   · An approved draft is issued first; an unapproved one is refused.
 *   · No PDF, no email. The email goes out on the paper's own send point.
 *   · A failed email leaves the paper issued, withdraws its unused signing link
 *     and says so; nothing is recorded as sent.
 *   · TEST records and sends nothing, and never says it delivered.
 *   · Signing online is asked of a contact we hold, and never takes over a
 *     request somebody else is part of.
 */
const mockCalls = [];
jest.mock("../../src/shared/db/tx", () => ({
  atomically: async (_c, fn) => { mockCalls.push("begin"); const out = await fn(); mockCalls.push("commit"); return out; },
}));
jest.mock("../../src/shared/events/emit", () => ({
  audit: jest.fn(async (_c, a) => { mockCalls.push(`audit ${a.action}`); }),
  emitEvent: jest.fn(async () => {}),
  resolveActorId: jest.fn(async (_c, id) => id),
}));
jest.mock("../../src/modules/documents/template/template.service", () => ({
  documentSheet: jest.fn(async () => ({ html: "<p>paper</p>", filename: "Transit order TRO-1, A client.pdf", language: "en" })),
  documentLanguage: jest.fn(async () => "fr"),
  // As the service does it: the signed file when the paper has one, else its page is printed.
  sheetPdf: (sheet) => sheet.pdf || require("../../src/services/pdf-cache").renderCached(sheet.html),
}));
jest.mock("../../src/services/pdf-cache", () => ({ renderCached: jest.fn(async () => { mockCalls.push("pdf"); return Buffer.from("%PDF"); }) }));
jest.mock("../../src/services/email.service", () => ({ send: jest.fn(async () => { mockCalls.push("email"); return { messageId: "m1" }; }) }));
jest.mock("../../src/services/mail-brand", () => ({ mailBrand: jest.fn(async () => ({ name: "Tenant", color: "#123456" })) }));
jest.mock("../../src/modules/commercial/quotation/quotation.mail", () => ({ companyName: jest.fn(async () => "The Company Ltd") }));
jest.mock("../../src/modules/vault/signature_request/signature_request.candidates", () => ({
  COUNTERPARTY_SQL: new Map([["TRANSIT_ORDER", "SELECT 'en' AS party_language"], ["DELIVERY_NOTE", "SELECT 'en' AS party_language"]]),
  counterpartyFor: jest.fn(async () => ({
    party_name: "A client", party_language: "en",
    signatories: [
      { source: "ON_FILE", source_ref: "client_contact:c1", full_name: "Ama Client", party_role: "Buyer", email: "ama@client.test", language: "en", is_primary: true },
      { source: "ON_FILE", source_ref: "client_master:m1", full_name: "A client", party_role: null, email: "office@client.test", language: "fr", is_primary: false },
    ],
  })),
}));
jest.mock("../../src/modules/vault/signature_request/signature_request.service", () => ({
  list: jest.fn(async () => []),
  create: jest.fn(async () => ({ request_id: "r-new", expires_at: "2027-01-06T10:00:00Z" })),
  dispatch: jest.fn(async () => ({ token: "a token/with+signs" })),
  voidRequest: jest.fn(async () => ({})),
}));

jest.mock("../../src/modules/mail/mail/record-conversations", () => ({
  find: jest.fn(async () => []),
  suggested: jest.fn(async () => null),
  open: jest.fn(async (_m, { conversationId }) => (conversationId
    ? { thread: {}, parent: {}, subject: "Re: Arrival of the pumps", mailbox: "info@company.test" }
    : { thread: null, parent: null, subject: null, mailbox: "info@company.test" })),
  send: jest.fn(async () => { mockCalls.push("reply"); return { suppressed: false }; }),
}));

jest.mock("../../src/modules/mail/mail/send-from", () => ({ choices: jest.fn(async () => ({ mailboxes: [], company: "ops@company.test", selected: null })) }));

const mockSignatories = { forSending: jest.fn(async () => ({ needed: false, company: "A client", people: [] })) };
jest.mock("../../src/modules/master/party_signatory/party_signatory.service", () => mockSignatories);

const { paperSend } = require("../../src/modules/operations/_shared/paper-send");
const { emitEvent } = require("../../src/shared/events/emit");
const email = require("../../src/services/email.service");
const pdf = require("../../src/services/pdf-cache");
const conversations = require("../../src/modules/mail/mail/record-conversations");
const signing = require("../../src/modules/vault/signature_request/signature_request.service");
const { AppError } = require("../../src/utils/errors");
const { filePaper } = require("@praxis/shared");

const ID = "00000000-0000-4000-8000-000000000042";
const ACTOR = { user_id: "00000000-0000-4000-8000-000000000009" };
const INPUT = { to: "ama@client.test", subject: "Transit order, file F-1: signature required" };

let row; let featureOn; let updates;
/** What the admin console allows for business papers (LAN-01); null is both. */
let oneLanguage = null;
const client = () => ({
  query: jest.fn(async (sql) => ({
    rows: /paper_language/.test(sql)
      ? (oneLanguage ? [{ family: "BUSINESS", languages: [oneLanguage] }] : [])
      : [{ state: featureOn ? "on" : "off" }],
  })),
});
const paper = (docType = "TRANSIT_ORDER") => paperSend({
  docType, prefix: docType.toLowerCase(), name: docType === "TRANSIT_ORDER" ? "transit order" : "delivery note",
  events: { MODULE: "MOD-30", SENT: `${docType.toLowerCase()}.sent`, MAIL_FAILED: `${docType.toLowerCase()}.mail_failed` },
  sendPoint: `${docType.toLowerCase()}.sent`,
  sendable: new Set(["DRAFT", "ISSUED", "SIGNED", "LODGED", "DELIVERED"]),
  numberOf: (r) => r.number || null,
  lock: async () => (row ? { ...row } : null),
  update: async (_c, _id, fields) => { updates.push(fields); row = { ...row, ...fields }; return row; },
  issue: async () => {
    if (row.approval_state !== "APPROVED") throw new AppError("PAPER_NOT_APPROVED", "Send this transit order for approval first. It can go to the client once it is approved.", 422);
    mockCalls.push("issue"); row = { ...row, status: "ISSUED", number: "TRO-1" };
  },
  read: async () => (row ? { ...row } : null),
  data: async () => ({ entity_id: "e1", data: { status: row.status, number: row.number, dossier_ref: "F-1", lines: [] } }),
});

beforeEach(() => {
  jest.clearAllMocks(); mockCalls.length = 0; updates = []; featureOn = true; oneLanguage = null;
  row = { status: "DRAFT", approval_state: "APPROVED", number: null, entity_id: "e1", dossier_ref: "F-1", client_name: "A client" };
});

describe("sending", () => {
  test("issues the approved draft, prints it, emails it, then records where it went", async () => {
    const out = await paper().send(client(), { id: ID, input: INPUT, actor: ACTOR, origin: "https://t.example" });
    expect(mockCalls).toEqual(["begin", "issue", "commit", "pdf", "email", "begin", "audit transit_order.sent", "commit"]);
    expect(email.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      to: "ama@client.test", subject: "Transit order TRO-1, file F-1: signature required", sendPoint: "transit_order.sent", entityId: "e1", entityRef: `transit_order:${ID}`,
      attachments: [expect.objectContaining({ filename: "Transit order TRO-1, A client.pdf", contentType: "application/pdf" })],
    }));
    expect(updates[0]).toMatchObject({ sent_to: "ama@client.test", sent_by: ACTOR.user_id });
    expect(emitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ eventTypeKey: "transit_order.sent" }));
    expect(out.mail).toMatchObject({ delivered: true, suppressed: false, reason: null });
  });

  test("a draft nobody approved goes nowhere", async () => {
    row.approval_state = null;
    await expect(paper().send(client(), { id: ID, input: INPUT, actor: ACTOR })).rejects.toMatchObject({ code: "PAPER_NOT_APPROVED" });
    expect(email.send).not.toHaveBeenCalled();
  });

  test("a cancelled one is refused; one already out is sent again as it stands", async () => {
    row = { ...row, status: "CANCELLED" };
    await expect(paper().send(client(), { id: ID, input: INPUT, actor: ACTOR })).rejects.toMatchObject({ code: "BAD_STATE" });
    row = { ...row, status: "ISSUED", number: "TRO-1" };
    await paper().send(client(), { id: ID, input: INPUT, actor: ACTOR });
    expect(mockCalls).not.toContain("issue");
    expect(email.send).toHaveBeenCalledTimes(1);
  });

  test("a signed one goes out as its signed file, never printed again (SIG-03)", async () => {
    row = { ...row, status: "SIGNED", number: "TRO-1" };
    const signed = Buffer.from("%PDF the signed file");
    require("../../src/modules/documents/template/template.service").documentSheet
      .mockResolvedValueOnce({ html: null, pdf: signed, filename: "Transit order TRO-1, A client.pdf", language: "en" });
    await paper().send(client(), { id: ID, input: INPUT, actor: ACTOR });
    expect(email.send).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ attachments: [expect.objectContaining({ content: signed })] }));
    expect(mockCalls).not.toContain("pdf");
  });

  test("no PDF, no email", async () => {
    pdf.renderCached.mockResolvedValueOnce(Buffer.alloc(0));
    await expect(paper().send(client(), { id: ID, input: INPUT, actor: ACTOR })).rejects.toMatchObject({ code: "PAPER_PDF_FAILED", status: 503 });
    expect(email.send).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  test("an email that does not leave: issued, not sent, its signing link withdrawn, and it says so", async () => {
    email.send.mockRejectedValueOnce(new Error("550 no such mailbox"));
    await expect(paper().send(client(), { id: ID, input: { ...INPUT, sign_online: true }, actor: ACTOR, origin: "https://t.example", may: true }))
      .rejects.toMatchObject({ code: "PAPER_MAIL_FAILED", message: "This transit order is issued, but the email could not be delivered. Send it again.", details: { number: "TRO-1", reason: "550 no such mailbox" } });
    expect(row.status).toBe("ISSUED");
    expect(updates).toHaveLength(0);
    expect(signing.voidRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "r-new" }));
    expect(mockCalls).toContain("audit transit_order.mail_failed");
  });

  test("TEST records it and never says it was delivered", async () => {
    email.send.mockResolvedValueOnce({ suppressed: true, reason: "sandbox environment (PRD)" });
    const out = await paper().send(client(), { id: ID, input: INPUT, actor: ACTOR, env: "sandbox" });
    expect(out.mail).toMatchObject({ delivered: false, suppressed: true, reason: "TEST does not send emails or client links." });
    expect(updates).toHaveLength(1);
  });
});

describe("signing online from the email", () => {
  const send = (over = {}, extra = {}) => paper().send(client(), { id: ID, input: { ...INPUT, sign_online: true, ...over }, actor: ACTOR, origin: "https://t.example/", may: true, ...extra });

  test("asks the contact on file, in the language of the email, and puts their link in it", async () => {
    await send({ language: "FR" });
    expect(signing.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      entityRef: `transit_order:${ID}`, docType: "TRANSIT_ORDER",
      parties: [expect.objectContaining({ party_kind: "COUNTERPARTY", source: "ON_FILE", source_ref: "client_contact:c1", email: "ama@client.test", language: "fr" })],
    }));
    const [, mail] = email.send.mock.calls[0];
    expect(mail.html).toContain("https://t.example/sign/a%20token%2Fwith%2Bsigns");
    expect(mail.text).toContain("Vérifier et signer");
  });

  test("whoever the window named to sign goes with the request (SIG-23)", async () => {
    const signatory = { full_name: "Paul Director", role: "Director", email: "paul@client.test" };
    await send({ signatory });
    expect(signing.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ signatory }));
  });

  test("a paper sent from TEST carries a link that opens in TEST (SIG-04)", async () => {
    await send({}, { env: "sandbox" });
    expect(email.send.mock.calls[0][1].html).toContain("/sign/a%20token%2Fwith%2Bsigns?e=sandbox");
  });

  test("replaces the link of an earlier send", async () => {
    signing.list.mockResolvedValueOnce([{ request_id: "r-old", status: "SENT", signed_count: 0, party_count: 1 }, { request_id: "r-dead", status: "VOIDED", signed_count: 0, party_count: 1 }]);
    await send();
    expect(signing.voidRequest).toHaveBeenCalledTimes(1);
    expect(signing.voidRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "r-old" }));
  });

  test.each([
    ["an address we do not hold", { to: "somebody@else.test" }, {}, null, "VALIDATION_ERROR"],
    ["a sender who may not ask for signatures", {}, { may: false }, null, "PAPER_SIGNING_UNAVAILABLE"],
    ["a request several people are signing", {}, {}, [{ request_id: "r2", status: "PARTIALLY_SIGNED", signed_count: 1, party_count: 2 }], "PAPER_SIGNING_UNAVAILABLE"],
  ])("is refused for %s", async (_why, over, extra, open, code) => {
    if (open) signing.list.mockResolvedValueOnce(open);
    await expect(send(over, extra)).rejects.toMatchObject({ code });
    expect(email.send).not.toHaveBeenCalled();
  });

  test("is refused where online signing is off, and for an order already signed", async () => {
    featureOn = false;
    await expect(send()).rejects.toMatchObject({ code: "PAPER_SIGNING_UNAVAILABLE", details: { reason: "OFF" } });
    featureOn = true; row = { ...row, status: "SIGNED", number: "TRO-1" };
    await expect(send()).rejects.toMatchObject({ code: "PAPER_SIGNING_UNAVAILABLE", details: { reason: "SETTLED" } });
  });
});

describe("a company whose business papers are in one language (LAN-02)", () => {
  beforeEach(() => { oneLanguage = "fr"; });

  test("the dialog opens in it and offers no other, whatever the contact's own", async () => {
    await expect(paper().defaults(client(), { id: ID, may: true })).resolves.toMatchObject({ language: "FR", languages: ["FR"] });
  });

  test("the paper, the email and the request to sign are in it, whatever was asked", async () => {
    await paper().send(client(), { id: ID, input: { ...INPUT, sign_online: true, language: "EN" }, actor: ACTOR, origin: "https://t.example/", may: true });
    const { documentSheet } = require("../../src/modules/documents/template/template.service");
    expect(documentSheet).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ language: "fr" }));
    expect(signing.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ parties: [expect.objectContaining({ language: "fr" })] }));
    expect(email.send.mock.calls[0][1].text).toContain("Vérifier et signer");
  });
});

/** TRO-07: "so that the order does not start a new one". */
describe("in a conversation already open with the client", () => {
  const CHOSEN = "00000000-0000-4000-8000-0000000000c1";
  const box = {};
  const mail = jest.fn(async (fn) => fn(box));
  const send = (over = {}, extra = {}) => paper().send(client(), {
    id: ID, input: { ...INPUT, conversation_id: CHOSEN, ...over }, actor: ACTOR, origin: "https://t.example", may: true, mail, slug: "t", ...extra,
  });
  beforeEach(() => { row = { ...row, client_id: "m1", dossier_id: "d1" }; });

  test("leaves as a reply, with the PDF and the button, under the conversation's subject; no second email", async () => {
    const out = await send({ sign_online: true });
    expect(mockCalls).toEqual(["begin", "issue", "commit", "pdf", "reply", "begin", "audit transit_order.sent", "commit"]);
    expect(email.send).not.toHaveBeenCalled();
    const [on, said] = conversations.send.mock.calls[0];
    expect(on).toBe(box);
    expect(said).toMatchObject({ actor: ACTOR, env: "live", slug: "t", sendPoint: "transit_order.sent", message: { to: "ama@client.test", files: [{ filename: "Transit order TRO-1, A client.pdf", contentType: "application/pdf" }] } });
    expect(said.message.html).toContain("https://t.example/sign/");
    expect(said.message.text).toContain("TRO-1");
    expect(updates[0]).toMatchObject({ sent_to: "ama@client.test", sent_subject: "Re: Arrival of the pumps" });
    expect(out.mail).toMatchObject({ delivered: true, conversation: { subject: "Re: Arrival of the pumps", mailbox: "info@company.test" } });
  });

  /** MAIL-1: "below From mailbox we would put a checkbox ... if the person doesn't check that box, then the person can send a new mail". */
  test("a mailbox chosen with no conversation: a new email from it, numbered in its subject, signed, with its hidden copies", async () => {
    const box2 = "00000000-0000-4000-8000-0000000000a2";
    const out = await send({ conversation_id: null, from_connection_id: box2, bcc: ["file@company.test"] });
    expect(conversations.open).toHaveBeenCalledWith(box, { actor: ACTOR, conversationId: null, connectionId: box2 });
    expect(email.send).not.toHaveBeenCalled();
    expect(conversations.send.mock.calls[0][1]).toMatchObject({ signed: true, message: { subject: "Transit order TRO-1, file F-1: signature required", bcc: ["file@company.test"] } });
    expect(updates[0].sent_subject).toBe("Transit order TRO-1, file F-1: signature required");
    expect(out.mail).toMatchObject({ delivered: true, from: "info@company.test", conversation: null });
  });

  test("one that is no longer theirs is refused before anything is numbered or any link replaced", async () => {
    conversations.open.mockRejectedValueOnce(new AppError("CONVERSATION_GONE", "This conversation is no longer here.", 422));
    await expect(send({ sign_online: true })).rejects.toMatchObject({ code: "CONVERSATION_GONE" });
    await expect(send({}, { mail: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mockCalls).toEqual([]);
    expect(signing.voidRequest).not.toHaveBeenCalled();
  });

  test("the mailbox's own refusal is what the sender reads, and the signing link is withdrawn", async () => {
    conversations.send.mockRejectedValueOnce(new AppError("SEND_RATE_LIMIT", "info@company.test has reached its send limit. Send it again later.", 429));
    await expect(send({ sign_online: true })).rejects.toMatchObject({ code: "PAPER_MAIL_FAILED", message: "info@company.test has reached its send limit. Send it again later." });
    expect(signing.voidRequest).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: "r-new" }));
    // Its queue would try again; this email is not in it, so that is not repeated.
    conversations.send.mockRejectedValueOnce(new AppError("SMTP_SEND_FAILED", "The mail server is busy, and it will be tried again.", 503));
    await expect(send()).rejects.toMatchObject({ message: "This transit order is issued, but the email could not be delivered. Send it again." });
    expect(updates).toHaveLength(0);
  });

  test("the window proposes the one about this file, and offers none to a sender with no mailbox", async () => {
    conversations.suggested.mockResolvedValueOnce({ conversation_id: CHOSEN });
    await expect(paper().defaults(client(), { id: ID, actor: ACTOR, mail })).resolves.toMatchObject({ conversation: { suggested: { conversation_id: CHOSEN } } });
    expect(conversations.suggested).toHaveBeenCalledWith(box, { actor: ACTOR, file: "dossier:d1", addresses: ["ama@client.test", "office@client.test"] });
    await expect(paper().defaults(client(), { id: ID, actor: ACTOR })).resolves.toMatchObject({ conversation: null });
    await expect(paper().conversations(client(), { id: ID, actor: ACTOR })).resolves.toEqual([]);
  });
});

describe("what the dialog opens on", () => {
  test("the main contact, their language, a subject in both, and whether they can sign online", async () => {
    await expect(paper().defaults(client(), { id: ID, may: true })).resolves.toMatchObject({
      to: "ama@client.test", language: "EN", languages: ["EN", "FR"], client_name: "A client",
      contacts: [{ name: "Ama Client", language: "EN" }, { email: "office@client.test", language: "FR" }],
      subject: { EN: "Transit order // Signature required", FR: "Ordre de transit // Signature requise" },
      sign_online: { available: true, reason: null },
    });
  });

  test("who may sign it for the client, and whether the window must ask for one first (SIG-23)", async () => {
    mockSignatories.forSending.mockResolvedValueOnce({ needed: true, company: "A client", people: [] });
    await expect(paper().defaults(client(), { id: ID, may: true })).resolves.toMatchObject({ signatories: { needed: true, company: "A client" } });
    expect(mockSignatories.forSending).toHaveBeenCalledWith(expect.anything(), { docType: "TRANSIT_ORDER", entityRef: `transit_order:${ID}` });
    // Nobody is asked to sign online: there is nobody to name.
    await expect(paper().defaults(client(), { id: ID })).resolves.toMatchObject({ signatories: null });
  });

  test("sent before: the same person again", async () => {
    row = { ...row, status: "ISSUED", number: "TRO-1", sent_to: "office@client.test", sent_cc: ["copy@client.test"] };
    await expect(paper().defaults(client(), { id: ID })).resolves.toMatchObject({ to: "office@client.test", cc: ["copy@client.test"], language: "FR", sign_online: { available: false, reason: "NOT_ALLOWED" } });
  });

  test("a delivery note is signed online too, until the goods are signed for", async () => {
    await expect(paper("DELIVERY_NOTE").defaults(client(), { id: ID, may: true })).resolves.toMatchObject({ sign_online: { available: true, reason: null } });
    row = { ...row, status: "DELIVERED" };
    await expect(paper("DELIVERY_NOTE").defaults(client(), { id: ID, may: true })).resolves.toMatchObject({ sign_online: null });
  });
});

test("the dialog's rules: a real address, a subject, at most ten copies, nothing unknown", () => {
  expect(filePaper.send.safeParse(INPUT).success).toBe(true);
  expect(filePaper.send.safeParse({ ...INPUT, to: "not an address" }).success).toBe(false);
  expect(filePaper.send.safeParse({ ...INPUT, subject: " " }).success).toBe(false);
  expect(filePaper.send.safeParse({ ...INPUT, cc: Array(11).fill("a@b.test") }).success).toBe(false);
  expect(filePaper.send.safeParse({ ...INPUT, bcc: "x@y.test" }).success).toBe(false);
  expect(filePaper.send.safeParse({ ...INPUT, conversation_id: "not one" }).success).toBe(false);
});
