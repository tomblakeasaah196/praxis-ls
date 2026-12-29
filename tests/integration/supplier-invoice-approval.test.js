"use strict";

/**
 * A supplier's invoice goes through its approval chain (INV-04), against a REAL
 * ledger.
 *
 * Every company starts with a chain on supplier invoices, and none ever ran: it
 * started when an invoice was matched with its order, which no screen offered,
 * and Post put the invoice straight in the books. Now one the chain decides is
 * sent for approval first and posted by the last approval, on the day it was
 * sent with. Without a chain, or below its limit, Post works as it did.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("a supplier's invoice and its approval (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  // Months of the test's own, so the day it runs changes nothing.
  const DAY = "2042-03-15";
  const CLOSED = "2042-04-10";
  const REOPENS = "2042-05-01";

  let pool;
  let raw;
  let c;
  let bills;
  let maker;
  let boss;
  let supplier;

  const { chainOn, waiting, answer } = approvalChain(() => c, () => boss);
  const one = async (sql, params) => (await c.query(sql, params)).rows[0];
  const ref = (id) => `supplier_invoice:${id}`;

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

  /** Office supplies: 100,000 and 19,250 of VAT unless said otherwise. */
  let entered = 0;
  async function draft({ day = DAY, amount = 100000, vat = 19250 } = {}) {
    entered += 1;
    const bill = await bills.createDraft(c, {
      entityId: ENTITY, supplierId: supplier, supplierRef: `F-${tag}-${entered}`, invoiceDate: day, dueOn: REOPENS, noPoReason: "OTHER", noPoNote: "Bought at the counter", actor: maker,
      lines: [{ label: "Paper", unit_price: amount, vat_amount: vat, expense_account: "6051" }],
    });
    return bill.supplier_invoice_id;
  }

  /** How the Payables list shows it. */
  const row = async (id) => (await bills.list(c, { supplier_id: supplier })).find((b) => b.supplier_invoice_id === id);
  const entryDay = async (id) => (await one(
    "SELECT je.entry_date::text AS day FROM supplier_invoice si JOIN journal_entry je ON je.entry_id = si.entry_id WHERE si.supplier_invoice_id = $1", [id],
  )).day;

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    bills = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.service");

    await raw.query("UPDATE workflow SET is_active = false");
    for (const [code, from, to, status] of [["D", "2042-03-01", "2042-03-31", "OPEN"], ["E", "2042-04-01", "2042-04-30", "CLOSED"], ["F", REOPENS, "2042-05-31", "OPEN"]]) {
      await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1,$2,$3,$4,$5)", [ENTITY, `${code}${tag}`, from, to, status]);
    }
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
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("its lines stay in the order they were entered in, on the bill and on its paper", () => isolated(async () => {
    const id = await draft();
    const typed = ["Paper", "Ink", "Binders", "Envelopes", "Labels", "Staples", "Folders"];
    await bills.updateDraft(c, {
      supplierInvoiceId: id, actor: maker,
      lines: typed.map((label) => ({ label, unit_price: 1000, vat_amount: 0, expense_account: "6051" })),
    });
    expect((await bills.get(c, id)).lines.map((l) => l.label)).toEqual(typed);
    const { data } = await require("../../src/modules/documents/template/template.service").loadRecord(c, "SUPPLIER_INVOICE", id);
    expect(data.lines.map((l) => l.label)).toEqual(typed);
  }));

  test("the chain decides it: sent, sent back with a reason, corrected, sent again and posted by the approval", () => isolated(async () => {
    await chainOn("supplier_invoice.matched");
    const id = await draft();
    expect((await row(id)).approval).toEqual({ waiting: false, by_chain: true, refused_because: null });
    await refused(() => bills.post(c, { supplierInvoiceId: id, entryDate: DAY, actor: maker }), { code: "APPROVAL_NEEDED", status: 422 });

    await bills.submit(c, { supplierInvoiceId: id, actor: maker });
    expect(await row(id)).toMatchObject({ status: "DRAFT", entry_on: DAY, doc_number: null, approval: { waiting: true, by_chain: true, refused_because: null } });
    // Its approver sees what it comes to, VAT included.
    expect(Number((await waiting(ref(id))).amount_xaf)).toBe(119250);

    // Nobody goes round them, changes what they are reading, or asks twice.
    await refused(() => bills.post(c, { supplierInvoiceId: id, entryDate: DAY, actor: maker }), { code: "APPROVAL_PENDING" });
    await refused(() => bills.updateDraft(c, { supplierInvoiceId: id, patch: { supplier_ref: "Other" }, actor: maker }), { code: "APPROVAL_PENDING" });
    await refused(() => bills.submit(c, { supplierInvoiceId: id, actor: maker }), { code: "APPROVAL_PENDING" });

    await answer(ref(id), "reject", "The paper costs 80,000");
    expect(await row(id)).toMatchObject({ status: "DRAFT", entry_on: DAY, approval: { waiting: false, by_chain: true, refused_because: "The paper costs 80,000" } });

    const corrected = await bills.updateDraft(c, {
      supplierInvoiceId: id, actor: maker,
      lines: [{ label: "Paper", unit_price: 80000, vat_amount: 15400, expense_account: "6051" }],
    });
    expect(corrected).toMatchObject({ supplier_ref: `F-${tag}-${entered}`, vat_total: "15400.00" });
    expect(corrected.lines).toHaveLength(1);

    await bills.submit(c, { supplierInvoiceId: id, actor: maker });
    await answer(ref(id), "approve");
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    const posted = await row(id);
    expect(posted).toMatchObject({ status: "POSTED_LOCKED", amount_ttc: "95400.00" });
    expect(posted.doc_number).toBeTruthy();
    expect(posted.approval).toBeUndefined();
    expect(await entryDay(id)).toBe(DAY);
    // In the books, it is no longer a draft to correct or to send.
    await refused(() => bills.updateDraft(c, { supplierInvoiceId: id, patch: { due_on: null }, actor: maker }), { code: "LOCKED" });
    await refused(() => bills.submit(c, { supplierInvoiceId: id, actor: maker }), { code: "ALREADY_POSTED" });
  }), 30000);

  test("its PDF is asked for once it is posted, whichever door it was posted by (INV-43)", () => isolated(async () => {
    const generate = require("../../src/services/documents/generate");
    const asked = jest.spyOn(generate, "documentSoon").mockResolvedValue();
    try {
      await chainOn("supplier_invoice.matched");
      const sent = await draft();
      await bills.submit(c, { supplierInvoiceId: sent, actor: maker });
      expect(asked).not.toHaveBeenCalled();
      await answer(ref(sent), "approve");
      expect(asked.mock.calls).toEqual([[c, { docType: "SUPPLIER_INVOICE", recordId: sent }]]);

      await c.query("UPDATE workflow SET is_active = false");
      const direct = await draft();
      await bills.post(c, { supplierInvoiceId: direct, actor: maker });
      expect(asked.mock.calls[1]).toEqual([c, { docType: "SUPPLIER_INVOICE", recordId: direct }]);
      expect(asked).toHaveBeenCalledTimes(2);
    } finally {
      asked.mockRestore();
    }
  }), 30000);

  test("the day is settled by whoever sends it; a month closed since leaves it waiting, not approved and lost", () => isolated(async () => {
    await chainOn("supplier_invoice.matched");
    const id = await draft({ day: CLOSED });
    await refused(() => bills.submit(c, { supplierInvoiceId: id, actor: maker }), { code: "PERIOD_NOT_OPEN", details: { books: { first_open: REOPENS } } });
    await bills.submit(c, { supplierInvoiceId: id, entryDate: REOPENS, actor: maker });

    await c.query("UPDATE accounting_period SET status = 'CLOSED' WHERE entity_id = $1 AND starts_on = $2", [ENTITY, REOPENS]);
    await refused(() => answer(ref(id), "approve"), { code: "PERIOD_NOT_OPEN" });
    expect(await waiting(ref(id))).toBeTruthy();

    await c.query("UPDATE accounting_period SET status = 'OPEN' WHERE entity_id = $1 AND starts_on = $2", [ENTITY, REOPENS]);
    await answer(ref(id), "approve");
    expect(await entryDay(id)).toBe(REOPENS);
    expect((await row(id)).invoice_date).toBe(CLOSED);
  }), 30000);

  test("a corrected date asks for its day again", () => isolated(async () => {
    await chainOn("supplier_invoice.matched");
    const id = await draft({ day: CLOSED });
    await bills.submit(c, { supplierInvoiceId: id, entryDate: REOPENS, actor: maker });
    await answer(ref(id), "reject", "It is dated March");
    await bills.updateDraft(c, { supplierInvoiceId: id, patch: { invoice_date: DAY }, actor: maker });
    expect(await row(id)).toMatchObject({ invoice_date: DAY, entry_on: null });
  }), 30000);

  test("a chain that starts at an amount leaves the smaller invoices to Post", () => isolated(async () => {
    await chainOn("supplier_invoice.matched", { min: 100000 });
    // 90,000 before VAT, 107,325 with it: the limit is read on the whole of it.
    const large = await draft({ amount: 90000, vat: 17325 });
    const small = await draft({ amount: 50000, vat: 9625 });
    expect((await row(large)).approval.by_chain).toBe(true);
    expect((await row(small)).approval.by_chain).toBe(false);
    await refused(() => bills.post(c, { supplierInvoiceId: large, actor: maker }), { code: "APPROVAL_NEEDED" });
    await bills.post(c, { supplierInvoiceId: small, actor: maker });
    expect(await entryDay(small)).toBe(DAY);
  }), 30000);

  test("with no chain, Post works as before, and whoever may not post asks for it on the Approvals list", () => isolated(async () => {
    const direct = await draft();
    await bills.post(c, { supplierInvoiceId: direct, actor: maker });
    expect(await row(direct)).toMatchObject({ status: "POSTED_LOCKED", amount_ttc: "119250.00" });

    const id = await draft();
    await bills.submit(c, { supplierInvoiceId: id, actor: maker });
    expect((await row(id)).approval).toEqual({ waiting: true, by_chain: false, refused_because: null });
    expect(await waiting(ref(id))).toMatchObject({ workflow_id: null, module_key: "MOD-61", requested_by: maker.user_id });

    // Changed since: what was asked no longer stands, so it is asked again.
    await bills.updateDraft(c, { supplierInvoiceId: id, patch: { due_on: REOPENS }, actor: maker });
    expect(await waiting(ref(id))).toBeUndefined();
    await bills.submit(c, { supplierInvoiceId: id, actor: maker });
    await bills.post(c, { supplierInvoiceId: id, actor: boss });
    expect(await waiting(ref(id))).toBeUndefined();
    expect((await row(id)).status).toBe("POSTED_LOCKED");
  }), 30000);

  test("what the books would refuse is said to whoever sends it, not to the approver", () => isolated(async () => {
    await chainOn("supplier_invoice.matched");
    const id = await draft();
    await c.query("UPDATE supplier_master SET avl_status = 'SUSPENDED' WHERE supplier_id = $1", [supplier]);
    await refused(() => bills.submit(c, { supplierInvoiceId: id, actor: maker }), { code: "SUPPLIER_NOT_VERIFIED" });
    expect(await waiting(ref(id))).toBeUndefined();
  }), 30000);
});
