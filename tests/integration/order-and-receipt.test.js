"use strict";

/**
 * An order is paid first or received first, whole or in parts, and it closes
 * only when all of it arrived and all of it is paid (BIL-13, owner decisions,
 * 29/12/2026). Against a REAL ledger.
 *
 * Before: one receipt of 2 out of 10 made the order Received, one paid in full
 * was never received, the second receipt offered the ten again, and no order
 * said which purchase request it came from.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("an order is paid and received in either order, in parts (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const DAY = "2043-06-10";

  let pool;
  let raw;
  let c;
  let orders;
  let receipts;
  let asks;
  let bills;
  let requests;
  let supplier;
  let bank;
  let before;
  const actor = { user_id: null };

  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const isolated = (fn) => async () => {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  };
  async function refused(attempt, expected) {
    await raw.query("SAVEPOINT refused");
    await expect(attempt()).rejects.toMatchObject(expected);
    await raw.query("ROLLBACK TO SAVEPOINT refused");
  }
  async function checkLedger() {
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
  }

  const TEN = [{ label: "Containers", qty: 10, unit_price: 100000 }];
  /** An approved order of 1,000,000 with no VAT: ten containers, unless told. */
  async function ordered(items = TEN) {
    const po = await orders.createDraft(c, { supplierId: supplier, currency: "XAF", items, noRequestReason: "URGENT", actor });
    await c.query("UPDATE purchase_order SET status = 'APPROVED_LOCKED', entity_id = $2, doc_number = $3 WHERE po_id = $1", [po.po_id, ENTITY, `PO-${tag}-${po.po_id.slice(0, 4)}`]);
    return po.po_id;
  }
  const order = (id) => orders.get(c, id);
  const standing = async (id) => {
    const po = await order(id);
    return [po.status, po.receipt.state];
  };
  const receive = (poId, qty, label = "Containers") => receipts.record(c, { poId, date: DAY, lines: qty === undefined ? [] : [{ label, received: qty }], actor });
  async function pay({ cash_request_id: id }) {
    await requests.transition(c, { id, to: "VALIDATED", actor });
    await requests.transition(c, { id, to: "APPROVED", actor });
    await requests.disburse(c, { id, entryDate: DAY, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
  }
  const payOrder = async (id, amount = null) => pay(await requests.requestPayment(c, { sourceKind: "PURCHASE_ORDER", sourceId: id, amount, actor }));
  const payBill = async (id, amount = null) => pay(await requests.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: id, amount, actor }));
  let numbered = 0;
  async function billed(poId, price) {
    numbered += 1;
    const bill = await bills.createDraft(c, {
      entityId: ENTITY, supplierId: supplier, poId, currency: "XAF", invoiceDate: DAY, supplierRef: `R-${numbered}`, actor,
      lines: [{ label: "Containers", unit_price: price, vat_amount: 0, expense_account: "6051" }],
    });
    await bills.post(c, { supplierInvoiceId: bill.supplier_invoice_id, actor });
    await checkLedger();
    return bill.supplier_invoice_id;
  }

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
  /** The order bought once: its cost, and the money that left. Nothing is left on the supplier. */
  const ONCE = () => ({ "6051": 1000000, [bank.coa_code]: -1000000 });

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    orders = require("../../src/modules/procurement/purchase_order/purchase_order.service");
    receipts = require("../../src/modules/procurement/goods_received/goods_received.service");
    asks = require("../../src/modules/procurement/purchase_request/purchase_request.service");
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    // Approving is signing; that check has its own suite.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1,$2,'2043-06-01','2043-06-30','OPEN')", [ENTITY, `R${tag}`]);
    supplier = (await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`Container Shop ${tag}`, ENTITY],
    )).supplier_id;
    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await require("../../src/modules/master/treasury_account/treasury_account.service").create(c, {
      entityId: ENTITY, categoryId, label: `Receipt test bank ${tag}`, currency: "XAF", opening_balance: 50000000, opening_date: "2043-06-01", actor,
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

  test("paid first, then received in two deliveries: it stays open until the last one, and is booked once", isolated(async () => {
    const po = await ordered();
    await payOrder(po);
    expect(await standing(po)).toEqual(["PAID", "NONE"]);
    await receive(po, 4);
    expect(await standing(po)).toEqual(["PAID", "PART"]);
    await receive(po, 6);
    expect(await standing(po)).toEqual(["CLOSED", "ALL"]);
    await billed(po, 1000000);
    expect(await moved()).toEqual(ONCE());
  }));

  test("received first, then paid on its bill: it closes with the money, and is booked once", isolated(async () => {
    const po = await ordered();
    await receive(po, 10);
    // Receiving books nothing.
    expect(await moved()).toEqual({});
    expect(await standing(po)).toEqual(["RECEIVED", "ALL"]);
    await payBill(await billed(po, 1000000));
    expect(await standing(po)).toEqual(["CLOSED", "ALL"]);
    expect(await moved()).toEqual(ONCE());
  }));

  test("a part paid, a part received, the rest paid on its bill, the rest received: it closes last, booked once", isolated(async () => {
    const po = await ordered();
    await payOrder(po, 400000);
    await receive(po, 2);
    expect(await standing(po)).toEqual(["PARTIAL", "PART"]);
    await payBill(await billed(po, 1000000));
    expect(await standing(po)).toEqual(["PAID", "PART"]);
    await receive(po, 8);
    expect(await standing(po)).toEqual(["CLOSED", "ALL"]);
    expect(await moved()).toEqual(ONCE());
  }));

  test("each delivery takes what is still to come, and never more than was ordered", isolated(async () => {
    const po = await ordered([{ label: "Containers", qty: 10, unit_price: 50000 }, { label: "Seals", qty: 5, unit_price: 100 }]);
    await receive(po, 2);
    const { receipt } = await order(po);
    expect(receipt).toMatchObject({ state: "PART", items: [{ label: "Containers", ordered: 10, received: 2, to_come: 8 }, { label: "Seals", ordered: 5, received: 0, to_come: 5 }] });
    await refused(() => receive(po, 9), { code: "OVER_RECEIVED", details: { label: "Containers", to_come: 8 } });
    await refused(() => receive(po, 1, "Tyres"), { code: "NOT_ON_ORDER" });
    await refused(() => receive(po, 0), { code: "NOTHING_RECEIVED" });

    // Nothing said about the lines: all that was still to come, came.
    const rest = await receive(po);
    expect(rest.lines.map((l) => [l.label, Number(l.ordered), Number(l.received)])).toEqual([["Containers", 10, 8], ["Seals", 5, 5]]);
    expect(await standing(po)).toEqual(["RECEIVED", "ALL"]);
    await refused(() => receive(po, 1), { code: "ALL_RECEIVED" });
  }));

  test("goods that arrived cannot be cancelled or reopened away: the order is closed with what came, and why", isolated(async () => {
    const po = await ordered();
    await receive(po, 6);
    await refused(() => orders.transition(c, { poId: po, to: "CANCELLED", actor }), { code: "GOODS_ARRIVED" });
    await refused(() => orders.unlockTransition(c, { poId: po, action: "REQUEST_UNLOCK", reason: "Fewer", actor }), { code: "GOODS_ARRIVED" });
    const asked = await requests.requestPayment(c, { sourceKind: "PURCHASE_ORDER", sourceId: po, amount: null, actor });
    await refused(() => orders.transition(c, { poId: po, to: "CLOSED", actor }), { code: "REASON_REQUIRED" });
    await orders.transition(c, { poId: po, to: "CLOSED", reason: "The supplier has no more", actor });

    // What was asked on it goes with it, and what came is owed on its bill.
    expect((await requests.get(c, asked.cash_request_id)).status).toBe("REJECTED");
    await refused(() => receive(po, 4), { code: "PO_NOT_RECEIVABLE" });
    const id = await billed(po, 600000);
    expect(await order(po)).toMatchObject({ status: "CLOSED", closed_reason: "The supplier has no more", receipt: { state: "PART" }, money: { left: 600000, to_request: 0 } });
    await payBill(id);
    expect(await order(po)).toMatchObject({ status: "CLOSED", money: { left: 0 } });
    expect(await moved()).toEqual({ "6051": 600000, [bank.coa_code]: -600000 });
  }));

  test("an order is received by its receipts, not by hand", isolated(async () => {
    const po = await ordered();
    await refused(() => orders.transition(c, { poId: po, to: "RECEIVED", actor }), { code: "RECEIVE_THE_GOODS" });
  }));

  test("one received whole before receipts had lines is received whole", isolated(async () => {
    const po = await ordered();
    await c.query("INSERT INTO goods_received_note (po_id) VALUES ($1)", [po]);
    await c.query("UPDATE purchase_order SET status = 'RECEIVED' WHERE po_id = $1", [po]);
    expect(await standing(po)).toEqual(["RECEIVED", "ALL"]);
    await payOrder(po);
    expect((await order(po)).status).toBe("CLOSED");
  }));

  /* ── The order and its request ─────────────────────────────────────────── */
  async function approved(lines = [{ label: "Tyres", qty: 10, unit_price: 5000 }]) {
    const pr = await asks.createDraft(c, { justification: "Fleet", lines: [], actor });
    for (const l of lines) await c.query("INSERT INTO purchase_request_line (pr_id, label, qty, unit_price) VALUES ($1, $2, $3, $4)", [pr.pr_id, l.label, l.qty, l.unit_price]);
    await c.query("UPDATE purchase_request SET status = 'APPROVED', doc_number = $2 WHERE pr_id = $1", [pr.pr_id, `PR-${tag}-${pr.pr_id.slice(0, 4)}`]);
    return pr.pr_id;
  }
  const from = (prId, qty) => orders.createDraft(c, { supplierId: supplier, prId, items: [{ label: "Tyres", qty, unit_price: 5000 }], actor });
  const asked = async (prId) => {
    const row = (await asks.list(c, {})).find((r) => r.pr_id === prId);
    return [row.status, row.order_state, row.orders.length];
  };

  test("one request gives several orders, each names it, and it is ordered when nothing is left of it", isolated(async () => {
    const pr = await approved();
    const first = await from(pr, 4);
    expect(await order(first.po_id)).toMatchObject({ pr_id: pr, request_ref: expect.stringMatching(/^PR-/), no_request_reason: null });
    expect(await asked(pr)).toEqual(["APPROVED", "PART", 1]);
    // The next order takes what is left.
    expect((await asks.get(c, pr)).lines).toMatchObject([{ label: "Tyres", ordered: 4, to_order: 6 }]);
    expect((await asks.toOrder(c, {})).find((r) => r.pr_id === pr)).toMatchObject({ lines: [{ to_order: 6 }] });

    const second = await from(pr, 6);
    expect(await asked(pr)).toEqual(["ORDERED", "ALL", 2]);
    expect((await asks.toOrder(c, {})).some((r) => r.pr_id === pr)).toBe(false);

    // Fewer on one of them, or one cancelled: there is something left to order again.
    await orders.updateDraft(c, { poId: second.po_id, items: [{ label: "Tyres", qty: 5, unit_price: 5000 }], actor });
    expect(await asked(pr)).toEqual(["APPROVED", "PART", 2]);
    await orders.transition(c, { poId: second.po_id, to: "CANCELLED", actor });
    expect((await asks.get(c, pr)).lines).toMatchObject([{ ordered: 4, to_order: 6 }]);
  }));

  test("an order comes from an approved request, or says why it has none", isolated(async () => {
    const make = (over) => orders.createDraft(c, { supplierId: supplier, items: TEN, actor, ...over });
    await refused(() => make({}), { code: "REQUEST_OR_REASON", details: { no_request_reason: ["required"] } });
    await refused(() => make({ noRequestReason: "OTHER" }), { code: "REASON_NEEDED" });
    expect(await make({ noRequestReason: "OTHER", noRequestNote: "The owner asked by phone" })).toMatchObject({ pr_id: null, no_request_note: "The owner asked by phone" });

    const pr = await approved();
    await c.query("UPDATE purchase_request SET status = 'SUBMITTED' WHERE pr_id = $1", [pr]);
    await refused(() => from(pr, 1), { code: "REQUEST_NOT_APPROVED" });

    // Its request, found later, takes the place of the reason.
    const po = await make({ noRequestReason: "URGENT" });
    const found = await approved();
    expect(await orders.updateDraft(c, { poId: po.po_id, patch: { pr_id: found }, actor })).toMatchObject({ pr_id: found, no_request_reason: null });
    expect((await asked(found))[2]).toBe(1);

    // Whoever approves the order is told, on their own list: the request, or that nobody approved the need first.
    const { factsFor } = require("../../src/modules/workflow/approval-facts");
    const urgent = await make({ noRequestReason: "URGENT" });
    const facts = await factsFor(c, [`purchase_order:${po.po_id}`, `purchase_order:${urgent.po_id}`]);
    expect(facts[`purchase_order:${po.po_id}`]).toMatchObject({ request: expect.stringMatching(/^PR-/) });
    expect(facts[`purchase_order:${urgent.po_id}`]).toMatchObject({ no_request: "URGENT" });
  }));
});
