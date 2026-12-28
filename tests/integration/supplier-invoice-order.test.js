"use strict";

/**
 * A supplier's invoice and its purchase order (BIL-06, BIL-07), against a REAL
 * ledger.
 *
 * The order was counted with VAT and the invoice without, so an invoice with VAT
 * never equalled its own order. And nothing asked for the order: a bill without
 * one now says why, with the day it is due.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a supplier's invoice and its purchase order (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  // A month of the test's own, so the day it runs changes nothing.
  const DAY = "2043-03-15";
  const DUE = "2043-04-14";

  let pool;
  let raw;
  let c;
  let bills;
  let orders;
  let maker;
  let supplier;
  let other;
  /** Bought with 19.25% of VAT, and with none. */
  let paper;
  let water;

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A refusal ends the transaction it happens in: this puts the case back where it was. */
  async function refused(attempt, expected) {
    await raw.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await raw.query("ROLLBACK TO SAVEPOINT refused");
  }

  async function bought(label, vat) {
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, 'EXPENSE', 'service', 'DOCUMENTATION', 'UNIT', false, false, true, 'XAF') RETURNING dictionary_item_id`,
      [`#O${label.slice(0, 2)}${tag}`, `${label} ${tag}`],
    );
    await c.query(
      `INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
       SELECT $1, 'purchase', '6051', '4011', (SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
         WHERE j.country_code = 'CM' AND tc.code = $2 AND tc.effective_to IS NULL), false`,
      [id, vat],
    );
    return id;
  }

  /** An order given to the supplier, approved, and received in full. */
  async function ordered(items, { status = "APPROVED_LOCKED", received = true, currency = "XAF" } = {}) {
    const po = await orders.createDraft(c, { supplierId: supplier, currency, items, actor: maker });
    await c.query("UPDATE purchase_order SET status = $2, entity_id = $3, doc_number = $4 WHERE po_id = $1", [po.po_id, status, ENTITY, `PO-${tag}-${po.po_id.slice(0, 4)}`]);
    if (received) {
      const { grn_id: grn } = await one("INSERT INTO goods_received_note (po_id, entity_id) VALUES ($1, $2) RETURNING grn_id", [po.po_id, ENTITY]);
      for (const it of items) {
        await c.query("INSERT INTO goods_received_line (grn_id, dictionary_item_id, label, ordered, received) VALUES ($1, $2, $3, $4, $4)", [grn, it.dictionary_item_id, it.label, it.qty]);
      }
    }
    return po;
  }
  const twoOf = (item, label, price = 500000) => [{ dictionary_item_id: item, label, qty: 2, unit_price: price }];

  const enter = (over = {}) => bills.createDraft(c, {
    entityId: ENTITY, supplierId: supplier, invoiceDate: DAY, actor: maker,
    lines: [{ label: "Paper", unit_price: 100000, vat_amount: 19250, expense_account: "6051" }], ...over,
  });
  const matched = async (over) => bills.match(c, { supplierInvoiceId: (await enter(over)).supplier_invoice_id, actor: maker });

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");
    orders = require("../../src/modules/procurement/purchase_order/purchase_order.service");

    await raw.query("UPDATE workflow SET is_active = false");
    await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1,$2,'2043-03-01','2043-03-31','OPEN')", [ENTITY, `O${tag}`]);
    maker = {
      user_id: (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, 'Clerk', 'x', 'ACTIVE') RETURNING user_id", [`clerk.${tag}@example.test`])).user_id,
    };
    const newSupplier = async (name) => (await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`${name} ${tag}`, ENTITY],
    )).supplier_id;
    supplier = await newSupplier("Stationer");
    other = await newSupplier("Printer");
    paper = await bought("Paper", "TVA_INPUT_PURCH");
    water = await bought("Water", null);
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  describe("compared on the same basis (BIL-07)", () => {
    test("an invoice equal to its order matches, with VAT", () => isolated(async () => {
      const po = await ordered(twoOf(paper, "Paper"));
      expect([po.total_ht, po.total_vat, po.total_ttc].map(Number)).toEqual([1000000, 192500, 1192500]);
      const out = await matched({ poId: po.po_id, lines: [{ dictionary_item_id: paper, label: "Paper", qty: 2, unit_price: 500000, vat_amount: 192500 }] });
      expect(out).toMatchObject({ matched: true, variance_percent: 0, reasons: [] });
      expect((await bills.get(c, out.supplier_invoice_id)).status).toBe("MATCHED");
    }));

    test("and without VAT, whether the order has some or not", () => isolated(async () => {
      const lines = (item, label) => [{ dictionary_item_id: item, label, qty: 2, unit_price: 500000, vat_amount: 0 }];
      const plain = await ordered(twoOf(water, "Water"));
      expect(Number(plain.total_ttc)).toBe(1000000);
      expect(await matched({ poId: plain.po_id, lines: lines(water, "Water") })).toMatchObject({ matched: true });
      const taxed = await ordered(twoOf(paper, "Paper"));
      expect(await matched({ poId: taxed.po_id, lines: lines(paper, "Paper") })).toMatchObject({ matched: true });
    }));

    test("one that bills more than the order does not match, even when it comes to the order's total with VAT", () => isolated(async () => {
      const po = await ordered(twoOf(paper, "Paper"));
      const out = await matched({ poId: po.po_id, lines: [{ dictionary_item_id: paper, label: "Paper", qty: 2, unit_price: 596250, vat_amount: 0 }] });
      expect(out).toMatchObject({ matched: false, variance_percent: 19.25 });
    }));
  });

  describe("entered on its order, or with the reason it has none (BIL-06)", () => {
    test("without an order it is refused until it says why and when it is due, and shows both once it is owed", () => isolated(async () => {
      await refused(() => enter(), { code: "ORDER_OR_REASON", status: 422, details: { no_po_reason: ["required"] } });
      await refused(() => enter({ noPoReason: "BECAUSE", dueOn: DUE }), { code: "BAD_REASON" });
      await refused(() => enter({ noPoReason: "OTHER", noPoNote: "  ", dueOn: DUE }), { code: "REASON_NEEDED" });
      await refused(() => enter({ noPoReason: "RENT" }), { code: "DUE_DATE_NEEDED", details: { due_on: ["required"] } });

      const rent = await enter({ noPoReason: "RENT", noPoNote: "not kept: the reason says it", dueOn: DUE });
      expect(rent).toMatchObject({ po_id: null, order: null, no_po_reason: "RENT", no_po_note: null, due_on: DUE });
      await bills.post(c, { supplierInvoiceId: rent.supplier_invoice_id, actor: maker });
      expect((await bills.list(c, { supplier_id: supplier }))[0]).toMatchObject({ status: "POSTED_LOCKED", owed: "119250.00", due_on: DUE, no_po_reason: "RENT", order_ref: null });
      expect(await enter({ noPoReason: "OTHER", noPoNote: " Lost in the move ", dueOn: DUE })).toMatchObject({ no_po_reason: "OTHER", no_po_note: "Lost in the move" });
    }));

    test("a correction asks the same: a bill can leave its order only for a reason", () => isolated(async () => {
      const po = await ordered(twoOf(paper, "Paper"));
      const { supplier_invoice_id: id } = await enter({ poId: po.po_id, noPoReason: "RENT" });
      const correct = (patch) => bills.updateDraft(c, { supplierInvoiceId: id, patch, actor: maker });
      expect(await bills.get(c, id)).toMatchObject({ po_id: po.po_id, no_po_reason: null, order: { po_id: po.po_id, billed_ht: "0" } });
      await refused(() => correct({ po_id: null }), { code: "ORDER_OR_REASON" });
      expect(await correct({ po_id: null, no_po_reason: "RENT", due_on: DUE })).toMatchObject({ po_id: null, no_po_reason: "RENT" });
      expect(await correct({ po_id: po.po_id })).toMatchObject({ po_id: po.po_id, no_po_reason: null, due_on: DUE });
      // Reopened since: the bill it already had is still corrected.
      await c.query("UPDATE purchase_order SET status = 'DRAFT' WHERE po_id = $1", [po.po_id]);
      expect(await correct({ supplier_ref: "F-2" })).toMatchObject({ po_id: po.po_id, supplier_ref: "F-2" });
      // One entered before the reason was asked says it when it is next corrected.
      await c.query("UPDATE supplier_invoice SET po_id = NULL WHERE supplier_invoice_id = $1", [id]);
      await refused(() => correct({ supplier_ref: "F-3" }), { code: "ORDER_OR_REASON" });
    }));

    test("the order is approved, and was given to that supplier by that company, in the bill's currency", () => isolated(async () => {
      const draft = await ordered(twoOf(paper, "Paper"), { status: "ISSUED_LOCKED", received: false });
      await refused(() => enter({ poId: draft.po_id }), { code: "ORDER_NOT_APPROVED" });
      const po = await ordered(twoOf(paper, "Paper"));
      await refused(() => enter({ poId: po.po_id, supplierId: other }), { code: "ORDER_OTHER_SUPPLIER" });
      await refused(() => enter({ poId: "00000000-0000-4000-8000-000000000000" }), { code: "ORDER_NOT_FOUND" });
      await refused(() => enter({ poId: po.po_id, currency: "EUR" }), { code: "ORDER_OTHER_CURRENCY", details: { currency: ["invalid"] } });
      await c.query("UPDATE purchase_order SET entity_id = (SELECT entity_id FROM corporate_entity WHERE entity_id <> $2 LIMIT 1) WHERE po_id = $1", [po.po_id, ENTITY]);
      const { entity_id: company } = await one("SELECT entity_id FROM purchase_order WHERE po_id = $1", [po.po_id]);
      if (company) await refused(() => enter({ poId: po.po_id }), { code: "ORDER_OTHER_COMPANY" });
    }));

    test("the form is offered the approved orders, those left to bill first, and one with its lines ready to save", () => isolated(async () => {
      const billed = await ordered(twoOf(paper, "Paper"));
      const open = await ordered([...twoOf(paper, "Paper", 333.35), { dictionary_item_id: water, label: "Water", qty: 1, unit_price: 50.5 }], { currency: "EUR" });
      await ordered(twoOf(paper, "Paper"), { status: "DRAFT", received: false });
      const { lines: ready } = await bills.orderToBill(c, billed.po_id);
      expect(ready).toMatchObject([{ dictionary_item_id: paper, qty: "2.0000", vat_amount: 192500, expense_account: "6051", requires_analytic: false }]);
      await enter({ poId: billed.po_id, lines: ready });

      const offered = await bills.ordersToBill(c, { q: `stationer ${tag}` });
      expect(offered.map((o) => o.po_id)).toEqual([open.po_id, billed.po_id]);
      expect(offered[1]).toMatchObject({ supplier_name: `Stationer ${tag}`, total_ht: "1000000.00" });
      expect(Number(offered[1].billed_ht)).toBe(1000000);

      // In the order's own currency, to its cents.
      const order = await bills.orderToBill(c, open.po_id);
      expect(order).toMatchObject({ currency: "EUR", supplier_id: supplier, entity_id: ENTITY });
      expect(order.lines.map((l) => l.vat_amount)).toEqual([128.34, 0]);
      const bill = await enter({ poId: open.po_id, currency: "EUR", lines: order.lines });
      expect(Number(bill.vat_total)).toBe(Number(order.total_vat));
    }));
  });
});
