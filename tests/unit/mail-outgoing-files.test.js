/**
 * A file attached to an email leaves with it (MLB-01).
 *
 * From 20/08/2026 to 26/12/2026 none did: the queue kept the ids, moved the
 * rows to the sent message, and never handed the bytes to the provider. Every
 * test there was passed, because each looked at the rows and none looked at the
 * message. So these read THE MESSAGE: what the mail server, Google and
 * Microsoft would receive, parsed back, compared byte for byte.
 */
"use strict";

jest.mock("axios");
jest.mock("../../src/modules/mail/mail/outbox.repo");
jest.mock("../../src/modules/mail/mail/mail.repo");
jest.mock("../../src/modules/mail/mail/thread.repo");
jest.mock("../../src/modules/mail/mail/mailbox.service", () => ({
  checkSendAllowance: jest.fn(async () => ({ allowed: true })),
  recordSent: jest.fn(async () => ({})),
}));
jest.mock("../../src/modules/mail/mail/access", () => ({
  assertCanSend: jest.fn(async () => true), recordSentAs: jest.fn(async () => ({})),
}));
jest.mock("../../src/shared/events/emit", () => ({
  resolveActorId: async (c, id) => id || null, emitEvent: jest.fn(async () => ({})),
}));
jest.mock("../../src/modules/vault/document_vault/document_vault.service", () => ({ fetchBytes: jest.fn() }));
jest.mock("../../src/shared/observability/capture", () => ({
  capture: jest.fn(async () => ({})), captureIfOurs: jest.fn(async () => ({})), isCodeFault: () => false,
}));

const axios = require("axios");
const { simpleParser } = require("mailparser");
const repo = require("../../src/modules/mail/mail/outbox.repo");
const mailRepo = require("../../src/modules/mail/mail/mail.repo");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");
const { emitEvent } = require("../../src/shared/events/emit");
const { capture } = require("../../src/shared/observability/capture");
const outgoingFiles = require("../../src/modules/mail/mail/outgoing-files");
const outbox = require("../../src/modules/mail/mail/outbox.service");
const { ImapSmtpProvider } = require("../../src/modules/mail/mail/providers/imapSmtp.provider");
const { GmailProvider } = require("../../src/modules/mail/mail/providers/gmail.provider");
const { MicrosoftGraphProvider } = require("../../src/modules/mail/mail/providers/microsoftGraph.provider");

const MB = 1024 * 1024;
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from([0, 255, 13, 10, 128, 7]), Buffer.from("\n%%EOF")]);
const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const big = (n) => Buffer.alloc(n, "praxis file bytes ");

/** The staged files of the draft, by attachment id, and what the vault holds. */
const FILES = {
  "a-pdf": { row: { vault_id: "v-pdf", filename: "order.pdf", content_type: "application/pdf", disposition: "attachment" }, path: "docs/1.pdf", bytes: PDF },
  // As Send on a document's page and the document picker attach one: the name people gave it.
  "a-doc": { row: { vault_id: "v-doc", filename: "RCCM", content_type: "application/octet-stream", disposition: "attachment" }, path: "docs/2.pdf", bytes: PDF },
  "a-png": { row: { vault_id: "v-png", filename: "logo.png", content_type: "image/png", disposition: "inline", content_id: "logo-1@praxis" }, path: "docs/3.png", bytes: PNG },
  "a-big": { row: { vault_id: "v-big", filename: "scan.pdf", content_type: "application/pdf", disposition: "attachment" }, path: "docs/4.pdf", bytes: big(7 * MB) },
};
const byVault = (id) => Object.values(FILES).find((f) => f.row.vault_id === id);

const smtp = { sendMail: jest.fn(async () => ({})) };
const imapProvider = () => {
  const p = new ImapSmtpProvider({ email_address: "office@co.test", smtp_host: "smtp.co.test", auth_user: "office@co.test" });
  p._smtpTransport = () => smtp;
  p._imapClient = () => ({ connect: async () => {}, logout: async () => {} });
  p._appendSent = async () => {};
  return p;
};
const gmailProvider = () => new GmailProvider({ getAccessToken: async () => "tok", emailAddress: "office@co.test" });
const graphProvider = () => new MicrosoftGraphProvider({ getAccessToken: async () => "tok" });

