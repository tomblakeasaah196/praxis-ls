/**
 * ImapSmtpProvider unit tests — hermetic (imapflow + mailparser mocked, no real
 * server). Covers the parts that actually bite: the UIDVALIDITY-safe cursor,
 * incremental fetch, normalization/threadKey, capabilities, and reply threading.
 * See doc/EMAIL_ENGINE_PLAN.md §5/§6.
 */
"use strict";

// mailparser: our mock just parses the JSON we stashed in `source`.
const mockParseOpts = [];
jest.mock("mailparser", () => ({
  simpleParser: async (src, opts) => {
    mockParseOpts.push(opts);
    return JSON.parse(src.toString());
  },
}));

// imapflow: a fake ImapFlow driven by static __mailbox / __messages.
jest.mock("imapflow", () => {
  class ImapFlow {
    constructor(opts) {
      this.opts = opts;
      this.mailbox = null;
    }
    async connect() {}
    async logout() {}
    async getMailboxLock(path) {
      ImapFlow.__locked.push(path);
      if (ImapFlow.__missing.includes(path)) throw new Error(`no such mailbox ${path}`);
      this.mailbox = { ...ImapFlow.__mailbox, path };
      return { release() {} };
    }
    async search(q) {
      if (q && q.uid) {
        // Like a server: `n:*` matches from n up, and echoes the highest uid
        // when none is that high.
        const from = Number(String(q.uid).split(":")[0]);
        const all = ImapFlow.__messages.map((m) => m.uid);
        const hit = all.filter((u) => u >= from);
        return hit.length ? hit : all.length ? [Math.max(...all)] : [];
      }
      const want = q && q.header && q.header["message-id"];
      const box = (this.mailbox && this.mailbox.path) || "INBOX";
      return (ImapFlow.__byFolder[box] || []).filter((m) => m.id === want).map((m) => m.uid);
    }
    async fetchOne(uid) {
      const box = (this.mailbox && this.mailbox.path) || "INBOX";
      const hit = (ImapFlow.__byFolder[box] || []).find((m) => String(m.uid) === String(uid));
      return hit ? hit.item : null;
    }

    async *fetch(range, query) {
      ImapFlow.__fetches.push({ range, query });
      // A UID set like a server reads it: "4,7" or "5:*" (from 5 up).
      const parts = String(range).split(",").map((p) => p.split(":"));
      const inSet = (uid) => parts.some(([a, b]) => (b === undefined ? uid === Number(a) : uid >= Number(a) && (b === "*" || uid <= Number(b))));
      for (const m of ImapFlow.__messages) {
        if (!inSet(m.uid)) continue;
        yield query && !query.source ? { uid: m.uid, size: m.size || m.source.length } : m;
      }
    }
    async mailboxExists() {
      return false;
    }
    async append() {}
  }
  ImapFlow.__mailbox = { uidValidity: 10 };
  ImapFlow.__messages = [];
  ImapFlow.__fetches = [];
  ImapFlow.__locked = [];
  ImapFlow.__missing = [];
  ImapFlow.__byFolder = {};
  return { ImapFlow };
});

const { ImapFlow } = require("imapflow");
const {
  ImapSmtpProvider,
} = require("../../src/modules/mail/mail/providers/imapSmtp.provider");

const msg = (uid, overrides = {}) => ({
  uid,
  flags: new Set(),
  source: Buffer.from(
    JSON.stringify({
      messageId: `<msg-${uid}@test>`,
      subject: `Subject ${uid}`,
      from: { value: [{ address: "sender@ext.com" }] },
      to: { value: [{ address: "me@company.cm" }] },
      references: [],
      inReplyTo: null,
      html: `<p>${uid}</p>`,
      text: String(uid),
      date: "2026-08-01T10:00:00.000Z",
      attachments: [],
      ...overrides,
    }),
  ),
});

const conn = {
  email_address: "me@company.cm",
  imap_host: "imap.test",
  imap_port: 993,
  imap_secure: true,
  smtp_host: "smtp.test",
  smtp_port: 587,
  auth_user: "me@company.cm",
  password: "pw",
};

describe("ImapSmtpProvider.capabilities", () => {
  it("advertises appendSent (SMTP won't file Sent for us) and no push/delta", () => {
    const caps = new ImapSmtpProvider(conn).capabilities();
    expect(caps.appendSent).toBe(true);
    expect(caps.push).toBe(false);
    expect(caps.delta).toBe(false);
  });
});

