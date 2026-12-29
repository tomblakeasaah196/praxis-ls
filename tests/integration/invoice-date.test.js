"use strict";

/**
 * The day chosen for an invoice is the day of its entry, its number and its
 * due date, whenever it is approved (E2E-88, INV-01), against a REAL ledger.
 *
 * On 24/12/2026 an invoice submitted for 04/01/2027 was refused at Approve:
 * "The books have no month for 24/12/2026". Submit asked for the date and lost
 * it, and the approver posted on the day they clicked. No company has a chain
 * on its invoices in the other suites, so nothing saw it. Here the chain is on:
 * the invoice waits, is refused, is sent again and is approved, and the ledger
 * and the file's milestone are read back at each step.
 *
 * With it, what the same retest found on the same path: the step that closed
 * while the invoice still waited (INV-02), a disbursement saved as a service
 * (E2E-89), a supplier's bill posted on the day it was approved, and an advance
 * "received" on an account that holds no money (E2E-91).
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const bankLoan = require("./helpers/bank-loan");
const approvalChain = require("./helpers/approval-chain");
const { settled, explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the day chosen for an invoice (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  // Months of the test's own, so the day it runs changes nothing.
  const CHOSEN = "2041-03-15";
  const CLOSED = "2041-04-10";
  const REOPENS = "2041-05-01";
  const BEFORE = "1999-05-05"; // no month at all

  let pool;
  let raw;
  let c;
  let invoices;
  let bills;
  let advances;
  let handlers;
  let templates;
  let labels;
  let maker;
  let boss;
  let service; // one of our services, sold at the standard VAT rate
  let paidForClient; // an amount paid for the client: no VAT
  let bank;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const { chainOn, answer } = approvalChain(() => c, () => boss);

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** Hand the record's events to the handlers registered for them, as the dispatcher does. */
  async function dispatch(entityRef) {
    const { rows } = await c.query(
      `SELECT el.event_id, et.key AS event_type_key, el.entity_ref, el.payload
         FROM event_log el JOIN event_type et ON et.key = el.event_type_key
        WHERE el.entity_ref = $1 ORDER BY el.created_at, el.event_id`,
      [entityRef],
    );
    for (const ev of rows) {
      for (const h of handlers.getHandlers(ev.event_type_key)) if (/advance-milestone$/.test(h.handlerKey)) await h.run(c, ev);
    }
    return rows.map((r) => r.event_type_key);
  }

  /** The lines of one entry as [account, debit, credit]. */
  async function legs(entryId) {
    const { rows } = await c.query(
      "SELECT account_code, debit::numeric AS debit, credit::numeric AS credit FROM journal_line WHERE entry_id = $1 ORDER BY credit, account_code",
      [entryId],
    );
    return rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)]);
  }
  const entryDay = async (entryId) => (await one("SELECT entry_date::text AS d FROM journal_entry WHERE entry_id = $1", [entryId])).d;

  async function charge(label, { disbursement = false, creditAccount, taxCodeId = null }) {
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#I${label.slice(0, 1)}${tag}`, `${label} ${tag}`, disbursement ? "DISBURSEMENT" : "REVENUE", disbursement],
    );
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, 'sale', '4111', $2, $3, $4)",
      [id, creditAccount, taxCodeId, disbursement],
    );
    return id;
  }

  /** A client who pays at 30 days, with a file whose last step waits for the invoice. */
  async function newClient(name) {
    const { client_id: id } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`${name} ${tag}`, `I-${name.slice(0, 3)}-${tag}`],
    );
    const { dossier_id: file } = await one(
      "INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id",
      [`FI-${name.slice(0, 3)}-${tag}`, ENTITY, id],
    );
    await settled(c, file);
    await c.query(
      "INSERT INTO milestone_instance (dossier_id, stage_seq, code, label, auto_advance_on_event) VALUES ($1, 9, 'FILE_CLOSED', 'Final invoice and file closed', 'invoice.issued')",
      [file],
    );
    return { id, file };
  }
  const step = async (client) => (await one("SELECT status FROM milestone_instance WHERE dossier_id = $1", [client.file])).status;

  const draftFor = (client) => invoices.createDraft(c, {
    entityId: ENTITY, clientId: client.id, dossierId: client.file, actor: maker,
    lines: [
      { dictionary_item_id: service, qty: 1, unit_price: 100000 },
      { dictionary_item_id: paidForClient, qty: 1, unit_price: 40000 },
    ],
  });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");
    advances = require("../../src/modules/finance/proforma/proforma.service");
    templates = require("../../src/modules/documents/template/template.service");
    labels = require("../../src/shared/notifications/record-label");
    require("../../src/orchestration/handlers");
    handlers = require("../../src/orchestration/registry");
    const treasury = require("../../src/modules/master/treasury_account/treasury_account.service");
    // Approving is signing (SIG-08): who confirms is pinned by its own suite, approver-signs.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });

    await raw.query("UPDATE workflow SET is_active = false");
    for (const [code, from, to, status] of [["A", "2041-03-01", "2041-03-31", "OPEN"], ["B", "2041-04-01", "2041-04-30", "CLOSED"], ["C", REOPENS, "2041-05-31", "OPEN"]]) {
      await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1,$2,$3,$4,$5)", [ENTITY, `${code}${tag}`, from, to, status]);
    }
    for (const who of ["maker", "boss"]) {
      const row = await one(
        "INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id",
        [`${who}.${tag}@example.test`, `${who} ${tag}`],
      );
      if (who === "maker") maker = { user_id: row.user_id }; else boss = { user_id: row.user_id };
    }

    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await treasury.create(c, { entityId: ENTITY, categoryId, actor: maker, label: `Invoice day ${tag}`, currency: "XAF", opening_balance: 0 });
    const { tax_code_id: vat } = await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`,
    );
    service = await charge("Service", { creditAccount: "7061", taxCodeId: vat });
    paidForClient = await charge("Paid for client", { creditAccount: "4731", disbursement: true });
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the day chosen at Submit waits for the approver, survives a refusal, and dates everything", () => isolated(async () => {
    await chainOn("invoice.issued");
    const client = await newClient("Waiting");
    const { invoice_id: id } = await draftFor(client);
    const ref = `invoice:${id}`;

    const sent = await invoices.submit(c, { invoiceId: await explained(c, id), entryDate: CHOSEN, actor: maker });
    expect(sent.posted).toBeNull();
    expect(sent.invoice).toMatchObject({ status: "SUBMITTED_FOR_APPROVAL", issued_on: CHOSEN, doc_number: null, entry_id: null });
    // It has no number yet, so its approver reads who it is for, and on which file.
    expect(await labels.resolve(c, ref)).toMatchObject({ noun: "Invoice", label: `for Waiting ${tag}`, party: `FI-Wai-${tag}` });
    // Issued is what its chain starts on; the file's step waits for the posting.
    expect(await dispatch(ref)).toContain("invoice.issued");
    expect(await step(client)).toBe("PENDING");

    await answer(ref, "reject", "The clearance is billed twice");
    expect(await invoices.get(c, id)).toMatchObject({ status: "DRAFT", issued_on: CHOSEN });
    await dispatch(ref);
    expect(await step(client)).toBe("PENDING");

    await invoices.submit(c, { invoiceId: await explained(c, id), entryDate: CHOSEN, actor: maker });
    await answer(ref, "approve");
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    const posted = await invoices.get(c, id);
    expect(posted).toMatchObject({ status: "POSTED_LOCKED", issued_on: CHOSEN, payment_due_on: "2041-04-14" });
    expect(posted.doc_number).toMatch(/41/);
    expect(await entryDay(posted.entry_id)).toBe(CHOSEN);
    await dispatch(ref);
    expect(await step(client)).toBe("DONE");
  }), 30000);

  test("its PDF is asked for once it is posted, by its last approval or without one (INV-58)", () => isolated(async () => {
    const generate = require("../../src/services/documents/generate");
    const asked = jest.spyOn(generate, "documentSoon").mockResolvedValue();
    try {
      await chainOn("invoice.issued");
      const { invoice_id: sent } = await draftFor(await newClient("Waiting"));
      await invoices.submit(c, { invoiceId: await explained(c, sent), entryDate: CHOSEN, actor: maker });
      expect(asked).not.toHaveBeenCalled();
      await answer(`invoice:${sent}`, "approve");
      expect(asked.mock.calls).toEqual([[c, { docType: "FINAL_INVOICE", recordId: sent }]]);

      await c.query("UPDATE workflow SET is_active = false");
      const { invoice_id: direct } = await draftFor(await newClient("Direct"));
      await invoices.submit(c, { invoiceId: await explained(c, direct), entryDate: CHOSEN, actor: maker });
      expect(asked.mock.calls.slice(1)).toEqual([[c, { docType: "FINAL_INVOICE", recordId: direct }]]);
    } finally {
      asked.mockRestore();
    }
  }), 30000);

  test("a day the books cannot take is refused at Submit, before anybody is asked to approve", () => isolated(async () => {
    await chainOn("invoice.issued");
    const { invoice_id: id } = await draftFor(await newClient("Early"));
    const submit = async (entryDate) => invoices.submit(c, { invoiceId: await explained(c, id), entryDate, actor: maker });

    await expect(submit(CLOSED)).rejects.toMatchObject({
      code: "PERIOD_NOT_OPEN", status: 422, details: { books: { day: CLOSED, reason: "CLOSED", first_open: REOPENS } },
    });
    await expect(submit(BEFORE)).rejects.toMatchObject({ code: "NO_PERIOD", status: 422, details: { books: { day: BEFORE, reason: "NO_MONTH" } } });
    expect(await invoices.get(c, id)).toMatchObject({ status: "DRAFT", issued_on: null });
    expect((await one("SELECT count(*)::int AS n FROM approval_task WHERE entity_ref = $1", [`invoice:${id}`])).n).toBe(0);

    // The window says it while the day is being chosen.
    expect((await invoices.previewTotals(c, { invoiceId: id, entryDate: CLOSED })).books).toMatchObject({ reason: "CLOSED", first_open: REOPENS });
    expect(await invoices.previewTotals(c, { invoiceId: id, entryDate: CHOSEN })).toMatchObject({ books: null, unnamed: [] });
  }));

  test("a draft that held a disbursement as a service is put right before it is sent (E2E-89)", () => isolated(async () => {
    const client = await newClient("Nature");
    // What a screen that lost the tick sends.
    const { invoice_id: id } = await invoices.createDraft(c, {
      entityId: ENTITY, clientId: client.id, dossierId: client.file, actor: maker,
      lines: [{ dictionary_item_id: paidForClient, qty: 1, unit_price: 40000, is_disbursement: false }],
    });
    const stored = async () => (await one("SELECT is_disbursement, tax_code_id FROM invoice_line WHERE invoice_id = $1", [id]));
    expect(await stored()).toMatchObject({ is_disbursement: true, tax_code_id: null });

    // What a draft saved before that rule still holds.
    await c.query("UPDATE invoice_line SET is_disbursement = false WHERE invoice_id = $1", [id]);
    expect(await invoices.previewTotals(c, { invoiceId: id, entryDate: CHOSEN })).toMatchObject({ totals: { disbursement_total: 40000, subtotal_ht: 0, tax_total: 0 } });
    const { posted } = await invoices.submit(c, { invoiceId: await explained(c, id), entryDate: CHOSEN, actor: maker });
    expect(await stored()).toMatchObject({ is_disbursement: true });
    expect((await legs(posted.invoice.entry_id)).slice(1)).toEqual([["4731", 0, 40000]]);
  }));

  test("a supplier's bill posts on its own date, however late its chain ends", () => isolated(async () => {
    await chainOn("supplier_invoice.matched");
    const { supplier_id: supplier } = await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`Stationer ${tag}`, ENTITY],
    );
    const { po_id: order } = await one(
      "INSERT INTO purchase_order (supplier_id, entity_id, status, currency, total_ht, total_ttc) VALUES ($1, $2, 'APPROVED_LOCKED', 'XAF', 50000, 50000) RETURNING po_id",
      [supplier, ENTITY],
    );
    await c.query("INSERT INTO purchase_order_item (po_id, label, qty, unit_price) VALUES ($1, 'Paper', 1, 50000)", [order]);
    const { grn_id: received } = await one("INSERT INTO goods_received_note (po_id, entity_id) VALUES ($1, $2) RETURNING grn_id", [order, ENTITY]);
    await c.query("INSERT INTO goods_received_line (grn_id, label, ordered, received) VALUES ($1, 'Paper', 1, 1)", [received]);
    const bill = (invoiceDate) => bills.createDraft(c, {
      entityId: ENTITY, supplierId: supplier, poId: order, invoiceDate, actor: maker,
      lines: [{ label: "Paper", qty: 1, unit_price: 50000, expense_account: "6051" }],
    });

    const { supplier_invoice_id: late } = await bill(CLOSED);
    await expect(bills.match(c, { supplierInvoiceId: late, actor: maker })).rejects.toMatchObject({ code: "PERIOD_NOT_OPEN", details: { books: { first_open: REOPENS } } });
    expect((await one("SELECT status FROM supplier_invoice WHERE supplier_invoice_id = $1", [late])).status).toBe("DRAFT");

    const { supplier_invoice_id: id } = await bill(CHOSEN);
    expect(await bills.match(c, { supplierInvoiceId: id, actor: maker })).toMatchObject({ matched: true });
    expect(await labels.resolve(c, `supplier_invoice:${id}`)).toMatchObject({ noun: "Supplier invoice", label: `from Stationer ${tag}` });
    await answer(`supplier_invoice:${id}`, "approve");
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    const posted = await one("SELECT status, entry_id, invoice_date::text AS day FROM supplier_invoice WHERE supplier_invoice_id = $1", [id]);
    expect(posted).toMatchObject({ status: "POSTED_LOCKED", day: CHOSEN });
    expect(await entryDay(posted.entry_id)).toBe(CHOSEN);
  }), 30000);

  test("money is received on an account that holds money, and on no other (E2E-91)", () => isolated(async () => {
    const client = await newClient("Payer");
    const advance = (treasuryCoa) => advances.recordPayment(c, {
      entityId: ENTITY, clientId: client.id, dossierId: client.file, amount: 60000, treasuryCoa, entryDate: CHOSEN, sourceDocRef: "slip", actor: maker,
    });
    const refused = { code: "NOT_A_TREASURY_ACCOUNT", status: 422 };
    await expect(advance("7061")).rejects.toMatchObject(refused);
    expect((await one("SELECT count(*)::int AS n FROM advance WHERE client_id = $1", [client.id])).n).toBe(0);
    const { entry } = await advance(bank.coa_code);
    expect(await legs(entry.entry_id)).toContainEqual([bank.coa_code, 60000, 0]);

    // A loan names one of the company's accounts, never a ledger account.
    const borrow = (into) => bankLoan(c, { entityId: ENTITY, principal: 900000, into, on: CHOSEN });
    const unknown = { status: 422, details: { treasury_account_id: [expect.any(String)] } };
    await expect(borrow({ treasury_account_id: "00000000-0000-4000-8000-000000007061" })).rejects.toMatchObject(unknown);
    expect(await legs((await borrow(bank)).drawdown_entry_id)).toContainEqual([bank.coa_code, 900000, 0]);

    // An account the company no longer uses receives nothing.
    await c.query("UPDATE treasury_account SET is_active = false WHERE treasury_account_id = $1", [bank.treasury_account_id]);
    await expect(advance(bank.coa_code)).rejects.toMatchObject(refused);
    await expect(borrow(bank)).rejects.toMatchObject(unknown);
  }));

  test("an invoice still to be approved prints as a draft and is sent to nobody (INV-03)", () => isolated(async () => {
    await chainOn("invoice.issued");
    const { invoice_id: id } = await draftFor(await newClient("Unsent"));
    await invoices.submit(c, { invoiceId: await explained(c, id), entryDate: CHOSEN, actor: maker });
    const { data } = await templates.loadRecord(c, "FINAL_INVOICE", id);
    expect(data).toMatchObject({ number: null, draft: true, date: CHOSEN });
    // Its page asks for no payment: "Still Owed 0" would read as paid.
    const page = async () => {
      const { facts, draft } = await require("../../src/modules/documents/template/template.view").summary(c, { docType: "FINAL_INVOICE", recordId: id });
      return { draft, owed: facts.find((f) => f.key === "owed")?.value, total: facts.find((f) => f.key === "total")?.value };
    };
    expect(await page()).toMatchObject({ draft: true, owed: undefined, total: expect.any(Number) });
    await expect(templates.send(c, { docType: "FINAL_INVOICE", recordId: id, to: "client@example.test", actor: maker })).rejects.toMatchObject({ code: "INVOICE_NOT_ISSUED", status: 422 });

    await answer(`invoice:${id}`, "approve");
    const posted = await page();
    expect(posted.draft).toBe(false);
    expect(posted.owed).toBe(posted.total);
  }));
});