const row = (ids, over = {}) => ({
  email_send_queue_id: "q-1", email_connection_id: "c-1", user_id: "u-1", email_draft_id: "d-1", attempts: 1,
  payload: {
    to: ["client@acme.test"], cc: ["cc@acme.test"], bcc: ["secret@acme.test"], subject: "Your order",
    html: '<p>Attached.</p><img src="cid:logo-1@praxis">', text: "Attached.", messageId: "<m-1@co.test>", headers: {},
    attachmentIds: ids, ...over,
  },
});
const deps = (adapter) => ({
  resolveAdapter: jest.fn(async () => adapter),
  recordOutbound: jest.fn(async () => ({ email_message_id: "msg-1" })),
  explainSendError: (e) => e,
});
const fromB64url = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

beforeEach(() => {
  jest.clearAllMocks();
  axios.mockReset();
  mailRepo.getConnection.mockResolvedValue({ email_connection_id: "c-1", email_address: "office@co.test", kind: "PERSONAL", status: "CONNECTED" });
  // In any order the database likes: the message keeps the sender's.
  repo.attachmentsById.mockImplementation(async (_c, ids) => ids.filter((id) => FILES[id])
    .map((id) => ({ email_attachment_id: id, ...FILES[id].row })).reverse());
  vault.fetchBytes.mockImplementation(async (_c, id) => ({ doc: { storage_path: byVault(id).path }, buffer: byVault(id).bytes }));
  repo.attachToMessage.mockResolvedValue(1);
  repo.deleteDraft.mockResolvedValue({});
  repo.markSent.mockResolvedValue({});
  repo.markAttemptFailed.mockResolvedValue({});
});

