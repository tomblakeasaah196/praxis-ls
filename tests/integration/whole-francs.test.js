"use strict";

/**
 * An amount in francs is whole, on paper and in the books, against a REAL
 * ledger (E2E-83; owner, 24/12/2026).
 *
 * The CFA franc has no cents. 19.25 % of 475,000 was kept as 91,437.50 and
 * printed as 91,438, so a page did not add up, and a client who paid the total
 * they read still owed half a franc. Each amount is now rounded once, where it
 * is worked out or typed, to the decimals of its own currency; everything after
 * that adds and subtracts whole numbers. The figures here are the awkward ones:
 * thirds, halves and quarter quantities.
 *
 *   1. FROM THE COSTING TO THE LEDGER the total is the same number, and paying
 *      what the page says closes the client's account.
 *   2. Every other way in and out of the books does the same: an advance, a
 *      credit note, a supplier's bill and its payment, a payment in parts, a
 *      loan, an asset.
 *   3. EUROS KEEP THEIR CENTS.
 *   4. WHAT WAS RECORDED IN CENTS before is still settled to the cent.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const { nested } = require("./helpers/nested-transaction");
const bankLoan = require("./helpers/bank-loan");
const { settled, explained } = require("./helpers/settled-file");
const { readPaper, addedUp } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("amounts in whole francs (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };

  let pool;
  let raw;
  let c;
  let bank;
  let sold; // our own service, with VAT
  let passedOn; // paid for the client
  let paper; // what we buy, with its VAT
  let svc;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  /** Each test leaves nothing behind for the next, and nothing it posted holds a part of a franc. */
  async function isolated(fn, { whole = true } = {}) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
      if (whole) expect(await inCents()).toEqual([]);
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** The ledger lines of this transaction that are not whole francs. */
  async function inCents() {
    const { rows } = await c.query(
      `SELECT je.description, jl.account_code, jl.debit, jl.credit FROM journal_line jl JOIN journal_entry je USING (entry_id)
        WHERE je.created_at = now() AND (jl.debit <> trunc(jl.debit) OR jl.credit <> trunc(jl.credit))`,
    );
    return rows;
  }

  /** Fire the ledger's deferred checks now, as a commit would. */
  async function checkLedger() {
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
  }

  async function legs(entryId) {
    const { rows } = await c.query(
      "SELECT account_code, SUM(debit)::numeric AS debit, SUM(credit)::numeric AS credit FROM journal_line WHERE entry_id = $1 GROUP BY 1 ORDER BY 3, 1", [entryId],
    );
    return rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)]);
  }

  /** What an account holds, debit positive. */
  const balance = async (code) =>
    Number((await one("SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS b FROM journal_line jl JOIN journal_entry je USING (entry_id) WHERE je.status = 'validated' AND jl.account_code = $1", [code])).b);
  const accountOf = async (kind, id) => (await one(`SELECT coa_aux_account AS code FROM ${kind}_master WHERE ${kind}_id = $1`, [id])).code;

  /** A charge, and the rules its sale and its purchase post under. */
  async function charge(name, direction, rules) {
    const disbursement = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, $5, true, 'XAF') RETURNING dictionary_item_id`,
      [`#W${name.slice(0, 2).toUpperCase()}${tag}`, `${name} ${tag}`, direction, disbursement, direction !== "EXPENSE"],
    );
    for (const [context, debit, credit, vat] of rules) {
      await c.query(
        `INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
         SELECT $1, $2, $3, $4, (SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
           WHERE j.country_code = 'CM' AND tc.code = $5 AND tc.effective_to IS NULL), $6`,
        [id, context, debit, credit, vat, disbursement],
      );
    }
    return id;
  }

  async function newFile() {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`F-${n}`, ENTITY, clientId]);
    await settled(c, dossierId);
    return { clientId, dossierId };
  }
  async function newSupplier() {
    const { supplier_id: id } = await one(
      `INSERT INTO supplier_master (name, legal_name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`Example Supplies ${tag}${Math.random()}`, ENTITY],
    );
    return id;
  }

  async function receive(clientId, amount) {
    const draft = await svc.receipts.createDraft(c, { clientId, method: "BANK", treasuryAccountId: bank.treasury_account_id, amount, receivedOn: today, actor });
    const out = await svc.receipts.post(c, { receiptId: draft.receipt_id, entityId: ENTITY, entryDate: today, actor });
    await checkLedger();
    return out;
  }
  async function invoiced(file, lines) {
    const draft = await svc.invoices.createDraft(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, lines, actor });
    const { posted } = await svc.invoices.submit(c, { invoiceId: await explained(c, draft.invoice_id), entryDate: today, actor });
    await checkLedger();
    return posted.invoice;
  }

  /** Approve a request and pay it, whole or in the parts given; the entry of each payment. */
  async function paid(cr, parts = [undefined]) {
    await svc.requests.transition(c, { id: cr.cash_request_id, to: "VALIDATED", actor });
    await svc.requests.transition(c, { id: cr.cash_request_id, to: "APPROVED", actor });
    const entries = [];
    for (const amount of parts) {
      const out = await svc.requests.disburse(c, { id: cr.cash_request_id, amount, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
      entries.push(out.entry_id);
    }
    await checkLedger();
    return entries;
  }
  const owedOn = async (invoiceId) => Number((await svc.invoices.listPaged(c, { posted: "1", limit: "200" })).rows.find((r) => r.invoice_id === invoiceId).owed);

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    const at = (p) => require(`../../src/modules/${p}`);
    svc = {
      costings: at("costing/costing/costing.service"), quotations: at("commercial/quotation/quotation.service"),
      invoices: at("finance/final_invoice/final_invoice.service"), credits: at("finance/credit_note/credit_note.service"),
      receipts: at("finance/smart_receivables/smart_receivables.service"), advances: at("finance/proforma/proforma.service"),
      bills: at("procurement/supplier_invoice/supplier_invoice.service"), orders: at("procurement/purchase_order/purchase_order.service"),
      requests: at("costing/cash_request/cash_request.service"), loans: at("finance/debt/debt.service"), assets: at("finance/asset/asset.service"),
      journal: at("finance/journal_entry/journal_entry.service"), templates: at("documents/template/template.service"),
    };
    // Who approves what is the workflow suites' subject; this one is about the figures.
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await at("master/treasury_account/treasury_account.service").create(c, { entityId: ENTITY, categoryId, actor, label: `Whole francs ${tag}`, currency: "XAF", opening_balance: 50000000, opening_date: today });
    sold = await charge("Agency", "REVENUE", [["sale", "4111", "7061", "TVA_STD"]]);
    passedOn = await charge("Port", "DISBURSEMENT", [["sale", "4111", "4731", null], ["purchase", "4731", "4011", null]]);
    paper = await charge("Stationery", "EXPENSE", [["purchase", "6051", "4011", "TVA_INPUT_PURCH"]]);
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the costing, the quotation, the invoice and the ledger hold one total, and paying it closes the client's account", () => isolated(async () => {
    const { clientId, dossierId } = await newFile();
    const { tax_code_id: vat } = await one("SELECT tax_code_id FROM posting_rule WHERE dictionary_item_id = $1", [sold]);
    const costing = await svc.costings.createDraft(c, {
      data: { dossier_id: dossierId, lines: [
        { dictionary_item_id: sold, label: "Agency", qty: 1, unit_cost: 475000, is_disbursement: false, tax_code_id: vat },
        { dictionary_item_id: sold, label: "Agency, per set", qty: 3, unit_cost: 333.33, is_disbursement: false, tax_code_id: vat },
        { dictionary_item_id: passedOn, label: "Port", qty: 1, unit_cost: 333333, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
        { dictionary_item_id: passedOn, label: "Port, per hour", qty: 2.5, unit_cost: 17777.77, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
      ] }, actor,
    });
    // 475,000 + 1,000 of ours, 333,333 + 44,444 for the client with their supplier's 64,167 + 8,555. The quotation adds our 91,438 + 193 of VAT.
    expect(Number(costing.total_ttc)).toBe(926499);
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing.costing_id]);

    const { quotation_id: id } = await svc.quotations.createFromCosting(c, { costingId: costing.costing_id, actor });
    const quoted = await svc.quotations.get(c, id);
    expect(quoted.lines.map((l) => Number(l.line_ht))).toEqual([475000, 1000, 397500, 52999]);
    expect([quoted.total_ht, quoted.total_ttc].map(Number)).toEqual([926499, 1018130]);
    await svc.quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [id]), entityId: ENTITY, actor });
    await svc.quotations.accept(c, { id, actor });

    const { invoice_id: invoiceId } = await svc.quotations.convert(c, { id, actor });
    const shown = await svc.invoices.previewTotals(c, { invoiceId, entryDate: today });
    expect(shown.totals).toEqual({ subtotal_ht: 476000, disbursement_total: 450499, tax_total: 91631, total: 1018130 });
    const { posted } = await svc.invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
    await checkLedger();
    expect(Number(posted.invoice.total_ttc)).toBe(1018130);
    const own = await accountOf("client", clientId);
    expect(await legs(posted.invoice.entry_id)).toEqual([[own, 1018130, 0], ["4432", 0, 91631], ["4731", 0, 450499], ["7061", 0, 476000]]);

    // The page a client pays from, both papers of it.
    for (const [kind, recordId] of [["QUOTATION", id], ["FINAL_INVOICE", invoiceId]]) {
      const { data } = await svc.templates.loadRecord(c, kind, recordId);
      const { service_ht: ours, disbursement_total: theirs, vat_total: tax, total_ttc: total } = data.totals;
      expect([kind, Number(ours) + Number(theirs || 0) + Number(tax), Number(total)]).toEqual([kind, 1018130, 1018130]);
    }
    await receive(clientId, 1018130);
    expect(await balance(own)).toBe(0);
    expect(await owedOn(invoiceId)).toBe(0);
  }));

  test("charges that come to half a franc: every paper adds up as it is read, and its total is the ledger's", () => isolated(async () => {
    const registry = require("../../src/services/documents/templates/registry");
    const kit = require("../../src/services/documents/templates/kit");
    const { clientId, dossierId } = await newFile();
    const { tax_code_id: vat } = await one("SELECT tax_code_id FROM posting_rule WHERE dictionary_item_id = $1", [sold]);
    const port = (label, qty, unit_cost) => ({ dictionary_item_id: passedOn, label, qty, unit_cost, is_disbursement: true, upstream_vat_rate_percent: 19.25 });
    const fee = (label, unit_cost) => ({ dictionary_item_id: sold, label, qty: 1, unit_cost, is_disbursement: false, tax_code_id: vat });
    // 125,000 with its 24,062.50 of VAT and the four like it, then our fees, sold with 91,437.50 and 17,326.93.
    const costing = await svc.costings.createDraft(c, {
      data: { dossier_id: dossierId, lines: [
        port("Clearance", 1, 125000), port("Documentation", 1, 45000), port("Port, 20ft", 3, 96500), port("Handling, 20ft", 3, 118750), port("Handling, 40ft", 2, 167300),
        fee("Agency", 475000), fee("File opening", 90010),
      ] }, actor,
    });
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing.costing_id]);
    const { quotation_id: id } = await svc.quotations.createFromCosting(c, { costingId: costing.costing_id, actor });
    await svc.quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [id]), entityId: ENTITY, actor });
    await svc.quotations.accept(c, { id, actor });
    const { invoice_id: invoiceId } = await svc.quotations.convert(c, { id, actor });
    const { posted } = await svc.invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
    const note = await svc.credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: invoiceId, actor, lines: [
      { dictionary_item_id: passedOn, label: "Clearance", amount: 149062.5 }, { dictionary_item_id: passedOn, label: "Documentation", amount: 53662.5 },
      { dictionary_item_id: sold, label: "Agency", amount: 200 },
    ] });
    const credited = await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    await checkLedger();

    const [billed, back] = [2045569, 202965]; // 1,371,794 + 565,010 + 108,765 (the costing: without that VAT of ours), and 149,063 + 53,663 + 200 + 39
    for (const [kind, recordId, total] of [["COSTING", costing.costing_id, 1936804], ["QUOTATION", id, billed], ["FINAL_INVOICE", invoiceId, billed], ["CREDIT_NOTE", note.invoice_id, back]]) {
      const { data } = await svc.templates.loadRecord(c, kind, recordId);
      expect([kind, data.lines.map((l) => l.amount).filter((a) => !Number.isInteger(a))]).toEqual([kind, []]);
      for (const language of ["en", "fr"]) {
        const page = readPaper(registry.get(kind).build(data, { ...kit.defaults(), language }, { legal_name: "Example" }, null));
        expect([kind, language, page.total, addedUp(page)]).toEqual([kind, language, total, { rows: total, parts: total }]);
        expect([kind, language, page.text.includes(kit.words(total, language, 0))]).toEqual([kind, language, true]);
      }
    }
    const own = await accountOf("client", clientId);
    const onAccount = async (entryId) => (await legs(entryId)).find(([account]) => account === own);
    expect([await onAccount(posted.invoice.entry_id), await onAccount(credited.entry.entry_id)]).toEqual([[own, billed, 0], [own, 0, back]]);
    expect(await balance(own)).toBe(billed - back);
  }));

  test("an advance and a credit note typed with cents are recorded whole, and the client still ends at zero", () => isolated(async () => {
    const file = await newFile();
    const { advance } = await svc.advances.recordPayment(c, { entityId: ENTITY, ...file, amount: 333333.33, entryDate: today, sourceDocRef: "slip", actor });
    expect(Number(advance.amount)).toBe(333333);
    const inv = await invoiced(file, [{ dictionary_item_id: sold, qty: 1, unit_price: 475000 }]); // 566,438
    expect(Number(inv.advance_applied)).toBe(333333);
    expect(await owedOn(inv.invoice_id)).toBe(233105);

    const note = await svc.credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: inv.invoice_id, lines: [{ dictionary_item_id: sold, label: "Billed too much", amount: 33333.33 }], actor });
    const { totals } = await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    await checkLedger();
    expect(totals).toMatchObject({ subtotal_ht: 33333, tax_total: 6417, total: 39750 });
    expect(await owedOn(inv.invoice_id)).toBe(193355);
    await receive(file.clientId, 193355);
    expect(await balance(await accountOf("client", file.clientId))).toBe(0);
  }));

  test("a supplier's bill is whole with its VAT and the tax withheld, and its payment closes the supplier's account", () => isolated(async () => {
    const supplierId = await newSupplier();
    const draft = await svc.bills.createDraft(c, {
      entityId: ENTITY, supplierId, whtTotal: 5.5, noPoReason: "UTILITIES", dueOn: today, actor,
      lines: [{ dictionary_item_id: paper, label: "Stationery", qty: 3, unit_price: 333.33, vat_amount: 192.5 }, { dictionary_item_id: paper, label: "Printing", qty: 1, unit_price: 1000.5, vat_amount: 192.6 }],
    });
    const { supplier_invoice: bill } = await svc.bills.post(c, { supplierInvoiceId: draft.supplier_invoice_id, entryDate: today, actor });
    await checkLedger();
    const own = await accountOf("supplier", supplierId);
    expect([bill.amount_ht, bill.vat_total, bill.wht_total, bill.amount_ttc].map(Number)).toEqual([2001, 386, 6, 2387]);
    expect(await legs(bill.entry_id)).toEqual([["4452", 386, 0], ["6051", 2001, 0], ["4474", 0, 6], [own, 0, 2381]]);

    const cr = await svc.requests.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: bill.supplier_invoice_id, actor });
    expect(Number(cr.amount)).toBe(2381);
    await paid(cr);
    expect(await balance(own)).toBe(0);
  }));

  test("an order is worked out again when its currency or what is taken off it changes: euros keep their cents", () => isolated(async () => {
    const supplierId = await newSupplier();
    const totalsOf = (po) => [po.total_ht, po.total_vat, po.total_ttc, po.net_payable].map(Number);
    const po = await svc.orders.createDraft(c, { supplierId, currency: "XAF", noRequestReason: "URGENT", items: [{ dictionary_item_id: paper, label: "Stationery", qty: 3, unit_price: 333.33 }], actor });
    expect(totalsOf(po)).toEqual([1000, 193, 1193, 1193]);
    const less = await svc.orders.updateDraft(c, { poId: po.po_id, patch: { air_rate: 5.5 }, actor });
    expect(totalsOf(less)).toEqual([1000, 193, 1193, 1138]);
    const euros = await svc.orders.updateDraft(c, { poId: po.po_id, patch: { currency: "EUR" }, actor });
    expect(totalsOf(euros)).toEqual([999.99, 192.5, 1192.49, 1137.49]);
  }));

  test("a request paid in parts ends exactly at what was asked, each entry whole and balanced", () => isolated(async () => {
    const cr = await svc.requests.createDraft(c, {
      category: "OVH", costCenter: "Head office", overheadJustification: "Integration test", beneficiary: "A. Holder", disbursementMethod: "CASH", isCashAdvance: false, actor,
      lines: [{ dictionary_item_id: paper, label: "Stationery", qty: 3, unit_cost: 333.33, vat_percent: 19.25 }, { label: "Courier", qty: 1, unit_cost: 777.77, settle_account: "6051" }],
    });
    expect(Number(cr.amount)).toBe(1971); // 1,000 and its 193, and 778
    await svc.requests.transition(c, { id: cr.cash_request_id, to: "SUBMITTED", entityId: ENTITY, actor });
    const entries = await paid(cr, [500.5, undefined]);
    const out = await Promise.all(entries.map(legs));
    expect(out.map((rows) => rows.find(([code]) => code === bank.coa_code)[2])).toEqual([501, 1470]);
    const sum = (code) => out.flat().filter(([a]) => a === code).reduce((n, [, debit]) => n + debit, 0);
    expect([sum("6051"), sum("4452")]).toEqual([1778, 193]);
    expect((await svc.requests.get(c, cr.cash_request_id)).status).toBe("DISBURSED");
  }));

  test("a loan is drawn, repaid by thirds, one of them in two payments, and settled", () => isolated(async () => {
    // Forty days ago, so it owes one month of interest: 7.5% a year of 1,000,000.
    const on = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
    await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, date_trunc('month', $3::date)::date, (date_trunc('month', $3::date) + interval '1 month - 1 day')::date, 'OPEN') ON CONFLICT DO NOTHING", [ENTITY, on.slice(0, 7), on]);
    const loan = await bankLoan(c, { entityId: ENTITY, principal: 1000000.4, interest_rate: 7.5, into: bank, on });
    expect(Number(loan.principal)).toBe(1000000);
    const ask = (principalPart, interestPart = 0) => svc.requests.requestPayment(c, { sourceKind: "LOAN_REPAYMENT", sourceId: loan.debt_engagement_id, principalPart, interestPart, actor });
    const entries = [];
    for (const [principalPart, interestPart, parts] of [[333333.33, 6249.99], [333333.33, 0, [100001, undefined]], [333334]]) {
      const cr = await ask(principalPart, interestPart);
      // What is asked for is spoken for: nobody can ask for it a second time.
      if (principalPart === 333334) await expect(ask(1)).rejects.toMatchObject({ code: "OVER_PRINCIPAL", details: { principal_left: 0 } });
      entries.push(...await paid(cr, parts));
    }
    const repaid = await one("SELECT SUM(principal_part)::numeric AS p, SUM(interest_part)::numeric AS i FROM debt_repayment WHERE debt_engagement_id = $1", [loan.debt_engagement_id]);
    expect([Number(repaid.p), Number(repaid.i)]).toEqual([1000000, 6250]);
    const done = await svc.loans.get(c, loan.debt_engagement_id);
    expect(done.status).toBe("SETTLED");
    const booked = (await Promise.all([...done.charges.map((l) => l.entry_id), ...entries].map(legs))).flat();
    const debit = (code) => booked.filter(([a]) => a.startsWith(code)).reduce((n, [, amount]) => n + amount, 0);
    // The interest is a cost once, when it falls due; paying it settles the bank's account, like the principal.
    expect([debit("16"), debit("67")]).toEqual([1006250, 6250]);
  }));

  /** Three open months of the test's own, so the day it runs changes nothing. */
  async function months() {
    for (const m of ["03", "04", "05"]) {
      await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, $3::date, ($3::date + interval '1 month - 1 day')::date, 'OPEN')", [ENTITY, `2041-${m}`, `2041-${m}-01`]);
    }
  }
  const machine = { entity_id: ENTITY, label: "Example printer", acquisition_cost: 100000, residual_value: 0, useful_life_months: 3, acquired_on: "2041-03-01", coa_depr_code: "2845" };

  test("an asset is written down in whole francs to exactly zero, and so is one whose plan was drawn up in cents", () => isolated(async () => {
    await months();
    const fresh = await svc.assets.create(c, { data: { ...machine, acquisition_cost: 100000.4 }, actor });
    const old = await svc.assets.create(c, { data: { ...machine, label: "Example scanner" }, actor });
    await c.query("UPDATE depreciation_schedule SET amount = CASE period_code WHEN '2041-05' THEN 33333.34 ELSE 33333.33 END WHERE asset_id = $1", [old.asset_id]);
    for (const { asset_id: id } of [fresh, old]) {
      const taken = [];
      for (const m of ["03", "04", "05"]) taken.push(Number((await svc.assets.depreciate(c, { id, period_code: `2041-${m}`, actor })).depreciation.amount));
      await checkLedger();
      expect(taken).toEqual([33333, 33333, 33334]);
      expect(Number((await svc.assets.get(c, id)).net_book_value)).toBe(0);
      // Asked again, a month already posted posts nothing.
      expect((await svc.assets.depreciate(c, { id, period_code: "2041-05", actor })).already_posted).toBe(true);
      expect(Number((await one("SELECT COUNT(*) AS n FROM journal_entry WHERE source_doc_ref = $1", [`asset:${id}`])).n)).toBe(3);
    }
  }));

  test("an invoice and a bill recorded in cents before are still settled to the cent", () => isolated(async () => {
    const accounting = require("../../src/modules/master/party-accounting.service");
    const file = await newFile();
    const own = await accounting.ownAccount(c, { kind: "client", partyId: file.clientId });
    const entry = (lines, sourceDocRef) => svc.journal.buildAndInsert(c, { journalCode: "OD", entityId: ENTITY, entryDate: today, description: "Before whole francs", sourceDocRef, source: "SYSTEM_RULE", lines, validate: true, actor });

    const { invoice_id: invoiceId } = await one(
      `INSERT INTO invoice (entity_id, client_id, dossier_id, type, status, doc_number, issued_on, service_ht, vat_total, total_ttc, currency)
       VALUES ($1, $2, $3, 'FINAL', 'POSTED_LOCKED', $4, $5, 611268.34, 117669.16, 728937.50, 'XAF') RETURNING invoice_id`,
      [ENTITY, file.clientId, file.dossierId, `OLD-${tag}`, today],
    );
    const sale = await entry([
      { account_code: own, debit: 728937.5, credit: 0, dossier_id: file.dossierId }, { account_code: "7061", debit: 0, credit: 611268.34, dossier_id: file.dossierId },
      { account_code: "4432", debit: 0, credit: 117669.16, dossier_id: file.dossierId },
    ], `invoice:${invoiceId}`);
    await c.query("UPDATE invoice SET entry_id = $2 WHERE invoice_id = $1", [invoiceId, sale.entry.entry_id]);
    await receive(file.clientId, 728937.5);
    expect(await balance(own)).toBe(0);
    expect(await owedOn(invoiceId)).toBe(0);

    const supplierId = await newSupplier();
    const theirs = await accounting.ownAccount(c, { kind: "supplier", partyId: supplierId });
    const { supplier_invoice_id: billId } = await one(
      `INSERT INTO supplier_invoice (entity_id, supplier_id, supplier_ref, amount_ht, vat_total, amount_ttc, status) VALUES ($1, $2, $3, 999.99, 192.50, 1192.49, 'POSTED_LOCKED') RETURNING supplier_invoice_id`,
      [ENTITY, supplierId, `B-${tag}`],
    );
    const bought = await entry([{ account_code: "6051", debit: 1192.49, credit: 0 }, { account_code: theirs, debit: 0, credit: 1192.49 }], `supplier_invoice:${billId}`);
    await c.query("UPDATE supplier_invoice SET entry_id = $2 WHERE supplier_invoice_id = $1", [billId, bought.entry.entry_id]);
    const cr = await svc.requests.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: billId, actor });
    expect(Number(cr.amount)).toBe(1192.49);
    await paid(cr);
    expect(await balance(theirs)).toBe(0);
  }, { whole: false }));
});
