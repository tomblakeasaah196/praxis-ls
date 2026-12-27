"use strict";

/**
 * The Documents library: who sees which document, and what it is called
 * (src/modules/vault/document_vault/document_vault.library.js).
 *
 * Owner decision of 4 Dec 2026: a document is listed and opened through the
 * record it belongs to. A payslip is read by Payroll and by the employee it is
 * about, never by a vault administrator; a mail attachment by whoever may read
 * that mailbox (or by MOD-64 full, 10/12/2026), and only on the Mail tab;
 * anything else by its module's grant or a vault administrator (MOD-64
 * approve since DOC-06; edit, which every role holds, only uploads). MOD-64 view alone opens the screen,
 * not the files. Each case below is one person of that rule, against the real
 * migrated schema, inside one transaction that is rolled back.
 */

const hasDb = !!process.env.DATABASE_URL;
const d = hasDb ? describe : describe.skip;

d("Documents library: access follows the record, names come from it", () => {
  let pool;
  let c;
  const repo = () => require("../../src/modules/vault/document_vault/document_vault.repo");
  const ids = {};
  const att = {};

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const user = (name) =>
    one(
      "INSERT INTO app_user (email, password_hash, full_name, employee_id) VALUES ($1, 'x', $2, $3) RETURNING user_id",
      [`${name.toLowerCase().replace(/\W+/g, ".")}.${Date.now()}@example.org`, name, ids[`emp_${name}`] || null],
    ).then((r) => r.user_id);
  const vault = (docType, entityRef, extra = {}) =>
    one(
      `INSERT INTO document_vault (doc_type, entity_ref, storage_path, status, original_name, public_media_scope, uploaded_by,
                                   title, area, tags, replaces_doc_id, version_no, client_id)
       VALUES ($1, $2, $3, $7, $4, $5, $6, $8, $9, $10, $11, $12, $13) RETURNING doc_id`,
      [docType, entityRef, extra.path || "vault/test/file.pdf", extra.name || "scan_0042.pdf", extra.scope || null, extra.by || null,
        extra.status || "VERIFIED", extra.title || null, extra.area || null, extra.tags || [], extra.replaces || null, extra.version || 1,
        extra.client || null],
    ).then((r) => r.doc_id);

  beforeAll(async () => {
    const { Pool } = require("pg");
    // `date` as the app's pools return it: the string Postgres sent.
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("BEGIN");

    const entity = await one("INSERT INTO corporate_entity (code, legal_name) VALUES ($1, 'Library Test SA') RETURNING entity_id", [`LT${Date.now() % 100000}`]);
    const client = await one("INSERT INTO client_master (name) VALUES ('Dangote Cement Test') RETURNING client_id");
    const invoice = await one(
      "INSERT INTO invoice (entity_id, client_id, type, doc_number) VALUES ($1, $2, 'FINAL', 'FAC-TEST-0142') RETURNING invoice_id",
      [entity.entity_id, client.client_id],
    );
    ids.emp_Jean = (await one("INSERT INTO employee (full_name) VALUES ('Jean Mbarga') RETURNING employee_id")).employee_id;
    ids.emp_Amina = (await one("INSERT INTO employee (full_name) VALUES ('Amina Bello') RETURNING employee_id")).employee_id;
    const run = await one("INSERT INTO payroll_run (period_code, entity_id) VALUES ('2026-11', $1) RETURNING payroll_run_id", [entity.entity_id]);
    const item = await one(
      "INSERT INTO payroll_run_item (payroll_run_id, employee_id) VALUES ($1, $2) RETURNING payroll_run_item_id",
      [run.payroll_run_id, ids.emp_Jean],
    );

    ids.jean = await user("Jean");
    ids.amina = await user("Amina");
    ids.member = await user("Mail Member");
    ids.stranger = await user("Stranger");
    ids.uploader = await user("Uploader");

    const conn = await one("INSERT INTO email_connection (email_address, owner_user_id) VALUES ($1, NULL) RETURNING email_connection_id", [`ops.${Date.now()}@example.org`]);
    await c.query("INSERT INTO email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [conn.email_connection_id, ids.member]);
    const thread = await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject, visibility) VALUES ($1, $2, 'BL for shipment 42', 'TEAM') RETURNING email_thread_id",
      [conn.email_connection_id, `t-${Date.now()}`],
    );
    const message = await one(
      "INSERT INTO email_message (email_thread_id, email_connection_id, direction, from_address, subject) VALUES ($1, $2, 'IN', 'agent@example.org', 'BL for shipment 42') RETURNING email_message_id",
      [thread.email_thread_id, conn.email_connection_id],
    );

    ids.invoice = await vault("FINAL_INVOICE", `final_invoice:${invoice.invoice_id}`);
    ids.payslip = await vault("PAYSLIP", `payslip:${item.payroll_run_item_id}`);
    ids.mail = await vault(null, `email_message:${message.email_message_id}`, { name: "BL-42.pdf" });
    // DOC-04: a file from a sender matched to a client; DOC-02: the signature
    // logo of the same email, stored before pictures were kept apart.
    ids.mailFiled = await vault(null, `email_message:${message.email_message_id}`, { name: "Invoice 7.pdf" });
    ids.logo = await vault(null, `email_message:${message.email_message_id}`, { name: "image001.png", path: "vault/test/logo.png" });
    const attRows = await c.query(
      `INSERT INTO email_attachment (email_message_id, direction, vault_id, filename, content_type, size_bytes, disposition, content_id, checksum_sha256)
       VALUES ($1, 'IN', $2, 'image001.png', 'image/png', 4096, 'inline', 'logo@test', 'sha-logo'),
              ($1, 'IN', $3, 'Invoice 7.pdf', 'application/pdf', 52000, 'attachment', NULL, 'sha-invoice-7')
       RETURNING email_attachment_id, filename`,
      [message.email_message_id, ids.logo, ids.mailFiled],
    );
    att.a = attRows.rows.find((r) => r.filename === "Invoice 7.pdf").email_attachment_id;

    // ONE stored copy of each file (owner, 10/12/2026): the same invoice
    // arrives in a SECOND mailbox, whose email points at the copy the first
    // stored. Only that second mailbox's member is in it.
    ids.memberB = await user("Member B");
    const connB = await one("INSERT INTO email_connection (email_address, owner_user_id) VALUES ($1, NULL) RETURNING email_connection_id", [`billing.${Date.now()}@example.org`]);
    await c.query("INSERT INTO email_connection_member (email_connection_id, user_id) VALUES ($1, $2)", [connB.email_connection_id, ids.memberB]);
    const threadB = await one(
      "INSERT INTO email_thread (email_connection_id, thread_key, subject, visibility) VALUES ($1, $2, 'Fwd: invoice 7', 'TEAM') RETURNING email_thread_id",
      [connB.email_connection_id, `tb-${Date.now()}`],
    );
    const messageB = await one(
      "INSERT INTO email_message (email_thread_id, email_connection_id, direction, from_address, subject) VALUES ($1, $2, 'IN', 'agent@example.org', 'Fwd: invoice 7') RETURNING email_message_id",
      [threadB.email_thread_id, connB.email_connection_id],
    );
    att.b = (await one(
      `INSERT INTO email_attachment (email_message_id, direction, vault_id, filename, content_type, size_bytes, disposition, checksum_sha256)
       VALUES ($1, 'IN', $2, 'Invoice 7.pdf', 'application/pdf', 52000, 'attachment', 'sha-invoice-7') RETURNING email_attachment_id`,
      [messageB.email_message_id, ids.mailFiled],
    )).email_attachment_id;
    // A website picture carries scope rules of its own; when this schema
    // refuses the bare row, the case is left out rather than the run aborted.
    await c.query("SAVEPOINT site_media");
    ids.site = await vault("SITE_MEDIA", `site_image:${client.client_id}`, { scope: "SITE" }).catch(() => null);
    await c.query(ids.site ? "RELEASE SAVEPOINT site_media" : "ROLLBACK TO SAVEPOINT site_media");
    ids.upload = await vault(null, null, { name: "Insurance certificate 2026.pdf", by: ids.uploader });
    ids.placeholder = await vault("FINAL_INVOICE", `invoice:${invoice.invoice_id}`, { path: `pending://invoice:${invoice.invoice_id}` });
    // Filed on the library itself (14980): a titled HR upload, and a finance
    // policy uploaded twice, the second a new version of the first.
    ids.hrPolicy = await vault(null, null, { title: "Leave Policy 2027", area: "hr", tags: ["policy"], by: ids.uploader, path: "vault/test/policy.docx" });
    ids.policyV1 = await vault(null, null, { title: "Fire Insurance", area: "finance", by: ids.uploader, status: "PENDING", path: "vault/test/fire.png" });
    ids.policyV2 = await vault(null, null, { title: "Fire Insurance", area: "finance", by: ids.uploader, replaces: ids.policyV1, version: 2, path: "vault/test/fire2.pdf", client: client.client_id });
    ids.client = client.client_id;
    await c.query("UPDATE document_vault SET client_id = $1 WHERE doc_id = $2", [client.client_id, ids.mailFiled]);
  });

  afterAll(async () => {
    if (c) {
      await c.query("ROLLBACK");
      c.release();
    }
    if (pool) await pool.end();
  });

  const reach = (over) => ({ ceo: false, userId: null, employeeId: null, modules: [], admin: false, ...over });
  const listed = async (who, tab = "documents") =>
    (await repo().libraryPage(c, who, { tab, limit: 200 })).rows.map((r) => String(r.doc_id));
  const ours = (rows) => rows.filter((id) => Object.values(ids).map(String).includes(id));

  test("names come from the record: number and party, never a raw reference", async () => {
    const [invoice, payslip, mail, upload] = await repo().libraryRows(c, [ids.invoice, ids.payslip, ids.mail, ids.upload]);
    expect(invoice).toMatchObject({ type_label: "Final Invoice", number: "FAC-TEST-0142", party: "Dangote Cement Test", area: "finance", category: "business" });
    expect(payslip).toMatchObject({ type_label: "Payslip", number: "Nov 2026", party: "Jean Mbarga", area: "hr", category: "business" });
    expect(mail).toMatchObject({ type_label: "Mail Attachment", category: "mail", mail_subject: "BL for shipment 42", file_name: "BL-42" });
    expect(upload).toMatchObject({ type_label: "Document", file_name: "Insurance certificate 2026", number: null, party: null, area: "company" });
    const service = require("../../src/modules/vault/document_vault/document_vault.service");
    expect(service.shapeLibraryRow(invoice).record_url).toBe(`/billing/invoices?focus=${invoice.ref_id}`);
    expect(service.shapeLibraryRow(payslip).record_url).toBeNull();
  });

  test("the CEO sees every business document and every mail attachment, never a placeholder or a website picture", async () => {
    const ceo = reach({ ceo: true });
    const docs = ours(await listed(ceo));
    expect(docs).toEqual(expect.arrayContaining([String(ids.invoice), String(ids.payslip), String(ids.upload)]));
    expect(docs).not.toContain(String(ids.placeholder));
    expect(docs).not.toContain(String(ids.mail));
    if (ids.site) expect(docs).not.toContain(String(ids.site));
    expect(ours(await listed(ceo, "mail")).sort()).toEqual([ids.mail, ids.mailFiled].map(String).sort());
    expect(docs).not.toContain(String(ids.logo));
  });

  test("a picture inside an email is listed nowhere, while the email's files are (DOC-02)", async () => {
    const ceo = reach({ ceo: true });
    expect(ours(await listed(ceo, "mail"))).not.toContain(String(ids.logo));
    expect(ours(await listed(ceo))).not.toContain(String(ids.logo));
    const [logo] = await repo().libraryRows(c, [ids.logo]);
    expect(logo.category).toBe("other");
  });

  test("a mail attachment names the client its sender belongs to and is found under that client (DOC-04)", async () => {
    const [filed] = await repo().libraryRows(c, [ids.mailFiled]);
    expect(filed).toMatchObject({ category: "mail", party: "Dangote Cement Test", file_name: "Invoice 7" });
    expect(String(filed.client_ref)).toBe(String(ids.client));
    const under = await repo().libraryPage(c, reach({ ceo: true }), { tab: "mail", belongs_kind: "client", belongs_id: ids.client, limit: 200 });
    expect(ours(under.rows.map((r) => String(r.doc_id)))).toEqual([String(ids.mailFiled)]);
  });

  test("one stored copy shared by two mailboxes is read through each reader's own email, never through the copy", async () => {
    // The Library: the second mailbox's member reaches the copy the first
    // mailbox's email stored; the first mailbox's member keeps it; a stranger
    // to both reaches nothing.
    expect(ours(await listed(reach({ userId: ids.memberB }), "mail"))).toEqual([String(ids.mailFiled)]);
    expect(await repo().isReadable(c, reach({ userId: ids.memberB }), ids.mailFiled)).toBe(true);
    expect(await repo().isReadable(c, reach({ userId: ids.memberB }), ids.mail)).toBe(false);
    expect(await repo().isReadable(c, reach({ userId: ids.stranger }), ids.mailFiled)).toBe(false);

    // Mail: each attachment opens through its own email. Matching bytes give
    // no way into the other mailbox's attachment.
    const threads = require("../../src/modules/mail/mail/thread.repo");
    expect(await threads.attachmentIfVisible(c, ids.memberB, att.b)).toMatchObject({ vault_id: ids.mailFiled });
    expect(await threads.attachmentIfVisible(c, ids.member, att.a)).toMatchObject({ vault_id: ids.mailFiled });
    expect(await threads.attachmentIfVisible(c, ids.memberB, att.a)).toBeNull();
    expect(await threads.attachmentIfVisible(c, ids.member, att.b)).toBeNull();
    expect(await threads.attachmentIfVisible(c, ids.stranger, att.b)).toBeNull();
  });

  test("MOD-64 full reads every mail attachment; approve alone does not (DOC-06)", async () => {
    expect(ours(await listed(reach({ userId: ids.stranger, admin: true, allMail: true }), "mail")).sort())
      .toEqual([ids.mail, ids.mailFiled].map(String).sort());
    expect(ours(await listed(reach({ userId: ids.stranger, admin: true, allMail: false }), "mail"))).toEqual([]);
  });

  test("an employee sees their own payslip and nobody else's", async () => {
    expect(ours(await listed(reach({ userId: ids.jean, employeeId: ids.emp_Jean })))).toEqual([String(ids.payslip)]);
    expect(ours(await listed(reach({ userId: ids.amina, employeeId: ids.emp_Amina })))).toEqual([]);
    expect(await repo().isReadable(c, reach({ userId: ids.amina, employeeId: ids.emp_Amina }), ids.payslip)).toBe(false);
    expect(await repo().isReadable(c, reach({ userId: ids.jean, employeeId: ids.emp_Jean }), ids.payslip)).toBe(true);
  });

  test("a vault administrator sees business documents but no payslip and no mail", async () => {
    const admin = reach({ userId: ids.stranger, admin: true });
    const docs = ours(await listed(admin));
    expect(docs).toEqual(expect.arrayContaining([String(ids.invoice), String(ids.upload)]));
    expect(docs).not.toContain(String(ids.payslip));
    expect(await repo().isReadable(c, admin, ids.payslip)).toBe(false);
    expect(ours(await listed(admin, "mail"))).toEqual([]);
  });

  test("MOD-64 view alone opens nothing; a module grant opens that module's documents", async () => {
    expect(ours(await listed(reach({ userId: ids.stranger })))).toEqual([]);
    expect(await repo().isReadable(c, reach({ userId: ids.stranger }), ids.invoice)).toBe(false);
    // Each grant also reads its area's files filed on the library (14980).
    expect(ours(await listed(reach({ userId: ids.stranger, modules: ["MOD-51"] }))).sort()).toEqual([ids.invoice, ids.policyV2].map(String).sort());
    expect(ours(await listed(reach({ userId: ids.stranger, modules: ["MOD-17"] }))).sort()).toEqual([ids.payslip, ids.hrPolicy].map(String).sort());
  });

  test("a mail attachment is the mailbox's: its member sees it on the Mail tab, nobody else does", async () => {
    expect(ours(await listed(reach({ userId: ids.member }), "mail")).sort()).toEqual([ids.mail, ids.mailFiled].map(String).sort());
    expect(ours(await listed(reach({ userId: ids.stranger, admin: true, modules: ["MOD-51", "MOD-17"] }), "mail"))).toEqual([]);
  });

  test("the uploader always sees what they uploaded", async () => {
    expect(ours(await listed(reach({ userId: ids.uploader }))).sort()).toEqual([ids.upload, ids.hrPolicy, ids.policyV2].map(String).sort());
  });

  test("a printed report that states margins opens for its author, and not for a reader whose role hides them", async () => {
    const margins = await vault("dossier_margin_portfolio", `dossier_margin_portfolio:${Date.now()}`, { by: ids.uploader });
    const spend = await vault("procurement_spend", `procurement_spend:${Date.now()}`, { by: ids.uploader });
    const opens = (over, id) => repo().isReadable(c, reach({ userId: ids.stranger, modules: ["MOD-63"], ...over }), id);
    expect(await opens({}, margins)).toBe(true);
    expect(await opens({ marginHidden: true }, margins)).toBe(false);
    expect(await opens({ marginHidden: true, admin: true }, margins)).toBe(false);
    expect(await opens({ marginHidden: true, userId: ids.uploader }, margins)).toBe(true);
    // Everything else opens as before, a file nobody gave a type included.
    expect(await opens({ marginHidden: true }, spend)).toBe(true);
    expect(await opens({ marginHidden: true, admin: true }, ids.upload)).toBe(true);
  });

  test("⌘K finds a document only for a reader who may open it", async () => {
    const provider = require("../../src/modules/vault/document_vault/document_vault.search");
    const find = async (term, context) =>
      ours((await provider.search(c, { term, folded: term.toLowerCase(), limit: 10, fuzzy: false, context })).map((r) => r.id));
    expect(await find("mbarga", reach({ userId: ids.jean, employeeId: ids.emp_Jean }))).toEqual([String(ids.payslip)]);
    expect(await find("mbarga", reach({ userId: ids.amina, employeeId: ids.emp_Amina }))).toEqual([]);
    expect(await find("mbarga", reach({ userId: ids.stranger, admin: true }))).toEqual([]);
    expect(await find("mbarga", undefined)).toEqual([]);
    const [hit] = await provider.search(c, { term: "dangote", folded: "dangote", limit: 10, fuzzy: false, context: reach({ ceo: true }) });
    expect(hit).toMatchObject({ title: "Final Invoice FAC-TEST-0142 · Dangote Cement Test", ref: "FAC-TEST-0142" });
    expect(await find("bl-42", reach({ ceo: true }))).toEqual([]);
  });

  test("a file filed on the library is read through its area, named by its title", async () => {
    expect(ours(await listed(reach({ userId: ids.stranger, modules: ["MOD-17"] })))).toEqual(expect.arrayContaining([String(ids.hrPolicy)]));
    expect(ours(await listed(reach({ userId: ids.stranger, modules: ["MOD-51"] })))).not.toContain(String(ids.hrPolicy));
    const [row] = await repo().libraryRows(c, [ids.hrPolicy]);
    expect(row).toMatchObject({ title: "Leave Policy 2027", area: "hr", tags: ["policy"] });
    const service = require("../../src/modules/vault/document_vault/document_vault.service");
    expect(service.shapeLibraryRow(row)).toMatchObject({ name: "Leave Policy 2027", extension: "docx", download_name: "Leave Policy 2027.docx" });
  });

  test("a new version replaces the old one in the list; its history keeps both", async () => {
    const docs = ours(await listed(reach({ ceo: true })));
    expect(docs).toContain(String(ids.policyV2));
    expect(docs).not.toContain(String(ids.policyV1));
    const history = await repo().versionsOf(c, ids.policyV1);
    expect(history.map((v) => String(v.doc_id))).toEqual([String(ids.policyV2), String(ids.policyV1)]);
  });

  test("filters: mine, format, date added, belongs to a client", async () => {
    const ceo = reach({ ceo: true, userId: ids.uploader });
    const page = async (q) => ours((await repo().libraryPage(c, ceo, { tab: "documents", limit: 200, ...q })).rows.map((r) => String(r.doc_id)));
    expect((await page({ mine: "1" })).sort()).toEqual([ids.upload, ids.hrPolicy, ids.policyV2].map(String).sort());
    expect(await page({ format: "office" })).toEqual([String(ids.hrPolicy)]);
    expect(await page({ format: "pdf", mine: "1" })).toEqual(expect.arrayContaining([String(ids.policyV2), String(ids.upload)]));
    expect(await page({ from: "2999-01-01" })).toEqual([]);
    expect((await page({ belongs_kind: "client", belongs_id: ids.client })).sort()).toEqual([ids.invoice, ids.policyV2].map(String).sort());
  });

  test("tiles count what the reader may see", async () => {
    const tiles = await repo().libraryTiles(c, reach({ userId: ids.uploader }), { tab: "documents" });
    expect(tiles).toMatchObject({ all: 3, this_month: 3, signed: 0 });
    const none = await repo().libraryTiles(c, reach({ userId: ids.stranger }), { tab: "documents" });
    expect(none.all).toBe(0);
  });

  test("a search holds every word to the row: type, number and party", async () => {
    const ceo = reach({ ceo: true });
    const found = async (q) => ours((await repo().libraryPage(c, ceo, { tab: "documents", q, limit: 200 })).rows.map((r) => String(r.doc_id)));
    expect(await found("dangote final invoice")).toEqual([String(ids.invoice)]);
    expect(await found("payslip mbarga")).toEqual([String(ids.payslip)]);
    expect(await found("FAC-TEST-0142 mbarga")).toEqual([]);
  });

  test("a search that is a document's number puts that document first (CFG-03)", async () => {
    const ceo = reach({ ceo: true });
    const first = (await repo().libraryPage(c, ceo, { tab: "documents", q: "fac-test-0142", limit: 200 })).rows[0];
    expect(String(first.doc_id)).toBe(String(ids.invoice));
  });

  /* ── PR 3: activity and expiry (14990) ───────────────────────────────── */

  test("activity: an open is one line per ten minutes, and its readers are the file's", async () => {
    const log = (docId, userId, action) => repo().logActivity(c, { docId, userId, action });
    expect(await log(ids.invoice, ids.stranger, "OPENED")).toBe(true);
    expect(await log(ids.invoice, ids.stranger, "OPENED")).toBe(false);
    expect(await log(ids.invoice, ids.stranger, "DOWNLOADED")).toBe(true);
    expect(await log(ids.payslip, ids.jean, "OPENED")).toBe(true);
    await expect(log(ids.invoice, ids.stranger, "DELETED")).rejects.toThrow(/unknown action/);

    const ofDoc = await repo().docActivity(c, ids.invoice, { limit: 25 });
    expect(ofDoc.rows.map((r) => r.action)).toEqual(["DOWNLOADED", "OPENED"]);
    expect(ofDoc.rows[0].user_name).toBe("Stranger");

    // The administrator reads the invoice's lines, never the payslip's: the
    // rule that hides a payslip hides who opened it.
    const admin = await repo().activityPage(c, reach({ userId: ids.stranger, admin: true }), { limit: 200 });
    const docs = admin.rows.map((r) => String(r.doc_id));
    expect(docs).toContain(String(ids.invoice));
    expect(docs).not.toContain(String(ids.payslip));
    const jean = await repo().activityPage(c, reach({ userId: ids.jean, employeeId: ids.emp_Jean }), { limit: 200 });
    expect(jean.rows.map((r) => String(r.doc_id))).toEqual([String(ids.payslip)]);
    const downloads = await repo().activityPage(c, reach({ ceo: true }), { action: "downloaded", limit: 200 });
    expect(downloads.rows.every((r) => r.action === "DOWNLOADED")).toBe(true);
  });

  test("Recent lists what this reader opened, most recent first", async () => {
    await c.query("UPDATE document_activity SET created_at = now() - interval '1 hour' WHERE doc_id = $1 AND user_id = $2", [ids.invoice, ids.stranger]);
    await repo().logActivity(c, { docId: ids.upload, userId: ids.stranger, action: "OPENED" });
    const recent = await repo().libraryPage(c, reach({ userId: ids.stranger, admin: true }), { tab: "documents", recent: "1", limit: 200 });
    expect(ours(recent.rows.map((r) => String(r.doc_id)))).toEqual([String(ids.upload), String(ids.invoice)]);
  });

  test("expiry: a library file's own date, a register file's register date", async () => {
    const type = await one(
      "INSERT INTO party_document_type (code, name, applies_to) VALUES ($1, 'Tax Clearance', 'ENTITY') RETURNING document_type_id",
      [`TC${Date.now() % 100000}`],
    );
    const entity = await one("SELECT entity_id FROM corporate_entity WHERE legal_name = 'Library Test SA'");
    const reg = await one(
      "INSERT INTO entity_document (entity_id, document_type_id, document_number, expires_on) VALUES ($1, $2, 'TC-9', CURRENT_DATE + 5) RETURNING document_id",
      [entity.entity_id, type.document_type_id],
    );
    ids.entityFile = await vault("ENTITY_DOCUMENT", `entity_document:${reg.document_id}`, { by: ids.uploader });
    ids.soon = await vault(null, null, { title: "Fire Permit", area: "operations", by: ids.uploader });
    ids.lapsed = await vault(null, null, { title: "Old Permit", area: "operations", by: ids.uploader });
    await c.query("UPDATE document_vault SET expires_on = CURRENT_DATE + 20 WHERE doc_id = $1", [ids.soon]);
    await c.query("UPDATE document_vault SET expires_on = CURRENT_DATE - 3 WHERE doc_id = $1", [ids.lapsed]);

    const [entityRow, soonRow] = await repo().libraryRows(c, [ids.entityFile, ids.soon]);
    const today = (await one("SELECT CURRENT_DATE::text AS d")).d;
    const plus = async (n) => (await one(`SELECT (CURRENT_DATE + ${Number(n)})::text AS d`)).d;
    expect(entityRow.expires).toBe(await plus(5));
    expect(soonRow.expires).toBe(await plus(20));
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const ceo = reach({ ceo: true });
    const page = async (q) => ours((await repo().libraryPage(c, ceo, { tab: "documents", limit: 200, ...q })).rows.map((r) => String(r.doc_id)));
    expect((await page({ expiry: "soon" })).sort()).toEqual([ids.entityFile, ids.soon].map(String).sort());
    expect(await page({ expiry: "expired" })).toEqual([String(ids.lapsed)]);
    const tiles = await repo().libraryTiles(c, ceo, { tab: "documents" });
    expect(tiles.expiring).toBeGreaterThanOrEqual(2);
    expect(tiles.expired).toBeGreaterThanOrEqual(1);
  });

  test("reminders: the step reached, each told once, a renewal stops the old one", async () => {
    const expiry = require("../../src/modules/vault/document_vault/document_vault.expiry");
    const notifications = require("../../src/modules/notification/notification.service");
    const sent = jest.spyOn(notifications, "notifyMany").mockResolvedValue(1);
    try {
      const mine = (items) => items.filter((i) => [ids.soon, ids.lapsed, ids.entityFile].some((id) => i.entityRef.endsWith(String(id))) || i.entityRef.startsWith("entity_document:"));
      const due = mine(await expiry.due(c)).filter((i) => !i.entityRef.startsWith("entity_document:") || i.name.includes("TC-9"));
      const byRef = Object.fromEntries(due.map((i) => [i.entityRef, i]));
      expect(byRef[`document_vault:${ids.soon}`]).toMatchObject({ step: 30, daysLeft: 20, module: "MOD-64", action: "approve", alsoTell: [ids.uploader] });
      expect(byRef[`document_vault:${ids.lapsed}`]).toMatchObject({ step: 0, daysLeft: -3 });
      const reg = due.find((i) => i.entityRef.startsWith("entity_document:"));
      expect(reg).toMatchObject({ step: 7, module: "MOD-01", name: "Tax Clearance TC-9 · Library Test SA" });
      expect(expiry.wording({ name: "X", expiresOn: "2027-01-31", daysLeft: 5 })).toEqual({ title: "Document expiring", body: "X expires in 5 days, on 31/01/2027." });

      await expiry.warnOn(c);
      expect(sent).toHaveBeenCalled();
      const after = mine(await expiry.due(c)).filter((i) => !i.entityRef.startsWith("entity_document:") || i.name.includes("TC-9"));
      expect(after).toEqual([]);

      // Renewed: a later Tax Clearance for the same entity. The old one is no
      // longer watched; the new one starts its own ladder at 60 days.
      const old = await one("SELECT document_type_id, entity_id FROM entity_document WHERE document_number = 'TC-9'");
      await c.query(
        "INSERT INTO entity_document (entity_id, document_type_id, document_number, expires_on) VALUES ($1, $2, 'TC-10', CURRENT_DATE + 45)",
        [old.entity_id, old.document_type_id],
      );
      const renewed = (await expiry.due(c)).filter((i) => i.entityRef.startsWith("entity_document:") && /TC-(9|10)/.test(i.name));
      expect(renewed.map((i) => [i.name, i.step])).toEqual([["Tax Clearance TC-10 · Library Test SA", 60]]);
    } finally {
      sent.mockRestore();
    }
  });
});
