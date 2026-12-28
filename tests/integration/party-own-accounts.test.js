"use strict";

/**
 * Every entry names the party's OWN account, and what settles a document lands
 * where that document was posted (E2E-77), against a REAL ledger.
 *
 * On 23/12/2026 no invoice could be posted to anybody: with one client active,
 * 4111 had become a heading, and the invoice still named it. The unit tests
 * passed, because they asserted 4111. Here every path money takes with a client
 * or a supplier goes through the service a click goes through, and the lines
 * are read back from the ledger: invoice, advance, receipt, credit note,
 * refund, supplier's bill with tax withheld, its payment, its reversal, and a
 * client merged into another. Each ends with the party's balance at zero, and
 * the documents, the ageing, the trial balance and the balance sheet agreeing.
 *
 * E2E-78 is here too: an invoice is dated when it is posted, says when it is
 * due, and one posted before it had a date of its own prints its entry's.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const { nested } = require("./helpers/nested-transaction");
const { settled, explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("each party's own account (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;
  const plusDays = (n) => new Date(Date.parse(today + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };

  let pool;
  let raw;
  let c;
  let invoices;
  let credits;
  let receipts;
  let advances;
  let bills;
  let requests;
  let accounting;
  let compliance;
  let statements;
  let templates;
  let clients;
  let treasury;
  let bank;
  let service; // one of our services, sold at the standard VAT rate
  let paidForClient; // an amount paid for the client: no VAT, posts to its file

  /** Fire the ledger's deferred checks now, as a commit would. */
  async function checkLedger() {
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
  }

  /** The lines of one entry as [account, debit, credit]. */
  async function legs(entryId) {
    const { rows } = await c.query(
      "SELECT account_code, debit::numeric AS debit, credit::numeric AS credit FROM journal_line WHERE entry_id = $1 ORDER BY credit, account_code",
      [entryId],
    );
    return rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)]);
  }

  /** What the ledger says of an account, or of everything under a heading. Debit is positive. */
  async function balance(code) {
    const { rows } = await c.query(
      "SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS b FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id WHERE je.status = 'validated' AND jl.account_code LIKE $1 || '%'",
      [code],
    );
    return Number(rows[0].b);
  }

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const account = async (kind, id) =>
    (await one(`SELECT coa_aux_account AS own, coa_advance_account AS advance FROM ${kind}_master WHERE ${kind}_id = $1`, [id]));

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A charge and the rule its sale posts under. */
  async function charge(label, { disbursement = false, creditAccount, taxCodeId = null }) {
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#T${label.slice(0, 1)}${tag}`, `${label} ${tag}`, disbursement ? "DISBURSEMENT" : "REVENUE", disbursement],
    );
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, 'sale', '4111', $2, $3, $4)",
      [id, creditAccount, taxCodeId, disbursement],
    );
    return id;
  }

  /** A charge we buy, with the rule its purchase posts under: its account, and the VAT code of it. */
  async function bought(label, { debit, vat = null, disbursement = false }) {
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, $4, true, 'XAF') RETURNING dictionary_item_id`,
      [`#B${label.slice(0, 2)}${tag}`, `${label} ${tag}`, disbursement ? "DISBURSEMENT" : "EXPENSE", disbursement],
    );
    await c.query(
      `INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
       SELECT $1, 'purchase', $2, '4011', (SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
         WHERE j.country_code = 'CM' AND tc.code = $3 AND tc.effective_to IS NULL), $4`,
      [id, debit, vat, disbursement],
    );
    if (disbursement) {
      await c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'sale', '4111', '4731', true)", [id]);
    }
    return id;
  }

  /** A client as a won quotation leaves it: a draft, with no account of its own. */
  async function newClient(name, { days = null } = {}) {
    const row = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',$3) RETURNING client_id",
      [`${name} ${tag}`, `C-${name.slice(0, 3)}-${tag}`, days],
    );
    const file = await one(
      "INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id",
      [`F-${name.slice(0, 3)}-${tag}`, ENTITY, row.client_id],
    );
    return { id: row.client_id, file: await settled(c, file.dossier_id) };
  }

  /** An invoice of 100,000 of our own (19,250 of VAT) and `paid` spent for the client, posted. */
  async function invoice(client, { paid = 0, entryDate = today } = {}) {
    const draft = await invoices.createDraft(c, {
      entityId: ENTITY, clientId: client.id, dossierId: client.file, actor,
      lines: [
        { dictionary_item_id: service, qty: 1, unit_price: 100000 },
        ...(paid ? [{ dictionary_item_id: paidForClient, qty: 1, unit_price: paid, is_disbursement: true }] : []),
      ],
    });
    const { posted } = await invoices.submit(c, { invoiceId: await explained(c, draft.invoice_id), entryDate, actor });
    await checkLedger();
    return posted.invoice;
  }

  async function receive(client, amount) {
    const draft = await receipts.createDraft(c, { clientId: client.id, method: "BANK", treasuryAccountId: bank.treasury_account_id, amount, receivedOn: today, actor });
    const out = await receipts.post(c, { receiptId: draft.receipt_id, entityId: ENTITY, entryDate: today, actor });
    await checkLedger();
    return out;
  }

  async function credit(original, amount) {
    const draft = await credits.createDraft(c, {
      entityId: ENTITY, reversesInvoiceId: original.invoice_id, actor,
      lines: [{ dictionary_item_id: service, label: "Billed too much", amount }],
    });
    const out = await credits.post(c, { creditNoteId: draft.invoice_id, entryDate: today, actor });
    await checkLedger();
    return out;
  }

  /** Ask for, approve and disburse the payment of a posted document. */
  async function pay(sourceKind, sourceId) {
    const cr = await requests.requestPayment(c, { sourceKind, sourceId, actor });
    await requests.transition(c, { id: cr.cash_request_id, to: "VALIDATED", actor });
    await requests.transition(c, { id: cr.cash_request_id, to: "APPROVED", actor });
    const out = await requests.disburse(c, { id: cr.cash_request_id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
    return { amount: Number(cr.amount), entryId: out.entry_id };
  }

  const owedOn = async (id) => {
    const { rows } = await invoices.listPaged(c, { posted: "1", limit: "200" });
    return Number(rows.find((r) => r.invoice_id === id).owed);
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    credits = require("../../src/modules/finance/credit_note/credit_note.service");
    receipts = require("../../src/modules/finance/smart_receivables/smart_receivables.service");
    advances = require("../../src/modules/finance/proforma/proforma.service");
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    accounting = require("../../src/modules/master/party-accounting.service");
    compliance = require("../../src/modules/master/compliance/compliance.service");
    statements = require("../../src/modules/finance/financial_statement/financial_statement.service");
    templates = require("../../src/modules/documents/template/template.service");
    clients = require("../../src/modules/master/client_master/client_master.repo");
    treasury = require("../../src/modules/master/treasury_account/treasury_account.service");

    // Approving is signing, and who approves what is the workflow suites'
    // subject. This one is about what is posted once it is approved.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");

    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await treasury.create(c, { entityId: ENTITY, categoryId, actor, label: `Own accounts ${tag}`, currency: "XAF", opening_balance: 50000000, opening_date: today });

    const { tax_code_id: vat } = await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`,
    );
    service = await charge("Service", { creditAccount: "7061", taxCodeId: vat });
    paidForClient = await charge("Paid for client", { creditAccount: "4731", disbursement: true });

    // As every company is from its first active client and supplier on: the
    // general accounts are headings, and take no entry.
    const first = await newClient("First");
    await accounting.allocateAux(c, { kind: "client", partyId: first.id });
    await accounting.ensureMirror(c, { kind: "client", partyId: first.id, mirror: "ADVANCE" });
    const { supplier_id: s } = await one("INSERT INTO supplier_master (name, entity_id) VALUES ($1, $2) RETURNING supplier_id", [`First supplier ${tag}`, ENTITY]);
    await accounting.allocateAux(c, { kind: "supplier", partyId: s });
    const { rows } = await c.query("SELECT code FROM chart_of_accounts WHERE code IN ('4111','4011','4191') AND is_postable");
    expect(rows).toEqual([]);
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("an invoice posts to the client's own account, dated, with the day it is due", () => isolated(async () => {
    const client = await newClient("Dated", { days: 30 });
    const inv = await invoice(client, { paid: 40000 });
    const { own } = await account("client", client.id);
    expect(own).toMatch(/^4111\d{4}$/);
    expect(await legs(inv.entry_id)).toEqual([
      [own, 159250, 0], ["4432", 0, 19250], ["4731", 0, 40000], ["7061", 0, 100000],
    ]);
    expect(inv).toMatchObject({ status: "POSTED_LOCKED", issued_on: today, payment_due_on: plusDays(30) });
    expect(Number(inv.total_ttc)).toBe(159250);
    expect(await owedOn(inv.invoice_id)).toBe(159250);
  }));

  test("an advance is held on the client's own advance account, and the invoice that deducts it empties it", () => isolated(async () => {
    const client = await newClient("Advance");
    const { entry, advance } = await advances.recordPayment(c, {
      entityId: ENTITY, clientId: client.id, dossierId: client.file, amount: 60000, entryDate: today, sourceDocRef: "slip", actor,
    });
    await checkLedger();
    const { own, advance: held } = await account("client", client.id);
    expect(held).toMatch(/^4191\d{4}$/);
    expect(await legs(entry.entry_id)).toContainEqual([held, 0, 60000]);

    const inv = await invoice(client);
    expect(Number(inv.advance_applied)).toBe(60000);
    // What the paper prints as received, and so what it asks for (E2E-96).
    expect((await templates.loadRecord(c, "FINAL_INVOICE", inv.invoice_id)).data).toMatchObject({ advance_received: 60000, totals: { total_ttc: 119250 } });
    expect(await balance(held)).toBe(0);
    expect(await balance(own)).toBe(59250);
    expect(await owedOn(inv.invoice_id)).toBe(59250);
    expect(Number((await one("SELECT applied_amount FROM advance WHERE advance_id = $1", [advance.advance_id])).applied_amount)).toBe(60000);
  }));

  /** Record an advance on a file, as the form and Praxis AI do. */
  const advanceOn = (clientId, dossierId, amount, over = {}) => advances.recordPayment(c, {
    entityId: ENTITY, clientId, dossierId, amount, entryDate: today, sourceDocRef: "slip", actor, ...over,
  });

  /** Another company of the group, with the books an entry needs. */
  async function sisterCompany() {
    // Each company numbers its own papers, under its own prefix.
    const { entity_id: id } = await one("INSERT INTO corporate_entity (code, legal_name, doc_prefix) VALUES ($1, $2, $3) RETURNING entity_id", [`SIS${tag}`, `Sister ${tag}`, `S${tag.slice(-4)}`]);
    await c.query(
      "INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) SELECT $1, code, starts_on, ends_on, status FROM accounting_period WHERE entity_id = $2 AND $3::date BETWEEN starts_on AND ends_on ON CONFLICT (entity_id, code) DO NOTHING",
      [id, ENTITY, today],
    );
    return id;
  }

  test("an advance names the client's own file, run by the company that received it (E2E-79)", () => isolated(async () => {
    const client = await newClient("Holder");
    const other = await newClient("Other");
    const sister = await sisterCompany();
    const { n: before } = await one("SELECT count(*)::int AS n FROM advance");
    await expect(advanceOn(client.id, null, 500)).rejects.toMatchObject({
      code: "DOSSIER_REQUIRED", status: 422, message: "Choose the client's file. If there is none yet, open it first.",
    });
    await expect(advanceOn(client.id, other.file, 500)).rejects.toMatchObject({ code: "CLIENT_MISMATCH", status: 422 });
    await expect(advanceOn(client.id, client.file, 500, { entityId: sister })).rejects.toMatchObject({ code: "ENTITY_MISMATCH", status: 422 });
    // A file somebody is still filling in is not open yet.
    await c.query("UPDATE dossier SET status = 'DRAFT', ref = 'DRAFT-' || dossier_id WHERE dossier_id = $1", [other.file]);
    await expect(advanceOn(other.id, other.file, 500)).rejects.toMatchObject({ code: "DOSSIER_REQUIRED" });
    expect((await one("SELECT count(*)::int AS n FROM advance")).n).toBe(before);
  }));

  test("an invoice deducts only its own file's advances, and the preview shows exactly what is deducted (E2E-79)", () => isolated(async () => {
    const client = await newClient("Exact");
    const { dossier_id: second } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`F2-${tag}`, ENTITY, client.id]);
    await advanceOn(client.id, client.file, 200000); // more than the invoice below
    await advanceOn(client.id, second, 7000);
    // What the books held before a file and a company were asked for: nobody's to deduct.
    const sister = await sisterCompany();
    const { entry_id: theirs } = await one(
      "INSERT INTO journal_entry (entity_id, journal_id, period_id, entry_no, entry_date, description) SELECT $1, (SELECT journal_id FROM journal LIMIT 1), period_id, 1, $2, 'Received by the sister company' FROM accounting_period WHERE entity_id = $1 LIMIT 1 RETURNING entry_id",
      [sister, today],
    );
    await c.query(
      "INSERT INTO advance (client_id, dossier_id, amount, received_on, entry_id) VALUES ($1, NULL, 9000, $3::date - 9, NULL), (NULL, $2, 9000, $3::date - 9, NULL), ($1, $2, 9000, $3::date - 9, $4)",
      [client.id, client.file, today, theirs],
    );

    const draft = await invoices.createDraft(c, {
      entityId: ENTITY, clientId: client.id, dossierId: client.file, actor, lines: [{ dictionary_item_id: service, qty: 1, unit_price: 100000 }],
    });
    const shown = await invoices.previewTotals(c, { invoiceId: draft.invoice_id, entryDate: today });
    expect(shown).toMatchObject({ advance_applied: 119250, net_due: 0 });
    const { posted } = await invoices.submit(c, { invoiceId: await explained(c, draft.invoice_id), entryDate: today, actor });
    await checkLedger();
    expect(Number(posted.invoice.advance_applied)).toBe(shown.advance_applied);

    // What is left goes to the file's next invoice, never the second file's 7,000.
    const next = await invoices.createDraft(c, {
      entityId: ENTITY, clientId: client.id, dossierId: client.file, actor, lines: [{ dictionary_item_id: service, qty: 1, unit_price: 100000 }],
    });
    expect(await invoices.previewTotals(c, { invoiceId: next.invoice_id, entryDate: today })).toMatchObject({ advance_applied: 80750, net_due: 38500 });
    // With no file, an invoice has no advance to show: it used to show them all.
    const unfiled = await invoices.createDraft(c, { entityId: ENTITY, clientId: client.id, actor, lines: [{ dictionary_item_id: service, qty: 1, unit_price: 100000 }] });
    expect(await invoices.previewTotals(c, { invoiceId: unfiled.invoice_id, entryDate: today })).toMatchObject({ advance_applied: 0, net_due: 119250 });
  }));

  test("a payment, a credit note and its refund land where the invoice did, and the client ends at zero", () => isolated(async () => {
    const client = await newClient("Settled");
    const inv = await invoice(client);
    const { own } = await account("client", client.id);

    const note = await credit(inv, 20000); // 23,850 with its VAT
    expect(note.credit_note.client_id).toBe(client.id);
    expect(note.credit_note.dossier_id).toBe(client.file);
    expect(await legs(note.entry.entry_id)).toContainEqual([own, 0, 23850]);
    expect(await owedOn(inv.invoice_id)).toBe(95400);

    // The client pays the whole invoice all the same: what is over stays theirs.
    const paid = await receive(client, 119250);
    expect(await legs(paid.entry.entry_id)).toEqual([[bank.coa_code, 119250, 0], [own, 0, 119250]]);
    expect(await owedOn(inv.invoice_id)).toBe(0);
    expect(await balance(own)).toBe(-23850);

    expect((await receipts.get(c, paid.receipt.receipt_id)).left_to_use).toBe(23850);

    const refund = await pay("CLIENT_REFUND", note.credit_note.invoice_id);
    // Given back, it is not there to use on a later invoice.
    expect((await receipts.get(c, paid.receipt.receipt_id)).left_to_use).toBe(0);
    expect(refund.amount).toBe(23850);
    expect(await legs(refund.entryId)).toEqual([[own, 23850, 0], [bank.coa_code, 0, 23850]]);
    expect(await balance(own)).toBe(0);
  }));

  test("money received before its invoice was made is used on it afterwards, with nothing more in the books (E2E-98)", () => isolated(async () => {
    const client = await newClient("Early");
    const other = await newClient("Stranger");
    const paid = await receive(client, 20000);
    const id = paid.receipt.receipt_id;
    expect(await receipts.get(c, id)).toMatchObject({ left_to_use: 20000, allocations: [], open_invoices: [] });

    const inv = await invoice(client); // 119,250
    const theirs = await invoice(other);
    const { own } = await account("client", client.id);
    expect(await owedOn(inv.invoice_id)).toBe(119250);
    expect((await receipts.get(c, id)).open_invoices).toEqual([
      expect.objectContaining({ invoice_id: inv.invoice_id, doc_number: inv.doc_number, invoice_date: today, outstanding: "119250.00" }),
    ]);
    const listed = async () => (await receipts.list(c, { client_id: client.id })).find((r) => r.receipt_id === id);
    expect(await listed()).toMatchObject({ left_to_use: 20000, account_label: `Own accounts ${tag}`, entity_id: ENTITY });

    const entries = async () => (await one("SELECT count(*)::int AS n FROM journal_entry")).n;
    const before = await entries();
    const use = (invoiceId, amount) => receipts.allocate(c, { receiptId: id, invoiceId, amount, actor });
    const refused = async (attempt, expected) => {
      await raw.query("SAVEPOINT refused");
      await expect(attempt()).rejects.toMatchObject({ status: 422, ...expected });
      await raw.query("ROLLBACK TO SAVEPOINT refused");
    };
    await refused(() => use(theirs.invoice_id), { code: "INVOICE_NOT_OPEN", message: "Choose an unpaid invoice of the client who paid." });
    await refused(() => use(inv.invoice_id, 20001), { code: "ALLOCATION_TOO_HIGH", message: expect.stringMatching(/^Only 20,000\sXAF is left on this receipt\.$/) });

    // A part of it by hand, then the rest: one line on the invoice.
    expect(await use(inv.invoice_id, 5000)).toMatchObject({ left_to_use: 15000 });
    expect(await owedOn(inv.invoice_id)).toBe(114250);
    expect(await use(inv.invoice_id)).toMatchObject({ left_to_use: 0, open_invoices: [], allocations: [{ invoice_id: inv.invoice_id, doc_number: inv.doc_number, amount: "20000.00" }] });
    expect(await owedOn(inv.invoice_id)).toBe(99250);
    expect(await balance(own)).toBe(99250);
    expect(await entries()).toBe(before);
    await refused(() => use(inv.invoice_id), { code: "RECEIPT_USED_UP" });
    const collected = require("../../src/orchestration/handlers/receipt-posted-collected-signal");
    const signal = async () => (await collected.run(c, { entity_ref: `payment_receipt:${id}` })).signalled;
    expect(await signal()).toBe(0);

    // What is received next leaves more than the invoice needs: it takes only what it owes, and its file is collected.
    await receive(client, 99250);
    expect(await signal()).toBe(1);
    const draft = await receipts.createDraft(c, { clientId: client.id, method: "BANK", treasuryAccountId: bank.treasury_account_id, amount: 700, actor });
    await refused(() => receipts.allocate(c, { receiptId: draft.receipt_id, invoiceId: inv.invoice_id, actor }), { code: "RECEIPT_NOT_POSTED" });
  }));

  test("a receipt is posted on the day it was received, in the books of the company whose account it landed in (E2E-99)", () => isolated(async () => {
    const client = await newClient("Dated receipt");
    const inv = await invoice(client);
    const draftOn = (over = {}) => receipts.createDraft(c, {
      clientId: client.id, method: "BANK", treasuryAccountId: bank.treasury_account_id, amount: 50000, receivedOn: monthStart, actor, ...over,
    });
    const { entry } = await receipts.post(c, { receiptId: (await draftOn()).receipt_id, actor });
    await checkLedger();
    expect(entry).toMatchObject({ entity_id: ENTITY, entry_date: monthStart });
    expect(await owedOn(inv.invoice_id)).toBe(69250);

    // The same client pays another company of the group: its money pays that company's invoices only.
    const sister = await sisterCompany();
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    const theirs = await treasury.create(c, { entityId: sister, categoryId, actor, label: `Sister bank ${tag}`, currency: "XAF", opening_balance: 0, opening_date: today });
    const there = await draftOn({ treasuryAccountId: theirs.treasury_account_id });
    await raw.query("SAVEPOINT refused");
    await expect(receipts.post(c, { receiptId: there.receipt_id, entityId: ENTITY, actor })).rejects.toMatchObject({ code: "ENTITY_MISMATCH", status: 422 });
    await raw.query("ROLLBACK TO SAVEPOINT refused");
    const out = await receipts.post(c, { receiptId: there.receipt_id, actor });
    expect(out.entry.entity_id).toBe(sister);
    expect(await owedOn(inv.invoice_id)).toBe(69250);
    expect(await receipts.get(c, there.receipt_id)).toMatchObject({ left_to_use: 50000, open_invoices: [] });
    // Cash that names no till, with two companies: somebody has to say which one was paid.
    await expect(receipts.post(c, { receiptId: (await draftOn({ method: "CASH", treasuryAccountId: null })).receipt_id, actor })).rejects.toMatchObject({
      code: "ENTITY_REQUIRED", message: "Choose the company that received the money.",
    });
  }));

  test("an invoice is never credited above what it was issued for, earlier credit notes counted", () => isolated(async () => {
    const client = await newClient("Capped");
    const inv = await invoice(client); // 119,250
    await credit(inv, 60000); // 71,550 with its VAT, so 47,700 is left
    const over = await credits.createDraft(c, {
      entityId: ENTITY, reversesInvoiceId: inv.invoice_id, actor, lines: [{ dictionary_item_id: service, label: "Too much", amount: 50000 }],
    });
    // The window that posts it says so first (E2E-100), with what it comes to.
    const before = (entryDate = today) => credits.previewTotals(c, { creditNoteId: over.invoice_id, entryDate });
    expect(await before()).toMatchObject({
      totals: { subtotal_ht: 50000, tax_total: 9625, total: 59625 }, line_count: 1, missing: [], unnamed: [], books: null,
      credit: { number: inv.doc_number, currency: "XAF", total: 59625, open: 47700, above: true },
    });
    expect((await before("2035-06-15")).books).toMatchObject({ day: "2035-06-15", reason: "NO_MONTH" });
    await raw.query("SAVEPOINT refused");
    await expect(credits.post(c, { creditNoteId: over.invoice_id, entryDate: today, actor })).rejects.toMatchObject({
      code: "CREDIT_ABOVE_INVOICE", status: 422, message: expect.stringMatching(/59,625\sXAF with its VAT, and only 47,700\sXAF of .+ is left to credit/),
      details: { credit: { total: 59625, open: 47700 } },
    });
    await raw.query("ROLLBACK TO SAVEPOINT refused");
    expect(await credits.get(c, over.invoice_id)).toMatchObject({ status: "DRAFT", original_total: "119250.00", original_credited: "71550.00" });

    // Down to the last franc it is accepted, and then nothing is left.
    await credits.updateDraft(c, { creditNoteId: over.invoice_id, lines: [{ dictionary_item_id: service, label: "The rest", amount: 40000 }], actor });
    expect((await before()).credit).toMatchObject({ total: 47700, open: 47700, above: false });
    await credits.post(c, { creditNoteId: over.invoice_id, entryDate: today, actor });
    await checkLedger();
    expect(await balance((await account("client", client.id)).own)).toBe(0);
    await expect(credit(inv, 1)).rejects.toMatchObject({ code: "CREDIT_ABOVE_INVOICE", message: expect.stringContaining("already credited in full") });
  }));

  test("a client merged into another settles their old invoice on the account it was posted to", () => isolated(async () => {
    const { merge } = require("../../src/modules/master/party_merge/party_merge.service");
    const kept = await newClient("Kept");
    const gone = await newClient("Gone");
    await accounting.allocateAux(c, { kind: "client", partyId: kept.id });
    const old = await invoice(gone);
    const before = (await account("client", gone.id)).own;
    await merge(c, { kind: "client", survivorId: kept.id, loserId: gone.id, actor });

    const recent = await invoice({ id: kept.id, file: kept.file });
    const { own } = await account("client", kept.id);
    expect(own).not.toBe(before);
    const paid = await receive(kept, 238500);
    expect(await legs(paid.entry.entry_id)).toEqual([[bank.coa_code, 238500, 0], ...[before, own].sort().map((code) => [code, 0, 119250])]);
    expect([await balance(before), await balance(own)]).toEqual([0, 0]);
    expect([await owedOn(old.invoice_id), await owedOn(recent.invoice_id)]).toEqual([0, 0]);
    expect(await compliance.glParity(c, { kind: "client", partyId: kept.id })).toMatchObject({ docTotal: 238500, gl: 238500, flagged: false });
  }));

  test("what a merged client had left goes to the account of the invoice it pays, and both close (E2E-98)", () => isolated(async () => {
    const { merge } = require("../../src/modules/master/party_merge/party_merge.service");
    const kept = await newClient("Stays");
    const gone = await newClient("Goes");
    await accounting.allocateAux(c, { kind: "client", partyId: kept.id });
    const early = await receive(gone, 119250);
    const before = (await account("client", gone.id)).own;
    await merge(c, { kind: "client", survivorId: kept.id, loserId: gone.id, actor });
    const inv = await invoice(kept);
    const { own } = await account("client", kept.id);
    expect([await balance(before), await balance(own)]).toEqual([-119250, 119250]);
    await receipts.allocate(c, { receiptId: early.receipt.receipt_id, invoiceId: inv.invoice_id, actor });
    await checkLedger();
    expect([await balance(before), await balance(own)]).toEqual([0, 0]);
    expect(await owedOn(inv.invoice_id)).toBe(0);
  }));

  describe("a supplier", () => {
    async function newSupplier(name) {
      const row = await one(
        `INSERT INTO supplier_master (name, legal_name, entity_id, registration_status, verification_status, avl_status)
         VALUES ($1, $1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
        [`${name} ${tag}`, ENTITY],
      );
      return row.supplier_id;
    }
    /** 100,000 with 19,250 of VAT, 5,500 of it withheld for the tax authority: they are paid 113,750. */
    async function bill(supplierId) {
      const draft = await bills.createDraft(c, {
        entityId: ENTITY, supplierId, supplierRef: `B-${tag}`, vatTotal: 19250, whtTotal: 5500, dueOn: plusDays(-5), noPoReason: "RENT", actor,
        lines: [{ label: "Fuel", qty: 1, unit_price: 100000, expense_account: "6051" }],
      });
      const out = await bills.post(c, { supplierInvoiceId: draft.supplier_invoice_id, entryDate: today, actor });
      await checkLedger();
      return out.supplier_invoice;
    }

    test("their bill and its payment use their own account, and the tax withheld is not paid to them", () => isolated(async () => {
      const supplier = await newSupplier("Garage");
      const si = await bill(supplier);
      const { own } = await account("supplier", supplier);
      expect(own).toMatch(/^4011\d{4}$/);
      expect(await legs(si.entry_id)).toEqual([["4452", 19250, 0], ["6051", 100000, 0], ["4474", 0, 5500], [own, 0, 113750]]);
      expect(Number((await one("SELECT cached_payables FROM supplier_master WHERE supplier_id = $1", [supplier])).cached_payables)).toBe(113750);
      // Its paper reads in the order it is paid, with the VAT of its line (INV-06).
      expect((await templates.loadRecord(c, "SUPPLIER_INVOICE", si.supplier_invoice_id)).data).toMatchObject({
        lines: [{ amount: 100000, vat_amount: 19250 }], totals: { service_ht: 100000, vat_total: 19250, total_ttc: 119250, wht_total: 5500, net_payable: 113750 },
      });

      const paid = await pay("SUPPLIER_INVOICE", si.supplier_invoice_id);
      expect(paid.amount).toBe(113750);
      expect(await legs(paid.entryId)).toEqual([[own, 113750, 0], [bank.coa_code, 0, 113750]]);
      expect(await balance(own)).toBe(0);
      const after = await one("SELECT status, amount_paid FROM supplier_invoice WHERE supplier_invoice_id = $1", [si.supplier_invoice_id]);
      expect(after.status).toBe("PAID");
      expect(Number((await one("SELECT cached_payables FROM supplier_master WHERE supplier_id = $1", [supplier])).cached_payables)).toBe(0);
      expect(await compliance.glParity(c, { kind: "supplier", partyId: supplier })).toMatchObject({ docTotal: 113750, gl: 113750, flagged: false });
    }));

    test("a bill on an account followed file by file is asked for its file when it is entered, and posts with it", () => isolated(async () => {
      const supplier = await newSupplier("Haulier");
      const enter = (dossierId) => bills.createDraft(c, {
        entityId: ENTITY, supplierId: supplier, dossierId, vatTotal: 57750, noPoReason: "CARRIER_CREDIT", dueOn: today, actor,
        lines: [{ label: "Road transport", qty: 2, unit_price: 150000, expense_account: "6131" }],
      });
      await expect(enter(null)).rejects.toMatchObject({ code: "DOSSIER_REQUIRED", message: expect.stringContaining("account 6131") });

      const { file } = await newClient("Hauled");
      const draft = await enter(file);
      const listed = async () => (await bills.list(c, { supplier_id: supplier }))[0];
      expect(await listed()).toMatchObject({ draft_ttc: "357750.00", owed: null });

      const out = await bills.post(c, { supplierInvoiceId: draft.supplier_invoice_id, entryDate: today, actor });
      await checkLedger();
      const { own } = await account("supplier", supplier);
      expect(await legs(out.supplier_invoice.entry_id)).toEqual([["4452", 57750, 0], ["6131", 300000, 0], [own, 0, 357750]]);
      expect(await listed()).toMatchObject({ draft_ttc: null, owed: "357750.00" });
    }));

    test("a bill in euros that waits comes to its lines and VAT, in euros and cents, wherever it is read", () => isolated(async () => {
      const supplier = await newSupplier("Abroad");
      const ref = `EUR-${tag}`;
      const enter = (lines, vatTotal) => bills.createDraft(c, { entityId: ENTITY, supplierId: supplier, supplierRef: ref, currency: "EUR", vatTotal, noPoReason: "RENT", dueOn: today, lines, actor });
      // 1.5 x 33.35 is 50.025: a line is rounded to the cents of its own currency, never to the franc.
      const { supplier_invoice_id: id } = await enter([
        { label: "Spare parts", qty: 1.5, unit_price: 33.35, expense_account: "6051" },
        { label: "Fuel", qty: 2, unit_price: 100.1, expense_account: "6051" },
      ], 48.15);
      expect(Number((await one("SELECT amount_ttc FROM supplier_invoice WHERE supplier_invoice_id = $1", [id])).amount_ttc)).toBe(0);

      const [listed] = await bills.list(c, { supplier_id: supplier });
      expect(listed).toMatchObject({ currency: "EUR", draft_ttc: "298.38" });
      const { factsFor } = require("../../src/modules/workflow/approval-facts");
      const { [`supplier_invoice:${id}`]: asked } = await factsFor(c, [`supplier_invoice:${id}`]);
      expect(asked).toMatchObject({ amount: "298.38", currency: "EUR" });
      const search = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.search");
      const [found] = await search.search(c, { term: ref, folded: ref.toLowerCase(), limit: 5, fuzzy: false });
      expect(found).toMatchObject({ id, amount: 298.38, currency: "EUR" });
    }));

    test("a bill that names its charges books each on that charge's account, with its VAT where the charge says", () => isolated(async () => {
      const supplier = await newSupplier("Forwarder");
      const { file, id: clientId } = await newClient("Served");
      const haulage = await bought("Haulage", { debit: "6131", vat: "TVA_INPUT_TRANSPORT" });
      const paper = await bought("Paper", { debit: "6051", vat: "TVA_INPUT_PURCH" });
      const port = await bought("Port", { debit: "4731", disbursement: true });

      // What the form is told when a charge is picked.
      expect(await bills.chargeBooking(c, haulage)).toMatchObject({ expense_account: "6131", requires_analytic: true, vat_rate_percent: "19.2500" });
      expect(await bills.chargeBooking(c, port)).toMatchObject({ expense_account: "4731", requires_analytic: true, vat_rate_percent: null, is_disbursement: true });

      const lines = [
        { dictionary_item_id: haulage, label: "Haulage", qty: 1, unit_price: 300000, vat_amount: 57750 },
        { dictionary_item_id: paper, label: "Paper", qty: 2, unit_price: 50000, vat_amount: 19250 },
        { dictionary_item_id: port, label: "Port", qty: 1, unit_price: 200000, vat_amount: 38500 },
      ];
      const draft = await bills.createDraft(c, { entityId: ENTITY, supplierId: supplier, dossierId: file, whtTotal: 5500, noPoReason: "CARRIER_CREDIT", dueOn: today, lines, actor });
      expect(Number(draft.vat_total)).toBe(115500);
      expect(draft.lines.map((l) => l.expense_account).sort()).toEqual(["4731", "6051", "6131"]);
      const { supplier_invoice: si } = await bills.post(c, { supplierInvoiceId: draft.supplier_invoice_id, entryDate: today, actor });
      await checkLedger();
      const { own } = await account("supplier", supplier);
      expect(await legs(si.entry_id)).toEqual([
        ["4452", 19250, 0], ["4453", 57750, 0], ["4731", 238500, 0], ["6051", 100000, 0], ["6131", 300000, 0],
        ["4474", 0, 5500], [own, 0, 710000],
      ]);
      expect(Number(si.amount_ttc)).toBe(715500);

      // The client is billed what was paid for them, the supplier's VAT included: 4731 closes on that file.
      const billed = await invoices.createDraft(c, {
        entityId: ENTITY, clientId, dossierId: file, actor,
        lines: [{ dictionary_item_id: port, qty: 1, unit_price: 200000, supplier_vat_amount: 38500, is_disbursement: true }],
      });
      await invoices.submit(c, { invoiceId: await explained(c, billed.invoice_id), entryDate: today, actor });
      await checkLedger();
      const { left } = await one("SELECT COALESCE(SUM(debit - credit), 0) AS left FROM journal_line WHERE dossier_id = $1 AND account_code = '4731'", [file]);
      expect(Number(left)).toBe(0);
    }));

    test("the tax withheld from suppliers and the tax on salaries are remitted together, each from its own account", () => isolated(async () => {
      const taxes = require("../../src/modules/finance/tax_declaration/tax_declaration.service");
      const journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
      await bill(await newSupplier("Taxed"));
      await journal.buildAndInsert(c, {
        journalCode: "OD", entityId: ENTITY, entryDate: today, description: "Tax on salaries", sourceDocRef: `pay-${tag}`, source: "SYSTEM_RULE", validate: true, actor,
        lines: [{ account_code: "422", debit: 120000, credit: 0 }, { account_code: "4471", debit: 0, credit: 120000 }],
      });
      const month = { from: `${today.slice(0, 7)}-01`, to: today };
      const filed = await taxes.fileDeclaration(c, { entityId: ENTITY, kind: "WHT", periodCode: today.slice(0, 7), ...month, actor });
      const held = Object.fromEntries(filed.computed_dataset.by_account.map((a) => [a.account_code, a.amount]));
      expect(held["4471"]).toBeGreaterThanOrEqual(120000);
      expect(held["4474"]).toBeGreaterThanOrEqual(5500);
      await taxes.approveDeclaration(c, { id: filed.tax_declaration_id, actor });

      const paid = await pay("TAX", filed.tax_declaration_id);
      expect(paid.amount).toBe(Number(filed.amount_due));
      expect(await legs(paid.entryId)).toEqual([
        ["4471", held["4471"], 0], ["4474", held["4474"], 0], [bank.coa_code, 0, held["4471"] + held["4474"]],
      ]);
      expect((await taxes.withholdingReturn(c, { entity_id: ENTITY, ...month })).net_remittance).toBe(0);
    }));

    test("a paid bill reversed after a merge is unwound on the account it used", () => isolated(async () => {
      const { merge } = require("../../src/modules/master/party_merge/party_merge.service");
      const kept = await newSupplier("Kept garage");
      const gone = await newSupplier("Gone garage");
      await accounting.allocateAux(c, { kind: "supplier", partyId: kept });
      const held = await balance(bank.coa_code);
      const si = await bill(gone);
      const before = (await account("supplier", gone)).own;
      await pay("SUPPLIER_INVOICE", si.supplier_invoice_id);
      await merge(c, { kind: "supplier", survivorId: kept, loserId: gone, actor });
      await bills.reverse(c, { supplierInvoiceId: si.supplier_invoice_id, reason: "Entered twice", entryDate: today, actor });
      await checkLedger();
      expect(await balance(before)).toBe(0);
      expect(await balance((await account("supplier", kept)).own)).toBe(0);
      expect(await balance(bank.coa_code)).toBe(held);
      expect(await compliance.glParity(c, { kind: "supplier", partyId: kept })).toMatchObject({ docTotal: 0, gl: 0, flagged: false });
    }));
  });

  test("the ageing, each client's page, the trial balance and the balance sheet total the same receivable", () => isolated(async () => {
    const before = { ledger: await balance("411"), ageing: (await receipts.ageing(c, {})).total };
    const late = await newClient("Late", { days: 0 });
    const early = await newClient("Early", { days: 60 });
    await advances.recordPayment(c, { entityId: ENTITY, clientId: early.id, dossierId: early.file, amount: 19250, entryDate: today, sourceDocRef: "slip", actor });
    const first = await invoice(late, { paid: 30750 }); // 150,000
    await invoice(early); // 119,250, of which 100,000 left after the advance
    await credit(first, 10000); // 11,925
    await receive(late, 38075); // 100,000 left

    const ageing = await receipts.ageing(c, {});
    expect(ageing.total - before.ageing).toBe(200000);
    expect((await receipts.ageing(c, { clientId: late.id })).total).toBe(100000);
    expect((await receipts.ageing(c, { clientId: early.id })).total).toBe(100000);
    expect(Number((await clients.outstandingFor(c, late.id)).outstanding)).toBe(100000);
    expect((await balance("411")) - before.ledger).toBe(200000);

    const tb = await statements.trialBalance(c, { entityId: ENTITY });
    const owing = tb.rows.filter((r) => r.account_code.startsWith("411"));
    expect(owing.map((r) => r.account_code)).not.toContain("4111");
    expect(owing.reduce((sum, r) => sum + r.debit - r.credit, 0)).toBe(await balance("411"));
    expect(tb.totals.debit).toBe(tb.totals.credit);
    expect(await statements.bilan(c, { entityId: ENTITY })).toMatchObject({ balanced: true });
  }));

  test("an invoice with no client or no operations file says so before anybody approves it", () => isolated(async () => {
    const client = await newClient("Incomplete");
    const draft = async (over) => (await invoices.createDraft(c, {
      entityId: ENTITY, actor, lines: [{ dictionary_item_id: service, qty: 1, unit_price: 1000 }], ...over,
    })).invoice_id;
    const missing = async (id) => (await invoices.previewTotals(c, { invoiceId: id, entryDate: today })).missing;
    const submit = async (id) => invoices.submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });

    const empty = await draft({});
    expect(await missing(empty)).toEqual(["client_id", "dossier_id"]);
    await expect(submit(empty)).rejects.toMatchObject({ code: "INVOICE_INCOMPLETE", details: { missing: ["client_id", "dossier_id"] } });
    // Still a draft, to be completed.
    expect((await invoices.get(c, empty)).status).toBe("DRAFT");

    const noFile = await draft({ clientId: client.id });
    expect(await missing(noFile)).toEqual(["dossier_id"]);
    await expect(submit(noFile)).rejects.toThrow("This invoice has no operations file. Every invoice is recorded on the file it is for. Edit the draft, choose the file, then try again.");

    await invoices.updateDraft(c, { invoiceId: noFile, patch: { dossier_id: client.file }, actor });
    expect(await missing(noFile)).toEqual([]);
    expect((await submit(noFile)).posted.invoice.status).toBe("POSTED_LOCKED");
  }));

  test("an invoice prints its date and when it is due; one posted before it had them prints its entry's date", () => isolated(async () => {
    const client = await newClient("Printed", { days: 15 });
    const inv = await invoice(client);
    const { data: now } = await templates.loadRecord(c, "FINAL_INVOICE", inv.invoice_id);
    expect(now).toMatchObject({ date: today, due: plusDays(15) });
    expect(now.posted_on).toBeFalsy();

    await c.query("UPDATE invoice SET issued_on = NULL, payment_due_on = NULL WHERE invoice_id = $1", [inv.invoice_id]);
    const { data: old } = await templates.loadRecord(c, "FINAL_INVOICE", inv.invoice_id);
    // Its own date stays empty: a signature already on it seals what it read then.
    expect(old.date).toBeFalsy();
    expect(old.posted_on).toBe(today);
  }));
});