describe("the files are in the message each kind of mailbox sends", () => {
  test("a company mail server (SMTP)", async () => {
    const d = deps(imapProvider());
    expect((await outbox.flushOne({}, row(["a-pdf", "a-doc", "a-png"]), d)).status).toBe("SENT");

    const mail = await simpleParser(smtp.sendMail.mock.calls[0][0].raw, { keepCidLinks: true });
    expect(mail.attachments.map((a) => a.filename)).toEqual(expect.arrayContaining(["order.pdf", "RCCM.pdf", "logo.png"]));
    const named = (n) => mail.attachments.find((a) => a.filename === n);
    expect(named("order.pdf").content.equals(PDF)).toBe(true);
    expect(named("order.pdf").contentType).toBe("application/pdf");
    expect(named("RCCM.pdf").content.equals(PDF)).toBe(true);
    expect(named("logo.png")).toMatchObject({ cid: "logo-1@praxis", contentDisposition: "inline" });
    expect(named("logo.png").content.equals(PNG)).toBe(true);
    // The copy in Sent shows its paperclip.
    expect(d.recordOutbound.mock.calls[0][2]).toMatchObject({ hasAttachment: true, bcc: ["secret@acme.test"] });
  });

  test("Gmail, a small message inside the request", async () => {
    axios.mockResolvedValue({ data: { id: "g-1", threadId: "t-1" } });
    expect((await outbox.flushOne({}, row(["a-pdf", "a-png"]), deps(gmailProvider()))).status).toBe("SENT");
    const call = axios.mock.calls[0][0];
    expect(call.url).toMatch(/\/gmail\/v1\/users\/me\/messages\/send$/);
    const mail = await simpleParser(fromB64url(call.data.raw), { keepCidLinks: true });
    expect(mail.attachments.find((a) => a.filename === "order.pdf").content.equals(PDF)).toBe(true);
    expect(mail.attachments.find((a) => a.filename === "logo.png").cid).toBe("logo-1@praxis");
  });

  test("Gmail, a big message through the upload address", async () => {
    axios.mockResolvedValue({ data: { id: "g-1", threadId: "t-1" } });
    expect((await outbox.flushOne({}, row(["a-big"]), deps(gmailProvider()))).status).toBe("SENT");
    const call = axios.mock.calls[0][0];
    expect(call.url).toBe("https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send");
    expect(call.params).toEqual({ uploadType: "multipart" });
    const [, boundary] = /^multipart\/related; boundary=(.+)$/.exec(call.headers["Content-Type"]);
    const mark = Buffer.from("Content-Type: message/rfc822\r\n\r\n");
    const raw = call.data.subarray(call.data.indexOf(mark) + mark.length, call.data.lastIndexOf(Buffer.from(`\r\n--${boundary}--`)));
    expect((await simpleParser(raw)).attachments[0].content.equals(FILES["a-big"].bytes)).toBe(true);
  });

  test("Outlook: each file goes on the draft, then the draft is sent", async () => {
    axios.mockResolvedValue({ data: { id: "o-1", conversationId: "conv" } });
    expect((await outbox.flushOne({}, row(["a-pdf", "a-png"]), deps(graphProvider()))).status).toBe("SENT");
    const calls = axios.mock.calls.map(([c]) => c);
    expect(calls.map((c) => c.url.replace("https://graph.microsoft.com/v1.0", ""))).toEqual([
      "/me/messages", "/me/messages/o-1/attachments", "/me/messages/o-1/attachments", "/me/messages/o-1/send",
    ]);
    expect(calls[1].data).toMatchObject({ "@odata.type": "#microsoft.graph.fileAttachment", name: "order.pdf", contentType: "application/pdf", isInline: false });
    expect(Buffer.from(calls[1].data.contentBytes, "base64").equals(PDF)).toBe(true);
    expect(calls[2].data).toMatchObject({ isInline: true, contentId: "logo-1@praxis" });
  });

  test("Outlook, a big file: pieces in order, without our sign-in on Microsoft's address", async () => {
    axios.mockImplementation(async (c) => ({ data: /createUploadSession/.test(c.url) ? { uploadUrl: "https://up.test/s" } : { id: "o-1" } }));
    expect((await outbox.flushOne({}, row(["a-big"]), deps(graphProvider()))).status).toBe("SENT");
    const size = 7 * MB;
    const session = axios.mock.calls.map(([c]) => c).find((c) => /createUploadSession/.test(c.url));
    expect(session.data.AttachmentItem).toMatchObject({ attachmentType: "file", name: "scan.pdf", size });
    const puts = axios.mock.calls.map(([c]) => c).filter((c) => c.method === "PUT");
    expect(Buffer.concat(puts.map((c) => c.data)).equals(FILES["a-big"].bytes)).toBe(true);
    let at = 0;
    for (const c of puts) {
      expect(c.data.length).toBeLessThan(4 * MB);
      expect(c.headers["Content-Range"]).toBe(`bytes ${at}-${at + c.data.length - 1}/${size}`);
      expect(c.headers.Authorization).toBeUndefined();
      at += c.data.length;
    }
    expect(axios.mock.calls.at(-1)[0].url).toMatch(/\/o-1\/send$/);
  });

  test("Outlook refuses a file: nothing is sent and no half-made draft stays behind", async () => {
    axios.mockImplementation(async (c) => {
      if (/attachments$/.test(c.url)) throw new Error("Request failed with status code 503");
      return { data: { id: "o-1" } };
    });
    expect((await outbox.flushOne({}, row(["a-pdf"]), deps(graphProvider()))).status).toBe("QUEUED");
    const calls = axios.mock.calls.map(([c]) => `${c.method} ${c.url}`);
    expect(calls.some((c) => /\/send$/.test(c))).toBe(false);
    expect(calls.at(-1)).toBe("DELETE https://graph.microsoft.com/v1.0/me/messages/o-1");
  });
});

describe("Bcc receives the email, and nobody is told", () => {
  test("SMTP: on the envelope, not in the message", async () => {
    await outbox.flushOne({}, row([]), deps(imapProvider()));
    const { envelope, raw } = smtp.sendMail.mock.calls[0][0];
    expect(envelope.to).toEqual(["client@acme.test", "cc@acme.test", "secret@acme.test"]);
    expect(raw.toString()).not.toMatch(/secret@acme\.test/);
  });

  test("Gmail reads it from the header, and Outlook has a field for it", async () => {
    axios.mockResolvedValue({ data: { id: "x" } });
    await outbox.flushOne({}, row([]), deps(gmailProvider()));
    expect(fromB64url(axios.mock.calls[0][0].data.raw).toString()).toMatch(/^Bcc: secret@acme\.test/m);
    axios.mockClear();
    await outbox.flushOne({}, row([]), deps(graphProvider()));
    expect(axios.mock.calls[0][0].data.bccRecipients).toEqual([{ emailAddress: { address: "secret@acme.test" } }]);
  });
});

describe("the copy kept in another mailbox's conversation", () => {
  test("does not name who was in Bcc: that mailbox has other readers", async () => {
    const { copyMessageInto } = jest.requireActual("../../src/modules/mail/mail/thread.repo");
    const query = jest.fn(async () => ({ rows: [], rowCount: 0 }));
    await copyMessageInto({ query }, "msg-1", { email_thread_id: "t-9", email_connection_id: "c-9" });
    const sql = query.mock.calls[0][0];
    expect(sql).toMatch(/INSERT INTO email_message/);
    expect(sql).toMatch(/cc_address/);
    expect(sql).not.toMatch(/bcc_address/);
  });
});

