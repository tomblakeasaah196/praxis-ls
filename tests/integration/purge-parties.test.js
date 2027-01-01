"use strict";
/**
 * Purging test clients, suppliers and leads (PRG-07), against the real
 * platform and tenant databases, through the whole console flow: request ->
 * the CEO approves on the emailed link -> code -> password + code -> run.
 *
 *   - a client with contacts, an alias, a verified domain, portal access, a
 *     lead, an operation file with a costing and a quotation, a Library
 *     document and a linked email thread sealed in the mail archive: under
 *     "delete their emails too" everything goes and the archive row is only
 *     detached; under "keep the emails, unlink them" the mail stays, unlinked
 *   - a company that is both client and supplier, taken in one request
 *   - a lead that goes with its client is logged, not removed twice
 *   - rows keyed by several columns (portal chat read markers, people told
 *     about the client's updates, portal update settings, read marks and
 *     labels on its emails) go too, and the preview names them in plain words
 *   - both sides of a company in one request: the link between them is not
 *     shown as kept, and the supplier side's own email goes with the choice
 *   - a request with one blocked item names it and cannot be sent
 *   - a failure in the second item rolls the whole request back
 *
 * Mail is captured, not sent. Needs the CI migrations job's databases, like
 * purge-console.test.js. This suite COMMITS; what it creates it purges.
 */
const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID && !!process.env.TENANT_DB_SUPERUSER;
const d = hasDb ? describe : describe.skip;

const mockSent = [];
jest.mock("../../src/services/platform/platform-mail.service", () => ({
  send: jest.fn(async (msg) => {
    mockSent.push(msg);
    return { ok: true };
  }),
  transportFrom: jest.fn(),
}));
const sent = mockSent;

