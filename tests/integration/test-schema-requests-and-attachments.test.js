"use strict";

/**
 * Two things that failed only in TEST, against the real LIVE and TEST schemas
 * of a provisioned tenant (tracker rows DOC-07 and DOC-12, 10/12/2026). Mocked
 * tests passed both; the faults were a foreign key and a lookup in the wrong
 * schema, which only a real database shows.
 *
 *   DOC-07  A document request from Compliance Flags is saved in TEST although
 *           its mailbox lives in LIVE (15140 dropped the foreign key), its
 *           email is queued on LIVE marked as a test, and a request whose
 *           email cannot be queued leaves no row behind.
 *
 *   DOC-12  A document vaulted in TEST (what "send by email" renders there) is
 *           attached to a LIVE draft as a staged copy, so the test send
 *           carries the file; a LIVE document is referenced as it always was,
 *           with nothing copied.
 *
 * One connection, re-pinned between the schemas the way `req.tenantDb` /
 * `req.identityDb` do it, one call after the other. Each test is one
 * transaction, rolled back, except the full Request: a request is not one
 * transaction in production either (the outbox treats its event and signature
 * as best effort, and a failure there must not undo the queue), so that test
 * runs as production does and removes what it wrote.
 *
 * Runs only with DATABASE_URL pointing at a provisioned tenant; self-skips
 * otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("TEST requests and attachments across the LIVE and TEST schemas (real schema)", () => {
  let pool;
  let c;
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const slug = process.env.TEST_TENANT_SLUG || "citenant";
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  let inTx = false;
  const pinTo = (schema) => c.query(`SET ${inTx ? "LOCAL " : ""}search_path = ${schema}, public`);
  // The shape of req.tenantDb / req.identityDb for a request made in TEST.
  const db = {
    env: "sandbox",
    tenantDb: async (fn) => { await pinTo("sandbox"); try { return await fn(c); } finally { await pinTo("live"); } },
    identityDb: async (fn) => { await pinTo("live"); return fn(c); },
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    inTx = true;
    await pinTo("live");
  });
  afterEach(async () => {
    if (inTx) await c.query("ROLLBACK");
    inTx = false;
    await pinTo("live");
  });

  /** A client and a document type in TEST, a mailbox in LIVE only. */
  async function fixture() {
    await pinTo("sandbox");
    const clientId = (await one(
      "INSERT INTO client_master (name, legal_name, country_code) VALUES ($1, $1, 'CM') RETURNING client_id",
      [`Test schema trial ${stamp}`],
    )).client_id;
    const typeId = (await one(
      "INSERT INTO party_document_type (code, name, applies_to) VALUES ($1, 'Trial Licence', 'CLIENT') RETURNING document_type_id",
      [`TRIAL_${stamp}`],
    )).document_type_id;
    await pinTo("live");
    const connectionId = (await one(
      "INSERT INTO email_connection (email_address) VALUES ($1) RETURNING email_connection_id",
      [`requests-${stamp}@example.test`],
    )).email_connection_id;
    return { clientId, typeId, connectionId };
  }

  test("15140: the request table has no foreign key to a mailbox, in either schema", async () => {
    for (const schema of ["live", "sandbox"]) {
      const { n } = await one(
        `SELECT count(*)::int AS n
           FROM pg_constraint k
           JOIN pg_class t ON t.oid = k.conrelid
           JOIN pg_namespace s ON s.oid = t.relnamespace
           JOIN pg_class r ON r.oid = k.confrelid
          WHERE s.nspname = $1 AND t.relname = 'compliance_doc_request' AND r.relname = 'email_connection' AND k.contype = 'f'`,
        [schema],
      );
      expect({ schema, n }).toEqual({ schema, n: 0 });
    }
  });

  test("DOC-07: a request made in TEST is saved in TEST, and its email is queued on LIVE as a test", async () => {
    const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");
    // As production runs it: no transaction around the whole request.
    await c.query("ROLLBACK");
    inTx = false;
    const { clientId, typeId, connectionId } = await fixture();
    try {
      await requestedInTest(requests, { clientId, typeId, connectionId });
    } finally {
      await pinTo("sandbox");
      await c.query("DELETE FROM compliance_doc_request WHERE entity_ref = $1", [`client:${clientId}`]);
      await c.query("DELETE FROM client_request WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM client_master WHERE client_id = $1", [clientId]);
      await c.query("DELETE FROM party_document_type WHERE document_type_id = $1", [typeId]);
      await pinTo("live");
      await c.query("DELETE FROM email_send_queue WHERE email_connection_id = $1", [connectionId]);
      await c.query("DELETE FROM email_connection WHERE email_connection_id = $1", [connectionId]);
    }
  });

  async function requestedInTest(requests, { clientId, typeId, connectionId }) {
    const out = await requests.request(db, {
      kind: "client", partyId: clientId, env: "sandbox", slug, actor: {},
      input: { document_type_ids: [typeId], connection_id: connectionId, to: ["awa@example.test"], cc: [], language: "en" },
    });
    expect(out.test_mode).toBe(true);

    await pinTo("sandbox");
    const saved = await one(
      "SELECT email_connection_id, from_address::text AS from_address, message_ids FROM compliance_doc_request WHERE request_id = $1",
      [out.request_id],
    );
    expect(saved.email_connection_id).toBe(connectionId);
    expect(saved.from_address).toBe(`requests-${stamp}@example.test`);
    expect(saved.message_ids).toHaveLength(1);

    await pinTo("live");
    const queued = await one(
      "SELECT payload FROM email_send_queue WHERE email_connection_id = $1 ORDER BY created_at DESC LIMIT 1",
      [connectionId],
    );
    expect(queued.payload.testMode).toBe(true);
    expect(queued.payload.messageId).toBe(saved.message_ids[0]);
    // Nothing of the request was written to LIVE.
    expect((await one("SELECT count(*)::int AS n FROM compliance_doc_request WHERE request_id = $1", [out.request_id])).n).toBe(0);
  }

  test("DOC-07: a request whose email cannot be queued leaves nothing behind", async () => {
    const requests = require("../../src/modules/vault/compliance_flag/compliance_request.service");
    const { clientId, typeId } = await fixture();
    const gone = "00000000-0000-4000-8000-000000000001"; // no such mailbox
    await expect(requests.request(db, {
      kind: "client", partyId: clientId, env: "sandbox", slug, actor: {},
      input: { document_type_ids: [typeId], connection_id: gone, to: ["awa@example.test"], cc: [], language: "en" },
    })).rejects.toMatchObject({ code: "NOT_FOUND" });

    await pinTo("sandbox");
    expect((await one("SELECT count(*)::int AS n FROM compliance_doc_request WHERE entity_ref = $1", [`client:${clientId}`])).n).toBe(0);
    await pinTo("live");
    expect((await one("SELECT count(*)::int AS n FROM email_send_queue WHERE email_connection_id = $1", [gone])).n).toBe(0);
  });

  /** A person in LIVE and a draft of theirs. */
  async function draftOwner() {
    const userId = (await one(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Draft Person', 'x', 'ACTIVE') RETURNING user_id",
      [`drafts-${stamp}@example.test`],
    )).user_id;
    const outbox = require("../../src/modules/mail/mail/outbox.service");
    const draft = await outbox.saveDraft(c, { user_id: userId }, { subject: "Payslip" });
    return { actor: { user_id: userId, is_ceo: true }, draftId: draft.email_draft_id };
  }
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "latin1");
  const vaultPdf = async (entityRef) => require("../../src/modules/vault/document_vault/document_vault.service").createDocument(c, {
    entityRef, docType: "PAYSLIP", file: { buffer: pdf, originalname: "PS-TRIAL.pdf", mimetype: "application/pdf", size: pdf.length },
    originalName: "PS-TRIAL.pdf", sniff: true, slug, actor: {},
  });

  test("DOC-12: a document vaulted in TEST is attached to the LIVE draft as a staged copy", async () => {
    const attachments = require("../../src/modules/mail/mail/attachment.service");
    const { actor, draftId } = await draftOwner();
    await pinTo("sandbox");
    const testDoc = await vaultPdf(`payslip:trial-${stamp}`);
    await pinTo("live");

    const got = await attachments.readTestDocument(db, actor, testDoc.doc_id);
    expect(got && got.buffer.equals(pdf)).toBe(true);
    const row = await db.identityDb((x) => attachments.fromTestVault(x, actor, { email_draft_id: draftId, vault_id: testDoc.doc_id, filename: "PS-TRIAL.pdf", slug }, got));

    expect(row.filename).toBe("PS-TRIAL.pdf");
    expect(row.vault_id).not.toBe(testDoc.doc_id);
    const copy = await one("SELECT entity_ref, content_hash FROM document_vault WHERE doc_id = $1", [row.vault_id]);
    expect(copy.entity_ref).toBe(`email_draft:${draftId}`);
    const listed = await attachments.list(c, actor, draftId);
    expect(listed.attachments.map((a) => a.vault_id)).toEqual([row.vault_id]);
  });

  test("DOC-12: LIVE references the same vault_id and copies nothing", async () => {
    const attachments = require("../../src/modules/mail/mail/attachment.service");
    const { actor, draftId } = await draftOwner();
    const liveDoc = await vaultPdf(`payslip:trial-live-${stamp}`);
    const before = (await one("SELECT count(*)::int AS n FROM document_vault")).n;

    // In LIVE the TEST read never happens; in TEST an id found in LIVE takes the same path.
    expect(await attachments.readTestDocument({ ...db, env: "live" }, actor, liveDoc.doc_id)).toBeNull();
    expect(await attachments.readTestDocument(db, actor, liveDoc.doc_id)).toBeNull();
    const row = await attachments.fromVault(c, actor, { email_draft_id: draftId, vault_id: liveDoc.doc_id, filename: "PS-TRIAL.pdf" });

    expect(row.vault_id).toBe(liveDoc.doc_id);
    expect((await one("SELECT count(*)::int AS n FROM document_vault")).n).toBe(before);
  });
});
