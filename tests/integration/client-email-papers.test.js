"use strict";

/**
 * The papers a client sends by email are ready to match on its Documents tab
 * (tenant test, 31/12/2026; PPL-26).
 *
 *   - Gmail sends under a Message-ID of its own. Ours is kept beside it, so the
 *     answer to a document request is recognised by either;
 *   - the conversations of a lead become the client's when the client is made;
 *   - "Received by Email" lists the files of those conversations nobody has
 *     dealt with: not a signature's logo, not what we sent, not twice the same
 *     bytes. Who wrote is for a reader who may open the email, and so is the
 *     file itself when it is in somebody's own mailbox or a private conversation;
 *   - Match completes the document that waits for its file, else adds one, with
 *     or without dates, and settles the request; Not a Document takes the file
 *     off the list for good.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Received by Email, on a client's Documents tab", () => {
  let pool;
  let c;
  let clientId;
  let leadId;
  let entityId;
  let connectionId;
  let sharedId;
  let userId;
  let stranger;
  let types;
  const stamp = Date.now();
  const threads = require("../../src/modules/mail/mail/thread.repo");
  const intake = require("../../src/modules/vault/compliance_flag/compliance_request.intake");
  const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");
  const papers = require("../../src/modules/vault/compliance_flag/compliance_email_papers.service");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const leads = require("../../src/modules/sales/lead/lead.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  /** The owner of the mailbox, who has the Mail right. */
  const reader = () => ({ actor: { user_id: userId }, readsMail: true });
  const names = async (as = reader()) => (await papers.list(c, { clientId, ...as })).map((p) => p.filename);
  const paperOf = async (name) => (await papers.list(c, { clientId, ...reader() })).find((p) => p.filename === name);
  let seq = 0;

  const thread = async (entityRef = null, { mailbox = connectionId, visibility = "PRIVATE" } = {}) => (await one(
    "INSERT INTO email_thread (email_connection_id, thread_key, subject, entity_ref, visibility) VALUES ($1, $2, 'Our papers', $3, $4) RETURNING email_thread_id",
    [mailbox, `papers-${stamp}-${(seq += 1)}`, entityRef, visibility],
  )).email_thread_id;

  /** One email, and its files stored as the mailbox sync stores them. */
  async function mail(threadId, files, { direction = "IN", messageId = null } = {}) {
    const m = await one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, from_name, subject, message_id_header, external_message_id, received_at)
       SELECT email_thread_id, email_connection_id, $2, $3, 'awa@example.test', 'Awa Ngono', 'Our papers', $4::text, COALESCE($4::text, gen_random_uuid()::text), now() + ($5 || ' seconds')::interval
         FROM email_thread WHERE email_thread_id = $1
       RETURNING email_message_id`,
      [threadId, direction, direction === "OUT" ? "SENT" : "INBOX", messageId, seq += 1],
    );
    for (const f of files) {
      const buffer = Buffer.from(`%PDF-1.4\n% ${stamp} ${f.bytes || f.name}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n`, "latin1");
      const doc = await vault.createDocument(c, {
        entityRef: `email_message:${m.email_message_id}`, docType: "EMAIL_ATTACHMENT",
        file: { buffer, originalname: f.name, mimetype: "application/pdf", size: buffer.length },
        originalName: f.name, sniff: true, status: "PENDING", slug: "citenant", actor: {},
      });
      await c.query(
        `INSERT INTO email_attachment (email_message_id, vault_id, filename, content_type, size_bytes, direction, disposition, content_id, checksum_sha256)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [m.email_message_id, doc.doc_id, f.name, f.logo ? "image/png" : "application/pdf", buffer.length, direction,
          f.logo ? "inline" : "attachment", f.logo ? "logo@x" : null, `${stamp}-${f.bytes || f.name}`],
      );
    }
    return m.email_message_id;
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("BEGIN");
    const user = (n) => one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id", [`${n}-${stamp}@example.test`, n]);
    userId = (await user("Reader")).user_id;
    stranger = (await user("Colleague")).user_id;
    connectionId = (await one(
      "INSERT INTO email_connection (email_address, owner_user_id, kind) VALUES ($1, $2, 'PERSONAL') RETURNING email_connection_id",
      [`papers-${stamp}@example.test`, userId],
    )).email_connection_id;
    sharedId = (await one(
      "INSERT INTO email_connection (email_address, kind) VALUES ($1, 'SHARED') RETURNING email_connection_id",
      [`office-${stamp}@example.test`],
    )).email_connection_id;
    entityId = (await one(
      "INSERT INTO corporate_entity (code, legal_name, country_code, doc_prefix) VALUES ($1, 'Papers trial', 'CM', $2) RETURNING entity_id",
      [`P${String(stamp).slice(-6)}`, `P${String(stamp).slice(-6)}`],
    )).entity_id;
    leadId = (await one("INSERT INTO lead (company_name, email) VALUES ($1, 'awa@example.test') RETURNING lead_id", [`Papers trial ${stamp}`])).lead_id;
    types = Object.fromEntries((await c.query(
      `INSERT INTO party_document_type (code, name, applies_to, is_required, required_for_activation, requires_expiry, requires_issuing_authority)
       VALUES ($1, 'Lease ' || $3, 'CLIENT', false, false, true, true), ($2, 'Ownership ' || $3, 'CLIENT', false, false, false, false)
       RETURNING code::text AS code, document_type_id`,
      [`LEASE_${stamp}`, `OWNERSHIP_${stamp}`, String(stamp)],
    )).rows.map((r) => [r.code.split("_")[0], r.document_type_id]));
  });

  // Everything here is undone together. A company left behind would stop a purchase
  // request taking its number by itself, which it does while only one is active.
  afterAll(async () => {
    if (!c) return;
    await c.query("ROLLBACK");
    c.release();
    await pool.end();
  });

  test("a sent email keeps the id we wrote when the server files it under another", async () => {
    const t = await thread();
    const ours = `<ours-${stamp}@example.test>`;
    const id = await mail(t, [], { direction: "OUT", messageId: ours });
    await threads.setSentMessageId(c, id, `<gmail-${stamp}@mail.gmail.test>`);
    await threads.setSentMessageId(c, id, `<gmail-${stamp}@mail.gmail.test>`);
    expect(await one("SELECT message_id_header, alt_message_ids FROM email_message WHERE email_message_id = $1", [id]))
      .toEqual({ message_id_header: `<gmail-${stamp}@mail.gmail.test>`, alt_message_ids: [ours] });
  });

  test("a lead's conversations are the client's once it is a client, and their files are listed", async () => {
    const t = await thread(`lead:${leadId}`);
    await mail(t, [{ name: "ownership.pdf" }, { name: "logo.png", logo: true }]);
    await mail(t, [{ name: "ownership again.pdf", bytes: "ownership.pdf" }, { name: "lease.pdf" }]);
    await mail(t, [{ name: "our terms.pdf" }], { direction: "OUT" });

    ({ client_id: clientId } = await leads.makeClient(c, { id: leadId, clientData: { entity_id: entityId }, strict: false }));
    expect((await one("SELECT entity_ref FROM email_thread WHERE email_thread_id = $1", [t])).entity_ref).toBe(`client:${clientId}`);

    expect(await names()).toEqual(["lease.pdf", "ownership again.pdf"]);
    const lease = await paperOf("lease.pdf");
    expect(lease.suggested_document_type_id).toBe(types.LEASE);
    expect(lease.email).toEqual(expect.objectContaining({ from: "Awa Ngono", subject: "Our papers" }));
  });

  test("a file in somebody's own mailbox is only for whoever may open that conversation, whatever they ask for", async () => {
    const { email_attachment_id: attachmentId } = await paperOf("lease.pdf");
    const own = { clientId, attachmentId, ...reader() };
    expect((await papers.find(c, own)).filename).toBe("lease.pdf");
    // A colleague who reads their own mail; the owner once the Mail right is gone; the assistant, which reads nobody's.
    for (const as of [{ actor: { user_id: stranger }, readsMail: true }, { actor: { user_id: userId }, readsMail: false }, {}]) {
      expect(await names(as)).toEqual([]);
      const at = { ...as, clientId, attachmentId };
      await expect(papers.find(c, at)).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
      await expect(papers.match(c, { ...at, input: { document_type_id: types.LEASE } })).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
      await expect(papers.dismiss(c, at)).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    }
    expect(await one("SELECT count(*)::int AS n FROM client_document WHERE client_id = $1", [clientId])).toEqual({ n: 0 });
  });

  test("a file in a shared mailbox is for whoever may open the client, without the email, unless its conversation is kept private", async () => {
    const ref = `client:${clientId}`;
    await mail(await thread(ref, { mailbox: sharedId, visibility: "TEAM" }), [{ name: "office lease.pdf" }]);
    await mail(await thread(ref, { mailbox: sharedId, visibility: "PRIVATE" }), [{ name: "between us.pdf" }]);
    // The same file also sits in the owner's mailbox: the shared copy is the one listed.
    await mail(await thread(ref), [{ name: "office lease copy.pdf", bytes: "office lease.pdf" }]);
    for (const as of [{ actor: { user_id: stranger }, readsMail: true }, { actor: { user_id: stranger }, readsMail: false }, {}]) {
      const seen = await papers.list(c, { clientId, ...as });
      expect(seen.map((p) => p.filename)).toEqual(["office lease.pdf"]);
      expect(seen[0].email).toBeNull();
      expect(JSON.stringify(seen)).not.toMatch(/Awa|Our papers/);
      expect((await papers.find(c, { clientId, attachmentId: seen[0].email_attachment_id, ...as })).filename).toBe("office lease.pdf");
    }
    const [office] = await papers.list(c, { clientId, actor: { user_id: stranger } });
    await papers.dismiss(c, { clientId, attachmentId: office.email_attachment_id, actor: { user_id: stranger } });
    expect(await names({ actor: { user_id: stranger } })).toEqual([]);
  });

  test("an answer to a request sent through Gmail is recognised, and Match completes the document that waits for its file", async () => {
    const waiting = await one(
      "INSERT INTO client_document (client_id, document_type_id, document_number, issued_on) VALUES ($1, $2, 'KEPT-1', '2030-02-01') RETURNING document_id",
      [clientId, types.LEASE],
    );
    const input = { document_type_ids: [types.LEASE], others: [], connection_id: connectionId, to: ["awa@example.test"], cc: [], language: "en" };
    const plan = await requests.prepareRequest(c, { kind: "client", partyId: clientId, input });
    const { request_id: requestId } = await requests.saveRequest(c, { plan, input, actor: {} });
    const ours = `<request-${stamp}@example.test>`;
    const gmails = `<CArequest-${stamp}@mail.gmail.test>`;
    await requests.recordRequest(c, { plan, requestId, input, actor: {}, queued: { message_id_header: ours, from_address: "ops@example.test", release_at: new Date(), undo_seconds: 0 } });
    const t = await thread();
    const sent = await mail(t, [], { direction: "OUT", messageId: ours });
    await threads.setSentMessageId(c, sent, gmails);

    const answer = await mail(t, [{ name: "signed lease 2030.pdf" }]);
    expect(await intake.onInbound(c, { messageId: answer, threadId: t, inReplyTo: gmails, references: [gmails], from: "awa@example.test" }))
      .toEqual({ request_id: requestId, received: 1 });

    // It answers our request: everybody who may open the client sees it, private mailbox or not.
    expect(await names({ actor: { user_id: stranger } })).toEqual(["signed lease 2030.pdf"]);
    const paper = await paperOf("signed lease 2030.pdf");
    expect(paper).toEqual(expect.objectContaining({ answers_request: true, suggested_document_type_id: types.LEASE }));
    expect((await names())[0]).toBe("signed lease 2030.pdf");

    const at = { clientId, attachmentId: paper.email_attachment_id, input: { document_type_id: types.LEASE }, actor: {} };
    expect(await papers.match(c, at)).toEqual(expect.objectContaining({ document_id: waiting.document_id, completed: true }));
    expect(await one(
      "SELECT document_number, issued_on::text AS issued_on, scan_status, verification_status, vault_id IS NOT NULL AS has_file FROM client_document WHERE document_id = $1",
      [waiting.document_id],
    )).toEqual({ document_number: "KEPT-1", issued_on: "2030-02-01", scan_status: "SCANNED", verification_status: "PENDING", has_file: true });
    expect((await one("SELECT status FROM compliance_doc_request WHERE request_id = $1", [requestId])).status).toBe("CLOSED");
    expect(await names()).not.toContain("signed lease 2030.pdf");
    // A second click, or a colleague at the same moment.
    await expect(papers.match(c, at)).rejects.toMatchObject({ code: "ALREADY_DECIDED", status: 409 });
  });

  test("Match with no document waiting adds one, and Not a Document takes a file off the list for good", async () => {
    const own = await paperOf("ownership again.pdf");
    const added = await papers.match(c, { clientId, attachmentId: own.email_attachment_id, input: { document_type_id: types.OWNERSHIP, expires_on: "2031-05-01" }, ...reader() });
    expect(added.completed).toBe(false);
    expect((await one("SELECT expires_on::text AS e FROM client_document WHERE document_id = $1", [added.document_id])).e).toBe("2031-05-01");
    expect(await names()).toEqual(["lease.pdf"]);

    const lease = await paperOf("lease.pdf");
    await papers.dismiss(c, { clientId, attachmentId: lease.email_attachment_id, ...reader() });
    expect(await names()).toEqual([]);
    // The same bytes in a later email are not proposed again.
    await mail(await thread(`client:${clientId}`), [{ name: "lease copy.pdf", bytes: "lease.pdf" }]);
    expect(await names()).toEqual([]);
    await expect(papers.dismiss(c, { clientId, attachmentId: lease.email_attachment_id, ...reader() })).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
  });
});
