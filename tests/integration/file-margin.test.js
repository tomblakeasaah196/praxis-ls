"use strict";

/**
 * What an operations file made, against a REAL ledger (INV-07; owner, 25/12/2026).
 *
 * A file showed a margin of 9,625 when it had made nothing: a charge paid for
 * the client was counted as a cost without its VAT, and as billed with it. One
 * rule now reads both sides (KB §6.7): a charge paid for the client is on both
 * at what the supplier was paid, VAT included; our own costs and our sales are
 * both before VAT.
 *
 *   1. AN AMOUNT PASSED ON AT COST adds nothing to the margin, with or without VAT.
 *   2. A BILL GIVES ONE COST PER LINE, with its charge, and takes them all back
 *      when it is reversed.
 *   3. A CREDIT NOTE lowers what the file made.
 *   4. Every reader of a file's costs and margin gives the same figures.
 *   5. SEVERAL COSTS FROM ONE PAPER, and a reconciliation of several lines
 *      settled twice, are recorded: one key per cost, never one per paper.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");
const { settled: settleFile, explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("what an operations file made (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };

  let pool;
  let raw;
  let c;
  let sold; // our own service, with VAT
  let port; // paid for the client, bought with VAT
  let duties; // paid for the client, no VAT on the bill
  let haulage; // our own cost, bought with VAT we deduct
  let svc;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  async function charge(name, direction, rules) {
    const disbursement = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $3, $4, 'service', 'DOCUMENTATION', 'UNIT', $5, $6, true, 'XAF') RETURNING dictionary_item_id`,
      [`#M${name.slice(0, 2).toUpperCase()}${tag}`, `${name} ${tag}`, `${name} (fr) ${tag}`, direction, disbursement, direction !== "EXPENSE"],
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

  async function newFile(status = "OPEN") {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,$4) RETURNING dossier_id", [`F-${n}`, ENTITY, clientId, status]);
    await settleFile(c, dossierId);
    return { clientId, dossierId, ref: `F-${n}` };
  }

  /** A supplier's bill on the file, posted, and the costs its event records. */
  async function billed(file, lines) {
    const { supplier_id: supplierId } = await one(
      `INSERT INTO supplier_master (name, legal_name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`Example Supplies ${tag}${Math.random()}`, ENTITY],
    );
    const draft = await svc.bills.createDraft(c, { entityId: ENTITY, supplierId, dossierId: file.dossierId, noPoReason: "CARRIER_CREDIT", dueOn: today, lines, actor });
    const { supplier_invoice: bill } = await svc.bills.post(c, { supplierInvoiceId: draft.supplier_invoice_id, entryDate: today, actor });
    const event = { entity_ref: `supplier_invoice:${bill.supplier_invoice_id}` };
    await svc.costsIn.run(c, event);
    return { ...bill, event };
  }
  async function invoiced(file, lines) {
    const draft = await svc.invoices.createDraft(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, lines, actor });
    const { posted } = await svc.invoices.submit(c, { invoiceId: await explained(c, draft.invoice_id), entryDate: today, actor });
    return posted.invoice;
  }

  const costsOf = async (file) =>
    (await svc.costs.listByDossier(c, file.dossierId, {})).map((r) => [r.dictionary_item_id, Number(r.amount)]).sort((a, b) => b[1] - a[1]);
  /** The file's figures as each of their readers gives them. */
  async function readers(file) {
    const { money } = await svc.files.overview(c, file.dossierId);
    const row = (await svc.reports.dossierMarginPortfolio(c, { limit: 1000 })).find((r) => r.dossier_id === file.dossierId);
    const { actual } = await svc.costs.reconcileDossier(c, { dossierId: file.dossierId });
    return {
      page: [money.revenue_ht, money.actual_cost, money.dossier_margin, money.margin_percent],
      report: row ? [Number(row.billed_ht), Number(row.actual_cost), Number(row.gross_margin), row.margin_percent === null ? null : Number(row.margin_percent)] : null,
      tracked: Number(actual),
    };
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    const at = (p) => require(`../../src/modules/${p}`);
    svc = {
      invoices: at("finance/final_invoice/final_invoice.service"), credits: at("finance/credit_note/credit_note.service"),
      bills: at("procurement/supplier_invoice/supplier_invoice.service"), costs: at("costing/cost_tracking/cost_tracking.service"),
      costings: at("costing/costing/costing.service"), sheet: at("costing/dossier_reconciliation/dossier_reconciliation.service"),
      sheetRepo: at("costing/dossier_reconciliation/dossier_reconciliation.repo"),
      files: at("operations/operations_file/operations_file.service"), reports: at("vault/report/report.repo"),
      charges: at("master/financial_dictionary/financial_dictionary.service"),
      costsIn: require("../../src/orchestration/handlers/supplier-invoice-posted-cost-entry"),
      costsOut: require("../../src/orchestration/handlers/supplier-invoice-reversed-cost-entry"),
    };
    noBrowser();
    // Settling a file is signing its statement (SIG-08): who confirms is pinned by approver-signs-books.
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle").mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    sold = await charge("Agency", "REVENUE", [["sale", "4111", "7061", "TVA_STD"]]);
    port = await charge("Port", "DISBURSEMENT", [["sale", "4111", "4731", null], ["purchase", "4731", "4011", null]]);
    duties = await charge("Duties", "DISBURSEMENT", [["sale", "4111", "4731", null], ["purchase", "4731", "4011", null]]);
    haulage = await charge("Haulage", "EXPENSE", [["purchase", "6131", "4011", "TVA_INPUT_PURCH"]]);
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("an amount passed on at cost adds nothing to the margin, with or without VAT", () => isolated(async () => {
    const file = await newFile();
    await billed(file, [
      { dictionary_item_id: port, label: "Port", qty: 1, unit_price: 50000, vat_amount: 9625 },
      { dictionary_item_id: duties, label: "Duties", qty: 1, unit_price: 20000 },
    ]);
    expect(await costsOf(file)).toEqual([[port, 59625], [duties, 20000]]);

    await invoiced(file, [{ dictionary_item_id: port, qty: 1, unit_price: 59625 }, { dictionary_item_id: duties, qty: 1, unit_price: 20000 }]);
    expect(await readers(file)).toEqual({ page: [79625, 79625, 0, 0], report: [79625, 79625, 0, 0], tracked: 79625 });
  }));

  test("our own cost counts before the VAT we deduct, and the margin is what we made before our own VAT", () => isolated(async () => {
    const file = await newFile();
    await billed(file, [
      { dictionary_item_id: port, label: "Port", qty: 1, unit_price: 50000, vat_amount: 9625 },
      { dictionary_item_id: haulage, label: "Haulage", qty: 1, unit_price: 30000, vat_amount: 5775 },
    ]);
    expect(await costsOf(file)).toEqual([[port, 59625], [haulage, 30000]]);
    // Nobody has billed it yet: a cost, and no rate to speak of.
    expect(await readers(file)).toEqual({ page: [0, 89625, -89625, null], report: [0, 89625, -89625, null], tracked: 89625 });

    await invoiced(file, [{ dictionary_item_id: port, qty: 1, unit_price: 59625 }, { dictionary_item_id: sold, qty: 1, unit_price: 100000 }]);
    // 159,625 billed before our 19,250 of VAT, 89,625 spent.
    expect(await readers(file)).toEqual({ page: [159625, 89625, 70000, 43.85], report: [159625, 89625, 70000, 43.85], tracked: 89625 });
  }));

  test("a bill reversed takes back its costs, charge by charge, once", () => isolated(async () => {
    const file = await newFile();
    const bill = await billed(file, [
      { dictionary_item_id: port, label: "Port", qty: 1, unit_price: 50000, vat_amount: 9625 },
      { dictionary_item_id: haulage, label: "Haulage", qty: 1, unit_price: 30000, vat_amount: 5775 },
    ]);
    expect(await svc.costsIn.run(c, bill.event)).toMatchObject({ skipped: expect.any(String) });
    await svc.bills.reverse(c, { supplierInvoiceId: bill.supplier_invoice_id, reason: "Entered twice", entryDate: today, actor });
    await svc.costsOut.run(c, bill.event);
    await svc.costsOut.run(c, bill.event);
    expect(await costsOf(file)).toEqual([[port, 59625], [haulage, 30000], [haulage, -30000], [port, -59625]]);
    expect((await readers(file)).tracked).toBe(0);
    // Each row says where it comes from, in the reader's two languages.
    const [row] = await svc.costs.listByDossier(c, file.dossierId, {});
    expect(row).toMatchObject({ bill_number: bill.doc_number, item_label_en: expect.stringContaining(tag), item_label_fr: expect.stringContaining("(fr)"), spent_on: today });
    // Nobody mapped it, and it is gone: nothing is left for a person to place.
    expect(await svc.sheetRepo.unaccountedFor(c, { dossierId: file.dossierId })).toEqual([]);
  }));

  test("a credit note lowers what the file made", () => isolated(async () => {
    const file = await newFile();
    await billed(file, [{ dictionary_item_id: haulage, label: "Haulage", qty: 1, unit_price: 30000, vat_amount: 5775 }]);
    const inv = await invoiced(file, [{ dictionary_item_id: sold, qty: 1, unit_price: 100000 }]);
    const note = await svc.credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: inv.invoice_id, lines: [{ dictionary_item_id: sold, label: "Billed too much", amount: 40000 }], actor });
    // A draft credits nothing.
    expect((await readers(file)).page).toEqual([100000, 30000, 70000, 70]);
    await svc.credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    expect(await readers(file)).toEqual({ page: [60000, 30000, 30000, 50], report: [60000, 30000, 30000, 50], tracked: 30000 });
  }));

  test("the charge's own page counts what was paid for it, and names the bill", () => isolated(async () => {
    const file = await newFile();
    const bill = await billed(file, [{ dictionary_item_id: port, label: "Port", qty: 1, unit_price: 50000, vat_amount: 9625 }]);
    await svc.costs.recordCosts(c, { dossierId: file.dossierId, entryDate: `${today.slice(0, 8)}01`, sourceDocRef: "TICKET 7", lines: [{ dictionary_item_id: port, amount: 1000 }], actor });
    const spend = await svc.charges.spend(c, port, { from: `${today.slice(0, 8)}01`, to: today });
    expect([spend.totals.actual, spend.totals.actual_count].map(Number)).toEqual([60625, 2]);
    expect(spend.documents.map((r) => [r.doc_number, Number(r.amount), r.doc_date])).toEqual(expect.arrayContaining([[bill.doc_number, 59625, today], ["TICKET 7", 1000, `${today.slice(0, 8)}01`]]));
  }));

  test("several costs from one paper are recorded together, and kept apart from a machine's key", () => isolated(async () => {
    const file = await newFile();
    const sheet = { dossierId: file.dossierId, entryDate: today, sourceDocRef: "RECEIPT 12", actor };
    await svc.costs.recordCosts(c, { ...sheet, lines: [{ dictionary_item_id: haulage, amount: 12000.4 }, { dictionary_item_id: port, amount: 5000 }, { category: "Parking", amount: 1500 }] });
    // The same paper again: a second page of it is not a duplicate.
    await svc.costs.recordCosts(c, { ...sheet, lines: [{ category: "Parking", amount: 500 }] });
    const rows = await svc.costs.listByDossier(c, file.dossierId, {});
    expect(rows.map((r) => [r.document_ref, r.source_ref, Number(r.amount)]).sort((a, b) => b[2] - a[2])).toEqual([12000, 5000, 1500, 500].map((n) => ["RECEIPT 12", null, n]));
  }));

  test("a reconciliation is filled, sent, settled, opened again and settled again", () => isolated(async () => {
    const file = await newFile();
    const costing = await svc.costings.createDraft(c, {
      data: { dossier_id: file.dossierId, lines: [
        { dictionary_item_id: haulage, label: "Haulage", qty: 1, unit_cost: 30000, is_disbursement: false },
        { dictionary_item_id: port, label: "Port", qty: 1, unit_cost: 50000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
      ] }, actor,
    });
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing.costing_id]);
    const step = { dossierId: file.dossierId, actor };
    // Every other file here is settled so that it can be billed; this one is filled first.
    await c.query("UPDATE dossier_reconciliation SET status = 'OPEN', settled_at = NULL WHERE dossier_id = $1", [file.dossierId]);
    const [own, passed] = (await svc.sheet.sheetFor(c, step)).lines;
    expect([own.budget_ttc, passed.budget_ttc]).toEqual([30000, 59625]);

    const { doc_id: docId } = await one("INSERT INTO document_vault (storage_path, doc_type, status, dossier_id) VALUES ('test://receipt', 'RECEIPT', 'VERIFIED', $1) RETURNING doc_id", [file.dossierId]);
    for (const line of [own, passed]) await svc.sheet.attachDocument(c, { ...step, costingLineId: line.costing_line_id, docId });
    const type = (line, actual_ttc) => svc.sheet.patchLine(c, { ...step, costingLineId: line.costing_line_id, fields: { actual_ttc, spent_on: today } });
    await type(own, 28000);
    await type(passed, 59625);

    // Entered as not budgeted, the cost of the bill waits for a person to put it on a line.
    const bill = await billed(file, [{ dictionary_item_id: port, label: "Port", qty: 1, unit_price: 50000, vat_amount: 9625, not_budgeted: true }]);
    const refused = await svc.sheet.submit(c, step).catch((e) => e);
    expect(refused).toMatchObject({ code: "UNACCOUNTED_SPEND" });
    const [waiting] = refused.details.unaccounted;
    expect(waiting).toMatchObject({ dictionary_item_id: port, amount: 59625, supplier_invoice_id: bill.supplier_invoice_id, bill_number: bill.doc_number });
    expect((await svc.sheet.unaccountedEntryFor(c, { ...step, costEntryId: waiting.cost_entry_id })).journal).toMatchObject({ entry_id: bill.entry_id });
    const mapped = await svc.sheet.mapUnaccounted(c, { ...step, costEntryId: waiting.cost_entry_id, costingLineId: passed.costing_line_id });
    expect(mapped.lines.map((l) => Number(l.posted))).toEqual([0, 59625]);

    const settled = async () => {
      expect((await svc.sheet.submit(c, step)).status).toBe("SUBMITTED");
      expect((await svc.sheet.settle(c, step)).status).toBe("SETTLED");
      return costsOf(file);
    };
    // The bill already carries what was paid for the client: only our own cost is recorded.
    expect(await settled()).toEqual([[port, 59625], [haulage, 28000]]);

    await svc.sheet.reopen(c, { ...step, reason: "A second receipt" });
    await type(own, 35000); // well over its 30,000
    await type(passed, 50000);
    await expect(svc.sheet.submit(c, step)).rejects.toMatchObject({ code: "SUBMISSION_BLOCKED" });
    await svc.sheet.applyReason(c, { ...step, reason: "One more trip", costingLineIds: [own.costing_line_id, passed.costing_line_id] });
    expect(await settled()).toEqual([[port, 59625], [haulage, 28000], [haulage, 7000], [port, -9625]]);
    expect((await readers(file)).tracked).toBe(85000);
    const { days } = await svc.sheet.timeline(c, step);
    expect(days).toEqual([{ day: today, actual_ttc: 85000 }]);
  }));
});
