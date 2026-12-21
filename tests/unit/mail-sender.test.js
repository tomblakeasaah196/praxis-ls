/**
 * Who sent a message (src/modules/mail/mail/sender.js), and the pass that asks
 * again about the mail stored as `unknown@unknown` before it.
 *
 * Smart LS, 21 Dec 2026: a colleague's RFC was listed as "unknown" and read
 * "From unknown@unknown"; Reply addressed the placeholder. The reader took only
 * the first From entry and tried nothing else. These hold the fixed rule, for
 * each provider, and the pass's cursor.
 */
"use strict";

const { simpleParser } = require("mailparser");
const sender = require("../../src/modules/mail/mail/sender");
const { ImapSmtpProvider } = require("../../src/modules/mail/mail/providers/imapSmtp.provider");
const { MicrosoftGraphProvider } = require("../../src/modules/mail/mail/providers/microsoftGraph.provider");
const { GmailProvider } = require("../../src/modules/mail/mail/providers/gmail.provider");

const raw = (headers) => `${headers.join("\r\n")}\r\nTo: operations@smartlsgroup.com\r\nSubject: RFC\r\nMessage-ID: <m1@x>\r\n\r\nbody\r\n`;
const parse = (headers) => simpleParser(raw(headers));

describe("fromParsedMail (IMAP, mailparser)", () => {
  test("an ordinary From gives the address and the name", async () => {
    expect(sender.fromParsedMail(await parse(['From: "HAPPY Line Audrey" <line.happy@smartls.cm>'])))
      .toEqual({ from: "line.happy@smartls.cm", fromName: "HAPPY Line Audrey" });
  });

  test("a bare address gives the address and no name", async () => {
    expect(sender.fromParsedMail(await parse(["From: log1@cvci-export.com"])))
      .toEqual({ from: "log1@cvci-export.com", fromName: null });
  });

  test("an unquoted comma in the name no longer loses the sender", async () => {
    // mailparser reads this as two entries, and the first has no address.
    expect(sender.fromParsedMail(await parse(["From: Happy, Line <line.happy@smartls.cm>"])))
      .toEqual({ from: "line.happy@smartls.cm", fromName: "Happy, Line" });
  });

  test("a From with no address falls back to Sender, keeping From's name", async () => {
    expect(sender.fromParsedMail(await parse(["From: Line Happy <>", "Sender: line.happy@smartls.cm"])))
      .toEqual({ from: "line.happy@smartls.cm", fromName: "Line Happy" });
  });

  test("no From at all falls back to Reply-To, then Return-Path", async () => {
    expect(sender.fromParsedMail(await parse(['Reply-To: "Line Happy" <line.happy@smartls.cm>']))).toEqual({
      from: "line.happy@smartls.cm", fromName: "Line Happy",
    });
    expect(sender.fromParsedMail(await parse(["Return-Path: <bounce@smartls.cm>"]))).toEqual({
      from: "bounce@smartls.cm", fromName: null,
    });
  });

  test("nothing readable anywhere is null, which the engine stores as the placeholder", async () => {
    expect(sender.fromParsedMail(await parse(["From: undisclosed-recipients:;"]))).toEqual({ from: null, fromName: null });
    expect(sender.fromParsedMail(await parse(["Return-Path: <>"]))).toEqual({ from: null, fromName: null });
    expect(sender.UNKNOWN_SENDER).toBe("unknown@unknown");
  });

  test("an address printed as the name is not a name", () => {
    expect(sender.senderIn([{ address: "a@b.cm", name: "a@b.cm" }])).toEqual({ address: "a@b.cm", name: null });
  });

  test("the IMAP adapter reads its sender through it", async () => {
    const p = new ImapSmtpProvider({ connection: {} });
    const n = p._normalize(await parse(["From: Happy, Line <line.happy@smartls.cm>"]), { uid: 7 });
    expect(n.from).toBe("line.happy@smartls.cm");
    expect(n.fromName).toBe("Happy, Line");
  });
});

describe("fromRawHeaders (Gmail)", () => {
  const headers = (map) => (n) => (Object.prototype.hasOwnProperty.call(map, n) ? map[n] : null);

  test("a quoted Last, First name stays whole", () => {
    expect(sender.fromRawHeaders(headers({ From: '"Lau, Angela" <a@lau.com>' })))
      .toEqual({ from: "a@lau.com", fromName: "Lau, Angela" });
  });

  test("no From falls back to Sender, then Reply-To, then Return-Path", () => {
    expect(sender.fromRawHeaders(headers({ Sender: "Line Happy <line.happy@smartls.cm>" })))
      .toEqual({ from: "line.happy@smartls.cm", fromName: "Line Happy" });
    expect(sender.fromRawHeaders(headers({ "Return-Path": "<bounce@smartls.cm>" })))
      .toEqual({ from: "bounce@smartls.cm", fromName: null });
    expect(sender.fromRawHeaders(headers({}))).toEqual({ from: null, fromName: null });
  });

  test("the Gmail adapter reads its sender through it", () => {
    const p = new GmailProvider({ getAccessToken: async () => "t" });
    const n = p._normalize({
      id: "g1", threadId: "t1", labelIds: ["INBOX"],
      payload: { mimeType: "text/plain", headers: [{ name: "Sender", value: "s@ext.com" }], body: { data: "" } },
    });
    expect(n.from).toBe("s@ext.com");
  });
});

