"use strict";

/**
 * What a client accepted is what they are invoiced, against a real Postgres.
 *
 * THE RATE (E2E-74, owner 23/12/2026). A quotation in euros or dollars could
 * not become an invoice, because nothing said at which rate. It is fixed the
 * day the quotation is first sent, printed on it, part of what the client
 * signs, and used by its invoice whatever the rate does since.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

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
    return sending.send(c, { id, input: { to: "buyer@client.test", subject: "Your quotation", message: "Here it is.", follow_up: false }, actor, origin: "https://tenant.test", env: "live" });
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
    jest.spyOn(require("../../src/services/pdf.service"), "renderHtml").mockResolvedValue(Buffer.from("%PDF-1.4 test"));
    await raw.query("UPDATE workflow SET is_active = false");
    await raw.query("DELETE FROM fx_rate_daily WHERE base_code = 'USD'");
    ({ tax_code_id: std } = await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`));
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
      const { posted } = await invoices.submit(c, { invoiceId, entryDate: day(0), actor });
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
      const next = await sending.revise(c, { id: q.id, actor });
      expect(next).toMatchObject({ fx_rate: null });
      await dollarIs(650, day(0));
      await send(next.quotation_id);
      expect(Number((await rowOf(next.quotation_id)).fx_rate)).toBe(650);
      expect(Number((await rowOf(q.id)).fx_rate)).toBe(600);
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
      const made = await byHand(q, 655957);
      expect(made.lines).toHaveLength(1);
      await refused(() => byHand(q, 700000), {
        code: "NOT_PRICED_BY_QUOTATION",
        details: { violations: [expect.objectContaining({ code: "PRICE_MISMATCH", quoted: 655957, billed: 700000 })] },
      });
    }));

    test("one sent before the rate was kept cannot be compared: said so, and released by a reason", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "USD" });
      await c.query("UPDATE quotation SET status = 'ACCEPTED', doc_number = $2, sent_at = now() WHERE quotation_id = $1", [q.id, `OLD-${tag}`]);
      await refused(() => quotations.convert(c, { id: q.id, actor }), { code: "QUOTATION_CURRENCY", status: 422 });
      await refused(() => byHand(q, 600000), { code: "NOT_PRICED_BY_QUOTATION", message: expect.stringContaining("is in USD and was sent before its exchange rate was kept with it"), details: { violations: [] } });
      const made = await byHand(q, 600000, { pricingOverride: { reason: "Agreed with the client by email" } });
      expect(made).toMatchObject({ pricing_override_reason: "Agreed with the client by email" });
    }));

    test("the quotation it was made from answers, not another one of the same file", isolated(async () => {
      const q = await quote([clearing(1000)], { currency: "EUR" });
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
});