describe("ImapSmtpProvider.fetchSince cursor", () => {
  beforeEach(() => {
    ImapFlow.__mailbox = { uidValidity: 10 };
    ImapFlow.__messages = [msg(5)];
  });

  it("fresh mailbox (no cursor): fetches all and returns the max uid + uidvalidity", async () => {
    const { messages, nextCursor } = await new ImapSmtpProvider(
      conn,
    ).fetchSince(null);
    expect(messages).toHaveLength(1);
    expect(messages[0].externalMessageId).toBe("<msg-5@test>");
    expect(nextCursor).toEqual({ uidvalidity: 10, last_uid: 5 });
  });

  it("same uidvalidity, cursor past the message: fetches nothing (incremental)", async () => {
    const { messages, nextCursor } = await new ImapSmtpProvider(
      conn,
    ).fetchSince({ uidvalidity: 10, last_uid: 5 });
    expect(messages).toHaveLength(0);
    expect(nextCursor).toEqual({ uidvalidity: 10, last_uid: 5 });
  });

  it("uidvalidity changed: ignores the stale cursor and re-scans from 0", async () => {
    const { messages } = await new ImapSmtpProvider(conn).fetchSince({
      uidvalidity: 99,
      last_uid: 100,
    });
    expect(messages).toHaveLength(1); // re-scanned despite last_uid > uid
    expect(messages[0].externalMessageId).toBe("<msg-5@test>");
  });
});

describe("ImapSmtpProvider.fetchSince reads a backlog in batches (faults c96af756, 188dd4a9)", () => {
  // 17/12/2026: four Sync Now presses each read a whole backlog into memory at
  // once, and the server killed the app at 6 GB. One read holds at most 100
  // messages or 50 MB, and the cursor moves to the last one read.
  beforeEach(() => {
    ImapFlow.__mailbox = { uidValidity: 10 };
    ImapFlow.__fetches = [];
  });

  it("250 new messages: reads the first 100, and the next read starts after them", async () => {
    ImapFlow.__messages = Array.from({ length: 250 }, (_, i) => msg(i + 1));
    const p = new ImapSmtpProvider(conn);
    const first = await p.fetchSince(null);
    expect(first.messages).toHaveLength(100);
    expect(first.nextCursor).toEqual({ uidvalidity: 10, last_uid: 100 });
    const second = await p.fetchSince(first.nextCursor);
    expect(second.messages.map((m) => m.externalMessageId)[0]).toBe("<msg-101@test>");
    expect(second.nextCursor.last_uid).toBe(200);
    const third = await p.fetchSince(second.nextCursor);
    expect(third.messages).toHaveLength(50);
    expect(third.nextCursor.last_uid).toBe(250);
  });

  it("stops at 50 MB, and always reads at least one message", async () => {
    const MB = 1024 * 1024;
    ImapFlow.__messages = [1, 2, 3, 4].map((uid) => ({ ...msg(uid), size: 20 * MB }));
    const p = new ImapSmtpProvider(conn);
    const first = await p.fetchSince(null);
    expect(first.messages).toHaveLength(2);
    expect(first.nextCursor.last_uid).toBe(2);
    ImapFlow.__messages = [{ ...msg(9), size: 80 * MB }, { ...msg(10), size: 80 * MB }];
    const big = await p.fetchSince({ uidvalidity: 10, last_uid: 8 });
    expect(big.messages.map((m) => m.externalMessageId)).toEqual(["<msg-9@test>"]);
  });
});

describe("ImapSmtpProvider._normalize threadKey", () => {
  const p = new ImapSmtpProvider(conn);
  it("prefers References[0], then In-Reply-To, then Message-Id", () => {
    expect(
      p._normalize(
        { messageId: "<m>", references: ["<root>"], inReplyTo: "<parent>" },
        { uid: 1 },
      ).threadKey,
    ).toBe("<root>");
    expect(
      p._normalize({ messageId: "<m>", inReplyTo: "<parent>" }, { uid: 1 })
        .threadKey,
    ).toBe("<parent>");
    expect(p._normalize({ messageId: "<m>" }, { uid: 1 }).threadKey).toBe(
      "<m>",
    );
  });
  it("extracts addresses and marks direction IN", () => {
    const n = p._normalize(
      {
        messageId: "<m>",
        from: { value: [{ address: "a@b" }] },
        to: { value: [{ address: "c@d" }] },
      },
      { uid: 1 },
    );
    expect(n.from).toBe("a@b");
    expect(n.to).toEqual(["c@d"]);
    expect(n.direction).toBe("IN");
  });
});

