"use strict";

/**
 * Compliance Flags you can act on, against a real schema (Vault › Compliance
 * Flags redesign, 09/12/2026):
 *
 *   - the board reads a client's gaps as ONE card, under the client's name, each
 *     flag titled by its document ("Business Licence / RCCM", "Missing"), never
 *     as `party.doc_missing · client:<uuid>`;
 *   - Waive needs a reason and STAYS waived: the engine's next sync does not
 *     raise the flag again (Resolve was undone by it), and revoking brings it
 *     back;
 *   - a request recorded with its Message-ID recognises the reply, turns the
 *     attachment into a suggestion matched to the document asked for, and
 *     approving it files a VERIFIED client document and clears the flag.
 *
 * The email itself is not sent here (that is the outbox's, tested on its
 * own): the request is recorded as the outbox would have queued it, and the
 * reply is written as the mailbox sync would have stored it.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant (search_path =
 * the tenant schema); self-skips otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Compliance flags: one card, a waiver that holds, a request answered by email", () => {
  let pool;
  let c;
  let clientId;
  let connectionId;
  const stamp = Date.now();
  const flags = require("../../src/modules/vault/compliance_flag/compliance_flag.service");
  const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");
  const intake = require("../../src/modules/vault/compliance_flag/compliance_request.intake");
  const compliance = require("../../src/modules/master/compliance/compliance.service");
  const vault = require("../../src/modules/vault/document_vault/document_vault.service");
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = () => `client:${clientId}`;
  const cardOf = async () => (await flags.board(c, { q: `Flags trial ${stamp}` })).cards.find((k) => k.entity_ref === ref());

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    clientId = (
      await one(
        "INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id",
        [`Flags trial ${stamp}`],
      )
    ).client_id;
    await c.query("INSERT INTO client_contact (client_id, name, email, is_primary) VALUES ($1, 'Awa Ngono', 'awa@example.test', true)", [clientId]);
    connectionId = (await one("INSERT INTO email_connection (email_address) VALUES ($1) RETURNING email_connection_id", [`compliance-${stamp}@example.test`])).email_connection_id;
    await compliance.sync(c, { kind: "client", partyId: clientId });
  });

  afterAll(async () => {
    if (!c) return;
    if (clientId) {
      await c.query("DELETE FROM compliance_doc_request WHERE entity_ref = $1", [ref()]);
      await c.query("DELETE FROM compliance_waiver WHERE entity_ref = $1", [ref()]);
      await c.query("DELETE FROM compliance_flag WHERE entity_ref = $1", [ref()]);
      await c.query("DELETE FROM client_request WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_document WHERE client_id = $1", [clientId]);
    }
    if (connectionId) {
      await c.query("DELETE FROM email_attachment WHERE email_message_id IN (SELECT email_message_id FROM email_message WHERE email_connection_id = $1)", [connectionId]);
      await c.query("DELETE FROM email_connection WHERE email_connection_id = $1", [connectionId]);
    }
    if (clientId) {
      await c.query("DELETE FROM document_vault WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_contact WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_master WHERE client_id = $1", [clientId]);
    }
    c.release();
    await pool.end();
  });

  test("the board shows the client as one card, by name, with each document in words", async () => {
    const card = await cardOf();
    expect(card).toBeTruthy();
    expect(card.name).toBe(`Flags trial ${stamp}`);
    expect(card.url).toBe(`/master/clients?focus=${clientId}`);
    const rccm = card.flags.find((f) => f.title === "Business Licence / RCCM");
    expect(rccm).toEqual(expect.objectContaining({ problem: "Missing", action: "document" }));
    expect(rccm.document_type_id).toBeTruthy();
    // No rule key and no record reference is shown as a title.
    for (const f of card.flags) {
      expect(f.title).not.toMatch(/party\.|client:/);
    }
  });

  test("Waive needs a reason, holds through the next sync, and comes back when revoked", async () => {
    const card = await cardOf();
    const niu = card.flags.find((f) => /Taxpayer/.test(f.title));
    expect(niu).toBeTruthy();

    await expect(flags.waive(c, { id: niu.flag_id, reason: "  ", actor: {} })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    const out = await flags.waive(c, { id: niu.flag_id, reason: "Exempt: registered abroad", actor: {} });
    expect(out.waiver.reason).toBe("Exempt: registered abroad");

    // The engine recomputes, as opening the 360 does. Resolve was undone here.
    await compliance.sync(c, { kind: "client", partyId: clientId });
    expect((await cardOf()).flags.some((f) => /Taxpayer/.test(f.title))).toBe(false);

    const listed = (await flags.waivers(c, {})).rows.find((w) => w.waiver_id === out.waiver.waiver_id);
    expect(listed).toEqual(expect.objectContaining({ name: `Flags trial ${stamp}`, reason: "Exempt: registered abroad" }));

    await flags.revokeWaiver(c, { id: out.waiver.waiver_id, actor: {} });
    expect((await cardOf()).flags.some((f) => /Taxpayer/.test(f.title))).toBe(true);
  });

  test("a reply to the request becomes a suggestion, and approving it files the document and clears the flag", async () => {
    const rccm = await one("SELECT document_type_id, name FROM party_document_type WHERE code = 'BUSINESS_LICENSE'");
    const options = await requests.options(c, { kind: "client", partyId: clientId });
    expect(options.contacts.map((p) => p.email)).toContain("awa@example.test");
    expect(options.documents.map((x) => x.document_type_id)).toContain(rccm.document_type_id);

    // What Request does on the tenant schema, around the outbox's queue.
    const input = {
      document_type_ids: [rccm.document_type_id], connection_id: connectionId,
      to: ["awa@example.test", "someone.new@example.test"], cc: [], language: "fr",
    };
    const plan = await requests.prepareRequest(c, { kind: "client", partyId: clientId, input });
    expect(plan.email.subject).toBe(`Documents requis : Flags trial ${stamp}`);
    expect(plan.email.text).toContain(`- ${rccm.name}`);
    const messageId = `<request-${stamp}@example.test>`;
    // Saved first (nothing queued yet), then recorded with what the outbox returned.
    const row = await requests.saveRequest(c, { plan, input, actor: {} });
    const saved = await requests.recordRequest(c, {
      plan, requestId: row.request_id, input, actor: {},
      queued: { message_id_header: messageId, from_address: `compliance-${stamp}@example.test`, release_at: new Date(), undo_seconds: 0 },
    });
    expect(saved.request_id).toBe(row.request_id);
    expect(await one("SELECT message_ids, from_address::text AS from_address FROM compliance_doc_request WHERE request_id = $1", [row.request_id]))
      .toEqual({ message_ids: [messageId], from_address: `compliance-${stamp}@example.test` });
    // The portal half: the RCCM is open for the client there too.
    expect(saved.portal_requests + (await one(
      "SELECT count(*)::int AS n FROM client_request WHERE client_id = $1 AND party_document_type_id = $2 AND status = 'OPEN'",
      [clientId, rccm.document_type_id],
    )).n).toBeGreaterThan(0);
    expect((await cardOf()).flags.find((f) => f.document_type_id === rccm.document_type_id).requested).toBe(true);

    // The client answers, with the scan attached, as the sync would store it.
    const thread = await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject) VALUES ($1, $2, 'Documents requis') RETURNING email_thread_id",
      [connectionId, `thread-${stamp}`],
    );
    const msg = await one(
      `INSERT INTO email_message (email_thread_id, email_connection_id, direction, from_address, subject, in_reply_to, references_header)
       VALUES ($1, $2, 'IN', 'awa@example.test', 'Re: Documents requis', $3, ARRAY[$3]) RETURNING email_message_id`,
      [thread.email_thread_id, connectionId, messageId],
    );
    const buffer = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "latin1");
    const doc = await vault.createDocument(c, {
      entityRef: `email_message:${msg.email_message_id}`, docType: "EMAIL_ATTACHMENT", clientId,
      file: { buffer, originalname: "rccm-2026.pdf", mimetype: "application/pdf", size: buffer.length },
      originalName: "rccm-2026.pdf", sniff: true, status: "PENDING", slug: "citenant", actor: {},
    });
    await c.query(
      "INSERT INTO email_attachment (email_message_id, vault_id, filename, content_type, size_bytes) VALUES ($1, $2, 'rccm-2026.pdf', 'application/pdf', $3)",
      [msg.email_message_id, doc.doc_id, buffer.length],
    );

    const got = await intake.onInbound(c, {
      messageId: msg.email_message_id, threadId: thread.email_thread_id, inReplyTo: messageId, references: [messageId], from: "awa@example.test",
    });
    expect(got).toEqual({ request_id: saved.request_id, received: 1 });
    // The conversation now belongs to the client in the inbox.
    expect((await one("SELECT entity_ref FROM email_thread WHERE email_thread_id = $1", [thread.email_thread_id])).entity_ref).toBe(ref());

    const card = await cardOf();
    expect(card.received).toHaveLength(1);
    expect(card.received[0]).toEqual(expect.objectContaining({ filename: "rccm-2026.pdf", suggested_document_type_id: rccm.document_type_id }));

    // Approve without the expiry the type is filed with: refused, in words.
    await expect(requests.approve(c, { receivedId: card.received[0].received_id, input: { document_type_id: rccm.document_type_id }, actor: {} }))
      .rejects.toMatchObject({ code: "ACCEPT_FIELDS_REQUIRED" });
    const approved = await requests.approve(c, {
      receivedId: card.received[0].received_id,
      input: { document_type_id: rccm.document_type_id, document: { expires_on: "2031-01-15", issuing_authority: "Greffe de Douala" } },
      actor: {},
    });
    expect(approved.document_name).toBe(rccm.name);

    const filed = await one(
      "SELECT verification_status, vault_id FROM client_document WHERE client_id = $1 AND document_type_id = $2",
      [clientId, rccm.document_type_id],
    );
    expect(filed).toEqual({ verification_status: "VERIFIED", vault_id: doc.doc_id });
    const after = await cardOf();
    expect(after.flags.some((f) => f.document_type_id === rccm.document_type_id && f.problem === "Missing")).toBe(false);
    expect(after.received).toHaveLength(0);
    // The portal request for the same document is closed, not left for the client to answer.
    expect((await one(
      "SELECT count(*)::int AS n FROM client_request WHERE client_id = $1 AND party_document_type_id = $2 AND status = 'OPEN'",
      [clientId, rccm.document_type_id],
    )).n).toBe(0);
  });
});