describe("an email never leaves without a file it names", () => {
  const gone = (over) => Object.assign(new Error("gone"), over);

  test.each([
    ["the stored file is gone", () => vault.fetchBytes.mockRejectedValue(gone({ code: "ENOENT" }))],
    ["the stored file is gone from the bucket", () => vault.fetchBytes.mockRejectedValue(gone({ name: "NoSuchKey" }))],
    ["the document was never rendered", () => vault.fetchBytes.mockRejectedValue(gone({ code: "NOT_READY" }))],
    ["the stored file is empty", () => vault.fetchBytes.mockResolvedValue({ doc: {}, buffer: Buffer.alloc(0) })],
    ["the attachment was taken off after Send", () => repo.attachmentsById.mockResolvedValue([])],
  ])("%s: it stops, and the sender is told", async (_why, arrange) => {
    arrange();
    const d = deps(imapProvider());
    expect((await outbox.flushOne({}, row(["a-pdf"]), d)).status).toBe("FAILED");
    expect(smtp.sendMail).not.toHaveBeenCalled();
    expect(d.recordOutbound).not.toHaveBeenCalled();
    // The draft is what the person opens to attach the file again.
    expect(repo.deleteDraft).not.toHaveBeenCalled();
    expect(repo.markAttemptFailed).toHaveBeenCalledWith({}, "q-1", expect.objectContaining({
      code: "ATTACHMENT_MISSING", retryAt: null, message: expect.stringMatching(/^This email was not sent: the file ".+" could not be found\./),
    }));
    expect(emitEvent).toHaveBeenCalledWith({}, expect.objectContaining({ eventTypeKey: "email.send.failed" }));
  });

  test("a file we lost is a fault of ours, reported", async () => {
    vault.fetchBytes.mockRejectedValue(gone({ code: "ENOENT" }));
    await outbox.flushOne({}, row(["a-pdf"]), deps(imapProvider()));
    expect(capture).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ route: "mail/outbox/attachment" }));
  });

  test("the storage does not answer: the email waits and tries again", async () => {
    vault.fetchBytes.mockRejectedValue(new Error("socket hang up"));
    expect((await outbox.flushOne({}, row(["a-pdf"]), deps(imapProvider()))).status).toBe("QUEUED");
    expect(smtp.sendMail).not.toHaveBeenCalled();
    expect(repo.markAttemptFailed.mock.calls[0][2]).toMatchObject({ code: "ATTACHMENT_UNREADABLE", retryAt: expect.any(Date) });
  });

  test("TEST says so too, instead of a copy in Sent that LIVE could not have sent", async () => {
    vault.fetchBytes.mockRejectedValue(gone({ code: "ENOENT" }));
    const d = deps(imapProvider());
    expect((await outbox.flushOne({}, row(["a-pdf"], { testMode: true }), d)).status).toBe("FAILED");
    expect(d.resolveAdapter).not.toHaveBeenCalled();
  });
});

describe("what is read", () => {
  test("nothing, for an email with no file", async () => {
    expect(await outgoingFiles.read({}, [])).toEqual([]);
    expect(await outgoingFiles.read({}, undefined)).toEqual([]);
    expect(repo.attachmentsById).not.toHaveBeenCalled();
  });

  test("in the order the sender attached them", async () => {
    expect((await outgoingFiles.read({}, ["a-png", "a-pdf", "a-doc"])).map((f) => f.filename)).toEqual(["logo.png", "order.pdf", "RCCM.pdf"]);
  });

  test.each([
    ["RCCM", "application/pdf", "RCCM.pdf"],
    ["Attestation 2026.10", "application/pdf", "Attestation 2026.10.pdf"],
    ["order.pdf", "application/pdf", "order.pdf"],
    ["photo.JPG", "image/jpeg", "photo.JPG"],
    ["archive.7z", "application/octet-stream", "archive.7z"],
    ["notes", "application/octet-stream", "notes"],
    ["", "application/pdf", "document.pdf"],
  ])("%s (%s) arrives as %s", (name, type, expected) => {
    expect(outgoingFiles.openableName(name, type)).toBe(expected);
  });
});
