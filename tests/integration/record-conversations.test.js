"use strict";

/**
 * A paper sent inside a conversation already open with the client (owner,
 * 26/12/2026; TRO-07), against a real Postgres: what the picker offers, to
 * whom, and what the client's own mail program is told. Only the mail server is
 * a stand-in.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (CI sets it after
 * `provision-tenant`); self-skips otherwise, like every suite in this directory.
 */

// Its parser ships as ES modules, which jest does not read (see mail-outbox.test.js).
jest.mock("sanitize-html", () => Object.assign((h) => String(h), { defaults: { allowedTags: [], allowedAttributes: {} } }));

const crypto = require("crypto");
const { Pool } = require("pg");

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

const conversations = require("../../src/modules/mail/mail/record-conversations");
const mailService = require("../../src/modules/mail/mail/mail.service");
const vault = require("../../src/modules/vault/document_vault/document_vault.service");

const tag = crypto.randomBytes(3).toString("hex");
const CLIENT = `client:${crypto.randomUUID()}`;
const FILE = `dossier:${crypto.randomUUID()}`;
const AMA = `ama.${tag}@client.test`;

d("a paper sent inside a conversation", () => {
  let pool;
  let c;
  const person = {};
  const box = {};
  const thread = {};
  const left = [];
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  async function mailbox(owner, address, kind = "PERSONAL") {
    return (await one(
      `INSERT INTO email_connection (provider, kind, email_address, owner_user_id, status)
       VALUES ('imap_smtp', $1, $2, $3, 'CONNECTED') RETURNING email_connection_id`,
      [kind, address, owner],
    )).email_connection_id;
  }
  /** One conversation, with the message the client wrote in it. */
  async function talk(connection, subject, { from = AMA, ref = null, ago = 1, folder = "INBOX" } = {}) {
    const at = new Date(Date.now() - ago * 86400000);
    const { email_thread_id: id } = await one(
      `INSERT INTO email_thread (email_connection_id, thread_key, subject, participants, first_message_at, last_message_at, message_count, entity_ref, visibility)
       VALUES ($1, $2, $3, $4::citext[], $5, $5, 1, $6, 'COMPANY') RETURNING email_thread_id`,
      [connection, crypto.randomUUID(), subject, [from], at, ref],
    );
    await c.query(
      `INSERT INTO email_message (email_thread_id, email_connection_id, external_message_id, message_id_header, direction, folder, from_address, from_name, to_address, subject, body_text, body_preview, received_at)
       VALUES ($1, $2, $3, $4, 'IN', $5, $6, 'Ama Client', ARRAY['info@company.test']::citext[], $7, 'The pumps are on the vessel.', 'The pumps are on the vessel.', $8)`,
      [id, connection, crypto.randomUUID(), `<${id}@client.test>`, folder, from, subject, at],
    );
    return id;
  }
  const paper = (over = {}) => ({
    to: AMA, cc: [], html: "<p>Transit order TRO-1</p>", text: "Transit order TRO-1",
    files: [{ filename: "Transit order TRO-1.pdf", content: Buffer.from("%PDF-1.4 paper"), contentType: "application/pdf" }], ...over,
  });
  const reply = async (conversationId, over = {}) => {
    const into = await conversations.open(c, { actor: person.ops, conversationId });
    return conversations.send(c, { actor: person.ops, into, message: paper(), sendPoint: "transit_order.sent", ...over });
  };

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2, options: "-c search_path=live,public" });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    for (const who of ["ops", "other"]) {
      person[who] = await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}.${tag}@example.test`, `${who} ${tag}`]);
    }
    box.mine = await mailbox(person.ops.user_id, `ops.${tag}@company.test`);
    box.theirs = await mailbox(person.other.user_id, `other.${tag}@company.test`);
    thread.file = await talk(box.mine, `Arrival of the pumps ${tag}`, { ref: FILE, ago: 3 });
    thread.latest = await talk(box.mine, `Invoice question ${tag}`, { ago: 1 });
    thread.carrier = await talk(box.mine, `Booking ${tag}`, { from: `line.${tag}@carrier.test`, ref: FILE, ago: 2 });
    thread.spam = await talk(box.mine, `Win a prize ${tag}`, { folder: "SPAM" });
    thread.private = await talk(box.theirs, `Between us ${tag}`);
    let files = 0;
    jest.spyOn(vault, "createDocument").mockImplementation(async (_c, { file }) => one(
      "INSERT INTO document_vault (storage_path, original_name) VALUES ($1, $2) RETURNING doc_id", [`test/${tag}/${files += 1}.pdf`, file.originalname],
    ));
    jest.spyOn(vault, "fetchBytes").mockResolvedValue({ doc: { storage_path: "a.pdf" }, buffer: Buffer.from("%PDF-1.4 paper") });
    jest.spyOn(mailService, "resolveAdapter").mockResolvedValue({ sendEmail: async (m) => { left.push(m); return { externalMessageId: crypto.randomUUID() }; } });
  });

  afterAll(async () => {
    if (!pool) return;
    c.release();
    await pool.end();
  });

  test("offers the client's own, latest first; a colleague's mailbox and spam never", async () => {
    const offered = await conversations.find(c, { actor: person.ops, refs: [CLIENT, FILE], addresses: [AMA] });
    expect(offered.map((o) => o.conversation_id)).toEqual([thread.latest, thread.carrier, thread.file]);
    expect(offered[0]).toMatchObject({ subject: `Invoice question ${tag}`, mailbox: `ops.${tag}@company.test`, with: "Ama Client", preview: "The pumps are on the vessel." });
    const found = await conversations.find(c, { actor: person.ops, q: `arrival ${tag}` });
    expect(found.map((o) => o.conversation_id)).toEqual([thread.file]);
    expect(await conversations.find(c, { actor: person.other, q: `arrival ${tag}` })).toEqual([]);
  });

  test("with a mailbox chosen, only that one's; and what is chosen says who an answer goes to", async () => {
    const second = await mailbox(person.ops.user_id, `sales.${tag}@company.test`);
    const there = await talk(second, `Rates ${tag}`);
    await c.query("UPDATE email_message SET to_address = ARRAY[$2, $3]::citext[], cc_address = ARRAY[$4]::citext[] WHERE email_thread_id = $1",
      [there, `sales.${tag}@company.test`, `colleague.${tag}@client.test`, `boss.${tag}@client.test`]);
    const ids = async (over) => (await conversations.find(c, { actor: person.ops, ...over })).map((o) => o.conversation_id);
    expect(await ids({ connectionId: second, addresses: [AMA] })).toEqual([there]);
    expect(await ids({ connectionId: box.mine, q: `rates ${tag}` })).toEqual([]);
    // Nothing of this record in it: its latest, not an empty list.
    expect(await ids({ connectionId: second, refs: [`client:${crypto.randomUUID()}`] })).toEqual([there]);
    expect(await ids({ connectionId: box.theirs })).toEqual([]);
    expect(await ids({ connectionId: "not one" })).toEqual([]);
    const [found] = await conversations.find(c, { actor: person.ops, connectionId: second });
    expect(found).toMatchObject({ connection_id: second, reply_subject: `Re: Rates ${tag}`, to: [AMA], cc: [`colleague.${tag}@client.test`, `boss.${tag}@client.test`] });
    await expect(conversations.open(c, { actor: person.ops, conversationId: there, connectionId: box.mine })).rejects.toMatchObject({ code: "CONVERSATION_ELSEWHERE" });
    await expect(conversations.open(c, { actor: person.ops, connectionId: box.theirs })).rejects.toMatchObject({ code: "MAILBOX_FORBIDDEN" });
  });

  test("proposes the one about this file that the client is on, never the carrier's", async () => {
    expect(await conversations.suggested(c, { actor: person.ops, file: FILE, addresses: [AMA] })).toMatchObject({ conversation_id: thread.file });
    expect(await conversations.suggested(c, { actor: person.ops, file: `dossier:${crypto.randomUUID()}`, addresses: [AMA] })).toBeNull();
  });

  test("a mailbox somebody may only read is not one they can send from", async () => {
    const shared = await mailbox(person.other.user_id, `shared.${tag}@company.test`, "SHARED");
    await c.query("INSERT INTO email_connection_member (email_connection_id, user_id, member_role) VALUES ($1, $2, 'VIEWER')", [shared, person.ops.user_id]);
    const id = await talk(shared, `Shared arrival ${tag}`);
    expect(await conversations.find(c, { actor: person.ops, q: `shared ${tag}` })).toEqual([]);
    await expect(conversations.open(c, { actor: person.ops, conversationId: id })).rejects.toMatchObject({ code: "MAILBOX_FORBIDDEN" });
    await expect(conversations.open(c, { actor: person.ops, conversationId: thread.private })).rejects.toMatchObject({ code: "CONVERSATION_GONE" });
  });

  test("leaves at once as a reply the client's mail program recognises, with the PDF, and lands in it", async () => {
    await expect(reply(thread.latest, { entityRef: CLIENT })).resolves.toEqual({ suppressed: false });
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({
      to: [AMA], subject: `Re: Invoice question ${tag}`, inReplyTo: `<${thread.latest}@client.test>`, references: [`<${thread.latest}@client.test>`],
      attachments: [expect.objectContaining({ filename: "Transit order TRO-1.pdf", contentType: "application/pdf" })],
    });
    const { rows } = await c.query("SELECT direction, subject, has_attachment FROM email_message WHERE email_thread_id = $1 ORDER BY received_at", [thread.latest]);
    expect(rows).toEqual([expect.objectContaining({ direction: "IN" }), { direction: "OUT", subject: `Re: Invoice question ${tag}`, has_attachment: true }]);
    // It had nobody: it is the client's now. One that has a record keeps it.
    expect(await one("SELECT entity_ref FROM email_thread WHERE email_thread_id = $1", [thread.latest])).toEqual({ entity_ref: CLIENT });
    expect(await one("SELECT count(*)::int AS n FROM email_draft WHERE user_id = $1", [person.ops.user_id])).toEqual({ n: 0 });
  });

  test("one that does not leave is told, not kept to be sent later", async () => {
    mailService.resolveAdapter.mockResolvedValueOnce({ sendEmail: async () => { throw Object.assign(new Error("the server hung up"), { code: "ECONNRESET" }); } });
    await expect(reply(thread.file)).rejects.toThrow(/hung up/);
    expect(await one("SELECT count(*)::int AS n FROM email_send_queue WHERE user_id = $1 AND status NOT IN ('SENT', 'CANCELLED')", [person.ops.user_id])).toEqual({ n: 0 });
    expect(await one("SELECT count(*)::int AS n FROM email_draft WHERE user_id = $1", [person.ops.user_id])).toEqual({ n: 0 });
  });

  test("one that left while our own copy failed leaves no draft behind to be sent again", async () => {
    left.length = 0;
    const copy = jest.spyOn(mailService, "recordOutbound").mockRejectedValueOnce(new Error("the copy failed"));
    await expect(reply(thread.carrier)).resolves.toEqual({ suppressed: false });
    copy.mockRestore();
    expect(left).toHaveLength(1);
    expect(await one("SELECT count(*)::int AS n FROM email_draft WHERE user_id = $1", [person.ops.user_id])).toEqual({ n: 0 });
  });

  test("in TEST it is kept in the conversation, marked, and nobody receives it", async () => {
    left.length = 0;
    await expect(reply(thread.file, { env: "sandbox", entityRef: CLIENT })).resolves.toEqual({ suppressed: true });
    expect(left).toHaveLength(0);
    const kept = await one("SELECT subject FROM email_message WHERE email_thread_id = $1 AND direction = 'OUT'", [thread.file]);
    expect(kept.subject).toMatch(/^\[TEST/);
    // The next real answer still names what the client wrote.
    await reply(thread.file);
    expect(left[0]).toMatchObject({ subject: `Re: Arrival of the pumps ${tag}`, inReplyTo: `<${thread.file}@client.test>` });
  });

  test("a new email from a chosen mailbox: its own subject, its files, no conversation to answer", async () => {
    left.length = 0;
    const into = await conversations.open(c, { actor: person.ops, connectionId: box.mine });
    await conversations.send(c, { actor: person.ops, into, message: { ...paper(), subject: `Transit order TRO-9 ${tag}`, bcc: [`file.${tag}@company.test`] }, sendPoint: "transit_order.sent" });
    expect(left[0]).toMatchObject({ subject: `Transit order TRO-9 ${tag}`, bcc: [`file.${tag}@company.test`], attachments: [expect.objectContaining({ filename: "Transit order TRO-1.pdf" })] });
    expect(left[0].inReplyTo || null).toBeNull();
    const kept = await one("SELECT t.subject, m.has_attachment FROM email_message m JOIN email_thread t USING (email_thread_id) WHERE m.subject = $1", [`Transit order TRO-9 ${tag}`]);
    expect(kept).toEqual({ subject: `Transit order TRO-9 ${tag}`, has_attachment: true });
  });

  test("a record's own window: to several people, with copies, in the conversation or from the mailbox", async () => {
    const emailWindow = require("../../src/modules/mail/mail/email-window");
    const ctx = { actor: person.ops, mail: (fn) => fn(c), env: "live", slug: null };
    const email = { to: [AMA, `second.${tag}@client.test`], subject: `Your papers ${tag}`, html: "<p>Hello</p>", text: "Hello" };
    left.length = 0;
    const choice = { conversation_id: thread.latest, cc: [`boss.${tag}@client.test`, AMA] };
    const into = await emailWindow.chosen({ ctx, choice });
    await emailWindow.post(c, { ctx, choice, into, sendPoint: "employee.documents_requested", email });
    expect(left[0]).toMatchObject({ to: email.to, cc: [`boss.${tag}@client.test`], subject: `Re: Invoice question ${tag}` });
    const own = { from_connection_id: box.mine, subject: `Mine ${tag}` };
    await emailWindow.post(c, { ctx, choice: own, into: await emailWindow.chosen({ ctx, choice: own }), sendPoint: "employee.documents_requested", email });
    expect(left[1]).toMatchObject({ to: email.to, subject: `Mine ${tag}` });
    await expect(emailWindow.chosen({ ctx, choice: { from_connection_id: box.theirs } })).rejects.toMatchObject({ code: "MAILBOX_FORBIDDEN" });
    expect(conversations.addressesOf(`${AMA},not one, "x"@,`)).toEqual([AMA]);
  });
});
