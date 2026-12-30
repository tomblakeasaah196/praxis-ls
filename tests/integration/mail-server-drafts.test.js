"use strict";

/**
 * Drafts written outside Praxis, the answer clock, and an email filed twice
 * (MAI-33, MAI-34, MAI-35), through the real sync, the real send queue and the
 * real schema. Only the mail server is invented (`helpers/fake-mailbox`).
 *
 * Everything happens in one transaction that is rolled back.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

let mockBox = null;
jest.mock("../../src/modules/mail/mail/providers/imapSmtp.provider", () => ({
  ImapSmtpProvider: class { constructor() { return mockBox.adapter(); } },
}));
// ESM inside, which jest does not load. What it keeps has its own tests.
jest.mock("sanitize-html", () => Object.assign((html) => html, { defaults: { allowedTags: [], allowedAttributes: {} }, simpleTransform: () => (t) => t }));
const mockFiles = new Map();
jest.mock("../../src/services/storage.service", () => ({
  ...jest.requireActual("../../src/services/storage.service"),
  put: async (buffer, { key }) => { mockFiles.set(key, buffer); return { key }; },
  get: async (key) => mockFiles.get(key),
  stat: async (key) => ({ size: mockFiles.get(key).length }),
}));
jest.mock("../../src/realtime/mail-bus", () => ({ publishMailEvent: jest.fn() }));

const { FakeMailbox, threadIndex } = require("../helpers/fake-mailbox");

d("drafts, the answer clock and second copies", () => {
  jest.setTimeout(120000);
  let pool;
  let c;
  let n = 0;
  const mail = require("../../src/modules/mail/mail/mail.service");
  const outbox = require("../../src/modules/mail/mail/outbox.service");
  const serverDrafts = require("../../src/modules/mail/mail/server-draft.service");
  const threads = require("../../src/modules/mail/mail/thread.service");
  const sla = require("../../src/modules/mail/triage/sla.service");
  const world = {};

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const all = async (sql, params) => (await c.query(sql, params)).rows;
  const conn = () => one("SELECT * FROM email_connection WHERE email_connection_id = $1", [world.connection]);
  const sync = () => mail.syncConnection(c, world.connection, { env: "live", dropRetryMs: 0 });
  const drafts = (status = "LIVE", who = world.ann) => serverDrafts.list(c, { user_id: who }, { status, connection_id: world.connection });
  const thread = (subject) => one("SELECT * FROM email_thread WHERE email_connection_id = $1 AND subject = $2", [world.connection, subject]);
  const messages = (threadId) => all("SELECT * FROM email_message WHERE email_thread_id = $1 ORDER BY received_at", [threadId]);
  const deps = { resolveAdapter: async () => mockBox.adapter(), recordOutbound: mail.recordOutbound, keepInConversation: null };
  /** Press Send, let the undo window pass, and drain this mailbox's queue. */
  const flush = async (id) => {
    await c.query("UPDATE email_send_queue SET release_at = now() - interval '1 minute' WHERE email_send_queue_id = $1", [id]);
    const { claimOne } = require("../../src/modules/mail/mail/outbox.repo");
    return outbox.flushOne(c, await claimOne(c, id), deps);
  };
  const press = (draft, who = world.ann, extra = {}) => outbox.send(c, { user_id: who }, {
    connectionId: world.connection, to: draft.to_address, cc: draft.cc_address, subject: draft.subject, html: draft.body_html, text: draft.body_text,
    email_draft_id: draft.email_draft_id, email_thread_id: draft.email_thread_id, environment: "live", undo_seconds: 5,
    idempotency_key: `k${n += 1}-${Date.now()}`, ...extra,
  });
  const queueRow = (id) => one("SELECT * FROM email_send_queue WHERE email_send_queue_id = $1", [id]);

  const user = async (name) => (await one(
    "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id", [`${name.toLowerCase()}.${Date.now()}.${n += 1}@example.org`, name],
  )).user_id;

  /** A mailbox of its own for each test, shared by Ann and Ben. */
  async function freshMailbox() {
    mockBox = new FakeMailbox({ address: `sales${n += 1}.${Date.now()}@example.org` });
    world.connection = (await one(
      `INSERT INTO email_connection (email_address, owner_user_id, provider, status, kind)
       VALUES ($1, $2, 'imap_smtp', 'CONNECTED', 'SHARED') RETURNING email_connection_id`, [mockBox.address, world.ann],
    )).email_connection_id;
    for (const u of [world.ann, world.ben]) {
      await c.query(
        "INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT') ON CONFLICT DO NOTHING",
        [world.connection, u],
      );
    }
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");
    world.ann = await user("Ann");
    world.ben = await user("Ben");
    world.eve = await user("Eve");
  });
  beforeEach(async () => { await c.query("SAVEPOINT t"); await freshMailbox(); });
  afterEach(async () => { await c.query("ROLLBACK TO SAVEPOINT t"); });
  afterAll(async () => {
    if (c) { await c.query("ROLLBACK"); c.release(); }
    if (pool) await pool.end();
  });

  /** A client's email, and a draft answering it, both known to Praxis. */
  async function clientWrites(subject = "Container at the port") {
    const received = mockBox.receive({ subject, bodyText: "When does it leave?", receivedAt: new Date("2026-12-20T09:00:00Z") });
    await sync();
    const draft = mockBox.save(null, {
      subject: `RE: ${subject}`, bodyHtml: "<p>It leaves on Monday.</p>", bodyText: "It leaves on Monday.",
      inReplyTo: received.messageIdHeader, references: [received.messageIdHeader],
      headers: { "x-mailer": "Microsoft Outlook 16.0", "thread-index": threadIndex(1, 1) },
      savedAt: new Date("2026-12-20T10:00:00Z"),
    });
    return { received, draft };
  }

  describe("a draft in the mailbox", () => {
    test("saved over and over, it is one draft: the newest", async () => {
      const { draft } = await clientWrites();
      await sync();
      let last = draft;
      for (let i = 0; i < 4; i += 1) {
        last = mockBox.save(last, { bodyText: `Version ${i}`, bodyHtml: `<p>Version ${i}</p>`, savedAt: new Date(Date.UTC(2026, 11, 20, 10, 3 * (i + 1))) });
        await sync();
      }
      const rows = await drafts();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ body_preview: "Version 3", written_in: "Outlook", status: "LIVE", may_send: true, versions: 1 });
      expect(await all("SELECT 1 FROM email_server_draft WHERE email_connection_id = $1", [world.connection])).toHaveLength(1);
    });

    test("never appears in the conversation, its counts or its clock", async () => {
      await clientWrites();
      await sync();
      const t = await thread("Container at the port");
      expect(t.message_count).toBe(1);
      expect(t.last_message_at).toEqual(new Date("2026-12-20T09:00:00Z"));
      expect(await messages(t.email_thread_id)).toHaveLength(1);
      await sla.deriveResponses(c);
      expect((await thread("Container at the port")).first_responded_at).toBeNull();
      const [shown] = await threads.list(c, { user_id: world.ann }, { connection_id: world.connection }).then((r) => r.threads || r);
      expect(shown).toMatchObject({ message_count: 1, last_direction: "IN" });
    });

    test("a folder that cannot be read, or is read in part, removes nothing", async () => {
      await clientWrites();
      const second = mockBox.save(null, { subject: "Another", bodyText: "Another one", savedAt: new Date("2026-12-20T11:00:00Z") });
      await sync();
      expect(await drafts()).toHaveLength(2);

      mockBox.broken.set("Drafts", new Error("Failed to select the folder"));
      await sync();
      expect(await drafts()).toHaveLength(2);

      mockBox.broken.clear();
      mockBox.partial = true;
      await sync();
      expect(await drafts()).toHaveLength(2);

      mockBox.partial = false;
      mockBox.drop("Drafts", second);
      await sync();
      expect(await drafts()).toHaveLength(1);
    });

    test("two drafts answering one email are two drafts", async () => {
      const { received } = await clientWrites();
      mockBox.save(null, {
        subject: "RE: Container at the port", bodyText: "The other answer", inReplyTo: received.messageIdHeader,
        headers: { "thread-index": threadIndex(1, 2) },
      });
      await sync();
      expect(await drafts()).toHaveLength(2);
    });

    test("both saves of one draft listed at once show as one", async () => {
      const { draft } = await clientWrites();
      mockBox.save(draft, { bodyText: "Newer", savedAt: new Date("2026-12-20T10:03:00Z") }, { keepOld: true });
      await sync();
      const rows = await drafts();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ body_preview: "Newer", versions: 2 });
    });

    test("thrown away, it is under Old Drafts and never a received email", async () => {
      const { draft } = await clientWrites();
      await sync();
      mockBox.drop("Drafts", draft);
      const { uid, ...rest } = draft;
      mockBox.put("Trash", rest);
      await sync();
      expect(await drafts()).toHaveLength(0);
      expect(await drafts("TRASHED")).toHaveLength(1);
      expect(await all("SELECT 1 FROM email_message WHERE email_connection_id = $1 AND folder = 'TRASH'", [world.connection])).toHaveLength(0);
      const emptied = await threads.emptyFolder(c, { user_id: world.ann }, "TRASH", world.connection);
      expect(emptied.old_drafts).toBe(1);
      expect(await drafts("TRASHED")).toHaveLength(0);
      expect(uid).toBeGreaterThan(0);
    });

    test("is seen by the people of the mailbox, and nobody else", async () => {
      await clientWrites();
      await sync();
      expect(await drafts("LIVE", world.ben)).toHaveLength(1);
      expect(await drafts("LIVE", world.eve)).toHaveLength(0);
      const [row] = await drafts();
      await expect(serverDrafts.open(c, { user_id: world.eve }, row.email_server_draft_id)).rejects.toMatchObject({ status: 404 });
    });

    test("a draft sent under its own id becomes the email it is", async () => {
      const { draft } = await clientWrites();
      await sync();
      mockBox.drop("Drafts", draft);
      const { uid, isDraft, ...sent } = draft;
      mockBox.put("Sent", { ...sent, from: mockBox.address, receivedAt: new Date("2026-12-20T10:05:00Z") });
      await sync();
      expect(await drafts()).toHaveLength(0);
      const t = await thread("Container at the port");
      expect(t.message_count).toBe(2);
      await sla.deriveResponses(c);
      expect((await thread("Container at the port")).first_responded_at).toEqual(new Date("2026-12-20T10:05:00Z"));
      expect([uid, isDraft]).toEqual([expect.any(Number), true]);
    });
  });

  describe("finishing it in Praxis", () => {
    const start = async () => {
      const { draft } = await clientWrites();
      await sync();
      const [row] = await drafts();
      const opened = await serverDrafts.open(c, { user_id: world.ann }, row.email_server_draft_id);
      return { saved: draft, row, draft: opened.draft, opened };
    };

    test("it opens with its people, subject, text and conversation, and leaves the list", async () => {
      const { draft, row } = await start();
      const t = await thread("Container at the port");
      expect(draft).toMatchObject({
        subject: "RE: Container at the port", to_address: ["client@example.com"], email_thread_id: t.email_thread_id, kind: "NEW",
        continues: { email_server_draft_id: row.email_server_draft_id, written_in: "Outlook", changed: false, status: "LIVE" },
      });
      expect(draft.body_html).toContain("It leaves on Monday.");
      expect(await drafts()).toHaveLength(0);
      const again = await serverDrafts.open(c, { user_id: world.ann }, row.email_server_draft_id);
      expect(again.draft.email_draft_id).toBe(draft.email_draft_id);
      expect((await drafts("LIVE", world.ben))[0].continued_by).toEqual(["Ann"]);
    });

    test("queued, it is still in Outlook; sent, it is in the mailbox's Trash and the answer is in the conversation", async () => {
      const { saved, draft, row } = await start();
      const queued = await press(draft);
      expect(mockBox.in("Drafts")).toEqual([saved.externalMessageId]);
      await flush(queued.email_send_queue_id);
      expect(mockBox.in("Drafts")).toEqual([]);
      expect(mockBox.in("Trash")).toEqual([saved.externalMessageId]);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "SENT", server_draft_outcome: "TRASHED" });

      const received = mockBox.folders.get("INBOX")[0];
      expect(mockBox.sent[0]).toMatchObject({ inReplyTo: received.messageIdHeader });
      const t = await thread("Container at the port");
      expect(t.message_count).toBe(2);
      await sync();
      expect((await thread("Container at the port")).message_count).toBe(2);
      expect(await drafts()).toHaveLength(0);
      expect((await one("SELECT sent_by FROM email_server_draft WHERE email_server_draft_id = $1", [row.email_server_draft_id])).sent_by).toBe(world.ann);
    });

    test("undone, failed or discarded, the draft in Outlook stays", async () => {
      const { saved, draft } = await start();
      const undone = await press(draft);
      await outbox.cancel(c, { user_id: world.ann }, undone.email_send_queue_id);
      expect(mockBox.in("Drafts")).toEqual([saved.externalMessageId]);

      mockBox.refusesSend = Object.assign(new Error("550 refused"), { code: "SMTP_SEND_REJECTED", status: 422 });
      const failed = await press(draft);
      await flush(failed.email_send_queue_id);
      expect(await queueRow(failed.email_send_queue_id)).toMatchObject({ status: "FAILED", server_draft_outcome: null });
      expect(mockBox.in("Drafts")).toEqual([saved.externalMessageId]);

      await outbox.discardDraft(c, { user_id: world.ann }, draft.email_draft_id);
      expect(mockBox.in("Drafts")).toEqual([saved.externalMessageId]);
      await sync();
      expect(await drafts()).toHaveLength(1);
      expect(mockBox.calls.filter(([k]) => k === "trashDraft")).toEqual([]);
    });

    test("in TEST nothing is delivered and the draft in Outlook is not touched", async () => {
      const { saved, draft } = await start();
      const queued = await press(draft, world.ann, { environment: "sandbox" });
      await flush(queued.email_send_queue_id);
      await sync();
      expect(mockBox.sent).toEqual([]);
      expect(mockBox.in("Drafts")).toEqual([saved.externalMessageId]);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "SENT", email_server_draft_id: null, server_draft_outcome: null });
      expect((await drafts())[0]).toMatchObject({ sent_at: null });
    });

    test("saved again in Outlook since: the sender is told, and the newer save is never moved", async () => {
      const { saved, draft } = await start();
      const newer = mockBox.save(saved, { bodyText: "Newer in Outlook", savedAt: new Date("2026-12-20T10:30:00Z") });

      // Not known here yet: it is found when the old save is to be moved.
      const queued = await press(draft);
      await flush(queued.email_send_queue_id);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "SENT", server_draft_outcome: "CHANGED" });
      expect(mockBox.in("Drafts")).toEqual([newer.externalMessageId]);
      const [left] = await drafts();
      expect(left).toMatchObject({ body_preview: "Newer in Outlook", sent_by_name: "Ann" });
      expect(left.sent_at).toBeTruthy();

      // Known here before Send: said first, and sent only on the person's word.
      await expect(serverDrafts.open(c, { user_id: world.ben }, left.email_server_draft_id)).rejects.toMatchObject({ code: "SERVER_DRAFT_SENT" });
    });

    test("a save made before Send and already known is a warning first", async () => {
      const { saved, draft, row } = await start();
      mockBox.save(saved, { bodyText: "Newer in Outlook", savedAt: new Date("2026-12-20T10:30:00Z") });
      await sync();
      await expect(press(draft)).rejects.toMatchObject({ code: "SERVER_DRAFT_CHANGED", status: 409 });
      const fresh = await serverDrafts.open(c, { user_id: world.ann }, row.email_server_draft_id, { fresh: true });
      expect(fresh.draft.body_text).toBe("Newer in Outlook");
      expect(fresh.draft.continues.changed).toBe(false);
      await expect(press(fresh.draft)).resolves.toMatchObject({ status: "HELD" });
    });

    test("two people cannot both send it without being told", async () => {
      const { draft, row } = await start();
      const ben = { user_id: world.ben };
      await expect(serverDrafts.open(c, ben, row.email_server_draft_id)).rejects.toMatchObject({ code: "SERVER_DRAFT_TAKEN", details: { names: ["Ann"] } });
      const his = await serverDrafts.open(c, ben, row.email_server_draft_id, { anyway: true });

      const hers = await press(draft);
      await expect(press(his.draft, world.ben)).rejects.toMatchObject({ code: "SERVER_DRAFT_SENT" });
      await flush(hers.email_send_queue_id);
      await expect(press(his.draft, world.ben)).rejects.toMatchObject({ code: "SERVER_DRAFT_SENT", message: expect.stringContaining("Ann") });
      await expect(press(his.draft, world.ben, { send_anyway: true })).resolves.toMatchObject({ status: "HELD" });
    });

    test("a failed copy is not sent again after a colleague sent the email", async () => {
      const { draft, row } = await start();
      const ben = { user_id: world.ben };
      const his = await serverDrafts.open(c, ben, row.email_server_draft_id, { anyway: true });
      mockBox.refusesSend = Object.assign(new Error("550 refused"), { code: "SMTP_SEND_REJECTED", status: 422 });
      const hers = await press(draft);
      await flush(hers.email_send_queue_id);
      mockBox.refusesSend = null;
      const sent = await press(his.draft, world.ben);
      await flush(sent.email_send_queue_id);
      await expect(outbox.retry(c, { user_id: world.ann }, hers.email_send_queue_id)).rejects.toMatchObject({ code: "SERVER_DRAFT_SENT" });
      await expect(outbox.retry(c, { user_id: world.ann }, hers.email_send_queue_id, { anyway: true })).resolves.toMatchObject({ status: "QUEUED" });
    });

    test("a mailbox that would not take the move is asked again at the next sync", async () => {
      const { saved, draft } = await start();
      mockBox.refusesTrash = new Error("Connection not available");
      const queued = await press(draft);
      await flush(queued.email_send_queue_id);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "SENT", server_draft_outcome: "PENDING" });
      expect(mockBox.in("Drafts")).toEqual([saved.externalMessageId]);
      mockBox.refusesTrash = null;
      await sync();
      expect(mockBox.in("Drafts")).toEqual([]);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ server_draft_outcome: "TRASHED" });
      expect(mockBox.sent).toHaveLength(1);
    });
  });

  // No key in the database clears these links (16420), so a draft whose row is
  // gone, by a purge say, has to read as none wherever it is asked about.
  describe("a link to a mailbox draft whose row is gone", () => {
    const start = async () => {
      await clientWrites();
      await sync();
      const [row] = await drafts();
      const { draft } = await serverDrafts.open(c, { user_id: world.ann }, row.email_server_draft_id);
      return { row, draft, gone: () => c.query("DELETE FROM email_server_draft WHERE email_server_draft_id = $1", [row.email_server_draft_id]) };
    };

    test("on a Praxis draft: it opens, and is sent as an email of its own", async () => {
      const { draft, gone } = await start();
      await gone();
      const [own] = await outbox.listDrafts(c, { user_id: world.ann }, {});
      expect(own).toMatchObject({ email_draft_id: draft.email_draft_id });
      expect(own.continues || null).toBeNull();
      const queued = await press(draft);
      await flush(queued.email_send_queue_id);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "SENT", email_server_draft_id: null, server_draft_outcome: null });
      expect(mockBox.sent).toHaveLength(1);
    });

    test("on an email in the Outbox: it leaves, and a failed one can be sent again", async () => {
      const { row, draft, gone } = await start();
      mockBox.refusesSend = Object.assign(new Error("550 refused"), { code: "SMTP_SEND_REJECTED", status: 422 });
      const queued = await press(draft);
      await flush(queued.email_send_queue_id);
      await gone();
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "FAILED", email_server_draft_id: row.email_server_draft_id });
      mockBox.refusesSend = null;
      await expect(outbox.retry(c, { user_id: world.ann }, queued.email_send_queue_id)).resolves.toMatchObject({ status: "QUEUED" });
      // `flush` claims a waiting email by its id, and only a new one waits as HELD.
      await c.query("UPDATE email_send_queue SET status = 'HELD' WHERE email_send_queue_id = $1", [queued.email_send_queue_id]);
      await flush(queued.email_send_queue_id);
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "SENT", server_draft_outcome: "GONE" });
      await sync();
      expect(mockBox.sent).toHaveLength(1);
    });
  });

  /* ── One email, filed twice ─────────────────────────────────────────────── */

  // As measured on LIVE: the two ids share nothing but their shape, and each
  // copy has a Thread-Index of its own. The second was made 3 seconds later.
  const FIRST = "<000001dc7a11$0f3b2a10$2db17e30$@example.org>";
  const SECOND = "<000501dc7a11$1104ed90$330ec8b0$@example.org>";
  const sentAt = new Date("2026-12-21T08:30:15Z");
  let index = 100;
  const sentMail = (id, over = {}) => ({
    messageIdHeader: id, from: mockBox.address, to: ["client@example.com"], subject: "Your quotation",
    bodyText: id === FIRST ? "Please find our quotation attached." : "Please  find our\r\nquotation attached.",
    bodyHtml: "<p>Please find our quotation attached.</p>", receivedAt: sentAt,
    headers: { "thread-index": threadIndex(index += 1) }, ...over,
  });
  const stored = () => one("SELECT count(*)::int AS n FROM email_message WHERE email_connection_id = $1 AND email_thread_id IS NOT NULL", [world.connection]).then((r) => r.n);

  describe("an email the mailbox holds twice", () => {
    test("is stored, shown and counted once, and stays so", async () => {
      mockBox.put("Sent", sentMail(FIRST));
      mockBox.put("Sent", sentMail(SECOND));
      await sync();
      const t = await thread("Your quotation");
      expect(t.message_count).toBe(1);
      const [kept] = await messages(t.email_thread_id);
      expect(kept.message_id_header).toBe(FIRST);
      expect(kept.alt_message_ids).toEqual([SECOND]);
      await c.query("UPDATE email_folder SET sync_cursor = NULL WHERE email_connection_id = $1", [world.connection]);
      await sync();
      expect((await thread("Your quotation")).message_count).toBe(1);
      expect(await all("SELECT 1 FROM email_message WHERE email_connection_id = $1", [world.connection])).toHaveLength(2);
    });

    test("a reply to either id lands in its conversation", async () => {
      mockBox.put("Sent", sentMail(FIRST));
      mockBox.put("Sent", sentMail(SECOND));
      await sync();
      mockBox.receive({ subject: "Re: Your quotation", inReplyTo: SECOND, references: [SECOND], bodyText: "We accept.", receivedAt: new Date("2026-12-21T10:00:00Z") });
      mockBox.receive({ subject: "Re: Your quotation", inReplyTo: FIRST, references: [FIRST], bodyText: "One more thing.", receivedAt: new Date("2026-12-21T11:00:00Z") });
      await sync();
      expect((await thread("Your quotation")).message_count).toBe(3);
      expect(await all("SELECT 1 FROM email_thread WHERE email_connection_id = $1", [world.connection])).toHaveLength(1);
    });

    test("the delivered copy arriving second is the one that stays", async () => {
      mockBox.put("Sent", sentMail(SECOND));
      await sync();
      mockBox.put("Sent", sentMail(FIRST));
      await sync();
      const t = await thread("Your quotation");
      const rows = await messages(t.email_thread_id);
      expect(rows.map((r) => r.message_id_header)).toEqual([FIRST]);
      expect(rows[0].alt_message_ids).toEqual([SECOND]);
      expect(t.message_count).toBe(1);
    });

    test("a pair that answers a client's email is one answer in its conversation", async () => {
      const received = mockBox.receive({ subject: "Rates", bodyText: "What are your rates?" });
      await sync();
      const reply = { subject: "RE: Rates", inReplyTo: received.messageIdHeader, references: [received.messageIdHeader] };
      mockBox.put("Sent", sentMail(FIRST, reply));
      mockBox.put("Sent", sentMail(SECOND, reply));
      await sync();
      expect(await thread("Rates")).toMatchObject({ message_count: 2 });
      expect(await all("SELECT 1 FROM email_thread WHERE email_connection_id = $1", [world.connection])).toHaveLength(1);
    });

    const file = (filename, more = {}) => ({ filename, content: Buffer.from(`the bytes of ${filename}`), content_type: "application/pdf", disposition: "attachment", ...more });
    test("a file is part of what must be the same", async () => {
      mockBox.put("Sent", sentMail(FIRST, { attachments: [file("quotation.pdf")] }));
      mockBox.put("Sent", sentMail(SECOND, { attachments: [file("quotation.pdf")] }));
      await sync();
      expect(await stored()).toBe(1);
      const later = { subject: "Your documents", receivedAt: new Date("2026-12-21T09:00:00Z") };
      mockBox.put("Sent", sentMail("<000901dc7a11$20000000$11111111$@example.org>", { ...later, attachments: [file("quotation.pdf")] }));
      mockBox.put("Sent", sentMail("<000a01dc7a11$20100000$22222222$@example.org>", { ...later, attachments: [file("quotation.pdf"), file("stamp.png")] }));
      await sync();
      expect(await stored()).toBe(3);
    });

    test("a file of the same name with other bytes is another email", async () => {
      mockBox.put("Sent", sentMail(FIRST, { attachments: [file("quotation.pdf")] }));
      mockBox.put("Sent", sentMail(SECOND, { attachments: [file("quotation.pdf", { content: Buffer.from("a new version") })] }));
      await sync();
      expect(await stored()).toBe(2);
    });

    test("scans sent with no text are one email when every file is the same", async () => {
      const scans = (over) => ({ bodyText: "", bodyHtml: null, attachments: [file("scan 1.pdf"), file("scan 2.pdf")], ...over });
      mockBox.put("Sent", sentMail(FIRST, scans()));
      // Filed the next morning.
      mockBox.put("Sent", sentMail("<000501dc7a8d$8b6f3a10$330ec8b0$@example.org>", scans()));
      await sync();
      expect(await stored()).toBe(1);
      const later = { receivedAt: new Date("2026-12-21T09:00:00Z") };
      mockBox.put("Sent", sentMail("<000901dc7a11$20000000$11111111$@example.org>", scans(later)));
      mockBox.put("Sent", sentMail("<000a01dc7a11$20100000$22222222$@example.org>", scans({ ...later, attachments: [file("scan 1.pdf"), file("scan 2.pdf", { content: Buffer.from("made again") })] })));
      await sync();
      expect(await stored()).toBe(3);
    });

    test("without a text or a file, only two ids that Outlook made together are one email", async () => {
      const empty = { bodyText: "", bodyHtml: null };
      mockBox.put("Sent", sentMail(FIRST, empty));
      mockBox.put("Sent", sentMail(SECOND, empty));
      await sync();
      expect(await stored()).toBe(1);
      const later = { ...empty, receivedAt: new Date("2026-12-21T09:00:00Z") };
      mockBox.put("Sent", sentMail("<000901dc7a11$20000000$11111111$@example.org>", later));
      // Made two minutes after.
      mockBox.put("Sent", sentMail("<000a01dc7a11$67868c00$22222222$@example.org>", later));
      await sync();
      expect(await stored()).toBe(3);
    });

    test("two different emails sent in the same second stay two", async () => {
      mockBox.put("Sent", sentMail(FIRST));
      const id = (k) => `<000${k}01dc7a11$1104ed90$330ec8b${k}$@example.org>`;
      const others = [
        { to: ["other@example.com"] },
        { cc: ["other@example.com"] },
        // One letter of the text.
        { bodyText: "Please find our quotations attached." },
        { subject: "Your invoice" },
        { receivedAt: new Date("2026-12-21T08:30:16Z") },
        { inReplyTo: "<asked@example.com>" },
        { references: ["<asked@example.com>"] },
      ];
      others.forEach((over, k) => mockBox.put("Sent", sentMail(id(k + 1), over)));
      await sync();
      expect(await stored()).toBe(1 + others.length);
    });
  });

  /* ── What the old sync stored ───────────────────────────────────────────── */

  describe("the one-time correction", () => {
    const insertThread = (subject, over = {}) => one(
      `INSERT INTO email_thread (email_connection_id, thread_key, subject, visibility, message_count, first_message_at, last_message_at, entity_ref, assigned_user_id, first_responded_at)
       VALUES ($1, $2, $3, 'TEAM', 1, now(), now(), $4, $5, $6) RETURNING email_thread_id`,
      [world.connection, `old-${n += 1}`, subject, over.entity_ref || null, over.assigned_user_id || null, over.first_responded_at || null],
    ).then((r) => r.email_thread_id);
    const insertMessage = (threadId, m) => one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder, provider_folder,
         from_address, to_address, subject, body_text, body_html, in_reply_to, thread_index, sent_via, received_at)
       VALUES ($1,$2,$3,$3,$4,$5,$6,$7,$8::citext[],$9,$10,$11,$12,$13,$14,$15) RETURNING email_message_id`,
      [threadId, world.connection, m.id, m.direction, m.folder, m.path, m.from || "unknown@unknown", m.to || ["client@example.com"], m.subject,
        m.text || "", m.text ? `<p>${m.text}</p>` : null, m.inReplyTo || null, m.thread_index || null, m.sent_via || null, m.at || sentAt],
    ).then((r) => r.email_message_id);
    const oldDraft = (threadId, id, over = {}) => insertMessage(threadId, {
      id, direction: "OUT", folder: "DRAFTS", path: "Drafts", sent_via: "EXTERNAL", thread_index: threadIndex(7, 1), text: "Draft words", ...over,
    });
    const pass = async () => (await conn()).tidy_pass;
    /** `putRightUnreached` goes through every mailbox, and other suites leave some behind. */
    const noOtherMailbox = () => c.query("UPDATE email_connection SET tidy_pass = '{\"done\": true}' WHERE email_connection_id <> $1", [world.connection]);
    /** Every folder already read to its end, so what the old sync stored is met by the correction and nothing else. */
    const syncedForMonths = async () => {
      await sync();
      await c.query("UPDATE email_folder SET sync_cursor = '{\"uid\": 100000}' WHERE email_connection_id = $1", [world.connection]);
      await c.query("UPDATE email_connection SET tidy_pass = NULL WHERE email_connection_id = $1", [world.connection]);
    };

    test("old drafts leave the conversations, a pair is joined, and a second run changes nothing", async () => {
      await syncedForMonths();

      const draftTime = new Date("2026-12-18T08:00:00Z");
      const waiting = await insertThread("Waiting", { first_responded_at: draftTime });
      await insertMessage(waiting, { id: "<c1@example.com>", direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com", subject: "Waiting", at: new Date("2026-12-17T08:00:00Z") });
      await oldDraft(waiting, "<o1@example.org>", { subject: "RE: Waiting", inReplyTo: "<c1@example.com>", at: draftTime });
      await oldDraft(waiting, "<o2@example.org>", { subject: "RE: Waiting", inReplyTo: "<c1@example.com>", at: new Date("2026-12-18T08:03:00Z") });
      const alone = await insertThread("Only a draft");
      await oldDraft(alone, "<o3@example.org>", { subject: "Only a draft", thread_index: threadIndex(8, 1) });
      const assigned = await insertThread("Only a draft, assigned", { assigned_user_id: world.ann });
      await oldDraft(assigned, "<o4@example.org>", { subject: "Only a draft, assigned", thread_index: threadIndex(9, 1) });

      // Thrown away, and stored as received.
      const thrown = await insertThread("Thrown away");
      await insertMessage(thrown, { id: "<o5@example.org>", direction: "IN", folder: "TRASH", path: "Trash", subject: "Thrown away" });
      mockBox.put("Trash", { messageIdHeader: "<o5@example.org>", subject: "Thrown away", isDraft: true, headers: { "x-mailer": "Microsoft Outlook 16.0" } });
      // A real email whose sender could not be read: not a draft.
      const odd = await insertThread("No sender");
      await insertMessage(odd, { id: "<r1@example.com>", direction: "IN", folder: "TRASH", path: "Trash", subject: "No sender" });
      mockBox.put("Trash", { messageIdHeader: "<r1@example.com>", subject: "No sender", headers: { received: "from mx.example.com" } });
      // Thrown away in a program that names the sender in a draft, and an email
      // really sent, thrown away since.
      const named = await insertThread("Thrown away, with a sender");
      await insertMessage(named, { id: "<o6@example.org>", direction: "IN", folder: "TRASH", path: "Trash", from: mockBox.address, subject: "Thrown away, with a sender", thread_index: threadIndex(11, 1) });
      mockBox.put("Trash", { messageIdHeader: "<o6@example.org>", from: mockBox.address, subject: "Thrown away, with a sender", isDraft: true, headers: { "x-mailer": "Zoho Mail" } });
      const really = await insertThread("Really sent");
      await insertMessage(really, { id: "<o7@example.org>", direction: "IN", folder: "TRASH", path: "Trash", from: mockBox.address, subject: "Really sent", thread_index: threadIndex(7, 1) });

      // One email, two rows, two conversations; the second one was worked on.
      const a = await insertThread("Your quotation");
      const b = await insertThread("Your quotation", { entity_ref: "lead:00000000-0000-4000-8000-000000000001", assigned_user_id: world.ben });
      const text = "Please find our quotation attached.";
      const keep = await insertMessage(a, { id: FIRST, direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text, sent_via: "EXTERNAL" });
      const drop = await insertMessage(b, { id: SECOND, direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text, sent_via: "EXTERNAL" });
      await insertMessage(a, { id: "<reply@example.com>", direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com", subject: "Re: Your quotation", inReplyTo: FIRST, at: new Date("2026-12-21T10:00:00Z") });
      await c.query("INSERT INTO email_message_state (email_message_id, user_id, is_read, is_starred) VALUES ($1, $2, true, true)", [drop, world.ann]);
      await c.query("INSERT INTO email_thread_note (email_thread_id, author_user_id, body) VALUES ($1, $2, 'Call them back')", [b, world.ann]);

      const before = await one("SELECT count(*)::int AS n FROM email_message WHERE email_connection_id = $1", [world.connection]);
      await sync();
      const done = await pass();
      expect(done).toMatchObject({
        done: true,
        counts: {
          drafts: 4, trashed_drafts: 2, conversations_removed: 3, conversations_kept_empty: 1, unanswered_again: 1,
          copies_joined: 1, conversations_merged: 1, copies_left: 0, trash_left: 2,
        },
      });
      // Nothing deleted.
      expect(await one("SELECT count(*)::int AS n FROM email_message WHERE email_connection_id = $1", [world.connection])).toEqual(before);

      const w = await one("SELECT * FROM email_thread WHERE email_thread_id = $1", [waiting]);
      expect(w).toMatchObject({ message_count: 1, first_responded_at: null, last_message_at: new Date("2026-12-17T08:00:00Z") });
      expect(await drafts()).toHaveLength(0);
      const old = await drafts("TRASHED");
      expect(Object.fromEntries(old.map((r) => [r.subject, r.versions]))).toEqual({
        "Only a draft": 1, "Only a draft, assigned": 1, "RE: Waiting": 2, "Thrown away": 1, "Thrown away, with a sender": 1,
      });

      const [joined] = await all("SELECT * FROM email_message WHERE email_message_id = $1", [keep]);
      expect(joined).toMatchObject({ set_aside_reason: null, alt_message_ids: [SECOND] });
      const survivor = joined.email_thread_id;
      expect([a, b]).toContain(survivor);
      expect(await all("SELECT 1 FROM email_thread WHERE email_thread_id = ANY($1::uuid[])", [[a, b]])).toHaveLength(1);
      expect(await one("SELECT * FROM email_message WHERE email_message_id = $1", [drop])).toMatchObject({ email_thread_id: null, set_aside_reason: "DUPLICATE", duplicate_of: keep });
      const t = await one("SELECT * FROM email_thread WHERE email_thread_id = $1", [survivor]);
      expect(t).toMatchObject({ message_count: 2, assigned_user_id: world.ben, entity_ref: "lead:00000000-0000-4000-8000-000000000001" });
      expect(await all("SELECT 1 FROM email_thread_note WHERE email_thread_id = $1", [survivor])).toHaveLength(1);
      expect(await one("SELECT is_starred FROM email_message_state WHERE email_message_id = $1 AND user_id = $2", [keep, world.ann])).toEqual({ is_starred: true });

      // Again, from the beginning: nothing left to change.
      await c.query("UPDATE email_connection SET tidy_pass = NULL WHERE email_connection_id = $1", [world.connection]);
      const snapshot = () => all("SELECT email_message_id, email_thread_id, set_aside_reason, duplicate_of, alt_message_ids FROM email_message WHERE email_connection_id = $1 ORDER BY 1", [world.connection]);
      const was = await snapshot();
      await sync();
      expect((await pass()).counts).toMatchObject({ drafts: 0, trashed_drafts: 0, conversations_removed: 0, unanswered_again: 0, copies_joined: 0, conversations_merged: 0 });
      expect(await snapshot()).toEqual(was);
      // The mailbox was read, never changed.
      expect(mockBox.calls.filter(([k]) => k === "trashDraft")).toEqual([]);
    });

    test("an old draft still in the mailbox stays a current draft", async () => {
      const t = await insertThread("Still writing");
      await insertMessage(t, { id: "<c2@example.com>", direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com", subject: "Still writing" });
      await oldDraft(t, "<live@example.org>", { subject: "RE: Still writing", inReplyTo: "<c2@example.com>" });
      mockBox.save(null, { messageIdHeader: "<live@example.org>", subject: "RE: Still writing", inReplyTo: "<c2@example.com>", bodyText: "Draft words", headers: { "thread-index": threadIndex(7, 1) } });
      await sync();
      expect((await pass()).done).toBe(true);
      expect(await drafts()).toHaveLength(1);
      expect(await drafts("TRASHED")).toHaveLength(0);
    });

    test("when the Drafts folder cannot be read, the drafts wait and the rest is done", async () => {
      const t = await insertThread("Waiting");
      await oldDraft(t, "<o9@example.org>", { subject: "Waiting" });
      mockBox.broken.set("Drafts", new Error("Failed to select the folder"));
      await sync();
      expect((await pass()).done).toBeUndefined();
      expect((await pass()).steps.copies.done).toBe(true);
      expect((await one("SELECT email_thread_id FROM email_message WHERE external_message_id = '<o9@example.org>' AND email_connection_id = $1", [world.connection])).email_thread_id).toBe(t);
      mockBox.broken.clear();
      await sync();
      expect((await pass())).toMatchObject({ done: true, counts: { drafts: 1 } });
    });

    // An answer whose subject was changed opens a conversation of its own, and
    // each of its two copies opened one (some of the 68 pairs found on LIVE).
    test.each([
      ["the copy that stays", FIRST],
      ["the copy that goes", SECOND],
    ])("later emails stay in the one conversation, those that answer %s too", async (_which, answered) => {
      await syncedForMonths();
      const day = (date, hour) => new Date(Date.UTC(2026, 11, date, hour));
      const subject = "Rates for 2027";
      const client = { direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com" };
      const ours = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, sent_via: "EXTERNAL" };
      const asked = await insertThread("Rates");
      await insertMessage(asked, { ...client, id: "<asked@example.com>", subject: "Rates", text: "What are your rates?", at: day(21, 7) });
      await c.query("UPDATE email_thread SET first_message_at = $2, last_message_at = $2 WHERE email_thread_id = $1", [asked, day(21, 7)]);

      const a = await insertThread(subject);
      const b = await insertThread(subject, { first_responded_at: day(22, 12) });
      const pair = { ...ours, subject, inReplyTo: "<asked@example.com>", text: "Here are our rates for 2027." };
      const keep = await insertMessage(a, { ...pair, id: FIRST });
      await insertMessage(b, { ...pair, id: SECOND });
      // The client only ever had the first. A colleague's program may answer either.
      await insertMessage(a, { ...client, id: "<c1@example.com>", subject: `Re: ${subject}`, inReplyTo: FIRST, text: "Too high.", at: day(22, 9) });
      const home = answered === FIRST ? a : b;
      await insertMessage(home, { ...ours, id: "<o1@example.org>", subject: `RE: ${subject}`, inReplyTo: answered, text: "A better price.", at: day(22, 12) });
      await insertMessage(home, { ...client, id: "<c2@example.com>", subject: `Re: ${subject}`, inReplyTo: "<o1@example.org>", text: "And for March?", at: day(23, 8) });

      await sync();
      expect((await pass()).counts).toMatchObject({ copies_joined: 1, conversations_merged: 1, copies_left: 0 });
      const { email_thread_id: one_ } = await one("SELECT email_thread_id FROM email_message WHERE email_message_id = $1", [keep]);
      expect((await messages(one_)).map((m) => m.message_id_header)).toEqual([FIRST, "<c1@example.com>", "<o1@example.org>", "<c2@example.com>"]);
      expect(await one("SELECT * FROM email_thread WHERE email_thread_id = $1", [one_])).toMatchObject({
        subject, message_count: 4, first_message_at: sentAt, last_message_at: day(23, 8), first_responded_at: sentAt,
      });
      const rows = await threads.list(c, { user_id: world.ann }, { connection_id: world.connection }).then((r) => r.threads || r);
      // Newest on top, and the client wrote last.
      expect(rows.map((t) => [t.subject, t.message_count, t.last_direction])).toEqual([[subject, 4, "IN"], ["Rates", 1, "IN"]]);
      // The clock's own run finds nothing to change.
      await sla.deriveResponses(c);
      expect((await one("SELECT first_responded_at FROM email_thread WHERE email_thread_id = $1", [one_])).first_responded_at).toEqual(sentAt);

      // And what comes next, whichever copy it names.
      await c.query("UPDATE email_folder SET sync_cursor = NULL WHERE email_connection_id = $1", [world.connection]);
      mockBox.put("Sent", { messageIdHeader: "<o2@example.org>", from: mockBox.address, to: ["client@example.com"], subject: `RE: ${subject}`, inReplyTo: SECOND, references: ["<asked@example.com>", SECOND], bodyText: "March too.", receivedAt: day(23, 10) });
      mockBox.receive({ subject: `Re: ${subject}`, inReplyTo: FIRST, references: ["<asked@example.com>", FIRST], bodyText: "Agreed.", receivedAt: day(23, 11) });
      await sync();
      expect(await one("SELECT * FROM email_thread WHERE email_thread_id = $1", [one_])).toMatchObject({ message_count: 6, last_message_at: day(23, 11) });
      expect(await all("SELECT 1 FROM email_thread WHERE email_connection_id = $1", [world.connection])).toHaveLength(2);
    });

    test("two conversations that disagree about whose they are stay two", async () => {
      const a = await insertThread("Your quotation", { entity_ref: "lead:00000000-0000-4000-8000-000000000001" });
      const b = await insertThread("Your quotation", { entity_ref: "lead:00000000-0000-4000-8000-000000000002" });
      const text = "Please find our quotation attached.";
      for (const [t, id] of [[a, FIRST], [b, SECOND]]) {
        await insertMessage(t, { id, direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text, sent_via: "EXTERNAL" });
      }
      await sync();
      expect((await pass()).counts).toMatchObject({ copies_joined: 0, copies_left: 1 });
      expect(await all("SELECT 1 FROM email_message WHERE email_connection_id = $1 AND email_thread_id IS NOT NULL", [world.connection])).toHaveLength(2);
    });

    test("a mailbox that refuses the password is put right too, and its drafts come back with it", async () => {
      await noOtherMailbox();
      await sync();
      await c.query("UPDATE email_connection SET tidy_pass = NULL, status = 'ERROR' WHERE email_connection_id = $1", [world.connection]);
      const t = await insertThread("Waiting", { first_responded_at: sentAt });
      await insertMessage(t, { id: "<c3@example.com>", direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com", subject: "Waiting", at: new Date("2026-12-17T08:00:00Z") });
      const live = { messageIdHeader: "<still@example.org>", subject: "RE: Waiting", inReplyTo: "<c3@example.com>", bodyText: "Draft words" };
      await oldDraft(t, live.messageIdHeader, { subject: live.subject, inReplyTo: live.inReplyTo });
      for (const id of [FIRST, SECOND]) {
        await insertMessage(await insertThread("Your quotation"), { id, direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text: "Please find it attached.", sent_via: "EXTERNAL" });
      }
      expect(await mail.putRightUnreached(c)).toBe(1);
      expect(await pass()).toMatchObject({ counts: { drafts: 1, unanswered_again: 1, copies_joined: 1, conversations_merged: 1 }, steps: { trash: {} } });
      // Its Trash waits for the server, and nothing else is left to do meanwhile.
      expect((await pass()).done).toBeUndefined();
      expect(await mail.putRightUnreached(c)).toBe(0);
      expect(await drafts()).toHaveLength(0);
      expect(await drafts("TRASHED")).toHaveLength(1);

      mockBox.save(null, live);
      await sync();
      expect((await pass()).done).toBe(true);
      expect(await drafts()).toHaveLength(1);
      expect(await drafts("TRASHED")).toHaveLength(0);
    });

    test("a mailbox no longer used is put right once, without its server", async () => {
      await noOtherMailbox();
      await c.query("UPDATE email_connection SET status = 'ARCHIVED' WHERE email_connection_id = $1", [world.connection]);
      const t = await insertThread("Waiting", { first_responded_at: sentAt });
      await insertMessage(t, { id: "<c4@example.com>", direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com", subject: "Waiting", at: new Date("2026-12-17T08:00:00Z") });
      await oldDraft(t, "<o1@example.org>", { subject: "RE: Waiting", inReplyTo: "<c4@example.com>" });
      const inTrash = { direction: "IN", folder: "TRASH", path: "Trash" };
      await insertMessage(await insertThread("RE: Waiting"), { ...inTrash, id: "<o2@example.org>", subject: "RE: Waiting", thread_index: threadIndex(7, 1) });
      await insertMessage(await insertThread("Unknown"), { ...inTrash, id: "<o3@example.org>", subject: "Unknown" });
      expect(await mail.putRightUnreached(c)).toBe(1);
      expect(await pass()).toMatchObject({ done: true, counts: { drafts: 1, trashed_drafts: 1, trash_left: 1, unanswered_again: 1 } });
      expect(await mail.putRightUnreached(c)).toBe(0);
      expect(mockBox.calls).toEqual([]);
    });

    test("where the stored text is only a preview, the whole text decides", async () => {
      await c.query("UPDATE email_connection SET status = 'ARCHIVED', provider = 'google_gmail' WHERE email_connection_id = $1", [world.connection]);
      const quote = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, text: "Dear client, please find", sent_via: "EXTERNAL" };
      const add = async (subject, id, html) => {
        const m = await insertMessage(await insertThread(subject), { ...quote, id, subject });
        await c.query("UPDATE email_message SET body_html = $2 WHERE email_message_id = $1", [m, html]);
      };
      await add("Same", "<000101dc7a11$0f3b2a10$2db17e30$@example.org>", "<p>Dear client, please find&nbsp;our quotation.</p>");
      await add("Same", "<000201dc7a11$1104ed90$330ec8b0$@example.org>", "<div>Dear client,<br>please find our quotation.</div>");
      await add("Not the same", "<000301dc7a11$0f3b2a10$2db17e30$@example.org>", "<p>Dear client, please find our quotation.</p>");
      await add("Not the same", "<000401dc7a11$1104ed90$330ec8b0$@example.org>", "<p>Dear client, please find our invoice.</p>");
      await mail.putRightUnreached(c);
      expect((await pass()).counts).toMatchObject({ copies_joined: 1, copies_left: 0 });
      expect(await stored()).toBe(3);
    });

    /* ── The archive and certified copies ─────────────────────────────────── */

    const hooks = require("../../src/modules/mail/triage/ingest-hooks");
    const chain = require("../../src/modules/mail/triage/archive-chain");
    const certified = require("../../src/modules/mail/certified_copy/certified_copy.service");
    const certifiedRepo = require("../../src/modules/mail/certified_copy/certified_copy.repo");
    const seal = require("../../src/modules/mail/certified_copy/seal");
    /** Sealed as the sync seals an email it stores. */
    const sealed = async (id) => {
      const message = await one("SELECT *, to_address::text[] AS to_address, from_address::text AS from_address FROM email_message WHERE email_message_id = $1", [id]);
      await hooks.appendToArchive(c, { messageId: id, message });
      return id;
    };
    /** The answer of GET /mail/archive/verify. */
    const verifyArchive = async () => {
      const { router } = require("../../src/modules/mail/triage/triage.routes");
      const { route } = router.stack.find((l) => l.route && l.route.path === "/archive/verify");
      return new Promise((resolve, reject) => {
        route.stack.at(-1).handle({ identityDb: (fn) => fn(c) }, { json: (body) => resolve(body.data) }, reject);
      });
    };

    /** Sealed at the same instant as the last one, naming the same seal before it: LIVE has three (MAI-36). */
    const sealedBesideTheLast = async (id) => {
      const m = await one("SELECT *, to_address::text[] AS to_address, from_address::text AS from_address FROM email_message WHERE email_message_id = $1", [id]);
      const [, parent] = await all("SELECT chain_hash FROM email_archive ORDER BY seq DESC LIMIT 2");
      const entry = chain.append(parent, {
        headers: { message_id: m.message_id_header, from: m.from_address, to: m.to_address, subject: m.subject, date: m.received_at },
        body: `${m.body_html_original || m.body_html || ""}\n${m.body_text || ""}`, attachments: [],
      });
      await c.query(
        "INSERT INTO email_archive (email_message_id, content_hash, prev_hash, chain_hash, attachment_hashes) VALUES ($1, $2, $3, $4, '{}')",
        [id, entry.content_hash, entry.prev_hash, entry.chain_hash],
      );
      return id;
    };

    test.each([
      ["one after the other", 0],
      ["one after the other, save two side by side as on LIVE,", 1],
    ])("an archive with its seals %s is the same after the correction, with every seal and certified copy", async (_state, beside) => {
      await syncedForMonths();
      await c.query("INSERT INTO feature_state (feature_key, state) VALUES ('signatures.portal', 'on') ON CONFLICT (feature_key) DO UPDATE SET state = 'on'");
      const text = "Please find our quotation attached.";
      const a = await insertThread("Your quotation");
      const b = await insertThread("Your quotation", { assigned_user_id: world.ben });
      const quote = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text, sent_via: "EXTERNAL" };
      const first = await sealed(await insertMessage(a, { ...quote, id: FIRST }));
      const answer = await sealed(await insertMessage(a, { id: "<reply@example.com>", direction: "IN", folder: "INBOX", path: "INBOX", from: "client@example.com", subject: "Re: Your quotation", inReplyTo: FIRST, text: "We accept.", at: new Date("2026-12-21T10:00:00Z") }));
      const second = await sealed(await insertMessage(b, { ...quote, id: SECOND }));
      const draft = await sealed(await oldDraft(a, "<o1@example.org>", { subject: "RE: Your quotation", inReplyTo: "<reply@example.com>" }));
      // A thrown-away draft that was read as received, and certified as such.
      const alone = await insertThread("Thrown away");
      const thrown = await (beside ? sealedBesideTheLast : sealed)(await insertMessage(alone, { id: "<o5@example.org>", direction: "IN", folder: "TRASH", path: "Trash", subject: "Thrown away", text: "Half an email" }));
      mockBox.put("Trash", { messageIdHeader: "<o5@example.org>", subject: "Thrown away", isDraft: true, headers: { "x-mailer": "Microsoft Outlook 16.0" } });
      const every = [first, answer, second, draft, thrown];

      const issuer = { user_id: world.ann, email: "ann@example.org" };
      const originals = { read: async () => null, close: async () => { /* nothing was opened */ } };
      const print = async () => ({ buffer: Buffer.from(`%PDF-1.4 ${n += 1}`), pages: 1 });
      const ready = { run: (fn) => fn(c), slug: "test", originals, signature: async () => ({ state: "NONE" }), print };
      const issue = async (threadId, messageIds) => {
        const copy = await certified.request(c, { thread: { email_thread_id: threadId, subject: "Your quotation" }, messageIds, language: "en", actor: issuer });
        await certified.prepare(copy.email_certified_copy_id, ready);
        return certified.get(c, threadId, copy.email_certified_copy_id);
      };
      const issued = [await issue(a, [first, answer]), await issue(b, [second]), await issue(alone, [thrown])];
      expect(issued.map((i) => i.status)).toEqual(["READY", "READY", "READY"]);
      // One that failed, and will be tried again once the pair is one email.
      const failing = await certified.request(c, { thread: { email_thread_id: b, subject: "Your quotation" }, messageIds: [second], language: "en", actor: issuer });
      await certified.prepare(failing.email_certified_copy_id, { ...ready, print: async () => { throw new Error("no printer"); } }).catch(() => { /* the row says so */ });

      const archive = () => all("SELECT * FROM email_archive ORDER BY seq");
      const states = async () => (await certifiedRepo.emails(c, every)).map((m) => [m.email_message_id, seal.check(m, m.seal).state]).sort();
      const frozen = () => all("SELECT email_certified_copy_id, verify_code, message_ids, facts, artifact_hash, document_vault_id, status FROM email_certified_copy WHERE email_certified_copy_id = ANY($1::uuid[]) ORDER BY 1", [issued.map((i) => i.email_certified_copy_id)]);
      const was = { archive: await archive(), states: await states(), frozen: await frozen(), verify: await verifyArchive() };
      expect(chain.verify(was.archive)).toEqual({ ok: true, count: was.archive.length, side_by_side: beside });
      expect(was.verify).toMatchObject({ ok: true, side_by_side: beside });
      expect(was.states.map(([, s]) => s)).toEqual(every.map(() => "UNCHANGED"));

      await sync();
      expect(await pass()).toMatchObject({ done: true, counts: { drafts: 1, trashed_drafts: 1, copies_joined: 1, conversations_merged: 1, conversations_removed: 0, conversations_kept_empty: 1 } });

      // Every row, every seal, and what the check of the chain answers: exactly as they were.
      expect(await archive()).toEqual(was.archive);
      expect(await states()).toEqual(was.states);
      expect(await verifyArchive()).toEqual(was.verify);
      // The copies handed out: the same file, facts and code, found from the conversation.
      expect(await frozen()).toEqual(was.frozen);
      const home = (await one("SELECT email_thread_id FROM email_message WHERE email_message_id = $1", [first])).email_thread_id;
      expect((await certified.list(c, home)).map((i) => i.code).sort()).toEqual([issued[0].code, issued[1].code, failing.code].sort());
      expect((await certified.list(c, alone)).map((i) => i.code)).toEqual([issued[2].code]);

      // The failed one holds the email that stayed, and can be prepared now.
      await certified.retry(c, home, failing.email_certified_copy_id, issuer);
      await certified.prepare(failing.email_certified_copy_id, ready);
      expect(await certified.get(c, home, failing.email_certified_copy_id)).toMatchObject({ status: "READY", emails: 1, emails_total: 2 });
      // A new copy counts the email once, and refuses what is no email of the conversation.
      expect(await issue(home, [first, answer])).toMatchObject({ status: "READY", emails: 2, emails_total: 2 });
      for (const id of [second, draft]) await expect(issue(home, [id])).rejects.toMatchObject({ code: "COPY_EMAIL_NOT_IN_CONVERSATION" });
    });

    // What the database would do by itself, were 16420 allowed a foreign key.
    /** One email in the mailbox twice, stored by the old sync without a seal, and joined. */
    const joinedPair = async () => {
      await syncedForMonths();
      const quote = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text: "Please find it attached.", sent_via: "EXTERNAL" };
      const t = await insertThread("Your quotation");
      const kept = await insertMessage(t, { ...quote, id: FIRST });
      await insertMessage(t, { ...quote, id: SECOND });
      await sync();
      expect((await pass()).counts).toMatchObject({ copies_joined: 1 });
      return { threadId: t, kept };
    };

    test("deleting an email deletes its second copy, here and on the server", async () => {
      const { threadId } = await joinedPair();
      mockBox.put("Sent", sentMail(FIRST));
      mockBox.put("Sent", sentMail(SECOND));
      expect(await threads.remove(c, { user_id: world.ann }, threadId)).toMatchObject({ deleted: 1, thread_removed: true });
      expect(await all("SELECT 1 FROM email_message WHERE email_connection_id = $1", [world.connection])).toEqual([]);
      expect(mockBox.in("Sent")).toEqual([]);
    });

    test("a second copy whose email is gone is still known, and nothing trips over it", async () => {
      const { kept } = await joinedPair();
      await c.query("DELETE FROM email_message WHERE email_message_id = $1", [kept]);
      mockBox.put("Sent", sentMail(SECOND));
      await c.query("UPDATE email_folder SET sync_cursor = NULL WHERE email_connection_id = $1", [world.connection]);
      await sync();
      expect(await stored()).toBe(0);
      expect(await all("SELECT message_id_header, set_aside_reason FROM email_message WHERE email_connection_id = $1", [world.connection]))
        .toEqual([{ message_id_header: SECOND, set_aside_reason: "DUPLICATE" }]);
    });

    test("a sealed second copy outlives its email, and no longer names it", async () => {
      await syncedForMonths();
      const quote = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text: "Please find it attached.", sent_via: "EXTERNAL" };
      const home = await insertThread("Your quotation");
      const kept = await insertMessage(home, { ...quote, id: FIRST });
      const second = await sealed(await insertMessage(await insertThread("Your quotation"), { ...quote, id: SECOND }));
      await sync();
      const copy = () => one("SELECT email_thread_id, set_aside_reason, duplicate_of FROM email_message WHERE email_message_id = $1", [second]);
      expect(await copy()).toEqual({ email_thread_id: null, set_aside_reason: "DUPLICATE", duplicate_of: kept });

      const { email_thread_id: where } = await one("SELECT email_thread_id FROM email_message WHERE email_message_id = $1", [kept]);
      expect(await threads.remove(c, { user_id: world.ann }, where)).toMatchObject({ deleted: 1 });
      expect(await one("SELECT 1 FROM email_message WHERE email_message_id = $1", [kept])).toBeUndefined();
      expect(await copy()).toEqual({ email_thread_id: null, set_aside_reason: "DUPLICATE", duplicate_of: null });
    });

    test("an email is in no conversation exactly when it was set aside, all through a correction", async () => {
      const t = await insertThread("Your quotation");
      const quote = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text: "Please find it attached.", sent_via: "EXTERNAL" };
      await insertMessage(t, { ...quote, id: FIRST });
      await insertMessage(await insertThread("Your quotation"), { ...quote, id: SECOND });
      await oldDraft(t, "<o1@example.org>", { subject: "RE: Your quotation" });
      mockBox.put("Sent", { ...sentMail("<000901dc7a11$20000000$11111111$@example.org>"), receivedAt: new Date("2026-12-21T09:00:00Z") });
      await sync();
      expect((await pass()).counts).toMatchObject({ drafts: 1, copies_joined: 1 });
      expect(await all("SELECT set_aside_reason AS r, count(*)::int AS n FROM email_message WHERE email_connection_id = $1 GROUP BY 1 ORDER BY 1", [world.connection]))
        .toEqual([{ r: "DRAFT", n: 1 }, { r: "DUPLICATE", n: 1 }, { r: null, n: 2 }]);
      expect((await one("SELECT count(*)::int AS n FROM email_message WHERE (email_thread_id IS NULL) <> (set_aside_reason IS NOT NULL)")).n).toBe(0);
    });

    /* ── The company wall (ACC-09) ────────────────────────────────────────── */

    describe("with a wall between two people of one shared mailbox", () => {
      const wall = require("./helpers/company-wall");
      const { VIEWER } = require("../../src/shared/db/viewer");
      let w;
      let live;
      beforeEach(async () => {
        await wall.ensureRole(c);
        w = await wall.world(c, `MD${n += 1}`);
        for (const p of [w.ann, w.sue]) {
          await c.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'AGENT')", [world.connection, p.user]);
        }
        live = wall.reader(c);
        await wall.turn(c, true, { inTransaction: true });
      });
      /** In this person's own request: held to the row rules, and named on the connection. */
      const as = async (p, fn) => {
        c[VIEWER] = p.user;
        try { return await live.as(p, fn); } finally { delete c[VIEWER]; }
      };

      test("a colleague of the other company is refused a second send and a retry, and is told the company, never the name", async () => {
        await clientWrites();
        await sync();
        const open = (p) => as(p, async () => {
          const [row] = await drafts("LIVE", p.user);
          return (await serverDrafts.open(c, { user_id: p.user }, row.email_server_draft_id)).draft;
        });
        const hers = await open(w.ann);
        const his = await open(w.sue);
        mockBox.refusesSend = Object.assign(new Error("550 refused"), { code: "SMTP_SEND_REJECTED", status: 422 });
        const failed = await as(w.sue, () => press(his, w.sue.user));
        await as(w.sue, () => flush(failed.email_send_queue_id));
        mockBox.refusesSend = null;

        const queued = await as(w.ann, () => press(hers, w.ann.user));
        const refusal = (fn) => as(w.sue, () => fn().then(() => null, (e) => ({ code: e.code, message: e.message })));
        expect(await refusal(() => press(his, w.sue.user))).toEqual({ code: "SERVER_DRAFT_SENT", message: `${w.north.name} is sending this email now.` });
        await as(w.ann, () => flush(queued.email_send_queue_id));
        const row = await queueRow(queued.email_send_queue_id);
        expect(row).toMatchObject({ status: "SENT", server_draft_outcome: "TRASHED" });
        // Praxis kept its copy, for the readers on both sides.
        const readers = await all("SELECT user_id FROM email_message_state WHERE email_message_id = $1", [row.sent_message_id]);
        expect(readers.map((r) => r.user_id)).toEqual(expect.arrayContaining([w.ann.user, w.sue.user]));
        const sent = { code: "SERVER_DRAFT_SENT", message: `${w.north.name} already sent this email from Praxis.` };
        expect(await refusal(() => press(his, w.sue.user))).toEqual(sent);
        expect(await refusal(() => outbox.retry(c, { user_id: w.sue.user }, failed.email_send_queue_id))).toEqual(sent);
        expect(mockBox.sent).toHaveLength(1);
      });

      test("an email sent at once is kept for every reader, on both sides", async () => {
        await as(w.ann, () => mail.send(c, { connectionId: world.connection, to: "client@example.com", subject: "At once", html: "<p>Now</p>", text: "Now", actor: { user_id: w.ann.user } }));
        const { email_message_id: id } = await one("SELECT email_message_id FROM email_message WHERE email_connection_id = $1 AND subject = 'At once'", [world.connection]);
        const readers = await all("SELECT user_id FROM email_message_state WHERE email_message_id = $1", [id]);
        expect(readers.map((r) => r.user_id)).toEqual(expect.arrayContaining([w.ann.user, w.sue.user]));
      });

      describe("a mailbox of the other company", () => {
        const NOWHERE = "00000000-0000-4000-8000-00000000dead";
        let hidden;
        let theirs;
        beforeEach(async () => {
          ({ email_connection_id: hidden } = await one(
            `INSERT INTO email_connection (email_address, owner_user_id, provider, status, kind)
             VALUES ($1, $2, 'imap_smtp', 'CONNECTED', 'PERSONAL') RETURNING email_connection_id`, [`sue${n += 1}.${Date.now()}@example.org`, w.sue.user],
          ));
          theirs = await one("INSERT INTO email_thread (email_connection_id, thread_key, subject) VALUES ($1, 'theirs', 'Private') RETURNING email_thread_id", [hidden]);
          Object.assign(theirs, await one(
            `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder, from_address, subject, received_at)
             VALUES ($1, $2, '<theirs@example.com>', '<theirs@example.com>', 'IN', 'INBOX', 'client@example.com', 'Private', now()) RETURNING email_message_id`,
            [theirs.email_thread_id, hidden],
          ));
          mockBox.receive({ subject: "Never read here" });
        });
        /** What Ann is told, word for word. */
        const told = (fn) => as(w.ann, () => fn().then((value) => ({ value }), (e) => ({ code: e.code, status: e.status, message: e.message, details: e.details })));
        const nothingHappened = async () => {
          expect(mockBox.calls).toEqual([]);
          expect(mockBox.sent).toEqual([]);
          expect(await one("SELECT count(*)::int AS n FROM email_message WHERE email_connection_id = $1", [hidden])).toEqual({ n: 1 });
          expect(await one("SELECT count(*)::int AS n FROM email_send_queue WHERE email_connection_id = $1", [hidden])).toEqual({ n: 0 });
        };

        test("cannot be synced: it is not there, even for somebody who may sync every mailbox", async () => {
          const controller = require("../../src/modules/mail/mail/mail.controller");
          const syncNow = (id) => told(() => new Promise((resolve, reject) => {
            controller.syncNow({ identityDb: (fn) => fn(c), params: { id }, user: { user_id: w.ann.user, is_ceo: true } }, { json: (b) => resolve(b.data) }, reject);
          }));
          const refused = await syncNow(hidden);
          expect(refused).toMatchObject({ code: "NOT_FOUND", status: 404 });
          expect(refused).toEqual(await syncNow(NOWHERE));
          // Nor by a caller that forgot to ask first.
          expect(await told(() => mail.syncConnection(c, hidden))).toEqual({ value: { skipped: true } });
          await nothingHappened();
          // Her own is, and she is told these figures and nothing else.
          expect(await syncNow(world.connection)).toEqual({ value: { state: "done", inserted: 1, fetched: 1 } });
        });

        test("cannot send a paper, nor be answered from: neither it nor its conversation is there", async () => {
          const papers = require("../../src/modules/mail/mail/record-conversations");
          const actor = { user_id: w.ann.user };
          const from = (connectionId) => told(() => papers.open(c, { actor, connectionId }));
          const into = (conversationId) => told(() => papers.open(c, { actor, conversationId }));
          expect((await from(hidden)).code).toBe("MAILBOX_ARCHIVED");
          expect(await from(hidden)).toEqual(await from(NOWHERE));
          expect((await into(theirs.email_thread_id)).code).toBeTruthy();
          expect(await into(theirs.email_thread_id)).toEqual(await into(NOWHERE));
          // Nor by a caller that did not open it first.
          const message = { to: "client@example.com", subject: "A paper", html: "<p>x</p>", text: "x", files: [] };
          const past = await told(() => papers.send(c, { actor, into: { thread: null, parent: null, subject: null, connectionId: hidden }, message, sendPoint: "test" }));
          expect(past).toMatchObject({ code: "NOT_FOUND", status: 404 });
          expect(JSON.stringify(past)).not.toContain("sue");
          await nothingHappened();
        });

        test("cannot be used by the AI for Ann, to send or to answer", async () => {
          const { writes } = require("../../src/modules/mail/mail/mail.ai");
          const tool = (key, input) => told(() => writes.find((x) => x.key === key).service(c, input, { user_id: w.ann.user }));
          const send = (connectionId) => tool("send_mail", { connectionId, to: "client@example.com", subject: "Hello", html: "<p>x</p>", text: "x" });
          expect(await send(hidden)).toMatchObject({ code: "NOT_FOUND", status: 404 });
          expect(await send(hidden)).toEqual(await send(NOWHERE));
          const answer = (connectionId, inboundId) => tool("reply_mail", { connectionId, inboundId, html: "<p>x</p>", text: "x" });
          expect(await answer(hidden, theirs.email_message_id)).toEqual(await answer(NOWHERE, NOWHERE));
          expect(await answer(world.connection, theirs.email_message_id)).toMatchObject({ code: "NOT_FOUND", status: 404 });
          expect(await answer(world.connection, theirs.email_message_id)).toEqual(await answer(world.connection, NOWHERE));
          await nothingHappened();
        });
      });

      test("Sync Now, pressed by one, carries along what the other had on the conversation that goes", async () => {
        await syncedForMonths();
        const quote = { direction: "OUT", folder: "SENT", path: "Sent", from: mockBox.address, subject: "Your quotation", text: "Please find it attached.", sent_via: "EXTERNAL" };
        const stays = await insertThread("Your quotation", { assigned_user_id: w.ann.user });
        const goes = await insertThread("Your quotation");
        const kept = await insertMessage(stays, { ...quote, id: FIRST });
        const second = await insertMessage(goes, { ...quote, id: SECOND });
        const { email_draft_id: draft } = await one(
          "INSERT INTO email_draft (user_id, email_connection_id, email_thread_id, reply_to_message_id, kind, subject) VALUES ($1, $2, $3, $4, 'REPLY', 'RE: Your quotation') RETURNING email_draft_id",
          [w.sue.user, world.connection, goes, second],
        );
        await c.query("INSERT INTO email_message_state (email_message_id, user_id, is_read, is_starred) VALUES ($1, $2, true, true)", [second, w.sue.user]);

        await as(w.ann, sync);
        expect((await pass()).counts).toMatchObject({ copies_joined: 1, conversations_merged: 1 });
        expect(await one("SELECT email_thread_id, reply_to_message_id FROM email_draft WHERE email_draft_id = $1", [draft]))
          .toEqual({ email_thread_id: stays, reply_to_message_id: kept });
        expect(await one("SELECT is_read, is_starred FROM email_message_state WHERE email_message_id = $1 AND user_id = $2", [kept, w.sue.user]))
          .toEqual({ is_read: true, is_starred: true });
        expect(await one("SELECT 1 FROM email_thread WHERE email_thread_id = $1", [goes])).toBeUndefined();
      });
    });

    test("a purge takes the second copy and the mailbox draft with the conversation, and clears every link to them", async () => {
      const planner = require("../../src/services/platform/purge/plan");
      const executor = require("../../src/services/platform/purge/execute");
      const { received } = await clientWrites("Rates");
      await sync();
      const reply = { subject: "RE: Rates", inReplyTo: received.messageIdHeader, references: [received.messageIdHeader] };
      mockBox.put("Sent", sentMail(FIRST, reply));
      mockBox.put("Sent", sentMail(SECOND, reply));
      await sync();
      const t = await thread("Rates");
      expect(t.message_count).toBe(2);
      const [row] = await drafts();
      const { draft } = await serverDrafts.open(c, { user_id: world.ann }, row.email_server_draft_id);
      const queued = await press(draft);
      const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ('Purged Client') RETURNING client_id");
      await c.query("UPDATE email_thread SET entity_ref = $2 WHERE email_thread_id = $1", [t.email_thread_id, `client:${client}`]);

      const plan = await planner.build(c, { type: "client", id: client, mail: "delete" });
      expect(plan.blockers).toEqual([]);
      await executor.run(c, plan, {
        purge_id: "00000000-0000-4000-8000-000000000001", ref: "PG-TEST-0001", reason: "integration test",
        actor: { name: "Test Admin", email: "admin@example.test", ip: "127.0.0.1" }, approval: { via: "link", by: "CEO", at: new Date().toISOString() },
      });

      expect(await one("SELECT 1 FROM email_thread WHERE email_thread_id = $1", [t.email_thread_id])).toBeUndefined();
      expect(await all("SELECT 1 FROM email_message WHERE email_connection_id = $1", [world.connection])).toEqual([]);
      expect(await one("SELECT 1 FROM email_server_draft WHERE email_server_draft_id = $1", [row.email_server_draft_id])).toBeUndefined();
      expect(await one("SELECT email_server_draft_id FROM email_draft WHERE email_draft_id = $1", [draft.email_draft_id])).toEqual({ email_server_draft_id: null });
      expect(await queueRow(queued.email_send_queue_id)).toMatchObject({ status: "HELD", email_server_draft_id: null });
    });

    test("an email filed twice from now on is sealed, and leaves no gap in the archive", async () => {
      const was = await verifyArchive();
      mockBox.put("Sent", sentMail(FIRST));
      mockBox.put("Sent", sentMail(SECOND));
      await clientWrites();
      await sync();
      const now = await verifyArchive();
      expect(now.ok).toBe(true);
      expect(now.coverage).toMatchObject({ archived: was.coverage.archived + 2, unarchived: was.coverage.unarchived });
    });
  });
});
