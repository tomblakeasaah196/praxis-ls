"use strict";

/**
 * What a client accepted is what they are invoiced, against a real Postgres.
 *
 * THE RATE (E2E-74, owner 23/12/2026). A quotation in euros or dollars could
 * not become an invoice, because nothing said at which rate. It is fixed the
 * day the quotation is first sent, printed on it, part of what the client
 * signs, and used by its invoice whatever the rate does since.
 *
 * THE VAT (owner, 23/12/2026). The invoice keeps the VAT the client accepted,
 * on the paper and in the books. A service sold without VAT says why before it
 * is approved, and Finance may correct either before the invoice is posted.
 *
 * WHAT WAS REALLY PAID (owner, 23/12/2026). A charge paid for the client may be
 * billed at the cost recorded on its file, supplier VAT included, with no
 * reason. Anything else that is not the quoted price still needs one.
 *
 * BILLED ONCE (E2E-117). A quoted line is billed in parts up to what was
 * quoted, on one invoice or on several: the file's other invoices count, drafts
 * included, less what was credited. Above that, whoever prepares the invoice
 * writes why, and its approver reads it. Another price, or a charge nobody
 * quoted, takes somebody who approves invoices.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");
const { listedSignatory } = require("./helpers/listed-signatory");
const approvalChain = require("./helpers/approval-chain");
const { settled, explained } = require("./helpers/settled-file");
const { factsFor } = require("../../src/modules/workflow/approval-facts");
const { summary } = require("../../src/modules/documents/template/template.view");
const records = require("../../src/shared/notifications/mail/records");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a quotation and the invoice made from it (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const sending = require("../../src/modules/commercial/quotation/quotation.send");
  const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
  const templates = require("../../src/modules/documents/template/template.service");
  const registry = require("../../src/services/documents/templates/registry");
  const canonical = require("../../src/services/signatures/canonical");
  const { quotedByDossier } = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.variance");

  let pool;
  let raw;
  let c;
  let std; // the standard rate, 19.25 %
  let zero; // the same law's rate for a service sold abroad, 0 %
  let fee; // our own service
  let port; // paid for the client

  const { chainOn, waiting } = approvalChain(() => c, () => ({ user_id: null }));
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  const rowOf = (id) => one("SELECT * FROM quotation WHERE quotation_id = $1", [id]);
  const linesOf = async (id) => (await c.query("SELECT * FROM invoice_line WHERE invoice_id = $1 ORDER BY line_no", [id])).rows;
  const sum = (rows) => rows.reduce((n, l) => n + Number(l.line_ht), 0);

  /** Each case leaves nothing behind for the next. */
  const isolated = (fn) => async () => {
    await raw.query("SAVEPOINT one_case");
    try { await fn(); } finally { await raw.query("ROLLBACK TO SAVEPOINT one_case"); }
  };
  /** A refusal ends the transaction it happens in: this puts the case back where it was. */
  async function refused(attempt, expected) {
    await raw.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await raw.query("ROLLBACK TO SAVEPOINT refused");
  }
  const dollarIs = (rate, on = day(-1)) => c.query(
    `INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', $1, $2, 'test')
     ON CONFLICT (base_code, quote_code, as_of_date, source) DO UPDATE SET rate = EXCLUDED.rate`, [rate, on]);

  async function charge(name, direction, credit, taxCode) {
    const passedOn = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#R${name.slice(0, 2).toUpperCase()}${tag}`, name, direction, passedOn],
    );
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, 'sale', '4111', $2, $3, $4)",
      [id, credit, taxCode, passedOn],
    );
    return id;
  }

  async function file() {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`F-${n}`, ENTITY, clientId]);
    await settled(c, dossierId);
    return { clientId, dossierId };
  }
  const clearing = (price, extra = {}) => ({ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: price, unit_cost: 0, tax_code_id: std, ...extra });
  const dues = (cost, extra = {}) => ({ dictionary_item_id: port, label: "Port dues", qty: 1, unit_price: cost, unit_cost: cost, is_disbursement: true, ...extra });
  const quote = async (lines, extra = {}) => {
    const on = await file();
    const q = await quotations.createDraft(c, { data: { entity_id: ENTITY, client_id: on.clientId, dossier_id: on.dossierId, valid_until: day(20), lines, ...extra }, actor });
    return { ...on, id: q.quotation_id };
  };
  /** Approved as the chain leaves it (it has its own suite), then sent. */
  async function send(id) {
    await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1 AND status = 'DRAFT'", [id]);
    return sending.send(c, { id, input: { to: "buyer@client.test", subject: "Your quotation", message: "Here it is.", follow_up: false, signatory: listedSignatory() }, actor, origin: "https://tenant.test", env: "live" });
  }
  async function invoiced(id) {
    await quotations.accept(c, { id, actor });
    const { invoice_id: invoiceId } = await quotations.convert(c, { id, actor });
    return invoiceId;
  }
  const sealOf = async (id) => canonical.canonical("QUOTATION", (await templates.loadRecord(c, "QUOTATION", id)).data);
  async function printed(id, language) {
    const { data } = await templates.loadRecord(c, "QUOTATION", id);
    return registry.get("QUOTATION").build(data, { language, show: {} }, { legal_name: "Example Transit", address: "Douala" }, null);
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    jest.spyOn(require("../../src/services/email.service"), "send").mockResolvedValue({ messageId: "<test@praxis>" });
    noBrowser();
    await raw.query("UPDATE workflow SET is_active = false");
    // Our signature on it has its own suite (quotation-to-signed.test.js).
    await raw.query("UPDATE feature_state SET state = 'off' WHERE feature_key = 'signatures'");
    await raw.query("DELETE FROM fx_rate_daily WHERE base_code = 'USD'");
    ({ tax_code_id: std } = await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`));
    ({ tax_code_id: zero } = await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_EXPORT' AND tc.effective_to IS NULL`));
    fee = await charge("Clearance", "REVENUE", "7061", std);
    port = await charge("Port dues", "DISBURSEMENT", "4731", null);
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  describe("the rate a quotation keeps", () => {
    test("in euros: the legal parity, and an invoice in francs that adds up to what was accepted", isolated(async () => {
      const q = await quote([clearing(333.33, { qty: 3 }), clearing(17.5), dues(1000.4, { supplier_vat_amount: 192.58 })], { currency: "EUR" });
      expect(await quotations.get(c, q.id)).toMatchObject({ fx_rate: null, exchange: { rate: 655.957, fixed: false } });
      await send(q.id);
      const sent = await quotations.get(c, q.id);
      expect(Number(sent.fx_rate)).toBe(655.957);
      expect(sent.exchange).toEqual({ rate: 655.957, fixed: true });

      const invoiceId = await invoiced(q.id);
      const invoice = await one("SELECT * FROM invoice WHERE invoice_id = $1", [invoiceId]);
      const lines = await linesOf(invoiceId);
      expect(invoice).toMatchObject({ currency: "XAF", quotation_id: q.id });
      // 999.99 + 17.50 + 1,192.98 euros.
      expect(sum(lines)).toBe(Math.round(2210.47 * 655.957));
      expect(lines.map((l) => Number(l.qty))).toEqual([3, 1, 1]);
      expect(lines.every((l) => Number.isInteger(Number(l.line_ht)))).toBe(true);
      expect(Number(lines[2].supplier_vat_amount)).toBe(Math.round(192.58 * 655.957));

      // Its VAT is worked out on those francs, and the entry holds the same.
      const { posted } = await invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: day(0), actor });
      const services = Number(lines[0].line_ht) + Number(lines[1].line_ht);
      const vat = Math.round(Number(lines[0].line_ht) * 0.1925) + Math.round(Number(lines[1].line_ht) * 0.1925);
      expect(posted.totals).toMatchObject({ subtotal_ht: services, tax_total: vat, total: sum(lines) + vat });
    }));

    test("in dollars: the rate of the day it was sent, whatever the dollar does since", isolated(async () => {
      await dollarIs(600.1234567);
      const q = await quote([clearing(1000)], { currency: "USD" });
      await send(q.id);
      await dollarIs(650, day(0));
      expect(Number((await rowOf(q.id)).fx_rate)).toBe(600.123457);
      await send(q.id);
      expect(Number((await rowOf(q.id)).fx_rate)).toBe(600.123457);
      expect(sum(await linesOf(await invoiced(q.id)))).toBe(600123);
    }));

    test("a revision is another offer: it takes the rate of its own day", isolated(async () => {
      await dollarIs(600);
      const q = await quote([clearing(1000)], { currency: "USD" });
      await send(q.id);
      // Its promise ends with its validity: past it, only a revision goes out.
      await c.query("UPDATE quotation SET valid_until = $2 WHERE quotation_id = $1", [q.id, day(-1)]);
      await refused(() => send(q.id), { code: "QUOTATION_EXPIRED", status: 409 });
      const next = await sending.revise(c, { id: q.id, actor });
      expect(next).toMatchObject({ fx_rate: null });
      await dollarIs(650, day(0));
      await send(next.quotation_id);
      expect(Number((await rowOf(next.quotation_id)).fx_rate)).toBe(650);
      expect(Number((await rowOf(q.id)).fx_rate)).toBe(600);
    }));

    test("marked as sent with no end date, it lapses in thirty days like one that was emailed", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "EUR", valid_until: null });
      await c.query("UPDATE quotation SET approval_state = 'APPROVED' WHERE quotation_id = $1", [q.id]);
      await quotations.transition(c, { id: q.id, to: "SENT", actor });
      const sent = await one("SELECT status, fx_rate::float AS rate, valid_until::text AS until FROM quotation WHERE quotation_id = $1", [q.id]);
      expect(sent).toEqual({ status: "SENT", rate: 655.957, until: day(30) });
    }));

    test("with no rate on file it is not sent, and stays a draft with no number", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "USD" });
      expect((await quotations.get(c, q.id)).exchange).toBeNull();
      await refused(() => send(q.id), { code: "FX_RATE_MISSING", status: 422, message: expect.stringMatching(/^There is no USD rate for \d\d\/\d\d\/\d{4}\. Add it in Master Data › Currencies first\.$/) });
      expect(await rowOf(q.id)).toMatchObject({ status: "DRAFT", doc_number: null, fx_rate: null });
    }));

    test("in francs nothing changes: no rate, none printed, none signed", isolated(async () => {
      const q = await quote([clearing(100000)]);
      await send(q.id);
      expect(await quotations.get(c, q.id)).toMatchObject({ fx_rate: null, exchange: null });
      expect(await printed(q.id, "en")).not.toContain("at this rate");
      expect(await sealOf(q.id)).not.toHaveProperty("exchange_rate");
      expect(sum(await linesOf(await invoiced(q.id)))).toBe(100000);
    }));

    test("it is printed, in the language of the page, and it is part of what is signed", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "EUR" });
      expect(await printed(q.id, "en")).toContain("1 EUR = 655.957 XAF. Your invoice will be in XAF, at this rate.");
      expect(await sealOf(q.id)).not.toHaveProperty("exchange_rate");
      await send(q.id);
      expect(await printed(q.id, "fr")).toContain("1 EUR = 655,957 XAF. Votre facture sera établie en XAF, à ce taux.");
      expect(await sealOf(q.id)).toMatchObject({ currency: "EUR", exchange_rate: 655.957 });
    }));

    test("the approval limit reads it in francs", isolated(async () => {
      await dollarIs(600);
      await chainOn("quotation.submitted", { min: 1000000 });
      const small = await quote([clearing(1000)], { currency: "USD" });
      await quotations.submitForApproval(c, { id: small.id, actor });
      expect(await rowOf(small.id)).toMatchObject({ approval_state: "APPROVED" });
      const large = await quote([clearing(2000)], { currency: "USD" });
      await quotations.submitForApproval(c, { id: large.id, actor });
      // 2,385 dollars with VAT.
      expect(await waiting(`quotation:${large.id}`)).toMatchObject({ amount_xaf: "1431000.00" });
    }));

    test("the file's reconciliation reads the price at the rate it was sent with", isolated(async () => {
      await dollarIs(600);
      const q = await quote([clearing(1000), dues(50)], { currency: "USD" });
      await send(q.id);
      await dollarIs(650, day(0));
      await quotations.accept(c, { id: q.id, actor });
      expect((await quotedByDossier(c, [q.dossierId])).get(q.dossierId)).toEqual({ quoted_xaf: 600000, quotations: 1 });
    }));
  });

  describe("an invoice written by hand for a file quoted in another currency", () => {
    const byHand = (on, price, extra = {}) => invoices.createDraft(c, { entityId: ENTITY, clientId: on.clientId, dossierId: on.dossierId, lines: [clearing(price)], actor, ...extra });

    test("is checked against the quoted price in francs", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "EUR" });
      await send(q.id);
      await quotations.accept(c, { id: q.id, actor });
      await refused(() => byHand(q, 700000), {
        code: "NOT_PRICED_BY_QUOTATION",
        details: { violations: [expect.objectContaining({ code: "PRICE_MISMATCH", quoted: 655957, billed: 700000 })] },
      });
      const made = await byHand(q, 655957);
      expect(made.lines).toHaveLength(1);
    }));

    test("one sent before the rate was kept cannot be compared: said so, and released by a reason", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "USD" });
      await c.query("UPDATE quotation SET status = 'ACCEPTED', doc_number = $2, sent_at = now() WHERE quotation_id = $1", [q.id, `OLD-${tag}`]);
      await refused(() => quotations.convert(c, { id: q.id, actor }), { code: "QUOTATION_CURRENCY", status: 422 });
      await refused(() => byHand(q, 600000), { code: "NOT_PRICED_BY_QUOTATION", message: expect.stringContaining("is in USD and was sent before its exchange rate was kept with it"), details: { violations: [] } });
      const REASON = { pricingOverride: { reason: "Agreed with the client by email" } };
      await refused(() => byHand(q, 600000, REASON), { code: "NOT_PRICED_BY_QUOTATION", details: { violations: [], may_explain: false } });
      const made = await byHand(q, 600000, { ...REASON, approves: true });
      expect(made).toMatchObject({ pricing_override_reason: "Agreed with the client by email" });
      // Whoever approves it reads it in the list, in the window that shows the paper, and in the email (BIL-17).
      const ref = `invoice:${made.invoice_id}`;
      const mailed = async () => (await records.read(c, ref)).row.off_quotation;
      expect((await factsFor(c, [ref]))[ref]).toMatchObject({ off_quotation: "Agreed with the client by email" });
      expect((await summary(c, { docType: "FINAL_INVOICE", recordId: made.invoice_id })).facts).toContainEqual(expect.objectContaining({ key: "off_quotation", value: "Agreed with the client by email" }));
      expect(await mailed()).toBeNull();
      await c.query("UPDATE invoice SET status = 'SUBMITTED_FOR_APPROVAL' WHERE invoice_id = $1", [made.invoice_id]);
      expect(await mailed()).toBe("Agreed with the client by email");
    }));

    test("the quotation it was made from answers, not another one of the same file", isolated(async () => {
      const q = await quote([clearing(1000, { qty: 2 })], { currency: "EUR" });
      await send(q.id);
      const invoiceId = await invoiced(q.id);
      // A second offer on the same file, accepted after it and at another price.
      const other = await quotations.createDraft(c, { data: { entity_id: ENTITY, client_id: q.clientId, dossier_id: q.dossierId, valid_until: day(20), lines: [clearing(80000)] }, actor });
      await send(other.quotation_id);
      await quotations.accept(c, { id: other.quotation_id, actor });
      const [line] = await linesOf(invoiceId);
      const same = { dictionary_item_id: fee, label: "Clearance", qty: 2, unit_price: Number(line.unit_price), tax_code_id: std };
      expect((await invoices.updateDraft(c, { invoiceId, lines: [same], actor })).lines[0]).toMatchObject({ line_ht: "1311914.00" });
      await refused(() => invoices.updateDraft(c, { invoiceId, lines: [{ ...same, unit_price: 80000 }], actor }), { code: "NOT_PRICED_BY_QUOTATION" });
    }));
  });

  test("an invoice made before there was a file takes its quotation along to the file it is put on", isolated(async () => {
    const { clientId, dossierId } = await file();
    const { quotation_id: id } = await quotations.createDraft(c, {
      data: { entity_id: ENTITY, client_id: clientId, valid_until: day(20), currency: "EUR", lines: [clearing(1000)] }, actor,
    });
    await send(id);
    const invoiceId = await invoiced(id);
    const link = async () => one("SELECT dossier_id, quotation_id FROM invoice WHERE invoice_id = $1", [invoiceId]);
    expect(await link()).toEqual({ dossier_id: null, quotation_id: id });
    const putOn = (dossier, price) => invoices.updateDraft(c, {
      invoiceId, patch: { dossier_id: dossier }, lines: [{ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: price, tax_code_id: std }], actor,
    });

    await refused(() => putOn(dossierId, 700000), { code: "NOT_PRICED_BY_QUOTATION" });
    await putOn(dossierId, 655957);
    expect(await link()).toEqual({ dossier_id: dossierId, quotation_id: id });

    // Moved to a file with an offer of its own, it answers to that one.
    const other = await quote([clearing(80000)]);
    await send(other.id);
    await quotations.accept(c, { id: other.id, actor });
    await putOn(other.dossierId, 80000);
    expect(await link()).toEqual({ dossier_id: other.dossierId, quotation_id: null });
    // And back to the one it was made from, when that quotation is on the file.
    await c.query("UPDATE quotation SET dossier_id = $2 WHERE quotation_id = $1", [id, dossierId]);
    await c.query("UPDATE invoice SET quotation_id = $2 WHERE invoice_id = $1", [invoiceId, id]);
    await putOn(dossierId, 655957);
    expect(await link()).toEqual({ dossier_id: dossierId, quotation_id: id });
  }));

  describe("the VAT the client accepted", () => {
    const EXEMPT = "The client holds an exemption certificate for this project.";
    const ofQuote = async (id) => (await one("SELECT array_agg(jsonb_build_object('code', tax_code_id, 'reason', vat_reason) ORDER BY line_no) AS said FROM quotation_line WHERE quotation_id = $1", [id])).said;
    const ofInvoice = async (id) => (await linesOf(id)).map((l) => ({ code: l.tax_code_id, reason: l.vat_reason }));
    const totalsOf = (invoiceId) => invoices.previewTotals(c, { invoiceId, entryDate: day(0) });
    const submit = async (invoiceId) => invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: day(0), actor });
    /** What the entry credits to VAT accounts. */
    const vatBooked = async (entryId) => Number((await one("SELECT COALESCE(sum(credit) - sum(debit), 0) AS vat FROM journal_line WHERE entry_id = $1 AND account_code LIKE '443%'", [entryId])).vat);
    const paper = async (docType, id) => {
      const { data } = await templates.loadRecord(c, docType, id);
      return { data, html: registry.get(docType).build(data, { language: "en", show: {} }, { legal_name: "Example Transit", address: "Douala" }, null) };
    };

    test("a service without VAT says why before it is approved, and nobody outside reads it", isolated(async () => {
      const q = await quote([clearing(100000, { tax_code_id: null }), clearing(40000), dues(30000)]);
      await refused(() => quotations.submitForApproval(c, { id: q.id, actor }), {
        code: "VAT_REASON_REQUIRED", status: 422,
        message: "Say why there is no VAT on “Clearance”, in at least 10 characters.",
        details: { lines: [{ line_no: 1, label: "Clearance" }] },
      });
      const lines = [clearing(100000, { tax_code_id: null, vat_reason: "exempt" }), clearing(40000), dues(30000)];
      await quotations.updateDraft(c, { id: q.id, lines, actor });
      await refused(() => quotations.submitForApproval(c, { id: q.id, actor }), { code: "VAT_REASON_REQUIRED" });
      lines[0].vat_reason = `  ${EXEMPT} `;
      await quotations.updateDraft(c, { id: q.id, lines, actor });
      await quotations.submitForApproval(c, { id: q.id, actor });
      expect(await ofQuote(q.id)).toEqual([{ code: null, reason: EXEMPT }, { code: std, reason: null }, { code: null, reason: null }]);
      const read = await quotations.get(c, q.id);
      expect(read).toMatchObject({ approval_state: "APPROVED", total_ht: "170000.00", total_ttc: "177700.00" });
      expect(read.lines[0]).toMatchObject({ vat_reason: EXEMPT, sale_tax_rate_percent: "19.2500" });
      for (const language of ["en", "fr"]) expect(await printed(q.id, language)).not.toContain("exemption certificate");
      expect(JSON.stringify(await sealOf(q.id))).not.toContain("exemption certificate");
    }));

    test("the invoice bills it without VAT, on the paper and in the books, and its approver reads why", isolated(async () => {
      const q = await quote([clearing(100000, { tax_code_id: null, vat_reason: EXEMPT }), clearing(40000), dues(30000)]);
      await send(q.id);
      const invoiceId = await invoiced(q.id);
      expect(await ofInvoice(invoiceId)).toEqual([{ code: null, reason: EXEMPT }, { code: std, reason: null }, { code: null, reason: null }]);
      expect(await totalsOf(invoiceId)).toMatchObject({ totals: { tax_total: 7700, total: 177700 }, vat_reasons: [] });
      const { posted } = await submit(invoiceId);
      expect(posted.totals).toMatchObject({ subtotal_ht: 140000, disbursement_total: 30000, tax_total: 7700, total: 177700 });
      const row = await one("SELECT * FROM invoice WHERE invoice_id = $1", [invoiceId]);
      expect(await vatBooked(row.entry_id)).toBe(7700);
      const { data, html } = await paper("FINAL_INVOICE", invoiceId);
      expect(data.totals).toMatchObject({ total_ttc: 177700, vat_total: 7700 });
      expect(data.lines.map((l) => Number(l.tax_rate) || 0)).toEqual([0, 19.25, 0]);
      expect(html).not.toContain("exemption certificate");
      const { facts } = await require("../../src/modules/documents/template/template.view").summary(c, { docType: "FINAL_INVOICE", recordId: invoiceId });
      expect(facts.filter((f) => f.key.startsWith("without_vat"))).toEqual([
        { key: "without_vat_1", value: EXEMPT, kind: "text", label: { en: "No VAT on Clearance", fr: "Clearance, sans TVA" } },
      ]);
    }));

    test("a rate of 0 % is a choice like the other, whatever the charge is usually sold at", isolated(async () => {
      const q = await quote([clearing(100000, { tax_code_id: zero })]);
      await refused(() => quotations.submitForApproval(c, { id: q.id, actor }), { code: "VAT_REASON_REQUIRED" });
      await quotations.updateDraft(c, { id: q.id, lines: [clearing(100000, { tax_code_id: zero, vat_reason: "Service used outside the country." })], actor });
      await quotations.submitForApproval(c, { id: q.id, actor });
      await send(q.id);
      const invoiceId = await invoiced(q.id);
      expect(await ofInvoice(invoiceId)).toEqual([{ code: zero, reason: "Service used outside the country." }]);
      const { posted } = await submit(invoiceId);
      expect(posted.totals).toMatchObject({ tax_total: 0, total: 100000 });
    }));

    test("Finance may put the VAT back before posting, or take it off and say why", isolated(async () => {
      const q = await quote([clearing(100000, { tax_code_id: null, vat_reason: EXEMPT })]);
      await send(q.id);
      const invoiceId = await invoiced(q.id);
      const line = (over) => ({ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: 100000, ...over });
      await invoices.updateDraft(c, { invoiceId, lines: [line({ tax_code_id: std })], actor });
      expect(await ofInvoice(invoiceId)).toEqual([{ code: std, reason: null }]);
      expect(await totalsOf(invoiceId)).toMatchObject({ totals: { tax_total: 19250 }, vat_reasons: [] });

      await invoices.updateDraft(c, { invoiceId, lines: [line({ tax_code_id: null, vat_reason: "" })], actor });
      expect(await ofInvoice(invoiceId)).toEqual([{ code: null, reason: "" }]);
      expect(await totalsOf(invoiceId)).toMatchObject({ totals: { tax_total: 0 }, vat_reasons: [{ line_no: 1, label: "Clearance" }] });
      await refused(() => submit(invoiceId), { code: "VAT_REASON_REQUIRED", details: { lines: [{ line_no: 1, label: "Clearance" }] } });
      expect(await one("SELECT status, doc_number FROM invoice WHERE invoice_id = $1", [invoiceId])).toMatchObject({ status: "DRAFT", doc_number: null });

      await invoices.updateDraft(c, { invoiceId, lines: [line({ tax_code_id: null, vat_reason: EXEMPT })], actor });
      expect((await submit(invoiceId)).posted.totals).toMatchObject({ tax_total: 0, total: 100000 });
    }));

    test("a line that does not mention its VAT is never silently without: the charge's own, or what was accepted", isolated(async () => {
      const silent = { dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: 100000, unit_cost: 0 };
      const q = await quote([silent]);
      expect(await ofQuote(q.id)).toEqual([{ code: std, reason: null }]);
      const byHand = async (on) => ofInvoice((await invoices.createDraft(c, { entityId: ENTITY, clientId: on.clientId, dossierId: on.dossierId, lines: [silent], pricingOverride: { reason: "Agreed with the client by email" }, actor })).invoice_id);
      expect(await byHand(await file())).toEqual([{ code: std, reason: null }]);
      const agreed = await quote([clearing(100000, { tax_code_id: null, vat_reason: EXEMPT })]);
      await send(agreed.id);
      await quotations.accept(c, { id: agreed.id, actor });
      expect(await byHand(agreed)).toEqual([{ code: null, reason: EXEMPT }]);
    }));

    test("a draft saved before a line said its VAT is taxed by its charge's rule, and says so once submitted", isolated(async () => {
      const on = await file();
      const { invoice_id: invoiceId } = await invoices.createDraft(c, {
        entityId: ENTITY, clientId: on.clientId, dossierId: on.dossierId, lines: [clearing(100000)], approves: true, pricingOverride: { reason: "Agreed with the client by email" }, actor,
      });
      await c.query("UPDATE invoice_line SET tax_code_id = NULL, vat_reason = NULL WHERE invoice_id = $1", [invoiceId]);
      expect((await paper("FINAL_INVOICE", invoiceId)).data.totals).toMatchObject({ vat_total: 19250 });
      expect((await submit(invoiceId)).posted.totals).toMatchObject({ tax_total: 19250 });
      expect(await ofInvoice(invoiceId)).toEqual([{ code: std, reason: null }]);
    }));

    test("a charge the dictionary sells at 0 %, a charge paid for the client and a line at no price need no reason", isolated(async () => {
      const abroad = await charge("Export file", "REVENUE", "7061", zero);
      const q = await quote([
        clearing(100000, { dictionary_item_id: abroad, label: "Export file", tax_code_id: null }),
        clearing(50000, { dictionary_item_id: abroad, label: "Export file", tax_code_id: zero }),
        dues(30000), clearing(0, { tax_code_id: null }),
      ]);
      await quotations.submitForApproval(c, { id: q.id, actor });
      expect(await rowOf(q.id)).toMatchObject({ approval_state: "APPROVED", total_ttc: "180000.00" });
    }));

    test("a company that charges no VAT is asked nothing, and its books charge none", isolated(async () => {
      await c.query("DELETE FROM entity_tax_registration WHERE entity_id = $1", [ENTITY]);
      await c.query(
        `INSERT INTO entity_tax_registration (entity_id, jurisdiction_id, country_code, tax_kind, regime, registered_on, is_primary, is_active)
         SELECT $1, jurisdiction_id, 'CM', 'VAT', 'FRANCHISE', '2026-01-01', true, true FROM tax_code WHERE tax_code_id = $2`, [ENTITY, std]);
      const q = await quote([{ dictionary_item_id: fee, label: "Clearance", qty: 1, unit_price: 100000, unit_cost: 0 }]);
      expect(await ofQuote(q.id)).toEqual([{ code: null, reason: null }]);
      await quotations.submitForApproval(c, { id: q.id, actor });
      await send(q.id);
      const invoiceId = await invoiced(q.id);
      expect((await submit(invoiceId)).posted.totals).toMatchObject({ tax_total: 0, total: 100000 });
    }));

    test("a credit note gives back the VAT its invoice carried, and none where there was none", isolated(async () => {
      const notes = require("../../src/modules/finance/credit_note/credit_note.service");
      const taxed = await charge("Escort", "REVENUE", "7061", std);
      const q = await quote([clearing(100000, { tax_code_id: null, vat_reason: EXEMPT }), clearing(40000, { dictionary_item_id: taxed, label: "Escort" })]);
      await send(q.id);
      const invoiceId = await invoiced(q.id);
      await submit(invoiceId);
      const { invoice_id: noteId } = await notes.createDraft(c, {
        entityId: ENTITY, reversesInvoiceId: invoiceId, actor,
        lines: [{ dictionary_item_id: fee, label: "Clearance", amount: 50000 }, { dictionary_item_id: taxed, label: "Escort", amount: 10000 }],
      });
      expect(await ofInvoice(noteId)).toEqual([{ code: null, reason: EXEMPT }, { code: std, reason: null }]);
      expect((await notes.previewTotals(c, { creditNoteId: noteId, entryDate: day(0) })).totals).toMatchObject({ tax_total: 1925, total: 61925 });
      await notes.post(c, { creditNoteId: noteId, entryDate: day(0), actor });
      const row = await one("SELECT * FROM invoice WHERE invoice_id = $1", [noteId]);
      expect(await vatBooked(row.entry_id)).toBe(-1925);
      expect(Number(row.total_ttc)).toBe(61925);
      expect((await paper("CREDIT_NOTE", noteId)).data.totals).toMatchObject({ vat_total: 1925 });
    }));
  });

  describe("what the file really paid", () => {
    const REASON = { pricingOverride: { reason: "Agreed with the client by email" }, approves: true };
    /** What a posted supplier bill leaves: the cost on the file, VAT included, and the bill that says how much of it is VAT. */
    async function paid(dossierId, net, vat, item = port) {
      const { supplier_id: supplierId } = await one("INSERT INTO supplier_master (name) VALUES ($1) RETURNING supplier_id", [`Example Terminal ${tag}`]);
      const { supplier_invoice_id: billId } = await one(
        `INSERT INTO supplier_invoice (entity_id, supplier_id, dossier_id, amount_ht, vat_total, amount_ttc, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'POSTED_LOCKED') RETURNING supplier_invoice_id`, [ENTITY, supplierId, dossierId, net, vat, net + vat]);
      await c.query("INSERT INTO supplier_invoice_line (supplier_invoice_id, dictionary_item_id, label, qty, unit_price, vat_amount, line_no) VALUES ($1, $2, 'Terminal handling', 1, $3, $4, 1)", [billId, item, net, vat]);
      await c.query("INSERT INTO cost_entry (dossier_id, dictionary_item_id, category, amount, spent_on) VALUES ($1, $2, 'procurement', $3, $4)", [dossierId, item, net + vat, day(0)]);
    }
    const accepted = async (lines, extra) => {
      const q = await quote(lines, extra);
      await send(q.id);
      await quotations.accept(c, { id: q.id, actor });
      return q;
    };
    const bill = (on, lines, extra = {}) => invoices.createDraft(c, { entityId: ENTITY, clientId: on.clientId, dossierId: on.dossierId, lines, actor, ...extra });
    /** So many of the clearance quoted at 1,000 each. */
    const part = (qty) => clearing(1000, { qty });
    const real = (over = {}) => ({ dictionary_item_id: port, label: "Port dues", qty: 1, unit_price: 50000, supplier_vat_amount: 9625, ...over });
    const costOf = async (on, invoiceId = null) => (await invoices.realCosts(c, { dossierId: on.dossierId, invoiceId })).find((r) => r.dictionary_item_id === port);
    const audited = async () => (await c.query("SELECT entity_ref, after_json FROM immutable_ledger WHERE action = 'final_invoice.billed_at_real_cost'")).rows;

    test("is billed with no reason, supplier VAT included, and the audit log says so", isolated(async () => {
      const q = await accepted([clearing(100000), dues(30000)]);
      await refused(() => bill(q, [real()]), {
        code: "NOT_PRICED_BY_QUOTATION", details: { violations: [expect.objectContaining({ code: "PRICE_MISMATCH", quoted: 30000, billed: 59625, vat_included: true })] },
      });
      expect(await costOf(q)).toMatchObject({ quoted: 30000, recorded: 0, billed: 0, left: 0, left_vat: 0 });

      await paid(q.dossierId, 50000, 9625);
      expect(await costOf(q)).toEqual({ dictionary_item_id: port, quoted: 30000, recorded: 59625, billed: 0, left: 59625, left_vat: 9625 });
      const made = await bill(q, [clearing(100000), real()]);
      expect(made).toMatchObject({ pricing_override_reason: null });
      expect(made.lines.map((l) => [Number(l.line_ht), l.is_disbursement])).toEqual([[100000, false], [59625, true]]);
      expect(await audited()).toEqual([{ entity_ref: `invoice:${made.invoice_id}`, after_json: expect.objectContaining({ quotation_id: q.id, charges: [expect.objectContaining({ dictionary_item_id: port })] }) }]);
      const { posted } = await invoices.submit(c, { invoiceId: await explained(c, made.invoice_id), entryDate: day(0), actor });
      expect(posted.totals).toMatchObject({ subtotal_ht: 100000, disbursement_total: 59625, tax_total: 19250, total: 178875 });
    }));

    test("another amount than the cost, or the quoted price, still needs the reason", isolated(async () => {
      const q = await accepted([dues(30000)]);
      await paid(q.dossierId, 50000, 9625);
      for (const over of [{ unit_price: 50002 }, { supplier_vat_amount: null }, { unit_price: 60000, supplier_vat_amount: 11550 }]) {
        await refused(() => bill(q, [real(over)]), { code: "NOT_PRICED_BY_QUOTATION" });
      }
      // One franc apart is a price for one that does not divide.
      await bill(q, [real({ unit_price: 50001 })]);
      expect(await audited()).toHaveLength(1);
      // The price the client accepted never needs one.
      const other = await accepted([dues(30000)]);
      await paid(other.dossierId, 50000, 9625);
      await bill(other, [dues(30000)]);
      expect(await audited()).toHaveLength(1);
    }));

    test("what the file's other invoices bill is not billed again", isolated(async () => {
      const q = await accepted([dues(30000)]);
      await paid(q.dossierId, 50000, 9625);
      const first = await bill(q, [dues(30000)]);
      expect(await costOf(q)).toMatchObject({ billed: 30000, left: 29625, left_vat: 9625 });
      // Its own lines are not "already billed" while it is being changed.
      expect(await costOf(q, first.invoice_id)).toMatchObject({ billed: 0, left: 59625 });
      await refused(() => bill(q, [real()]), { code: "NOT_PRICED_BY_QUOTATION" });
      await bill(q, [real({ unit_price: 20000 })]);
      expect(await costOf(q)).toMatchObject({ billed: 59625, left: 0, left_vat: 0 });
      await c.query("UPDATE invoice SET status = 'CANCELLED' WHERE invoice_id = $1", [first.invoice_id]);
      expect(await costOf(q)).toMatchObject({ billed: 29625, left: 30000 });
    }));

    test("never covers our own service, nor a charge the client never saw on the quotation", isolated(async () => {
      const q = await accepted([clearing(100000)]);
      await paid(q.dossierId, 120000, 0, fee);
      await paid(q.dossierId, 50000, 9625);
      await refused(() => bill(q, [clearing(120000)]), { details: { violations: [expect.objectContaining({ code: "PRICE_MISMATCH" })] } });
      await refused(() => bill(q, [real()]), { details: { violations: [expect.objectContaining({ code: "NOT_QUOTED" })] } });
      expect(await costOf(q)).toMatchObject({ quoted: null, recorded: 59625 });
      expect(await bill(q, [real()], REASON)).toMatchObject({ pricing_override_reason: REASON.pricingOverride.reason });
    }));

    test("in euros it is compared in francs, with what the quotation said beside it", isolated(async () => {
      const q = await accepted([dues(40, { supplier_vat_amount: 7.7 })], { currency: "EUR" });
      await paid(q.dossierId, 50000, 9625);
      expect(await costOf(q)).toMatchObject({ quoted: Math.round(47.7 * 655.957), recorded: 59625, left: 59625 });
      expect((await bill(q, [real()])).lines.map((l) => Number(l.line_ht))).toEqual([59625]);
    }));

    test("on one invoice a quoted line is billed once: in parts up to its quantity, never twice", isolated(async () => {
      const q = await accepted([clearing(1000, { qty: 40 })]);
      await refused(() => bill(q, [part(40), part(40)]), {
        code: "NOT_PRICED_BY_QUOTATION", details: { violations: [expect.objectContaining({ line_no: 2, code: "QUOTED_ONCE", quoted: 40 })] },
      });
      await refused(() => bill(q, [part(42)]), { details: { violations: [expect.objectContaining({ line_no: 1, code: "ABOVE_QUOTED", quoted: 40, billed: 42 })] } });
      expect((await bill(q, [part(25), part(15)])).lines).toHaveLength(2);
      const more = await accepted([clearing(1000, { qty: 40 })]);
      expect(await bill(more, [part(42)], REASON)).toMatchObject({ pricing_override_reason: REASON.pricingOverride.reason });
      // Two boxes billed for one quoted: covered by what the file really paid for both.
      const boxes = await accepted([dues(30000)]);
      const two = [real({ unit_price: 30000, supplier_vat_amount: null }), real({ unit_price: 20000 })];
      await refused(() => bill(boxes, two), { code: "NOT_PRICED_BY_QUOTATION" });
      await paid(boxes.dossierId, 50000, 9625);
      expect((await bill(boxes, two)).lines).toHaveLength(2);
    }));

    describe("the file's other invoices", () => {
      const AGAIN = { code: "NOT_PRICED_BY_QUOTATION", details: { violations: [expect.objectContaining({ code: "ALREADY_BILLED" })] } };
      const submit = async (id) => invoices.submit(c, { invoiceId: await explained(c, id), entryDate: day(0), actor });
      const againOn = async (id) => (await invoices.previewTotals(c, { invoiceId: id, entryDate: day(0) })).billed_again;
      const known = (on, invoiceId = null) => invoices.alreadyBilled(c, { dossierId: on.dossierId, invoiceId });

      test("count, drafts included: a line is billed in parts up to what was quoted, and above it with a reason", isolated(async () => {
        const q = await accepted([clearing(1000, { qty: 40 }), dues(30000)]);
        expect(await known(q)).toEqual([]);
        const first = await bill(q, [part(25)]);
        const second = await bill(q, [part(15)]);
        await refused(() => bill(q, [part(1)]), {
          code: "NOT_PRICED_BY_QUOTATION",
          details: { violations: [expect.objectContaining({
            line_no: 1, code: "ALREADY_BILLED", quoted: 40000, billed: 40000,
            // In whichever order: both are written at the one moment of this test.
            on: expect.arrayContaining([first, second].map((i, at) => expect.objectContaining({ invoice_id: i.invoice_id, doc_number: null, status: "DRAFT", amount: [25000, 15000][at] }))),
          })] },
        });
        // The window says it before anything is saved, and a draft's own lines are not "already" billed.
        expect(await known(q)).toEqual([expect.objectContaining({ dictionary_item_id: fee, quoted: 40000, billed: 40000 })]);
        expect(await known(q, first.invoice_id)).toEqual([expect.objectContaining({ billed: 15000, on: [expect.objectContaining({ invoice_id: second.invoice_id })] })]);
        await refused(() => invoices.updateDraft(c, { invoiceId: first.invoice_id, lines: [part(26)], actor }), AGAIN);
        await invoices.updateDraft(c, { invoiceId: first.invoice_id, lines: [part(24)], actor });
        const third = await bill(q, [part(3)], REASON);
        expect(third).toMatchObject({ pricing_override_reason: REASON.pricingOverride.reason });
        // What its approver reads, on the invoice's page.
        const { facts } = await require("../../src/modules/documents/template/template.view").summary(c, { docType: "FINAL_INVOICE", recordId: third.invoice_id });
        expect(facts).toEqual(expect.arrayContaining([expect.objectContaining({ key: "off_quotation", value: REASON.pricingOverride.reason })]));
        expect((await submit(third.invoice_id)).posted.totals).toMatchObject({ subtotal_ht: 3000 });
      }));

      // The accountant has no right on quotations, so the one press there is not theirs (INV-63).
      describe("what a new invoice on the file starts with", () => {
        const start = (on, invoiceId = null) => invoices.toBill(c, { dossierId: on.dossierId, invoiceId });
        const figures = (lines) => lines.map((l) => [l.label, Number(l.qty), Number(l.unit_price)]);

        test("the lines the client accepted, and saved as they are they come to the same invoice", isolated(async () => {
          const q = await accepted([clearing(1000, { qty: 40, client_heading: "Customs" }), dues(30000, { supplier_vat_amount: 5775 })]);
          const { quotation, lines, left_out: leftOut } = await start(q);
          expect(quotation).toMatchObject({ quotation_id: q.id });
          expect(figures(lines)).toEqual([["Clearance", 40, 1000], ["Port dues", 1, 30000]]);
          expect(leftOut).toBe(0);
          expect(lines[0]).toMatchObject({ dictionary_item_id: fee, tax_code_id: std, client_heading: "Customs", is_disbursement: false });
          expect(lines[1]).toMatchObject({ is_disbursement: true, supplier_vat_amount: expect.anything() });
          // What it costs us is not for this window.
          for (const l of lines) expect(Object.keys(l).filter((k) => /cost|margin/.test(k))).toEqual([]);
          const made = await linesOf((await bill(q, lines)).invoice_id);
          const { invoice_id: copied } = await quotations.convert(c, { id: q.id, actor });
          const kept = (rows) => rows.map(({ label, qty, unit_price: price, line_ht: ht, tax_code_id: code, supplier_vat_amount: vat, client_heading: heading }) => ({ label, qty, price, ht, code, vat, heading }));
          expect(kept(made)).toEqual(kept(await linesOf(copied)));
        }));

        test("less what is billed: the quantity left of a line billed in part, and no line billed whole", isolated(async () => {
          const q = await accepted([clearing(1000, { qty: 40 }), dues(30000)]);
          const { invoice_id: first } = await bill(q, [part(25), dues(30000)]);
          const next = await start(q);
          expect(figures(next.lines)).toEqual([["Clearance", 15, 1000]]);
          expect(next.left_out).toBe(1);
          await bill(q, next.lines);
          expect(await start(q)).toMatchObject({ lines: [], left_out: 2 });
          // The draft being written does not count against itself.
          expect(figures((await start(q, first)).lines)).toEqual([["Clearance", 25, 1000], ["Port dues", 1, 30000]]);
        }));

        test("in francs for a quotation in euros, to the franc", isolated(async () => {
          const q = await accepted([clearing(33.33, { qty: 3 })], { currency: "EUR" });
          const { lines } = await start(q);
          const [line] = await linesOf((await bill(q, lines)).invoice_id);
          expect(Number(line.line_ht)).toBe(Math.round(99.99 * 655.957));
        }));

        test("nothing when the client accepted nothing", isolated(async () => {
          expect(await start(await file())).toEqual({ quotation: null, lines: [], left_out: 0 });
        }));
      });

      test("stop a draft made from the quotation in one click when it is submitted, not when it is made", isolated(async () => {
        const q = await accepted([clearing(100000), dues(30000)]);
        const byHand = await bill(q, [clearing(100000)]);
        await submit(byHand.invoice_id);
        const { invoice_id: copied } = await quotations.convert(c, { id: q.id, actor });
        expect((await linesOf(copied)).map((l) => Number(l.line_ht))).toEqual([100000, 30000]);
        const number = (await one("SELECT doc_number FROM invoice WHERE invoice_id = $1", [byHand.invoice_id])).doc_number;
        expect(await againOn(copied)).toEqual([expect.objectContaining({ line_no: 1, label: "Clearance", on: [expect.objectContaining({ doc_number: number })] })]);
        await refused(() => submit(copied), AGAIN);
        // Without the line billed already it goes, and so it does with a reason.
        await raw.query("SAVEPOINT either");
        await invoices.updateDraft(c, { invoiceId: copied, lines: [dues(30000)], actor });
        expect(await againOn(copied)).toEqual([]);
        await submit(copied);
        await raw.query("ROLLBACK TO SAVEPOINT either");
        await invoices.updateDraft(c, { invoiceId: copied, lines: [clearing(100000), dues(30000)], actor, ...REASON });
        expect(await againOn(copied)).toEqual([]);
        await submit(copied);
      }));

      test("no longer count once credited or cancelled", isolated(async () => {
        const notes = require("../../src/modules/finance/credit_note/credit_note.service");
        const q = await accepted([clearing(1000, { qty: 40 })]);
        const { invoice_id: first } = await bill(q, [part(40)]);
        await submit(first);
        const credit = async (amount) => {
          const { invoice_id: id } = await notes.createDraft(c, { entityId: ENTITY, reversesInvoiceId: first, actor, lines: [{ dictionary_item_id: fee, label: "Clearance", amount }] });
          await refused(() => bill(q, [part(1)]), AGAIN); // a note still in draft gives nothing back
          await notes.post(c, { creditNoteId: id, entryDate: day(0), actor });
        };
        await credit(10000);
        await refused(() => bill(q, [part(11)]), AGAIN);
        expect(await known(q)).toEqual([expect.objectContaining({ quoted: 40000, billed: 30000, on: [expect.objectContaining({ invoice_id: first, amount: 30000 })] })]);
        const { invoice_id: rest } = await bill(q, [part(10)]);
        await c.query("UPDATE invoice SET status = 'CANCELLED' WHERE invoice_id = $1", [rest]);
        await bill(q, [part(10)]);
      }));

      test("of another quotation the client accepted for the file are not held against this one", isolated(async () => {
        const q = await accepted([clearing(100000)]);
        const early = await bill(q, [clearing(100000)]);
        const second = await quotations.createDraft(c, { data: { entity_id: ENTITY, client_id: q.clientId, dossier_id: q.dossierId, valid_until: day(20), lines: [clearing(80000)] }, actor });
        await send(second.quotation_id);
        await quotations.accept(c, { id: second.quotation_id, actor });
        // Days apart, as they are in life: every row of a test is written at the same moment.
        const answered = (id, days) => c.query("UPDATE quotation SET answered_at = now() - make_interval(days => $2) WHERE quotation_id = $1", [id, days]);
        await answered(second.quotation_id, 1);
        await c.query("UPDATE invoice SET created_at = now() - interval '5 days' WHERE invoice_id = $1", [early.invoice_id]);
        // Touched last, the first is still not the last one accepted.
        await answered(q.id, 9);
        expect(await known(q)).toEqual([]);
        const next = await bill(q, [clearing(80000)]);
        await refused(() => bill(q, [clearing(80000)]), { details: { violations: [expect.objectContaining({ code: "ALREADY_BILLED", on: [expect.objectContaining({ invoice_id: next.invoice_id })] })] } });
      }));

      test("written later with a reason do not hold up the one that came first", isolated(async () => {
        const q = await accepted([clearing(100000)]);
        const first = await bill(q, [clearing(100000)]);
        const later = await bill(q, [clearing(100000)], REASON);
        await c.query("UPDATE invoice SET created_at = now() - interval '1 hour' WHERE invoice_id = $1", [first.invoice_id]);
        expect(await againOn(first.invoice_id)).toEqual([]);
        await submit(first.invoice_id);
        // Without a reason it is the later one that waits.
        await c.query("UPDATE invoice SET pricing_override_reason = NULL WHERE invoice_id = $1", [later.invoice_id]);
        await refused(() => submit(later.invoice_id), AGAIN);
      }));

      test("are said, and hold nothing back, on a file with no accepted quotation", isolated(async () => {
        const on = await file();
        await bill(on, [clearing(100000)]);
        expect(await known(on)).toEqual([expect.objectContaining({ dictionary_item_id: fee, quoted: null, billed: 100000 })]);
        const again = await bill(on, [clearing(100000)]);
        await submit(again.invoice_id);
      }));

      test("are compared with nothing in a company that prices its invoices freely", isolated(async () => {
        const q = await accepted([clearing(100000)]);
        await bill(q, [clearing(100000)]);
        await require("../../src/shared/config/settings").putSetting(c, { section: "finance", key: "invoice_pricing", value: { source: "FREE" } });
        expect(await known(q)).toEqual([expect.objectContaining({ dictionary_item_id: fee, quoted: null, billed: 100000 })]);
        const again = await bill(q, [clearing(100000)]);
        expect(await againOn(again.invoice_id)).toEqual([]);
        await submit(again.invoice_id);
      }));
    });

    describe("the reason, by who writes it", () => {
      /** Whoever prepares the invoice, and does not approve any. */
      const SAID = { pricingOverride: { reason: "Two more boxes, agreed by phone" } };
      const WRITTEN = { pricing_override_reason: SAID.pricingOverride.reason };
      const ISSUED = "invoice.issued";
      const NOT_THEIRS = { code: "NOT_PRICED_BY_QUOTATION", details: { may_explain: false } };
      const submit = async (id) => invoices.submit(c, { invoiceId: await explained(c, id), entryDate: day(0), actor });
      const trailOf = async (id) => (await c.query("SELECT after_json FROM immutable_ledger WHERE entity_ref = $1 AND action = 'final_invoice.pricing_override' ORDER BY ledger_id", [`invoice:${id}`])).rows.map((r) => r.after_json);
      const forty = () => accepted([clearing(1000, { qty: 40 })]);

      test("more than was quoted is explained by whoever prepares the invoice, and waits for its approver", isolated(async () => {
        await chainOn(ISSUED);
        const q = await forty();
        await refused(() => bill(q, [part(42)]), {
          code: "NOT_PRICED_BY_QUOTATION", message: expect.stringContaining("whoever approves the invoice reads it"),
          details: { may_explain: true, violations: [expect.objectContaining({ code: "ABOVE_QUOTED" })] },
        });
        const made = await bill(q, [part(42)], SAID);
        expect(made).toMatchObject({ status: "DRAFT", ...WRITTEN });
        expect(await trailOf(made.invoice_id)).toEqual([expect.objectContaining({ reason: SAID.pricingOverride.reason, approver: false, quotation_id: q.id })]);
        const { approval, posted } = await submit(made.invoice_id);
        expect([approval.autoApproved, posted]).toEqual([false, null]);
        expect(await waiting(`invoice:${made.invoice_id}`)).toBeTruthy();
        const { facts } = await require("../../src/modules/documents/template/template.view").summary(c, { docType: "FINAL_INVOICE", recordId: made.invoice_id });
        expect(facts).toEqual(expect.arrayContaining([expect.objectContaining({ key: "off_quotation", value: SAID.pricingOverride.reason })]));

        // On a second invoice, and on a second line of the same one.
        const parts = await forty();
        const first = await bill(parts, [part(40)]);
        await refused(() => bill(parts, [part(2)]), { details: { may_explain: true, violations: [expect.objectContaining({ code: "ALREADY_BILLED" })] } });
        expect(await bill(parts, [part(2)], SAID)).toMatchObject(WRITTEN);
        expect(await invoices.updateDraft(c, { invoiceId: first.invoice_id, lines: [part(40), part(2)], actor, ...SAID })).toMatchObject(WRITTEN);
      }));

      test("another price or a charge nobody quoted is not theirs to explain, nor is a quantity beside one", isolated(async () => {
        await chainOn(ISSUED);
        const q = await forty();
        for (const lines of [[clearing(1100, { qty: 40 })], [part(40), dues(30000)], [part(42), dues(30000)], [clearing(1100, { qty: 42 })], [part(40), clearing(1100, { qty: 2 })]]) {
          await refused(() => bill(q, lines, SAID), NOT_THEIRS);
          await refused(() => bill(q, lines), NOT_THEIRS);
          // Whoever approves invoices may.
          await refused(() => bill(q, lines, { approves: true }), { details: { may_explain: true } });
          expect(await bill(q, lines, { ...SAID, approves: true })).toMatchObject(WRITTEN);
          await raw.query("ROLLBACK TO SAVEPOINT one_case");
          await chainOn(ISSUED);
          Object.assign(q, await forty());
        }
      }));

      test("an invoice nobody approves keeps the approver's reason: no chain, or none for its amount", isolated(async () => {
        const q = await forty();
        await refused(() => bill(q, [part(42)], SAID), NOT_THEIRS);
        // 42,000 and its VAT come to 50,085: just under what is asked about, then just above.
        await chainOn(ISSUED, { min: 50086 });
        await refused(() => bill(q, [part(42)], SAID), NOT_THEIRS);
        expect(await bill(q, [part(43)], SAID)).toMatchObject(WRITTEN);
      }));

      test("is asked of an approver when nobody is left to read it", isolated(async () => {
        await chainOn(ISSUED);
        const q = await forty();
        const { invoice_id: id } = await bill(q, [part(42)], SAID);
        await c.query("UPDATE workflow SET is_active = false WHERE event_type_id = (SELECT event_type_id FROM event_type WHERE key = $1)", [ISSUED]);
        await refused(() => submit(id), { code: "REASON_NEEDS_APPROVER", status: 422 });
        await refused(() => invoices.updateDraft(c, { invoiceId: id, lines: [part(42)], actor, ...SAID }), NOT_THEIRS);
        await invoices.updateDraft(c, { invoiceId: id, lines: [part(42)], actor, ...SAID, approves: true });
        expect((await trailOf(id)).map((t) => t.approver)).toEqual([false, true]);
        expect((await submit(id)).posted.totals).toMatchObject({ subtotal_ht: 42000 });
      }));

      test("one with nothing to explain is not kept, so it covers nothing later", isolated(async () => {
        await chainOn(ISSUED);
        const q = await forty();
        expect(await bill(q, [part(40)], SAID)).toMatchObject({ pricing_override_reason: null });
        const on = await file();
        expect(await bill(on, [clearing(5000)], SAID)).toMatchObject({ pricing_override_reason: null });
        await require("../../src/shared/config/settings").putSetting(c, { section: "finance", key: "invoice_pricing", value: { source: "QUOTATION_REQUIRED" } });
        await refused(() => bill(on, [clearing(5000)], SAID), { code: "NO_ACCEPTED_QUOTATION", details: { may_explain: false } });
        expect(await bill(on, [clearing(5000)], { ...SAID, approves: true })).toMatchObject(WRITTEN);
      }));
    });

    test("a line typed by hand and known by its price alone is named before the invoice is submitted", isolated(async () => {
      const q = await accepted([clearing(100000), { dictionary_item_id: null, label: "Forklift at the depot", qty: 1, unit_price: 60000, unit_cost: 0, tax_code_id: std }]);
      const lift = await charge("Handling", "REVENUE", "7061", std);
      const { invoice_id: invoiceId } = await bill(q, [clearing(100000), { dictionary_item_id: lift, label: "Handling", qty: 1, unit_price: 60000 }]);
      const { by_price: byPrice } = await invoices.previewTotals(c, { invoiceId, entryDate: day(0) });
      expect(byPrice).toEqual([{ line_no: 2, label: "Handling", quoted_as: "Forklift at the depot" }]);
    }));
  });
});