d("purge test clients, suppliers and leads (real Postgres)", () => {
  const SLUG = "citenant";
  const PASSWORD = "Purge-party-password-1";
  const entityId = process.env.TEST_ENTITY_ID;
  const tag = Math.random().toString(36).slice(2, 8);
  let pool;
  let platformDb;
  let service;
  let executor;
  let archiveChain;
  let ingestHooks;
  let passwordHash;
  let adminId;
  const admins = [];
  let ceoUserId;
  let ceoEmail;
  let connectionId;
  let staffId;
  let labelId;

  // A code is limited to five per admin per quarter hour: one admin per purge.
  const newAdmin = async () => {
    const { rows: [admin] } = await platformDb.query(
      `INSERT INTO platform.platform_user (email, full_name, password_hash, role, is_active)
       VALUES ($1, 'Purge Party Admin', $2, 'PLATFORM_ROOT_ADMIN', true) RETURNING platform_user_id`,
      [`purge-party-admin-${tag}-${admins.length}@example.test`, passwordHash],
    );
    adminId = admin.platform_user_id;
    admins.push(adminId);
  };

  const tokenFrom = (msg) => (String(msg.text).match(/purge\/approve\/([A-Za-z0-9_-]{20,})/) || [])[1];
  const codeFrom = (msg) => (String(msg.text).match(/\b(\d{6})\b/) || [])[1];
  const exists = async (table, pk, id) => (await pool.query(`SELECT 1 FROM ${table} WHERE ${pk} = $1`, [id])).rowCount > 0;
  const uniq = () => `${tag}-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    platformDb = require("../../src/services/platform/db");
    service = require("../../src/services/platform/purge/purge.service");
    executor = require("../../src/services/platform/purge/execute");
    archiveChain = require("../../src/modules/mail/triage/archive-chain");
    ingestHooks = require("../../src/modules/mail/triage/ingest-hooks");
    passwordHash = await require("argon2").hash(PASSWORD);
    await newAdmin();

    const { rows: ceos } = await pool.query(
      `SELECT u.user_id, u.email FROM app_user u JOIN user_role ur ON ur.user_id = u.user_id
         JOIN role r ON r.role_id = ur.role_id WHERE r.code = 'CEO' AND u.status = 'ACTIVE'
        ORDER BY u.created_at ASC LIMIT 1`,
    );
    if (ceos[0]) {
      ceoEmail = ceos[0].email;
    } else {
      const { rows: [u] } = await pool.query(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Test Ceo', 'x', 'ACTIVE') RETURNING user_id, email",
        [`ceo-party-${tag}@example.test`],
      );
      await pool.query("INSERT INTO user_role (user_id, role_id) SELECT $1, role_id FROM role WHERE code = 'CEO'", [u.user_id]);
      ceoUserId = u.user_id;
      ceoEmail = u.email;
    }
    const { rows: [conn] } = await pool.query(
      "INSERT INTO email_connection (email_address, kind, provider, status) VALUES ($1, 'SHARED', 'imap_smtp', 'CONNECTED') RETURNING email_connection_id",
      [`desk-${tag}@example.test`],
    );
    connectionId = conn.email_connection_id;
    // A colleague who follows the client's updates and reads its email.
    const { rows: [staff] } = await pool.query(
      "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Desk Testperson', 'x', 'ACTIVE') RETURNING user_id",
      [`desk-person-${tag}@example.test`],
    );
    staffId = staff.user_id;
    const { rows: [label] } = await pool.query(
      "INSERT INTO email_label (name, owner_user_id) VALUES ('Rates', $1) RETURNING email_label_id",
      [staffId],
    );
    labelId = label.email_label_id;
  });

  afterAll(async () => {
    if (labelId) await pool.query("DELETE FROM email_label WHERE email_label_id = $1", [labelId]).catch(() => {});
    if (staffId) await pool.query("DELETE FROM app_user WHERE user_id = $1", [staffId]).catch(() => {});
    if (ceoUserId) {
      await pool.query("DELETE FROM user_role WHERE user_id = $1", [ceoUserId]).catch(() => {});
      await pool.query("DELETE FROM app_user WHERE user_id = $1", [ceoUserId]).catch(() => {});
    }
    for (const id of admins) {
      await platformDb.query("UPDATE platform.platform_user SET is_active = false WHERE platform_user_id = $1", [id]).catch(() => {});
    }
    if (pool) await pool.end();
    if (platformDb) await platformDb.close();
  });

  /** Run `fn` in a committed transaction. */
  async function tx(fn) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const out = await fn(c);
      await c.query("COMMIT");
      return out;
    } catch (err) {
      await c.query("ROLLBACK");
      throw err;
    } finally {
      c.release();
    }
  }

  /**
   * A test client with everything the owner listed hanging off it, and one
   * email thread bound to it whose message is sealed in the mail archive.
   */
  async function client(name = `Testing Freight ${uniq()} SARL`) {
    return tx(async (c) => {
      const u = uniq();
      const { rows: [cl] } = await c.query(
        "INSERT INTO client_master (name, legal_name, email) VALUES ($1, $1, $2) RETURNING *",
        [name, `accounts-${u}@example.test`],
      );
      const id = cl.client_id;
      const one = async (sql, params) => (await c.query(sql, params)).rows[0];
      const contact = await one("INSERT INTO client_contact (client_id, name) VALUES ($1, 'Ada Testperson') RETURNING *", [id]);
      const alias = await one("INSERT INTO party_alias (party_kind, party_id, alias) VALUES ('client', $1, $2) RETURNING *", [id, `TF ${u}`]);
      const domain = await one(
        "INSERT INTO party_verified_domain (party_kind, party_id, domain, source) VALUES ('CLIENT', $1, $2, 'ADMIN_VERIFIED') RETURNING *",
        [id, `tf-${u}.example.test`],
      );
      const portalEmail = `portal-${u}@example.test`;
      const access = await one("INSERT INTO portal_access (client_id, subject_email, portal) VALUES ($1, $2, 'CLIENT') RETURNING *", [id, portalEmail]);
      const portalUser = await one("INSERT INTO portal_user (email, password_hash) VALUES ($1, 'x') RETURNING *", [portalEmail]);
      const lead = await one("INSERT INTO lead (company_name, client_id) VALUES ($1, $2) RETURNING *", [`${name} prospect`, id]);
      const activity = await one("INSERT INTO lead_activity (lead_id, kind, body) VALUES ($1, 'CALL', 'Called about rates') RETURNING *", [lead.lead_id]);
      const file = await one("INSERT INTO dossier (ref, entity_id, status, client_id) VALUES ($1, $2, 'OPEN', $3) RETURNING *", [`PP-${u}`, entityId, id]);
      const costing = await one("INSERT INTO costing (dossier_id, doc_number) VALUES ($1, $2) RETURNING *", [file.dossier_id, `CST-PP-${u}`]);
      const quote = await one(
        "INSERT INTO quotation (doc_number, entity_id, dossier_id, costing_id, client_id, lead_id, status) VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT') RETURNING *",
        [`QT-PP-${u}`, entityId, file.dossier_id, costing.costing_id, id, lead.lead_id],
      );
      const doc = await one(
        "INSERT INTO document_vault (storage_path, client_id, original_name) VALUES ($1, $2, 'kyc.pdf') RETURNING *",
        [`pending://purge-party/${u}/kyc.pdf`, id],
      );
      const note = await one("INSERT INTO notification (title, entity_ref) VALUES ('Follow up', $1) RETURNING *", [`client:${id}`]);

      // The email: a thread bound to the client, one message, sealed, with an
      // attachment the Library filed under the client.
      const thread = await one(
        "INSERT INTO email_thread (email_connection_id, thread_key, subject, entity_ref) VALUES ($1, $2, 'Rates for June', $3) RETURNING *",
        [connectionId, `thread-${u}`, `client:${id}`],
      );
      const message = await one(
        `INSERT INTO email_message (email_thread_id, email_connection_id, direction, from_address, subject, body_text)
         VALUES ($1, $2, 'IN', $3, 'Rates for June', 'Please quote') RETURNING *`,
        [thread.email_thread_id, connectionId, `accounts-${u}@example.test`],
      );
      const mailFile = await one(
        "INSERT INTO document_vault (storage_path, client_id, original_name) VALUES ($1, $2, 'rates.xlsx') RETURNING *",
        [`pending://purge-party/${u}/rates.xlsx`, id],
      );
      const attachment = await one(
        "INSERT INTO email_attachment (email_message_id, vault_id, filename) VALUES ($1, $2, 'rates.xlsx') RETURNING *",
        [message.email_message_id, mailFile.doc_id],
      );
      // A certified copy of that email (15785): the same words, on paper.
      const copyFile = await one("INSERT INTO document_vault (storage_path, original_name) VALUES ($1, 'copy.pdf') RETURNING *", [`pending://purge-party/${u}/copy.pdf`]);
      const copy = await one(
        `INSERT INTO email_certified_copy (verify_code, email_thread_id, message_ids, emails_total, language, issued_by_name, document_vault_id)
         VALUES ($1, $2, ARRAY[$3]::uuid[], 1, 'en', 'Test Staff', $4) RETURNING *`,
        [require("../../src/services/signatures/tokens").mintVerifyCode(), thread.email_thread_id, message.email_message_id, copyFile.doc_id],
      );
      await ingestHooks.appendToArchive(c, { messageId: message.email_message_id, message });
      const { rows: [sealed] } = await c.query("SELECT * FROM email_archive WHERE email_message_id = $1", [message.email_message_id]);

      // Rows keyed by several columns, as the client portal and the mailbox keep them.
      await c.query("INSERT INTO client_message_cursor (client_id, portal_user_id, thread_key, last_read_at) VALUES ($1, $2, 'general', now())", [id, portalUser.portal_user_id]);
      await c.query("INSERT INTO client_notify_person (client_id, user_id) VALUES ($1, $2)", [id, staffId]);
      await c.query("INSERT INTO portal_notify_setting (client_id, subject_email, language) VALUES ($1, $2, 'fr')", [id, portalEmail]);
      await c.query("INSERT INTO email_message_state (email_message_id, user_id, is_read) VALUES ($1, $2, true)", [message.email_message_id, staffId]);
      await c.query("INSERT INTO email_thread_label (email_thread_id, email_label_id) VALUES ($1, $2)", [thread.email_thread_id, labelId]);
      return { cl, id, contact, alias, domain, access, portalUser, portalEmail, lead, activity, file, costing, quote, doc, note, thread, message, mailFile, attachment, copy, copyFile, sealed };
    });
  }

  /** A quote request and the costing priced for it: no operation file yet, so only the request ties them. */
  async function quoteRequest({ leadId = null, clientId = null }) {
    return tx(async (c) => {
      const u = uniq();
      // A client's own request sits on a lead nobody linked to it.
      const lead = leadId || (await c.query("INSERT INTO lead (company_name) VALUES ($1) RETURNING lead_id", [`Testing Prospect ${u}`])).rows[0].lead_id;
      const { rows: [request] } = await c.query(
        "INSERT INTO quote_request (public_ref, title, lead_id, client_id) VALUES ($1, 'Two containers to Douala', $2, $3) RETURNING *",
        [`QR-PP-${u}`, lead, clientId],
      );
      const { rows: [costing] } = await c.query(
        "INSERT INTO costing (quote_request_id, doc_number) VALUES ($1, $2) RETURNING *",
        [request.quote_request_id, `CST-QR-${u}`],
      );
      return { request, costing };
    });
  }

  /** Request, CEO approval, code, run: returns the request and the run's answer. */
  async function purge(selection, reason = "Test data entered before go live.") {
    await newAdmin();
    sent.length = 0;
    const req = await service.createRequest(adminId, { slug: SLUG, ...selection, reason }, "127.0.0.1");
    const approval = sent.find((m) => [].concat(m.to).includes(ceoEmail));
    expect(approval).toBeTruthy();
    await service.decide(tokenFrom(approval), { decision: "approve", name: "Test Ceo" }, null);
    sent.length = 0;
    await service.sendCode(adminId, req.purge_id, null);
    const code = codeFrom(sent[0]);
    sent.length = 0;
    const done = await service.run(adminId, req.purge_id, { password: PASSWORD, code }, null);
    return { req, approval, done };
  }

  test("a client and everything connected to it goes, with its emails, and the mail archive still verifies", async () => {
    const f = await client();
    const preview = await service.preview(SLUG, { items: [{ type: "client", id: f.id }], mail: "delete" });
    expect(preview.kind).toBe("batch");
    expect(preview.blockers).toEqual([]);
    expect(preview.dry_run.ok).toBe(true);
    expect(preview.mail).toMatchObject({ choice: "delete", threads: 1, messages: 1, attachments: 1 });
    // Rows keyed by several columns are listed one by one, in plain words.
    const counts = preview.items[0].plan.counts;
    for (const t of ["client_message_cursor", "client_notify_person", "portal_notify_setting", "email_message_state", "email_thread_label"]) {
      expect([t, counts[t]]).toEqual([t, 1]);
    }
    expect(preview.labels.client_message_cursor).toEqual(["portal chat read marker", "portal chat read markers"]);
    expect(preview.items[0].plan.nodes.find((n) => n.table === "client_message_cursor").what).toBe("Portal chat read marker");

    const { req, approval, done } = await purge({ items: [{ type: "client", id: f.id }], mail: "delete" });
    expect(req.root_type).toBe("batch");
    expect(approval.text).toContain("Their emails are deleted too");
    expect(done.status).toBe("executed");
    expect(done.result.mirrored).toBe(true);

    for (const [table, pk, id] of [
      ["client_master", "client_id", f.id], ["client_contact", "contact_id", f.contact.contact_id],
      ["party_alias", "alias_id", f.alias.alias_id], ["party_verified_domain", "party_verified_domain_id", f.domain.party_verified_domain_id],
      ["portal_access", "portal_access_id", f.access.portal_access_id], ["portal_user", "portal_user_id", f.portalUser.portal_user_id],
      ["lead", "lead_id", f.lead.lead_id], ["lead_activity", "lead_activity_id", f.activity.lead_activity_id],
      ["dossier", "dossier_id", f.file.dossier_id], ["costing", "costing_id", f.costing.costing_id],
      ["quotation", "quotation_id", f.quote.quotation_id], ["document_vault", "doc_id", f.doc.doc_id],
      ["notification", "notification_id", f.note.notification_id],
      ["email_thread", "email_thread_id", f.thread.email_thread_id], ["email_message", "email_message_id", f.message.email_message_id],
      ["email_attachment", "email_attachment_id", f.attachment.email_attachment_id], ["document_vault", "doc_id", f.mailFile.doc_id],
      ["email_certified_copy", "email_certified_copy_id", f.copy.email_certified_copy_id], ["document_vault", "doc_id", f.copyFile.doc_id],
    ]) {
      expect([table, await exists(table, pk, id)]).toEqual([table, false]);
    }

    const gone = async (sql, params) => (await pool.query(sql, params)).rowCount === 0;
    expect(await gone("SELECT 1 FROM client_message_cursor WHERE client_id = $1", [f.id])).toBe(true);
    expect(await gone("SELECT 1 FROM client_notify_person WHERE client_id = $1", [f.id])).toBe(true);
    expect(await gone("SELECT 1 FROM portal_notify_setting WHERE client_id = $1", [f.id])).toBe(true);
    expect(await gone("SELECT 1 FROM email_message_state WHERE email_message_id = $1", [f.message.email_message_id])).toBe(true);
    expect(await gone("SELECT 1 FROM email_thread_label WHERE email_thread_id = $1", [f.thread.email_thread_id])).toBe(true);
    // The colleague and the label are someone else's: they stay.
    expect(await exists("app_user", "user_id", staffId)).toBe(true);
    expect(await exists("email_label", "email_label_id", labelId)).toBe(true);
    // The log keeps each such row whole.
    const { rows: [line] } = await pool.query("SELECT snapshot FROM purge_log WHERE purge_id = $1", [req.purge_id]);
    const cursor = line.snapshot.rows.find((r) => r.table === "client_message_cursor");
    expect(cursor.row).toMatchObject({ client_id: f.id, thread_key: "general" });

    // The sealed row stays, detached, with its hashes: the chain still verifies.
    const { rows: [sealed] } = await pool.query("SELECT * FROM email_archive WHERE email_archive_id = $1", [f.sealed.email_archive_id]);
    expect(sealed.email_message_id).toBeNull();
    expect(sealed.detached_at).toBeTruthy();
    expect(sealed.detached_by_purge).toBe(req.ref);
    expect(sealed.chain_hash).toBe(f.sealed.chain_hash);
    const { rows: chain } = await pool.query("SELECT seq, content_hash, chain_hash, prev_hash FROM email_archive ORDER BY seq");
    expect(archiveChain.verify(chain).ok).toBe(true);
    // And only a purge may detach: the app cannot, nor delete a sealed row.
    await expect(pool.query("DELETE FROM email_archive WHERE email_archive_id = $1", [f.sealed.email_archive_id])).rejects.toThrow(/append only/);

    const { rows: lines } = await pool.query("SELECT item, root_type, root_label FROM purge_log WHERE purge_id = $1", [req.purge_id]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ item: 0, root_type: "client" });
  });

  test("keep the emails, unlink them: the mail stays, linked to nothing deleted", async () => {
    const f = await client();
    const preview = await service.preview(SLUG, { items: [{ type: "client", id: f.id }], mail: "unlink" });
    expect(preview.mail).toMatchObject({ choice: "unlink", threads: 1, messages: 1, attachments: 1 });
    const { approval, done } = await purge({ items: [{ type: "client", id: f.id }], mail: "unlink" });
    expect(approval.text).toContain("Their emails are kept");
    expect(done.status).toBe("executed");

    expect(await exists("client_master", "client_id", f.id)).toBe(false);
    expect(await exists("document_vault", "doc_id", f.doc.doc_id)).toBe(false);
    const { rows: [thread] } = await pool.query("SELECT entity_ref FROM email_thread WHERE email_thread_id = $1", [f.thread.email_thread_id]);
    expect(thread.entity_ref).toBeNull();
    expect(await exists("email_message", "email_message_id", f.message.email_message_id)).toBe(true);
    expect(await exists("email_attachment", "email_attachment_id", f.attachment.email_attachment_id)).toBe(true);
    const { rows: [mailFile] } = await pool.query("SELECT client_id FROM document_vault WHERE doc_id = $1", [f.mailFile.doc_id]);
    expect(mailFile.client_id).toBeNull();
    const { rows: [sealed] } = await pool.query("SELECT email_message_id FROM email_archive WHERE email_archive_id = $1", [f.sealed.email_archive_id]);
    expect(sealed.email_message_id).toBe(f.message.email_message_id);
  });

  test("a company that is both client and supplier goes in one request, with a log line each", async () => {
    const f = await client();
    const sup = await tx(async (c) => {
      const { rows: [s] } = await c.query(
        "INSERT INTO supplier_master (name, legal_name, linked_client_id) VALUES ($1, $1, $2) RETURNING *",
        [f.cl.name, f.id],
      );
      await c.query("UPDATE client_master SET linked_supplier_id = $1 WHERE client_id = $2", [s.supplier_id, f.id]);
      const { rows: [sc] } = await c.query("INSERT INTO supplier_contact (supplier_id, name) VALUES ($1, 'Bo Testperson') RETURNING *", [s.supplier_id]);
      await c.query("INSERT INTO party_alias (party_kind, party_id, alias) VALUES ('supplier', $1, $2)", [s.supplier_id, `TFS ${uniq()}`]);
      // The supplier side has an email of its own.
      const { rows: [st] } = await c.query(
        "INSERT INTO email_thread (email_connection_id, thread_key, subject, entity_ref) VALUES ($1, $2, 'Supplier invoice', $3) RETURNING *",
        [connectionId, `thread-sup-${uniq()}`, `supplier:${s.supplier_id}`],
      );
      return { ...s, contact: sc, thread: st };
    });

    // The client's preview says the same company is also a supplier.
    const one = await service.preview(SLUG, { type: "client", id: f.id });
    const also = one.items[0].plan.candidates.find((x) => x.key === `supplier_master:${sup.supplier_id}`);
    expect(also).toMatchObject({ ticked: false, why: "the same company, as a supplier" });

    // With both sides ticked, the link between them is not "kept": both go.
    const both = await service.preview(SLUG, { items: [{ type: "supplier", id: sup.supplier_id }, { type: "client", id: f.id }], mail: "delete" });
    expect(both.blockers).toEqual([]);
    expect(both.dry_run.ok).toBe(true);
    for (const it of both.items) {
      expect(it.plan.unlink.filter((u) => u.table === "client_master" || u.table === "supplier_master")).toEqual([]);
    }
    // The email choice covers the supplier side's thread too.
    expect(both.mail).toMatchObject({ threads: 2 });

    const { req, done } = await purge({
      items: [{ type: "supplier", id: sup.supplier_id }, { type: "client", id: f.id }],
      mail: "delete",
    });
    expect(done.status).toBe("executed");
    expect(req.root_label).toBe("1 client and 1 supplier");
    expect(await exists("client_master", "client_id", f.id)).toBe(false);
    expect(await exists("supplier_master", "supplier_id", sup.supplier_id)).toBe(false);
    expect(await exists("supplier_contact", "contact_id", sup.contact.contact_id)).toBe(false);
    expect(await exists("email_thread", "email_thread_id", sup.thread.email_thread_id)).toBe(false);
    const { rows: lines } = await pool.query("SELECT item, root_type FROM purge_log WHERE purge_id = $1 ORDER BY item", [req.purge_id]);
    expect(lines.map((l) => l.root_type)).toEqual(["client", "supplier"]);
    const log = await service.getLog(req.purge_id);
    expect(log.lines).toHaveLength(2);
  });

  test("a lead ticked with its client is removed once, with the client, and still logged", async () => {
    const f = await client();
    const preview = await service.preview(SLUG, { items: [{ type: "lead", id: f.lead.lead_id }, { type: "client", id: f.id }] });
    const leadItem = preview.items.find((x) => x.type === "lead");
    expect(leadItem.covered_by).toMatch(/^Client /);
    const { req, done } = await purge({ items: [{ type: "lead", id: f.lead.lead_id }, { type: "client", id: f.id }] });
    expect(done.status).toBe("executed");
    expect(req.root_label).toBe("1 client and 1 lead");
    const { rows: lines } = await pool.query("SELECT item, root_type, root_label FROM purge_log WHERE purge_id = $1 ORDER BY item", [req.purge_id]);
    expect(lines).toHaveLength(2);
    expect(lines[1].root_label).toMatch(/removed with Client/);
  });

  // CLN-10 (tenant test, 31/12/2026): they were left behind, naming nobody.
  test("a lead goes with its quote requests and their costings, and leaves another lead's", async () => {
    const f = await client();
    const own = await quoteRequest({ leadId: f.lead.lead_id });
    const other = await client();
    const theirs = await quoteRequest({ leadId: other.lead.lead_id });
    const preview = await service.preview(SLUG, { items: [{ type: "lead", id: f.lead.lead_id }] });
    expect(preview.blockers).toEqual([]);
    expect(preview.items[0].plan.counts).toMatchObject({ quote_request: 1, costing: 1 });
    const { done } = await purge({ items: [{ type: "lead", id: f.lead.lead_id }] });
    expect(done.status).toBe("executed");
    const left = async (q) => [await exists("quote_request", "quote_request_id", q.request.quote_request_id), await exists("costing", "costing_id", q.costing.costing_id)];
    expect(await left(own)).toEqual([false, false]);
    expect(await left(theirs)).toEqual([true, true]);
    expect(await exists("client_master", "client_id", f.id)).toBe(true);
  });

  test("a client goes with its quote requests and their costings, those of its lead included", async () => {
    const f = await client();
    const direct = await quoteRequest({ clientId: f.id });
    const viaLead = await quoteRequest({ leadId: f.lead.lead_id });
    const { done } = await purge({ items: [{ type: "client", id: f.id }] });
    expect(done.status).toBe("executed");
    for (const q of [direct, viaLead]) {
      expect(await exists("quote_request", "quote_request_id", q.request.quote_request_id)).toBe(false);
      expect(await exists("costing", "costing_id", q.costing.costing_id)).toBe(false);
    }
  });

  test("a request with one blocked item names it, and cannot be sent until it is unticked", async () => {
    const clean = await client();
    const issued = await client(`Billed Testing ${uniq()} SARL`);
    await pool.query(
      "INSERT INTO invoice (type, entity_id, client_id, status, doc_number) VALUES ('FINAL', $1, $2, 'ISSUED_LOCKED', $3)",
      [entityId, issued.id, `INV-PP-${uniq()}`],
    );
    const items = [{ type: "client", id: clean.id }, { type: "client", id: issued.id }];
    const preview = await service.preview(SLUG, { items });
    expect(preview.blockers.length).toBeGreaterThan(0);
    expect(preview.blockers.every((b) => b.item === `client:${issued.id}`)).toBe(true);
    expect(preview.blockers[0].message).toContain(issued.cl.name);
    expect(preview.blockers[0].message).toContain("was issued to the client");
    expect(preview.dry_run.ok).toBe(false);

    await expect(service.createRequest(adminId, { slug: SLUG, items, reason: "Test data entered before go live." }, null))
      .rejects.toMatchObject({ code: "PURGE_BLOCKED" });
    expect(await exists("client_master", "client_id", clean.id)).toBe(true);

    // Unticked, the rest goes.
    const { done } = await purge({ items: [{ type: "client", id: clean.id }] });
    expect(done.status).toBe("executed");
    expect(await exists("client_master", "client_id", issued.id)).toBe(true);
  });

  test("a failure in the second item rolls the whole request back", async () => {
    const a = await client();
    const b = await client();
    await newAdmin();
    sent.length = 0;
    const req = await service.createRequest(adminId, {
      slug: SLUG, items: [{ type: "client", id: a.id }, { type: "client", id: b.id }], reason: "Test data entered before go live.",
    }, null);
    await service.decide(tokenFrom(sent.find((m) => [].concat(m.to).includes(ceoEmail))), { decision: "approve", name: "Test Ceo" }, null);
    sent.length = 0;
    await service.sendCode(adminId, req.purge_id, null);
    const code = codeFrom(sent[0]);

    const real = executor.run;
    let calls = 0;
    const spy = jest.spyOn(executor, "run").mockImplementation(async (...args) => {
      calls += 1;
      if (calls === 2) throw new Error("simulated failure on the second record");
      return real(...args);
    });
    try {
      await expect(service.run(adminId, req.purge_id, { password: PASSWORD, code }, null)).rejects.toThrow(/simulated failure/);
    } finally {
      spy.mockRestore();
    }
    expect(calls).toBe(2);
    expect(await exists("client_master", "client_id", a.id)).toBe(true);
    expect(await exists("client_master", "client_id", b.id)).toBe(true);
    expect(await exists("email_message", "email_message_id", a.message.email_message_id)).toBe(true);
    const { rows } = await pool.query("SELECT 1 FROM purge_log WHERE purge_id = $1", [req.purge_id]);
    expect(rows).toHaveLength(0);
    const { rows: [r] } = await platformDb.query("SELECT status FROM platform.purge_request WHERE purge_id = $1", [req.purge_id]);
    expect(r.status).toBe("failed");

    // Leave nothing behind.
    await purge({ items: [{ type: "client", id: a.id }, { type: "client", id: b.id }] });
  });
});
