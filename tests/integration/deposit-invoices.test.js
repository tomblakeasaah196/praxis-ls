"use strict";

/**
 * Deposit invoices, against a REAL database (BIL-01, D9, KB §8.1).
 *
 * A client was asked for a deposit by mail or by phone, and the money was a
 * receipt once it had come: no paper said how much, for which file or what for,
 * and the final invoice had no deposit invoice to quote. One is now issued
 * before the money, or made with it, and every deposit is paid on one.
 *
 * The figures are the owner's example: 8,000,000 of disbursements, 2,000,000 of
 * services and 385,000 of VAT. Everything happens inside one transaction that is
 * rolled back. Needs DATABASE_URL and TEST_ENTITY_ID.
 */

const { clientPapers } = require("./helpers/client-papers");
const { explained } = require("./helpers/settled-file");
const { box, summary, text } = require("../helpers/printed-paper");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

const DUTIES = 8000000;
const FEES = 2000000;

d("deposit invoices (real Postgres)", () => {
  const bench = clientPapers();
  const { ENTITY, actor, tag, today, templates, isolated, one, newFile, quote, send, page } = bench;
  const deposits = require("../../src/modules/finance/deposit_invoice/deposit_invoice.service");
  let c;
  let svc;
  let fee;
  let duties;

  beforeAll(async () => {
    ({ c, svc, fee } = await bench.open());
    ({ dictionary_item_id: duties } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, 'Customs Duties', 'Droits de douane', 'DISBURSEMENT', 'disbursement', 'CUSTOMS', 'UNIT', true, true, true, 'XAF') RETURNING dictionary_item_id`, [`#D${tag}`]));
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'sale', '4111', '4731', true)", [duties]);
  }, 60000);
  afterAll(bench.close);

  const counting = (on) => c.query("UPDATE corporate_entity SET deposit_vat = $2 WHERE entity_id = $1", [ENTITY, on]);
  const stdVat = async () => (await one(
    `SELECT tc.tax_code_id AS id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
      WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`)).id;
  const lines = async () => [
    { dictionary_item_id: duties, label: "Customs Duties", qty: 1, unit_price: DUTIES, is_disbursement: true },
    { dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: FEES, tax_code_id: await stdVat() },
  ];
  /** A file whose client accepted the offer. */
  async function acceptedFile() {
    const file = await newFile("SEA_FREIGHT_IMPORT", {});
    const id = await quote({ client_id: file.clientId, dossier_id: file.dossierId, lines: (await lines()).map((l) => ({ ...l, unit_cost: l.is_disbursement ? l.unit_price : 0 })) });
    await send(id);
    await svc.quotations.accept(c, { id, how: "TOLD", actor });
    return { ...file, quotationId: id };
  }
  const ask = (file, amount, over = {}) => deposits.issue(c, { dossierId: file.dossierId, amount, issuedOn: today, actor, ...over });
  const pay = (file, amount, over = {}) =>
    svc.advances.recordPayment(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, amount, entryDate: today, sourceDocRef: "slip", actor, ...over });
  const count = async (sql, params) => Number((await one(sql, params)).n);
  const entries = () => count("SELECT count(*) AS n FROM journal_entry");
  const covers = (it) => [it.disbursement_amount, it.service_amount];

  test("asked before the money: numbered in its own series, it says what it covers and books nothing", isolated(async () => {
    const file = await acceptedFile();
    const before = await entries();
    const first = await ask(file, 9000000);
    expect(first.doc_number).toMatch(/-DI-\d{4}-\d+$/);
    expect(first).toMatchObject({ status: "UNPAID", received: 0, amount: 9000000, client_id: file.clientId, entity_id: ENTITY, quotation_id: file.quotationId, vat_counted: false });
    expect(covers(first)).toEqual([DUTIES, 1000000]);
    // The next one starts where the first stops, though nothing was paid.
    expect(covers(await ask(file, 500000))).toEqual([0, 500000]);
    expect(await deposits.covers(c, { dossierId: file.dossierId, amount: 500000 })).toMatchObject({ disbursement: 0, service: 500000, counted: false });
    expect(await entries()).toBe(before);
  }));

  test("the money recorded on it pays it, in one payment or several", isolated(async () => {
    const file = await acceptedFile();
    const { deposit_invoice_id: id, doc_number: number } = await ask(file, 1000000);
    const { advance, deposit_invoice: on } = await pay(file, 400000, { depositInvoiceId: id });
    expect(on).toEqual({ deposit_invoice_id: id, doc_number: number });
    // A receipt keeps its own number.
    expect(advance.doc_number).toMatch(/-PRO-/);
    expect(await deposits.get(c, id)).toMatchObject({ status: "PART_PAID", received: 400000 });
    await pay(file, 600000, { depositInvoiceId: id });
    const paid = await deposits.get(c, id);
    expect(paid).toMatchObject({ status: "PAID", received: 1000000 });
    expect(paid.payments.map((x) => x.amount)).toEqual([400000, 600000]);
    expect(await count("SELECT count(*) AS n FROM deposit_invoice WHERE dossier_id = $1", [file.dossierId])).toBe(1);
    await expect(pay(file, 1000, { depositInvoiceId: id })).rejects.toMatchObject({ code: "DEPOSIT_PAID", status: 409 });
  }));

  test("money that came without one makes it at that moment, for what came", isolated(async () => {
    const file = await acceptedFile();
    const { deposit_invoice: made, advance } = await pay(file, 9000000);
    const it = await deposits.get(c, made.deposit_invoice_id);
    expect(it).toMatchObject({ status: "PAID", amount: 9000000, received: 9000000, quotation_id: file.quotationId });
    expect(covers(it)).toEqual([DUTIES, 1000000]);
    expect(advance.deposit_invoice_id).toBe(made.deposit_invoice_id);
    // No quotation to read it on: the paper is made all the same, and says nothing of what it covers.
    const bare = await newFile("SEA_FREIGHT_IMPORT", {});
    const plain = await deposits.get(c, (await pay(bare, 50000)).deposit_invoice.deposit_invoice_id);
    expect([plain.status, ...covers(plain), plain.quotation_id]).toEqual(["PAID", null, null, null]);
  }));

  test("a deposit asked for, half paid, leaves the next one only what it does not cover", isolated(async () => {
    const file = await acceptedFile();
    const { deposit_invoice_id: id } = await ask(file, 9000000);
    await pay(file, 5000000, { depositInvoiceId: id });
    // 3,000,000 of duties and 1,000,000 of services are still to come on the first.
    expect(covers(await ask(file, 2000000))).toEqual([0, 1385000]);
  }));

  test("the final invoice names each by its deposit invoice, and a deposit recorded before by its own number", isolated(async () => {
    const file = await acceptedFile();
    const { deposit_invoice: first } = await pay(file, 3000000);
    const { advance: old } = await pay(file, 1000000);
    await c.query("UPDATE advance SET deposit_invoice_id = NULL WHERE advance_id = $1", [old.advance_id]);
    const { invoice_id: id } = await svc.invoices.createDraft(c, { entityId: ENTITY, clientId: file.clientId, dossierId: file.dossierId, quotationId: file.quotationId, lines: await lines(), actor });
    const numbers = [first.doc_number, old.doc_number].sort();
    expect((await svc.invoices.previewTotals(c, { invoiceId: id })).deposits.map((x) => x.number).sort()).toEqual(numbers);
    await svc.invoices.submit(c, { invoiceId: await explained(c, id), entryDate: today, actor });
    expect((await templates.loadRecord(c, "FINAL_INVOICE", id)).data.deposits.map((x) => x.number).sort()).toEqual(numbers);
  }));

  test("money goes on a deposit invoice of the same client, file and company that is still open", isolated(async () => {
    const [mine, other] = [await acceptedFile(), await acceptedFile()];
    const { deposit_invoice_id: id } = await ask(mine, 100000);
    const before = await entries();
    await expect(pay(other, 100000, { depositInvoiceId: id })).rejects.toMatchObject({ code: "DEPOSIT_MISMATCH" });
    await deposits.cancel(c, { id, reason: "Asked for the wrong amount", actor });
    await expect(pay(mine, 100000, { depositInvoiceId: id })).rejects.toMatchObject({ code: "DEPOSIT_CANCELLED" });
    expect(await entries()).toBe(before);
    await expect(ask(mine, 100000, { quotationId: other.quotationId })).rejects.toMatchObject({ code: "QUOTATION_MISMATCH" });
  }));

  test("cancelled, it keeps its number and its reason and frees what it covered; one with money on it is not", isolated(async () => {
    const file = await acceptedFile();
    const first = await ask(file, 9000000);
    const gone = await deposits.cancel(c, { id: first.deposit_invoice_id, reason: "Asked for the wrong amount", actor });
    expect(gone).toMatchObject({ status: "CANCELLED", doc_number: first.doc_number, cancel_reason: "Asked for the wrong amount" });
    await expect(deposits.cancel(c, { id: first.deposit_invoice_id, reason: "Again", actor })).rejects.toMatchObject({ code: "ALREADY_CANCELLED" });
    const second = await ask(file, 9000000);
    expect(second.doc_number).not.toBe(first.doc_number);
    expect(covers(second)).toEqual([DUTIES, 1000000]);
    await pay(file, 1000, { depositInvoiceId: second.deposit_invoice_id });
    await expect(deposits.cancel(c, { id: second.deposit_invoice_id, reason: "Too late", actor })).rejects.toMatchObject({ code: "DEPOSIT_PAID", status: 409 });
  }));

  // People live in LIVE: in TEST, who asks may have no row to point at.
  test("somebody this mode does not know asks for one, records the money and cancels another", isolated(async () => {
    const file = await acceptedFile();
    const stranger = { user_id: "5f0c1d2e-0000-4000-8000-000000000042" };
    const first = await ask(file, 9000000, { actor: stranger });
    expect((await deposits.cancel(c, { id: first.deposit_invoice_id, reason: "Asked for the wrong amount", actor: stranger })).status).toBe("CANCELLED");
    await pay(file, 1000, { actor: stranger });
    expect(await count("SELECT count(*) AS n FROM deposit_invoice WHERE dossier_id = $1 AND created_by IS NULL AND cancelled_by IS NULL", [file.dossierId])).toBe(2);
  }));

  test("with VAT on deposits, asking declares nothing and the money does", isolated(async () => {
    await counting(true);
    const file = await acceptedFile();
    const vat = async () => Number((await one("SELECT COALESCE(SUM(credit - debit), 0) AS n FROM journal_line WHERE account_code LIKE '443%'")).n);
    const before = await vat();
    const { deposit_invoice_id: id } = await ask(file, 9000000);
    expect(await vat()).toBe(before);
    const asked = text((await page("DEPOSIT_INVOICE", id)).html);
    expect(asked).toContain("The VAT on our services is declared when the payment is received.");
    expect(asked).not.toMatch(/161 426/);
    await pay(file, 9000000, { depositInvoiceId: id });
    expect(await vat()).toBe(before + 161426);
    expect(text((await page("DEPOSIT_INVOICE", id)).html)).toMatch(/161 426/);
    // Nobody can say what it covers, so it is refused as the money would be.
    const bare = await newFile("SEA_FREIGHT_IMPORT", {});
    await expect(ask(bare, 100000)).rejects.toMatchObject({ code: "QUOTATION_REQUIRED" });
  }));

  test("its paper asks for the money, then says it was paid", isolated(async () => {
    const file = await acceptedFile();
    const it = await ask(file, 9000000);
    const view = require("../../src/modules/documents/template/template.view");
    const facts = async () => Object.fromEntries((await view.summary(c, { docType: "DEPOSIT_INVOICE", recordId: it.deposit_invoice_id, language: "en" })).facts.map((f) => [f.key, f.value]));
    const { html } = await page("DEPOSIT_INVOICE", it.deposit_invoice_id);
    expect(html).toContain(it.doc_number);
    expect(box(html, "File")).toBe(file.ref);
    expect(summary(html).map(([label]) => label)).toEqual(["Disbursements (XAF)", "Services, VAT Included (XAF)", "Deposit Amount (XAF)"]);
    expect(text(html)).toContain("The VAT on our services is on the final invoice.");
    expect(await facts()).toMatchObject({ file: file.ref, amount: 9000000, owed: 9000000 });
    expect((await templates.records(c, "DEPOSIT_INVOICE")).map((r) => r.id)).toContain(it.deposit_invoice_id);

    const { advance } = await pay(file, 9000000, { depositInvoiceId: it.deposit_invoice_id });
    const after = text((await page("DEPOSIT_INVOICE", it.deposit_invoice_id)).html);
    expect(after).toContain("Payments Received");
    expect(after).toContain(advance.doc_number);
    expect(await facts()).toMatchObject({ paid: 9000000 });
    expect((await facts()).owed).toBeUndefined();
  }));

  test("a payment the client said they made is confirmed by the deposit recorded from it, once", isolated(async () => {
    const file = await acceptedFile();
    const proof = async (clientId) => (await one(
      `INSERT INTO payment_proof (client_id, dossier_id, amount, currency, method, paid_on, status) VALUES ($1, $2, 200000, 'XAF', 'BANK', $3, 'SUBMITTED') RETURNING payment_proof_id`,
      [clientId, file.dossierId, today])).payment_proof_id;
    const id = await proof(file.clientId);
    const { advance } = await pay(file, 200000, { proofId: id });
    expect(await one("SELECT status, advance_id, receipt_id FROM payment_proof WHERE payment_proof_id = $1", [id])).toEqual({ status: "CONFIRMED", advance_id: advance.advance_id, receipt_id: null });
    const before = await count("SELECT count(*) AS n FROM advance");
    await expect(pay(file, 200000, { proofId: id })).rejects.toMatchObject({ code: "ALREADY_REVIEWED", status: 409 });
    const theirs = await proof((await newFile("SEA_FREIGHT_IMPORT", {})).clientId);
    await expect(pay(file, 200000, { proofId: theirs })).rejects.toMatchObject({ code: "ALREADY_REVIEWED" });
    expect(await count("SELECT count(*) AS n FROM advance")).toBe(before);
  }));

  test("the register has every deposit: asked, received, and recorded before there were any", isolated(async () => {
    const file = await acceptedFile();
    const waiting = await ask(file, 700000);
    const { deposit_invoice: paid } = await pay(file, 300000);
    const { advance: old } = await pay(file, 100000);
    await c.query("UPDATE advance SET deposit_invoice_id = NULL WHERE advance_id = $1", [old.advance_id]);
    const { rows, total } = await deposits.listPaged(c, { dossier_id: file.dossierId });
    // The one the old deposit made here is still there, unpaid now: the row this test undid.
    const of = Object.fromEntries(rows.map((r) => [r.doc_number, r]));
    expect(total).toBe(4);
    expect(of[waiting.doc_number]).toMatchObject({ kind: "DEPOSIT_INVOICE", status: "UNPAID", dossier_ref: file.ref });
    expect(of[paid.doc_number]).toMatchObject({ status: "PAID", received: 300000, advance_ids: [expect.any(String)] });
    expect(of[old.doc_number]).toMatchObject({ kind: "ADVANCE", status: "PAID", id: old.advance_id, amount: 100000 });
    expect((await deposits.list(c, { dossier_id: file.dossierId, status: "PAID" })).length).toBe(2);
    expect((await deposits.list(c, { q: waiting.doc_number })).map((r) => r.id)).toEqual([waiting.deposit_invoice_id]);
    // A link names it, or the deposit recorded on it: it comes first, whatever its age.
    for (const focus of [paid.deposit_invoice_id, of[paid.doc_number].advance_ids[0]]) {
      expect((await deposits.list(c, { focus, limit: 1 })).map((r) => r.doc_number)).toEqual([paid.doc_number]);
    }
    expect(await deposits.totals(c)).toEqual({ unpaid_count: expect.any(Number), unpaid_amount: expect.any(Number), held_amount: expect.any(Number), kept_amount: expect.any(Number) });
  }));

  // The totals above the list: each counts its status, whatever status is shown.
  test("the register counts every status, within the search and not within the status asked for", isolated(async () => {
    const file = await acceptedFile();
    const asked = await ask(file, 700000);
    const half = await ask(file, 200000);
    await pay(file, 100000, { depositInvoiceId: half.deposit_invoice_id });
    await pay(file, 300000);
    const gone = await ask(file, 5000);
    await deposits.cancel(c, { id: gone.deposit_invoice_id, reason: "Asked twice", actor });
    const each = { all: 4, unpaid: 1, part_paid: 1, paid: 1, cancelled: 1 };
    const of = async (q) => deposits.listPaged(c, { dossier_id: file.dossierId, ...q });
    expect((await of({})).figures).toEqual(each);
    const paid = await of({ status: "PAID" });
    expect([paid.total, paid.figures]).toEqual([1, each]);
    expect((await of({ q: asked.doc_number })).figures).toEqual({ all: 1, unpaid: 1, part_paid: 0, paid: 0, cancelled: 0 });
  }));

  // The page of a deposit is its paper: this is what stands beside it.
  test("where a deposit stands is asked by its deposit invoice or by the receipt of a payment on it", isolated(async () => {
    const file = await acceptedFile();
    const it = await ask(file, 700000);
    expect(await deposits.standing(c, it.deposit_invoice_id)).toMatchObject({ kind: "DEPOSIT_INVOICE", status: "UNPAID", received: 0, payments: [], refundable: [] });
    const { advance } = await pay(file, 300000, { depositInvoiceId: it.deposit_invoice_id });
    const byInvoice = await deposits.standing(c, it.deposit_invoice_id);
    expect(byInvoice).toMatchObject({ id: it.deposit_invoice_id, status: "PART_PAID", received: 300000, left_to_deduct: 300000 });
    expect(byInvoice.payments).toEqual([expect.objectContaining({ advance_id: advance.advance_id, number: advance.doc_number, amount: 300000 })]);
    expect(byInvoice.refundable.map((r) => r.advance_id)).toEqual([advance.advance_id]);
    expect(await deposits.standing(c, advance.advance_id)).toEqual(byInvoice);
    // A deposit recorded before there were deposit invoices is its own row.
    const { advance: old } = await pay(file, 100000);
    await c.query("UPDATE advance SET deposit_invoice_id = NULL WHERE advance_id = $1", [old.advance_id]);
    expect(await deposits.standing(c, old.advance_id)).toMatchObject({ kind: "ADVANCE", id: old.advance_id, payments: [] });
    expect(await deposits.standing(c, "5f0c1d2e-0000-4000-8000-000000000042")).toBeNull();
    // An address that holds no uuid finds nothing instead of failing.
    expect(await deposits.standing(c, "nothing")).toBeNull();
  }));

  test("Billing lists every accepted quotation as a pro forma, with what it asks and what was asked on it", isolated(async () => {
    const proForma = require("../../src/modules/commercial/quotation/quotation.pro-forma");
    const file = await acceptedFile();
    const mine = async () => (await proForma.listPaged(c, { client_id: file.clientId })).rows;
    expect((await mine())[0]).toMatchObject({
      quotation_id: file.quotationId, dossier_ref: file.ref, total_ttc: 10385000,
      deposit_asked: { basis: null, amount: null }, deposit_invoices: [],
    });
    await proForma.ask(c, { id: file.quotationId, basis: "DISBURSEMENTS", actor });
    const [kept, gone] = [await ask(file, DUTIES), await ask(file, 5000)];
    await deposits.cancel(c, { id: gone.deposit_invoice_id, reason: "Asked twice", actor });
    const [row] = await mine();
    expect(row.deposit_asked.amount).toBe(DUTIES);
    expect(row.deposit_invoices).toEqual([
      { deposit_invoice_id: kept.deposit_invoice_id, doc_number: kept.doc_number, amount: DUTIES },
    ]);
    // One nobody accepted yet has none.
    await quote({ client_id: file.clientId, dossier_id: file.dossierId });
    expect(await mine()).toHaveLength(1);
  }));

  test("and counts where each one's deposit stands, whichever of them is shown", isolated(async () => {
    const proForma = require("../../src/modules/commercial/quotation/quotation.pro-forma");
    await c.query("UPDATE quotation SET status = 'REJECTED' WHERE status IN ('ACCEPTED', 'CONVERTED')");
    const [unasked, waiting, part, paid, dropped] = [await acceptedFile(), await acceptedFile(), await acceptedFile(), await acceptedFile(), await acceptedFile()];
    await ask(waiting, 500000);
    const { deposit_invoice_id: half } = await ask(part, 500000);
    await pay(part, 200000, { depositInvoiceId: half });
    await pay(paid, 300000);
    const gone = await ask(dropped, 500000);
    await deposits.cancel(c, { id: gone.deposit_invoice_id, reason: "Asked by mistake", actor });
    const find = async (q) => {
      const { rows, total, figures } = await proForma.listPaged(c, { limit: 50, ...q });
      return { ids: rows.map((r) => r.quotation_id).sort(), states: [...new Set(rows.map((r) => r.deposit_state))], total, figures };
    };
    const ids = (...files) => files.map((f) => f.quotationId).sort();
    const figures = { all: 5, to_ask: 2, waiting: 2, paid: 1 };
    expect(await find({})).toMatchObject({ total: 5, figures });
    // One whose only deposit invoice was cancelled has none asked.
    expect(await find({ status: "TO_ASK" })).toEqual({ ids: ids(unasked, dropped), states: ["TO_ASK"], total: 2, figures });
    expect(await find({ status: "WAITING" })).toEqual({ ids: ids(waiting, part), states: ["WAITING"], total: 2, figures });
    expect(await find({ status: "PAID" })).toEqual({ ids: ids(paid), states: ["PAID"], total: 1, figures });
    // Another deposit asked on a paid one is waited for again.
    await ask(paid, 100000);
    expect((await find({})).figures).toEqual({ all: 5, to_ask: 2, waiting: 3, paid: 0 });
    // The totals follow the search, never the state that is shown.
    expect(await find({ client_id: waiting.clientId, status: "PAID" })).toMatchObject({ total: 0, figures: { all: 1, to_ask: 0, waiting: 1, paid: 0 } });
  }));

  test("a file with no client is refused, and one with no company asks which", isolated(async () => {
    const file = await newFile("SEA_FREIGHT_IMPORT", { entity_id: null });
    await expect(ask(file, 100000)).rejects.toMatchObject({ code: "ENTITY_REQUIRED" });
    expect((await ask(file, 100000, { entityId: ENTITY })).entity_id).toBe(ENTITY);
    await c.query("UPDATE dossier SET client_id = NULL WHERE dossier_id = $1", [file.dossierId]);
    await expect(ask(file, 100000)).rejects.toMatchObject({ code: "CLIENT_REQUIRED" });
  }));
});
