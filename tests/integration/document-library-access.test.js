"use strict";

/**
 * The Documents library: who sees which document, and what it is called
 * (src/modules/vault/document_vault/document_vault.library.js).
 *
 * Owner decision of 4 Dec 2026: a document is listed and opened through the
 * record it belongs to. A payslip is read by Payroll and by the employee it is
 * about, never by a vault administrator; a mail attachment by whoever may read
 * that mailbox, and only on the Mail tab; anything else by its module's grant
 * or a vault administrator (MOD-64 edit). MOD-64 view alone opens the screen,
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
    expect(service.shapeLibraryRow(invoice).record_url).toBe(`/finance/invoices?focus=${invoice.ref_id}`);
    expect(service.shapeLibraryRow(payslip).record_url).toBeNull();
  });

  test("the CEO sees every business document and every mail attachment, never a placeholder or a website picture", async () => {
    const ceo = reach({ ceo: true });
    const docs = ours(await listed(ceo));
    expect(docs).toEqual(expect.arrayContaining([String(ids.invoice), String(ids.payslip), String(ids.upload)]));
    expect(docs).not.toContain(String(ids.placeholder));
    expect(docs).not.toContain(String(ids.mail));
    if (ids.site) expect(docs).not.toContain(String(ids.site));
    expect(ours(await listed(ceo, "mail"))).toEqual([String(ids.mail)]);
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
    expect(ours(await listed(reach({ userId: ids.member }), "mail"))).toEqual([String(ids.mail)]);
    expect(ours(await listed(reach({ userId: ids.stranger, admin: true, modules: ["MOD-51", "MOD-17"] }), "mail"))).toEqual([]);
  });

  test("the uploader always sees what they uploaded", async () => {
    expect(ours(await listed(reach({ userId: ids.uploader }))).sort()).toEqual([ids.upload, ids.hrPolicy, ids.policyV2].map(String).sort());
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
});