describe("ImapSmtpProvider.createReply", () => {
  it("threads the reply: sets In-Reply-To and appends the original to References", async () => {
    const p = new ImapSmtpProvider(conn);
    const spy = jest
      .spyOn(p, "sendEmail")
      .mockResolvedValue({ externalMessageId: "<new>", threadKey: "<root>" });
    await p.createReply("<orig>", {
      to: "sender@ext.com",
      references: ["<root>"],
      bodyText: "hi",
    });
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        inReplyTo: "<orig>",
        references: ["<root>", "<orig>"],
      }),
    );
  });
});

describe("ImapSmtpProvider inline images (cid)", () => {
  const p = new ImapSmtpProvider(conn);

  it("keeps cid: links in the HTML instead of letting mailparser inline them as data: URIs", async () => {
    // The default rewrote every inline image into base64 in the body, and the
    // old sanitizer then deleted the src. keepCidLinks is the fix's first half.
    mockParseOpts.length = 0;
    ImapFlow.__mailbox = { uidValidity: 10 };
    ImapFlow.__messages = [msg(7)];
    await p.fetchSince(null);
    expect(mockParseOpts[0]).toEqual(expect.objectContaining({ keepCidLinks: true }));
  });

  it("carries each part's Content-ID and marks related parts inline", () => {
    const n = p._normalize({
      messageId: "<m>",
      attachments: [
        { filename: "logo.png", contentType: "image/png", size: 3, content: Buffer.from("png"), cid: "logo@x", related: true },
        { filename: "b.pdf", contentType: "application/pdf", size: 3, content: Buffer.from("pdf"), contentId: "<b@x>", related: false },
      ],
    }, { uid: 1 });
    expect(n.attachments[0]).toMatchObject({ content_id: "logo@x", disposition: "inline" });
    expect(n.attachments[1]).toMatchObject({ content_id: "b@x", disposition: "attachment" });
  });
});

describe("ImapSmtpProvider.getMessage looks where the message was synced from", () => {
  const item = (id, uid) => ({ uid, flags: new Set(), source: Buffer.from(JSON.stringify({ messageId: id, html: "<p>x</p>", attachments: [] })) });

  beforeEach(() => {
    ImapFlow.__locked = [];
    ImapFlow.__missing = [];
    ImapFlow.__byFolder = {};
  });

  it("opens the message's own folder first, not INBOX", async () => {
    ImapFlow.__byFolder = { Archive: [{ id: "<a@x>", uid: 4, item: item("<a@x>", 4) }] };
    const n = await new ImapSmtpProvider(conn).getMessage("<a@x>", { folderPath: "Archive" });
    expect(n && n.externalMessageId).toBe("<a@x>");
    expect(ImapFlow.__locked[0]).toBe("Archive");
  });

  it("falls back to INBOX when the folder has gone", async () => {
    ImapFlow.__missing = ["Old"];
    ImapFlow.__byFolder = { INBOX: [{ id: "<b@x>", uid: 2, item: item("<b@x>", 2) }] };
    const n = await new ImapSmtpProvider(conn).getMessage("<b@x>", { folderPath: "Old" });
    expect(n && n.externalMessageId).toBe("<b@x>");
    expect(ImapFlow.__locked).toEqual(["Old", "INBOX"]);
  });

  it("answers null, not a throw, when the server no longer has it", async () => {
    expect(await new ImapSmtpProvider(conn).getMessage("<gone@x>", { folderPath: "INBOX" })).toBeNull();
  });

  it("getRawMessage returns the source bytes untouched", async () => {
    ImapFlow.__byFolder = { INBOX: [{ id: "<r@x>", uid: 9, item: item("<r@x>", 9) }] };
    const raw = await new ImapSmtpProvider(conn).getRawMessage("<r@x>", {});
    expect(Buffer.isBuffer(raw)).toBe(true);
    expect(JSON.parse(raw.toString()).messageId).toBe("<r@x>");
  });
});
