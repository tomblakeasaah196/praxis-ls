"use strict";

/**
 * A supplier's invoice and a payroll prepare their own payment request the
 * moment they are approved (BIL-09), against a REAL ledger.
 *
 * Somebody had to open each approved invoice and each validated payroll and
 * press Request Payment, so a bill nobody went back to was paid late. Now the
 * approval prepares it: one approval, one request, waiting for approval like
 * any other. It is never approved or paid by itself, a request made by hand
 * counts, and what is taken back takes its unpaid request with it.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("payment requests that prepare themselves (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  // A month of the test's own, so the day it runs changes nothing.
  const DAY = "2043-03-15";
  const DUE = "2043-05-14";

  let pool;
  let raw;
  let c;
  let bills;
  let orders;
  let payroll;
  let money;
  let handlers;
  let maker;
  let boss;
  let supplier;
  let employee;
  const bank = {};

  const { chainOn, answer } = approvalChain(() => c, () => boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const many = async (sql, params) => (await c.query(sql, params)).rows;
  const billRef = (id) => `supplier_invoice:${id}`;

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** What the worker does with what happened to a record, `times` over: an event can be delivered again. */
  async function deliver(entityRef, { times = 1 } = {}) {
    const said = [];
    for (let n = 0; n < times; n += 1) {
      for (const ev of await many("SELECT event_id, event_type_key, entity_ref, payload FROM event_log WHERE entity_ref = $1 ORDER BY event_id", [entityRef])) {
        for (const h of handlers.getHandlers(ev.event_type_key)) said.push(await h.run(c, ev));
      }
    }
    return said;
  }

  const requests = (kind, id) => many(
    "SELECT cash_request_id, doc_number, status, amount::numeric AS amount, requested_by, rejection_reason FROM cash_request WHERE source_kind = $1 AND source_id = $2 ORDER BY created_at, status = 'SUBMITTED', amount",
    [kind, id],
  );
  const ofBill = (id) => requests("SUPPLIER_INVOICE", id);
  const ofRun = (id) => requests("PAYROLL", id);

  let entered = 0;
  async function draft({ amount = 100000, vat = 19250, actor = maker, poId = null, lines = null } = {}) {
    entered += 1;
    const bill = await bills.createDraft(c, {
      entityId: ENTITY, supplierId: supplier, supplierRef: `P-${tag}-${entered}`, invoiceDate: DAY, dueOn: DUE, actor,
      ...(poId ? { poId } : { noPoReason: "OTHER", noPoNote: "Bought at the counter" }),
      lines: lines || [{ label: "Paper", unit_price: amount, vat_amount: vat, expense_account: "6051" }],
    });
    return bill.supplier_invoice_id;
  }

  /** A bill its chain approved: entered by one person, approved by another. */
  async function approvedBill(opts) {
    await chainOn("supplier_invoice.matched");
    const id = await draft(opts);
    await bills.submit(c, { supplierInvoiceId: id, entryDate: DAY, actor: maker });
    await answer(billRef(id), "approve");
    return id;
  }

  async function pay(requestId, amount = null) {
    const { status } = await one("SELECT status FROM cash_request WHERE cash_request_id = $1", [requestId]);
    if (status === "SUBMITTED") {
      await money.transition(c, { id: requestId, to: "VALIDATED", actor: boss });
      await money.transition(c, { id: requestId, to: "APPROVED", actor: boss });
    }
    return money.disburse(c, { id: requestId, amount, entryDate: DAY, treasuryAccountId: bank.treasury_account_id, actor: maker });
  }

  /** An approved payroll of one person, `net` to be paid. */
  let month = 0;
  async function approvedRun({ net = 250000 } = {}) {
    month += 1;
    const { payroll_run_id: id } = await one(
      "INSERT INTO payroll_run (entity_id, period_code, status) VALUES ($1, $2, 'COMPUTED') RETURNING payroll_run_id",
      [ENTITY, `2043-0${month}`],
    );
    await c.query("INSERT INTO payroll_run_item (payroll_run_id, employee_id, gross, net_pay) VALUES ($1, $2, $3, $3)", [id, employee, net]);
    // Sent for approval by the clerk, and approved.
    await c.query("INSERT INTO approval_task (entity_ref, module_key, requested_by, status) VALUES ($1, 'MOD-17', $2, 'APPROVED')", [`payroll_run:${id}`, maker.user_id]);
    await c.query("UPDATE payroll_run SET status = 'APPROVED' WHERE payroll_run_id = $1", [id]);
    return id;
  }
  const validate = (id) => payroll.setStatus(c, { id, status: "VALIDATED", actor: boss });

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");
    orders = require("../../src/modules/procurement/purchase_order/purchase_order.service");
    payroll = require("../../src/modules/hr/payroll/payroll.service");
    money = require("../../src/modules/costing/cash_request/cash_request.service");
    handlers = require("../../src/orchestration/registry");
    require("../../src/orchestration/handlers");
    // Approving is signing; that check has its own suite.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });

    await raw.query("UPDATE workflow SET is_active = false");
    await c.query(
      "INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1, $2, '2043-01-01', '2043-12-31', 'OPEN')",
      [ENTITY, `P${tag}`],
    );
    const person = async (who) => ({
      user_id: (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}.${tag}@example.test`, `${who} ${tag}`])).user_id,
    });
    maker = await person("clerk");
    boss = await person("approver");
    supplier = (await one(
      `INSERT INTO supplier_master (name, entity_id, registration_status, verification_status, avl_status)
       VALUES ($1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
      [`Stationer ${tag}`, ENTITY],
    )).supplier_id;
    employee = (await one("INSERT INTO employee (full_name, entity_id) VALUES ($1, $2) RETURNING employee_id", [`Worker ${tag}`, ENTITY])).employee_id;
    const category = (await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'")).treasury_category_id;
    Object.assign(bank, await require("../../src/modules/master/treasury_account/treasury_account.service").create(c, {
      entityId: ENTITY, categoryId: category, actor: boss, label: `Bank ${tag}`, currency: "XAF", opening_balance: 10000000, opening_date: "2043-01-01",
    }));
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the last approval of a supplier's invoice prepares one request, waiting for approval, in the name of whoever entered it", () => isolated(async () => {
    const id = await approvedBill();
    await deliver(billRef(id));
    const [asked, ...more] = await ofBill(id);
    expect(more).toEqual([]);
    expect(asked).toMatchObject({ status: "SUBMITTED", requested_by: maker.user_id });
    expect(asked.doc_number).toBeNull();
    expect(Number(asked.amount)).toBe(119250);
    // The list of bills reads that there is nothing left to ask for it.
    expect((await money.askedBills(c)).filter((b) => b.source_id === id)).toEqual([
      { source_id: id, cash_request_id: asked.cash_request_id, doc_number: asked.doc_number, status: "SUBMITTED", left: 0 },
    ]);
    // Nothing is paid by itself, and the approver of the bill may approve its payment.
    expect((await money.get(c, asked.cash_request_id)).payments).toEqual([]);
    await pay(asked.cash_request_id);
    expect((await one("SELECT status FROM supplier_invoice WHERE supplier_invoice_id = $1", [id])).status).toBe("PAID");
    expect((await money.askedBills(c)).some((b) => b.source_id === id)).toBe(false);
  }));

  test("one posted by hand, without a chain, prepares it too", () => isolated(async () => {
    const id = await draft();
    await bills.post(c, { supplierInvoiceId: id, entryDate: DAY, actor: boss });
    await deliver(billRef(id));
    expect(await ofBill(id)).toEqual([expect.objectContaining({ status: "SUBMITTED", requested_by: maker.user_id })]);
  }));

  test("whoever decides it reads the day it is due, on the request, on the list and on their approvals", () => isolated(async () => {
    const id = await approvedBill();
    await deliver(billRef(id));
    const [{ cash_request_id: request }] = await ofBill(id);
    expect((await money.get(c, request)).due_on).toBe(DUE);
    expect((await money.list(c, { source_kind: "SUPPLIER_INVOICE", source_id: id }))[0].due_on).toBe(DUE);
    const ref = `cash_request:${request}`;
    expect((await require("../../src/modules/workflow/approval-facts").factsFor(c, [ref]))[ref]).toMatchObject({ due: DUE });
  }));

  test("the same approval heard twice makes no second one", () => isolated(async () => {
    const id = await approvedBill();
    await deliver(billRef(id), { times: 3 });
    expect(await ofBill(id)).toHaveLength(1);
  }));

  test("a request made by hand first still counts, whole or in part", () => isolated(async () => {
    const whole = await approvedBill();
    await money.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: whole, actor: boss });
    await deliver(billRef(whole));
    expect(await ofBill(whole)).toHaveLength(1);

    const part = await draft();
    await bills.submit(c, { supplierInvoiceId: part, entryDate: DAY, actor: maker });
    await answer(billRef(part), "approve");
    await money.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: part, amount: 50000, actor: boss });
    await deliver(billRef(part));
    expect((await ofBill(part)).map((r) => Number(r.amount))).toEqual([50000]);
    // The rest is still asked for by hand.
    expect((await money.askedBills(c)).find((b) => b.source_id === part).left).toBe(69250);
    await money.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: part, actor: boss });
    expect((await ofBill(part)).map((r) => Number(r.amount))).toEqual([50000, 69250]);
  }));

  test("a refused request is not raised again by itself, and Request Payment still raises one", () => isolated(async () => {
    const id = await approvedBill();
    await deliver(billRef(id));
    const [first] = await ofBill(id);
    await money.transition(c, { id: first.cash_request_id, to: "REJECTED", reason: "Pay it next month", actor: boss });
    await deliver(billRef(id));
    expect(await ofBill(id)).toHaveLength(1);
    await money.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: id, actor: maker });
    expect((await ofBill(id)).map((r) => r.status)).toEqual(["REJECTED", "SUBMITTED"]);
  }));

  test("a refused request opens again while its bill still owes, and never beside another one", () => isolated(async () => {
    const reopen = (cr) => money.transition(c, { id: cr.cash_request_id, to: "DRAFT", actor: maker });
    const refuse = (cr) => money.transition(c, { id: cr.cash_request_id, to: "REJECTED", reason: "Not this week", actor: boss });
    const id = await approvedBill();
    await deliver(billRef(id));
    const [first] = await ofBill(id);
    await refuse(first);
    expect((await reopen(first)).status).toBe("DRAFT");
    await money.transition(c, { id: first.cash_request_id, to: "SUBMITTED", entityId: ENTITY, actor: maker });
    await refuse(first);

    const second = await money.requestPayment(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: id, actor: maker });
    await expect(reopen(first)).rejects.toMatchObject({ code: "NOTHING_LEFT_TO_REQUEST", message: expect.stringMatching(/^Another payment request/) });
    await refuse(second);
    await bills.reverse(c, { supplierInvoiceId: id, reason: "Entered twice", entryDate: DAY, actor: boss });
    await expect(reopen(first)).rejects.toMatchObject({ code: "NOTHING_LEFT_TO_REQUEST", message: expect.stringMatching(/no longer owed/) });
    expect((await ofBill(id)).map((r) => r.status)).toEqual(["REJECTED", "REJECTED"]);
  }));

  test("nothing is asked for a bill its order has already paid, and only the rest when it paid a part", () => isolated(async () => {
    /** An order of 100,000 before VAT, `paid` of it already asked for and paid. */
    async function orderPaid(paid) {
      const po = await orders.createDraft(c, { entity_id: ENTITY, supplierId: supplier, noRequestReason: "URGENT", items: [{ label: "Paper", qty: 1, unit_price: 119250 }], actor: maker });
      await c.query("UPDATE purchase_order SET status = 'APPROVED_LOCKED', doc_number = $2 WHERE po_id = $1", [po.po_id, `PO-${tag}-${paid}`]);
      const cr = await money.requestPayment(c, { sourceKind: "PURCHASE_ORDER", sourceId: po.po_id, amount: paid, actor: maker });
      await pay(cr.cash_request_id);
      return po.po_id;
    }
    const all = await draft({ poId: await orderPaid(119250) });
    await bills.post(c, { supplierInvoiceId: all, entryDate: DAY, actor: boss });
    await deliver(billRef(all));
    expect(await ofBill(all)).toEqual([]);

    const some = await draft({ poId: await orderPaid(40000) });
    await bills.post(c, { supplierInvoiceId: some, entryDate: DAY, actor: boss });
    await deliver(billRef(some));
    expect((await ofBill(some)).map((r) => Number(r.amount))).toEqual([79250]);
  }));

  test("a bill taken back takes its unpaid request with it, and what is left of one paid in part is closed", () => isolated(async () => {
    const unpaid = await approvedBill();
    await deliver(billRef(unpaid));
    await bills.reverse(c, { supplierInvoiceId: unpaid, reason: "Billed twice", entryDate: DAY, actor: boss });
    await deliver(billRef(unpaid), { times: 2 });
    expect(await ofBill(unpaid)).toEqual([expect.objectContaining({ status: "REJECTED", rejection_reason: expect.stringContaining("Billed twice") })]);

    const partly = await draft();
    await bills.submit(c, { supplierInvoiceId: partly, entryDate: DAY, actor: maker });
    await answer(billRef(partly), "approve");
    await deliver(billRef(partly));
    const [asked] = await ofBill(partly);
    await pay(asked.cash_request_id, 19250);
    await bills.reverse(c, { supplierInvoiceId: partly, reason: "Wrong supplier", entryDate: DAY, actor: boss });
    await deliver(billRef(partly), { times: 2 });
    expect(await ofBill(partly)).toEqual([expect.objectContaining({ status: "CLOSED_SHORT" })]);
  }));

  test("a payroll validated into the books prepares its request at once, in the name of whoever submitted it", () => isolated(async () => {
    const id = await approvedRun();
    const done = await validate(id);
    expect(done.payment).toMatchObject({ status: "SUBMITTED", error: null });
    const [asked, ...more] = await ofRun(id);
    expect(more).toEqual([]);
    expect(asked).toMatchObject({ cash_request_id: done.payment.cash_request_id, status: "SUBMITTED", requested_by: maker.user_id });
    expect(Number(asked.amount)).toBe(250000);
    expect((await payroll.get(c, id)).payment).toMatchObject({ left: 0 });
  }));

  test("a payroll cancelled and validated again has one live request, not two", () => isolated(async () => {
    const id = await approvedRun();
    await validate(id);
    await payroll.cancelRun(c, { id, reason: "A bonus was missing", actor: boss });
    expect((await ofRun(id)).map((r) => r.status)).toEqual(["REJECTED"]);
    await c.query("INSERT INTO payroll_run_item (payroll_run_id, employee_id, gross, net_pay) VALUES ($1, $2, 300000, 300000)", [id, employee]);
    await c.query("UPDATE payroll_run SET status = 'APPROVED' WHERE payroll_run_id = $1", [id]);
    await validate(id);
    expect((await ofRun(id)).map((r) => [r.status, Number(r.amount)])).toEqual([["REJECTED", 250000], ["SUBMITTED", 300000]]);
  }));

  test("a request that cannot be raised does not stop the payroll: it says why, and the button stays", () => isolated(async () => {
    const id = await approvedRun();
    const refused = jest.spyOn(money, "requestPayment").mockRejectedValueOnce(new (require("../../src/utils/errors").AppError)("NO_NUMBERING", "No numbering for payment requests yet", 422));
    const done = await validate(id);
    refused.mockRestore();
    expect(done).toMatchObject({ status: "VALIDATED", payment: { cash_request_id: null, error: "No numbering for payment requests yet" } });
    expect(await ofRun(id)).toEqual([]);
    expect((await payroll.get(c, id)).payment.left).toBe(250000);
  }));
});
