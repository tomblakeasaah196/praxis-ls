"use strict";

/**
 * A purchase order is paid by an approved payment request, and by nothing else
 * (BIL-08), against a REAL ledger.
 *
 * Record Payment wrote on the order that it was paid, with no request and no
 * entry. The request books the money as an advance to the supplier (4091), and
 * the bill that follows takes it off what it owes: the expense is booked once,
 * by the bill, and the money once, by the request.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a purchase order is paid by a payment request (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  // A month of the test's own, so the day it runs changes nothing.
  const DAY = "2043-05-10";
  const LATER = "2043-05-20";

  let pool;
  let raw;
  let c;
  let orders;
  let bills;
  let requests;
  let supplier;
  let bank;
  const actor = { user_id: null };

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];

  /** Each test leaves nothing behind for the next. */
  const isolated = (fn) => async () => {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  };

  /** A refusal ends the transaction it happens in: this puts the case back where it was. */
  async function refused(attempt, expected) {
    await raw.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await raw.query("ROLLBACK TO SAVEPOINT refused");
  }

  /** Fire the ledger's deferred checks now, as a commit would. */
  async function checkLedger() {
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
  }

  /** An approved order of 1,000,000 before VAT, 1,192,500 with it. */
  async function ordered({ currency = "XAF", price = 500000, vat = 192500 } = {}) {
    const po = await orders.createDraft(c, { supplierId: supplier, currency, noRequestReason: "URGENT", items: [{ label: "Tyres", qty: 2, unit_price: price }], actor });
    await c.query(
      "UPDATE purchase_order SET status = 'APPROVED_LOCKED', entity_id = $2, doc_number = $3, total_vat = $4::numeric, total_ttc = total_ht + $4::numeric, net_payable = NULL WHERE po_id = $1",
      [po.po_id, ENTITY, `PO-${tag}-${po.po_id.slice(0, 4)}`, vat],
    );
    return po.po_id;
  }
  const ask = (id, amount = null) => requests.requestPayment(c, { sourceKind: "PURCHASE_ORDER", sourceId: id, amount, actor });
  const askBill = (id, amount = null) => requests.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: id, amount, actor });
  async function pay({ cash_request_id: id }, date = DAY) {
    await requests.transition(c, { id, to: "VALIDATED", actor });
    await requests.transition(c, { id, to: "APPROVED", actor });
    const out = await requests.disburse(c, { id, entryDate: date, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
    return out;
  }
  /** Its bill, in the books: 1,192,500 with VAT unless told. Each has its own number, as a supplier's do. */
  let numbered = 0;
  async function billed(poId, { price = 1000000, vat = 192500, currency = "XAF", date = DAY } = {}) {
    numbered += 1;
    const bill = await bills.createDraft(c, {
      entityId: ENTITY, supplierId: supplier, poId, currency, invoiceDate: date, supplierRef: `F-${numbered}`, actor,
      lines: [{ label: "Tyres", unit_price: price, vat_amount: vat, expense_account: "6051" }],
    });
    await bills.post(c, { supplierInvoiceId: bill.supplier_invoice_id, actor });
    await checkLedger();
    return bill.supplier_invoice_id;
  }
  const bill = (id) => bills.get(c, id);
  const money = async (id) => (await orders.get(c, id)).money;

  async function legs(entryId) {
    const { rows } = await c.query("SELECT account_code, debit::numeric AS debit, credit::numeric AS credit FROM journal_line WHERE entry_id = $1 ORDER BY credit, account_code", [entryId]);
    return rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)]);
  }
  /** What the books hold on an account since the test began, in francs. */
  let before;
  const balances = async () => new Map((await c.query(
    `SELECT jl.account_code, SUM(jl.debit_base - jl.credit_base)::numeric AS v FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id
      WHERE je.status = 'validated' GROUP BY 1`,
  )).rows.map((r) => [r.account_code, Number(r.v)]));
  const moved = async () => {
    const out = {};
    for (const [code, v] of await balances()) {
      const by = Math.round((v - (before.get(code) || 0)) * 100) / 100;
      if (by) out[code] = by;
    }
    return out;
  };
  const accounts = async () => {
    const s = await one("SELECT coa_aux_account AS owed, coa_advance_account AS advance FROM supplier_master WHERE supplier_id = $1", [supplier]);
    return s;
  };

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    orders = require("../../src/modules/procurement/purchase_order/purchase_order.service");
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    // Approving is signing; that check has its own suite.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1,$2,'2043-05-01','2043-05-31','OPEN')", [ENTITY, `P${tag}`]);
    supplier = (await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`Tyre Shop ${tag}`, ENTITY],
    )).supplier_id;
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await require("../../src/modules/master/treasury_account/treasury_account.service").create(c, {
      entityId: ENTITY, categoryId, label: `Order test bank ${tag}`, currency: "XAF", opening_balance: 50000000, opening_date: "2043-05-01", actor,
    });
    before = await balances();
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("asked, approved and paid: an advance on the supplier's own account, and only then is the order paid", isolated(async () => {
    const po = await ordered();
    expect(await money(po)).toEqual({ requested: 0, paid: 0, left: 1192500, to_request: 1192500 });
    const cr = await ask(po);
    // Its number comes with the approval (ACC-15).
    expect(cr).toMatchObject({ status: "SUBMITTED", doc_number: null, source_kind: "PURCHASE_ORDER", is_cash_advance: false, beneficiary: `Tyre Shop ${tag}` });
    expect(Number(cr.amount)).toBe(1192500);
    // Asked is not paid.
    expect(await orders.get(c, po)).toMatchObject({ status: "APPROVED_LOCKED", money: { requested: 1192500, paid: 0, left: 1192500, to_request: 0 } });
    await refused(() => ask(po), { code: "NOTHING_LEFT_TO_REQUEST" });

    const out = await pay(cr);
    const { advance } = await accounts();
    expect(advance).toMatch(/^4091\d{4}$/);
    expect(await legs(out.entry_id)).toEqual([[advance, 1192500, 0], [bank.coa_code, 0, 1192500]]);
    const after = await orders.get(c, po);
    expect(after).toMatchObject({ status: "PAID", paid_on: DAY, money: { requested: 1192500, paid: 1192500, left: 0, to_request: 0 } });
    const { doc_number: number } = await requests.get(c, cr.cash_request_id);
    expect(number).toBeTruthy();
    expect(after.payments).toMatchObject([{ entry_id: out.entry_id, note: `Payment request ${number}` }]);
    await refused(() => ask(po), { code: "NOTHING_LEFT_TO_REQUEST" });
    // Paid before it was delivered, it is still delivered.
    const grn = require("../../src/modules/procurement/goods_received/goods_received.service");
    expect(await grn.record(c, { poId: po, lines: [{ label: "Tyres", ordered: 2, received: 2 }], actor })).toMatchObject({ po_id: po });
    // All of it here and all of it paid: it is finished (BIL-13).
    expect((await orders.get(c, po)).status).toBe("CLOSED");
  }));

  test("followed by its bill, everything is booked once: the expense, the VAT and the money", isolated(async () => {
    const po = await ordered();
    await pay(await ask(po));
    const id = await billed(po, { date: LATER });
    const { owed, advance } = await accounts();
    expect(await bill(id)).toMatchObject({ status: "PAID", amount_paid: "1192500.00" });
    const net = await moved();
    expect(net[owed]).toBeUndefined();
    expect(net[advance]).toBeUndefined();
    expect(net).toEqual({ "6051": 1000000, "4452": 192500, [bank.coa_code]: -1192500 });
    // The one closing the other: on the later day, from the bill.
    const [taken] = (await bill(id)).payments;
    expect(taken).toMatchObject({ paid_on: LATER, note: "Paid in advance on its purchase order" });
    expect(await legs(taken.entry_id)).toEqual([[owed, 1192500, 0], [advance, 0, 1192500]]);
    await refused(() => askBill(id), { code: "NOTHING_LEFT_TO_REQUEST" });
    expect(await money(po)).toEqual({ requested: 1192500, paid: 1192500, left: 0, to_request: 0 });
  }));

  test("a part paid first: the bill asks for the rest only, and the order shows both", isolated(async () => {
    const po = await ordered();
    await refused(() => ask(po, 1200000), { code: "OVER_REQUESTED" });
    await pay(await ask(po, 400000));
    expect(await orders.get(c, po)).toMatchObject({ status: "PARTIAL", money: { requested: 400000, paid: 400000, left: 792500, to_request: 792500 } });
    const id = await billed(po);
    expect(await bill(id)).toMatchObject({ status: "POSTED_LOCKED", amount_paid: "400000.00" });
    await refused(() => ask(po), { code: "ORDER_BILLED" });
    const rest = await askBill(id);
    expect(Number(rest.amount)).toBe(792500);
    expect(await money(po)).toEqual({ requested: 1192500, paid: 400000, left: 792500, to_request: 0 });
    await pay(rest);
    expect((await bill(id)).status).toBe("PAID");
    expect(await money(po)).toEqual({ requested: 1192500, paid: 1192500, left: 0, to_request: 0 });
    expect(await moved()).toEqual({ "6051": 1000000, "4452": 192500, [bank.coa_code]: -1192500 });
  }));

  test("asked on the order and paid after its bill was posted: the bill never asks for it too, and is paid by it", isolated(async () => {
    const po = await ordered();
    const cr = await ask(po, 1000000);
    const id = await billed(po);
    const rest = await askBill(id);
    expect(Number(rest.amount)).toBe(192500);
    await refused(() => askBill(id), { code: "NOTHING_LEFT_TO_REQUEST" });
    await pay(cr);
    expect(await bill(id)).toMatchObject({ status: "POSTED_LOCKED", amount_paid: "1000000.00" });
    await pay(rest);
    expect((await bill(id)).status).toBe("PAID");
    expect(await moved()).toEqual({ "6051": 1000000, "4452": 192500, [bank.coa_code]: -1192500 });
  }));

  test("billed first, the order asks for nothing; billed in two, it asks for what is not billed yet", isolated(async () => {
    const po = await ordered();
    await billed(po);
    await refused(() => ask(po), { code: "ORDER_BILLED", status: 409 });
    const other = await ordered();
    const first = await billed(other, { price: 400000, vat: 77000 });
    expect(await money(other)).toEqual({ requested: 0, paid: 0, left: 1192500, to_request: 715500 });
    await askBill(first);
    // The bill asked for all it owes, so what the order pays waits for the next one.
    await pay(await ask(other));
    expect((await bill(first)).status).toBe("POSTED_LOCKED");
    const second = await billed(other, { price: 600000, vat: 115500 });
    expect((await bill(second)).status).toBe("PAID");
  }));

  test("asked in part on its bill, the order asks for the rest and not a franc more (INV-32)", isolated(async () => {
    const po = await ordered();
    const first = await billed(po, { price: 400000, vat: 77000 });
    await askBill(first);
    expect(await money(po)).toEqual({ requested: 477000, paid: 0, left: 1192500, to_request: 715500 });
    const rest = await ask(po);
    expect(Number(rest.amount)).toBe(715500);
    expect(await money(po)).toEqual({ requested: 1192500, paid: 0, left: 1192500, to_request: 0 });
    // Everything is asked for: neither door opens again.
    await refused(() => ask(po), { code: "NOTHING_LEFT_TO_REQUEST" });
    await refused(() => ask(po, 477000), { code: "NOTHING_LEFT_TO_REQUEST" });
    await refused(() => askBill(first), { code: "NOTHING_LEFT_TO_REQUEST" });
  }));

  test("what the order keeps for the tax office, or says was already paid, its bill does not offer again (INV-33)", isolated(async () => {
    const po = await ordered();
    await c.query("UPDATE purchase_order SET air_rate = 5.5, net_payable = 1137500 WHERE po_id = $1", [po]);
    await pay(await ask(po));
    const id = await billed(po);
    expect(await bill(id)).toMatchObject({ status: "PAID", wht_total: "55000.00", amount_paid: "1137500.00" });
    await refused(() => askBill(id), { code: "NOTHING_LEFT_TO_REQUEST" });
    expect((await moved())["4474"]).toBe(-55000);
    expect(await money(po)).toEqual({ requested: 1137500, paid: 1137500, left: 0, to_request: 0 });

    // 200,000 paid before the order was entered: 992,500 is left, on the order or on its bill.
    const other = await ordered();
    await c.query("UPDATE purchase_order SET adv_paid = 200000, net_payable = 992500 WHERE po_id = $1", [other]);
    const theirs = await billed(other);
    await refused(() => ask(other), { code: "ORDER_BILLED" });
    const cr = await askBill(theirs);
    expect(Number(cr.amount)).toBe(992500);
    await pay(cr);
    expect(await orders.get(c, other)).toMatchObject({ status: "PAID", money: { requested: 992500, paid: 992500, left: 0, to_request: 0 } });
  }));

  test("an order is paid when its bill is what is paid last (INV-41)", isolated(async () => {
    const po = await ordered();
    const id = await billed(po);
    await pay(await askBill(id, 400000));
    expect(await orders.get(c, po)).toMatchObject({ status: "PARTIAL", money: { paid: 400000, left: 792500 } });
    await pay(await askBill(id), LATER);
    // Nothing was paid on the order itself: `amount_paid` stays what was.
    expect(await orders.get(c, po)).toMatchObject({ status: "PAID", paid_on: LATER, amount_paid: "0.00", money: { paid: 1192500, left: 0, to_request: 0 } });

    // Its bill reversed, the order waits for its money again.
    await bills.reverse(c, { supplierInvoiceId: id, entryDate: LATER, actor });
    expect(await orders.get(c, po)).toMatchObject({ status: "APPROVED_LOCKED", paid_on: null, money: { paid: 0, left: 1192500, to_request: 1192500 } });
  }));

  test("one delivered closes when its last bill is paid, and one closed by hand stays closed (INV-41)", isolated(async () => {
    const grn = require("../../src/modules/procurement/goods_received/goods_received.service");
    const deliver = (poId) => grn.record(c, { poId, lines: [{ label: "Tyres", ordered: 2, received: 2 }], actor });
    const po = await ordered();
    await deliver(po);
    const first = await billed(po, { price: 400000, vat: 77000 });
    const second = await billed(po, { price: 600000, vat: 115500 });
    await pay(await askBill(first));
    expect((await orders.get(c, po)).status).toBe("RECEIVED");
    await pay(await askBill(second));
    expect(await orders.get(c, po)).toMatchObject({ status: "CLOSED", paid_on: DAY });

    const closed = await ordered();
    await deliver(closed);
    await orders.transition(c, { poId: closed, to: "CLOSED", reason: "Finished", actor });
    await pay(await askBill(await billed(closed)));
    expect((await orders.get(c, closed)).status).toBe("CLOSED");
  }));

  test("a bill reversed gives the money back to its order, and the next one takes it", isolated(async () => {
    const po = await ordered();
    await pay(await ask(po));
    const wrong = await billed(po);
    await bills.reverse(c, { supplierInvoiceId: wrong, entryDate: DAY, actor });
    const { advance } = await accounts();
    expect(await moved()).toEqual({ [advance]: 1192500, [bank.coa_code]: -1192500 });
    const right = await billed(po);
    expect((await bill(right)).status).toBe("PAID");
    expect(await moved()).toEqual({ "6051": 1000000, "4452": 192500, [bank.coa_code]: -1192500 });
  }));

  test("a payment recorded before payment requests stays, counts, and is not asked again", isolated(async () => {
    const po = await ordered();
    await c.query("INSERT INTO purchase_order_payment (po_id, amount, paid_on) VALUES ($1, 500000, $2)", [po, DAY]);
    await c.query("UPDATE purchase_order SET status = 'PARTIAL', amount_paid = 500000 WHERE po_id = $1", [po]);
    expect(await money(po)).toEqual({ requested: 500000, paid: 500000, left: 692500, to_request: 692500 });
    const cr = await ask(po);
    expect(Number(cr.amount)).toBe(692500);
    await pay(cr);
    expect(await orders.get(c, po)).toMatchObject({ status: "PAID", amount_paid: "1192500.00" });
    const id = await billed(po);
    // Its bill takes what is in the books. The rest was paid with no entry, so the bill does not pay it again.
    expect(await bill(id)).toMatchObject({ status: "POSTED_LOCKED", amount_paid: "692500.00" });
    await refused(() => askBill(id), { code: "NOTHING_LEFT_TO_REQUEST" });
  }));

  test("an order cancelled or reopened takes its request with it, and one being reopened is not paid", isolated(async () => {
    const po = await ordered();
    const cr = await ask(po);
    await orders.transition(c, { poId: po, to: "CANCELLED", actor });
    expect((await requests.get(c, cr.cash_request_id)).status).toBe("REJECTED");
    await refused(() => ask(po), { code: "BAD_STATE" });
    expect(await money(po)).toEqual({ requested: 0, paid: 0, left: 0, to_request: 0 });

    const other = await ordered();
    const asked = await ask(other);
    await orders.unlockTransition(c, { poId: other, action: "REQUEST_UNLOCK", reason: "Wrong price", actor });
    await refused(() => pay(asked), { code: "ORDER_REOPENING" });
    await orders.unlockTransition(c, { poId: other, action: "UNLOCK", actor });
    expect((await requests.get(c, asked.cash_request_id)).status).toBe("REJECTED");
    expect(await orders.get(c, other)).toMatchObject({ status: "DRAFT", money: { requested: 0, paid: 0 } });
  }));

  test("in dollars, the advance and the bill each leave at the francs they were booked at", isolated(async () => {
    const rate = (date, v) => c.query(
      "INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD', 'XAF', $2, $1, 'manual')", [date, v]);
    await rate("2020-01-01", 600); // the day it is asked for, whichever that is
    await rate(DAY, 600);
    await rate(LATER, 610);
    const po = await ordered({ currency: "USD", price: 500, vat: 0 });
    await pay(await ask(po));
    const id = await billed(po, { currency: "USD", price: 1000, vat: 0, date: LATER });
    expect((await bill(id)).status).toBe("PAID");
    // Paid 600,000 francs for a bill worth 610,000: a gain of 10,000.
    expect(await moved()).toEqual({ "6051": 610000, "776": -10000, [bank.coa_code]: -600000 });
  }));
});
