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
 *     bytes. Who wrote is for a reader who may open the email;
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
  const names = async (as = userId) => (await papers.list(c, { clientId, actor: { user_id: as }, readsMail: true })).map((p) => p.filename);
  const paperOf = async (name) => (await papers.list(c, { clientId, actor: { user_id: userId }, readsMail: true })).find((p) => p.filename === name);
  let seq = 0;

  const thread = async (entityRef = null) => (await one(
    "INSERT INTO email_thread (email_connection_id, thread_key, subject, entity_ref, visibility) VALUES ($1, $2, 'Our papers', $3, 'PRIVATE') RETURNING email_thread_id",
    [connectionId, `papers-${stamp}-${(seq += 1)}`, entityRef],
  )).email_thread_id;

  /** One email, and its files stored as the mailbox sync stores them. */
  async function mail(threadId, files, { direction = "IN", messageId = null } = {}) {
    const m = await one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, direction, folder, from_address, from_name, subject, message_id_header, external_message_id, received_at)
       VALUES ($1, $2, $3, $4, 'awa@example.test', 'Awa Ngono', 'Our papers', $5::text, COALESCE($5::text, gen_random_uuid()::text), now() + ($6 || ' seconds')::interval)
       RETURNING email_message_id`,
      [threadId, connectionId, direction, direction === "OUT" ? "SENT" : "INBOX", messageId, seq += 1],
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
    const user = (n) => one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id", [`${n}-${stamp}@example.test`, n]);
    userId = (await user("Reader")).user_id;
    stranger = (await user("Colleague")).user_id;
    connectionId = (await one(
      "INSERT INTO email_connection (email_address, owner_user_id, kind) VALUES ($1, $2, 'PERSONAL') RETURNING email_connection_id",
      [`papers-${stamp}@example.test`, userId],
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

  afterAll(async () => {
    if (!c) return;
    if (clientId) {
      const ref = `client:${clientId}`;
      await c.query("DELETE FROM compliance_doc_request WHERE entity_ref = $1", [ref]);
      await c.query("DELETE FROM compliance_flag WHERE entity_ref = $1", [ref]);
      await c.query("DELETE FROM portal_notify_outbox WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_request WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_document WHERE client_id = $1", [clientId]);
      await c.query("UPDATE lead SET client_id = NULL WHERE client_id = $1", [clientId]);
    }
    const docs = (await c.query(
      "SELECT a.vault_id FROM email_attachment a JOIN email_message m USING (email_message_id) WHERE m.email_connection_id = $1", [connectionId],
    )).rows.map((r) => r.vault_id);
    await c.query("DELETE FROM email_attachment WHERE email_message_id IN (SELECT email_message_id FROM email_message WHERE email_connection_id = $1)", [connectionId]);
    await c.query("DELETE FROM email_connection WHERE email_connection_id = $1", [connectionId]);
    await c.query("DELETE FROM document_vault WHERE doc_id = ANY($1::uuid[])", [docs]);
    await c.query("DELETE FROM party_document_type WHERE document_type_id = ANY($1::uuid[])", [Object.values(types || {})]);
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

  test("whoever may not open the email sees the file, and nothing of the email", async () => {
    const seen = async (as, readsMail) => (await papers.list(c, { clientId, actor: { user_id: as }, readsMail })).find((p) => p.filename === "lease.pdf");
    expect((await seen(stranger, true)).email).toBeNull();
    expect((await seen(userId, false)).email).toBeNull();
    expect(JSON.stringify(await seen(stranger, true))).not.toMatch(/Awa|Our papers/);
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
    const added = await papers.match(c, { clientId, attachmentId: own.email_attachment_id, input: { document_type_id: types.OWNERSHIP, expires_on: "2031-05-01" }, actor: {} });
    expect(added.completed).toBe(false);
    expect((await one("SELECT expires_on::text AS e FROM client_document WHERE document_id = $1", [added.document_id])).e).toBe("2031-05-01");
    expect(await names()).toEqual(["lease.pdf"]);

    const lease = await paperOf("lease.pdf");
    await papers.dismiss(c, { clientId, attachmentId: lease.email_attachment_id, actor: {} });
    expect(await names()).toEqual([]);
    // The same bytes in a later email are not proposed again.
    await mail((await one("SELECT email_thread_id FROM email_thread WHERE entity_ref = $1 LIMIT 1", [`client:${clientId}`])).email_thread_id, [{ name: "lease copy.pdf", bytes: "lease.pdf" }]);
    expect(await names()).toEqual([]);
    await expect(papers.dismiss(c, { clientId, attachmentId: lease.email_attachment_id, actor: {} })).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
  });
});