describe("Microsoft Graph", () => {
  const graph = () => new MicrosoftGraphProvider({ getAccessToken: async () => "t" });

  test("an empty `from` falls back to `sender`", () => {
    const n = graph()._normalize({
      id: "1", from: null, sender: { emailAddress: { address: "line.happy@smartls.cm", name: "Line Happy" } },
    });
    expect(n.from).toBe("line.happy@smartls.cm");
    expect(n.fromName).toBe("Line Happy");
  });

  test("`from` wins when it has an address, name and all", () => {
    const n = graph()._normalize({
      id: "1",
      from: { emailAddress: { address: "a@lau.com", name: "Angela Lau" } },
      sender: { emailAddress: { address: "assistant@lau.com", name: "Assistant" } },
    });
    expect(n).toMatchObject({ from: "a@lau.com", fromName: "Angela Lau" });
  });

  test("getSender asks for the two fields only", async () => {
    const p = graph();
    p._req = jest.fn(async () => ({ data: { id: "1", sender: { emailAddress: { address: "s@ext.com", name: "S" } } } }));
    await expect(p.getSender("1")).resolves.toEqual({ from: "s@ext.com", fromName: "S" });
    expect(p._req.mock.calls[0][1]).toBe("/me/messages/1?$select=id,from,sender");
  });
});

describe("repairUnknownSenders, the one-time pass", () => {
  const threadRepo = require("../../src/modules/mail/mail/thread.repo");
  const repo = require("../../src/modules/mail/mail/mail.repo");
  const { repairUnknownSenders } = require("../../src/modules/mail/mail/mail.service");

  let saved;
  beforeEach(() => {
    saved = [];
    jest.spyOn(repo, "updateConnection").mockImplementation(async (c, id, patch) => { saved.push(patch); });
    jest.spyOn(threadRepo, "setRecoveredSender").mockImplementation(async () => true);
  });
  afterEach(() => jest.restoreAllMocks());

  const conn = (pass) => ({ email_connection_id: "conn-1", sender_pass: pass });
  const rows = (n, from = 0) => Array.from({ length: n }, (_, i) => ({
    email_message_id: `00000000-0000-4000-8000-${String(from + i).padStart(12, "0")}`,
    external_message_id: `ext-${from + i}`, provider_folder: "INBOX", direction: "IN",
  }));

  test("a finished pass does nothing", async () => {
    const batch = jest.spyOn(threadRepo, "unknownSenderBatch");
    await expect(repairUnknownSenders({}, conn({ done: true }), {})).resolves.toBeNull();
    expect(batch).not.toHaveBeenCalled();
  });

  test("a mailbox with nothing to repair is done at once", async () => {
    jest.spyOn(threadRepo, "unknownSenderBatch").mockResolvedValue([]);
    const r = await repairUnknownSenders({}, conn(null), {});
    expect(r).toMatchObject({ done: true, repaired: 0, left: 0 });
    expect(saved[0].sender_pass).toMatchObject({ done: true });
  });

  test("each row is asked once, headers only where the provider can, and the cursor moves on", async () => {
    jest.spyOn(threadRepo, "unknownSenderBatch").mockResolvedValue(rows(20));
    const adapter = {
      getSender: jest.fn(async (id) => (id === "ext-3" ? { from: null } : { from: "line.happy@smartls.cm", fromName: "Line" })),
      getMessage: jest.fn(),
    };
    const r = await repairUnknownSenders({}, conn(null), adapter);
    expect(adapter.getSender).toHaveBeenCalledTimes(20);
    expect(adapter.getMessage).not.toHaveBeenCalled();
    expect(r).toEqual({ after: rows(1, 19)[0].email_message_id, repaired: 19, left: 1 });
    expect(threadRepo.setRecoveredSender).toHaveBeenCalledWith({}, rows(1)[0].email_message_id,
      { from: "line.happy@smartls.cm", fromName: "Line" });
  });

  test("resumes after the cursor and finishes on a short batch; IMAP reads the message", async () => {
    const batch = jest.spyOn(threadRepo, "unknownSenderBatch").mockResolvedValue(rows(2, 20));
    const adapter = { getMessage: jest.fn(async () => ({ from: "s@ext.com", fromName: null })) };
    const r = await repairUnknownSenders({}, conn({ after: "cursor-id", repaired: 19, left: 1 }), adapter);
    expect(batch).toHaveBeenCalledWith({}, "conn-1", "cursor-id", 20);
    expect(adapter.getMessage).toHaveBeenCalledWith("ext-20", { folderPath: "INBOX" });
    expect(r).toMatchObject({ done: true, repaired: 21, left: 1 });
  });

  test("a message the provider no longer has is left; any other error pauses where it is", async () => {
    jest.spyOn(threadRepo, "unknownSenderBatch").mockResolvedValue(rows(3));
    const gone = Object.assign(new Error("not found"), { response: { status: 404 } });
    const adapter = {
      getSender: jest.fn()
        .mockRejectedValueOnce(gone)
        .mockRejectedValueOnce(new Error("socket hang up")),
    };
    const r = await repairUnknownSenders({}, conn(null), adapter);
    expect(adapter.getSender).toHaveBeenCalledTimes(2);
    expect(r).toEqual({ after: rows(1)[0].email_message_id, repaired: 0, left: 1 });
  });
});
