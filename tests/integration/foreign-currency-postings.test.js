"use strict";

/**
 * Money in another currency, on every path into and out of the books, against a
 * REAL ledger (E2E-95).
 *
 * A payment of 5,000 euros was posted as 5,000 francs, and approval limits read
 * it so too. Now an entry holds each amount in its own currency with the francs
 * it is worth at the rate of its day; what is settled leaves the books at the
 * francs it came in at, so the account it closes ends at zero, and the
 * difference is an exchange gain or loss. A currency nobody gave a rate is
 * refused, never taken as 1.
 *
 * The dollar moves here: 600 francs in January, 620 in February, 610 in March.
 * The euro never does: 655.957.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as CI's
 * `migrations` job sets them; skipped otherwise, like every suite here.
 */

const { nested } = require("./helpers/nested-transaction");
const bankLoan = require("./helpers/bank-loan");
const approvalChain = require("./helpers/approval-chain");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("money in another currency (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  // Months of the test's own, so the day it runs changes nothing.
  const JAN = "2043-01-10";
  const FEB = "2043-02-10";
  const MAR = "2043-03-10";

  let pool;
  let raw;
  let c;
  let svc;
  let actor;
  let checker;
  let holder;
  let francs; // the bank in francs
  let euros;
  let dollars;
  let box; // the cash box, in francs

  const { chainOn, waiting } = approvalChain(() => c, () => checker);
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  /** Each test leaves nothing behind for the next, and every entry it made balances. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
      await checkLedger();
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

  /** Fire the ledger's deferred checks now, as a commit would. */
  async function checkLedger() {
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
  }

  /** The lines of an entry: account, amount in its currency (debits positive), currency, francs. */
  async function legs(entryId) {
    const { rows } = await c.query(
      `SELECT account_code, debit - credit AS own, currency, debit_base - credit_base AS base
         FROM journal_line WHERE entry_id = $1 ORDER BY line_no`, [entryId],
    );
    return rows.map((r) => [r.account_code.trim(), Number(r.own), r.currency.trim(), Number(r.base)]);
  }

  /** What an account holds, debits positive: in its currency, and in francs. */
  async function holds(code) {
    const r = await one(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0) AS own, COALESCE(SUM(jl.debit_base - jl.credit_base), 0) AS base
         FROM journal_line jl JOIN journal_entry je USING (entry_id) WHERE je.status = 'validated' AND jl.account_code = $1`, [code],
    );
    return [Number(r.own), Number(r.base)];
  }
  const accountOf = async (kind, id) => (await one(`SELECT coa_aux_account AS code FROM ${kind}_master WHERE ${kind}_id = $1`, [id])).code;

  async function newFile() {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`F-${n}`, ENTITY, clientId]);
    return { clientId, dossierId };
  }
  const newSupplier = async () => (await one(
    `INSERT INTO supplier_master (name, legal_name, entity_id, registration_status, verification_status, avl_status)
     VALUES ($1, $1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
    [`Example Supplies ${tag}${Math.random()}`, ENTITY],
  )).supplier_id;

  /** An overhead request, sent for approval. */
  async function asked({ amount, currency = "EUR", settle = "6221", cashAdvance = false }) {
    const cr = await svc.requests.createDraft(c, {
      category: "OVH", costCenter: "Head office", overheadJustification: "Integration test", beneficiary: "A. Payee",
      disbursementMethod: "CASH", isCashAdvance: cashAdvance, currency, requestedBy: holder.user_id, actor,
      lines: [{ label: "Office rent", budget_amount: amount, settle_account: settle }],
    });
    return svc.requests.transition(c, { id: cr.cash_request_id, to: "SUBMITTED", entityId: ENTITY, date: FEB, actor });
  }
  async function approve(cr) {
    await svc.requests.transition(c, { id: cr.cash_request_id, to: "VALIDATED", actor: checker });
    await svc.requests.transition(c, { id: cr.cash_request_id, to: "APPROVED", actor: checker });
    return cr.cash_request_id;
  }
  const pay = (id, { from, on = FEB, amount, accountAmount }) =>
    svc.requests.disburse(c, { id, amount, accountAmount, entryDate: on, treasuryAccountId: from.treasury_account_id, actor });

  /** A supplier's bill for office rent, posted on the day given. */
  async function billed({ currency, amount, on, withheld = 0 }) {
    const supplierId = await newSupplier();
    const { supplier_invoice_id: id } = await svc.bills.createDraft(c, {
      entityId: ENTITY, supplierId, currency, invoiceDate: on, dueOn: on, noPoReason: "RENT", whtTotal: withheld, actor,
      lines: [{ label: "Office rent", unit_price: amount, expense_account: "6221" }],
    });
    await svc.bills.post(c, { supplierInvoiceId: id, entryDate: on, actor });
    const { entry_id: entryId } = await one("SELECT entry_id FROM supplier_invoice WHERE supplier_invoice_id = $1", [id]);
    return { id, supplierId, entryId, account: await accountOf("supplier", supplierId) };
  }
  const requestFor = async (sourceKind, sourceId, parts = {}) =>
    approve(await svc.requests.requestPayment(c, { sourceKind, sourceId, ...parts, actor }));

  beforeAll(async () => {
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    const at = (p) => require(`../../src/modules/${p}`);
    svc = {
      requests: at("costing/cash_request/cash_request.service"), regie: at("costing/regie/regie.service"),
      bills: at("procurement/supplier_invoice/supplier_invoice.service"), orders: at("procurement/purchase_order/purchase_order.service"),
      receipts: at("finance/smart_receivables/smart_receivables.service"), advances: at("finance/proforma/proforma.service"),
      loans: at("finance/debt/debt.service"), journal: at("finance/journal_entry/journal_entry.service"),
      treasury: at("master/treasury_account/treasury_account.service"), treasury360: at("master/treasury-360.service"),
      reconciliation: at("master/reconciliation/reconciliation.service"), statements: at("finance/financial_statement/financial_statement.repo"),
      outflows: at("finance/outflow/outflow.service"), reports: at("vault/report/report.repo"),
      papers: at("documents/template/template.service"),
    };
    // Who may approve what, and how it is signed, are other suites' subjects.
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");

    for (const [code, from, to] of [["J", "2043-01-01", "2043-01-31"], ["F", "2043-02-01", "2043-02-28"], ["M", "2043-03-01", "2043-03-31"]]) {
      await c.query("INSERT INTO accounting_period (entity_id, code, starts_on, ends_on, status) VALUES ($1,$2,$3,$4,'OPEN')", [ENTITY, `${code}${tag}`, from, to]);
    }
    await c.query("DELETE FROM fx_rate_daily WHERE 'USD' IN (base_code, quote_code) OR 'NGN' IN (base_code, quote_code)");
    for (const [day, rate] of [["2020-01-01", 590], [JAN, 600], [FEB, 620], [MAR, 610]]) {
      await c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD','XAF',$1,$2,'manual')", [rate, day]);
    }

    const person = async (who) => ({
      user_id: (await one("INSERT INTO app_user (email, full_name, password_hash, status) VALUES ($1, $2, 'x', 'ACTIVE') RETURNING user_id", [`${who}.${tag}@example.test`, `${who} ${tag}`])).user_id,
    });
    actor = await person("clerk");
    checker = await person("approver");
    holder = await person("holder");
    const category = async (code) => (await one("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).treasury_category_id;
    const account = async (code, label, currency, opening) => svc.treasury.create(c, {
      entityId: ENTITY, categoryId: await category(code), actor, label: `${label} ${tag}`, currency, opening_balance: opening, opening_date: "2043-01-01",
      ...(code === "BANK" ? {} : { float_limit: 100000000, custodian_user_id: checker.user_id }),
    });
    francs = await account("BANK", "Bank in francs", "XAF", 50000000);
    euros = await account("BANK", "Bank in euros", "EUR", 100000);
    dollars = await account("BANK", "Bank in dollars", "USD", 100000);
    box = await account("PETTY_CASH", "Cash box", "XAF", 1000000);
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  /* ── payments ─────────────────────────────────────────────────────────── */

  test.each([
    ["francs", () => francs, [-655957, "XAF"]],
    ["euros", () => euros, [-1000, "EUR"]],
    // 655,957 francs are 1,058 dollars at 620.
    ["dollars", () => dollars, [-1058, "USD"]],
  ])("1,000 euros paid from the account in %s leave it in its own currency, for 655,957 francs", (_, from, [own, currency]) => isolated(async () => {
    const id = await approve(await asked({ amount: 1000 }));
    const out = await pay(id, { from: from() });
    expect(await legs(out.entry_id)).toEqual([["6221", 1000, "EUR", 655957], [from().coa_code, own, currency, -655957]]);
    expect(out.payment).toMatchObject({ amount: "1000.00", account_amount: `${-own}.00`, amount_xaf: "655957.00" });
    expect(out.paying_account).toMatchObject({ currency, amount: -own });
    const paid = (await svc.requests.get(c, id)).payments[0];
    expect(paid).toMatchObject({ account_label: from().label, account_currency: currency });
  }));

  test("the bank's own figure is kept, and what was bought is worth what it cost", () => isolated(async () => {
    const id = await approve(await asked({ amount: 1000 }));
    const out = await pay(id, { from: francs, accountAmount: 660000 });
    expect(await legs(out.entry_id)).toEqual([["6221", 1000, "EUR", 660000], [francs.coa_code, -660000, "XAF", -660000]]);
  }));

  test("a request in francs paid from the account in euros costs its francs, to the last one", () => isolated(async () => {
    const id = await approve(await asked({ amount: 100000, currency: "XAF" }));
    const out = await pay(id, { from: euros });
    expect(await legs(out.entry_id)).toEqual([["6221", 100000, "XAF", 100000], [euros.coa_code, -152.45, "EUR", -100000]]);
  }));

  test("francs paid in francs are the entry they have always been, and take one amount", () => isolated(async () => {
    const id = await approve(await asked({ amount: 100000, currency: "XAF" }));
    await refused(() => pay(id, { from: francs, accountAmount: 99000 }), { code: "SAME_CURRENCY" });
    const out = await pay(id, { from: francs });
    expect(await legs(out.entry_id)).toEqual([["6221", 100000, "XAF", 100000], [francs.coa_code, -100000, "XAF", -100000]]);
  }));

  test("instalments of one day keep the order they were paid in, and each receipt its number and its balance", () => isolated(async () => {
    const id = await approve(await asked({ amount: 1000 }));
    const paid = [];
    for (const amount of [400, 300, 200, 50]) {
      const { payment } = await pay(id, { from: euros, amount });
      paid.push(payment.cash_request_payment_id);
      // Every row of this suite is written in one transaction, so in one instant.
      await c.query("UPDATE cash_request_payment SET created_at = now() + $2 * interval '1 minute' WHERE cash_request_payment_id = $1", [payment.cash_request_payment_id, paid.length]);
    }
    expect((await svc.requests.get(c, id)).payments.map((p) => p.cash_request_payment_id)).toEqual(paid);
    const receipts = [];
    for (const paymentId of paid) receipts.push((await svc.papers.loadRecord(c, "CASH_PAYMENT_RECEIPT", paymentId)).data);
    expect(receipts.map((r) => [r.instalment_no, r.balance])).toEqual([[1, 600], [2, 300], [3, 100], [4, 50]]);
  }));

  test("an account is weighed in what it holds: 200,000 euros are not in it, whatever the francs", () => isolated(async () => {
    const id = await approve(await asked({ amount: 200000 }));
    await refused(() => pay(id, { from: euros }), {
      code: "INSUFFICIENT_FUNDS",
      message: `${euros.label} holds 100,000.00\u00a0EUR. It cannot pay 200,000.00\u00a0EUR. Pick another account, or move money into this one first.`,
    });
  }));

  test("approval limits read francs: 5,000 euros pass a limit of 3,000,000, and 4,000 do not", () => isolated(async () => {
    await chainOn("disbursal.requested", { min: 3000000 });
    const weighed = async (amount) => {
      const task = await waiting(`cash_request:${(await asked({ amount })).cash_request_id}`);
      return { amount_xaf: task.amount_xaf, by_the_chain: task.workflow_id !== null };
    };
    expect(await weighed(5000)).toEqual({ amount_xaf: "3279785.00", by_the_chain: true });
    // Below it, it still waits for whoever may approve a request.
    expect(await weighed(4000)).toEqual({ amount_xaf: "2623828.00", by_the_chain: false });
  }));

  /* ── what is owed in another currency ─────────────────────────────────── */

  test("a bill of 1,000 dollars paid in two when the dollar has risen closes its supplier's account, at a loss", () => isolated(async () => {
    const bill = await billed({ currency: "USD", amount: 1000, on: JAN });
    expect(await legs(bill.entryId)).toEqual([["6221", 1000, "USD", 600000], [bill.account, -1000, "USD", -600000]]);

    const id = await requestFor("SUPPLIER_INVOICE", bill.id);
    const first = await pay(id, { from: francs, amount: 400, on: FEB });
    expect(await legs(first.entry_id)).toEqual([[bill.account, 400, "USD", 240000], [francs.coa_code, -248000, "XAF", -248000], ["676", 8000, "XAF", 8000]]);
    const last = await pay(id, { from: dollars, on: MAR });
    expect(await legs(last.entry_id)).toEqual([[bill.account, 600, "USD", 360000], [dollars.coa_code, -600, "USD", -366000], ["676", 6000, "XAF", 6000]]);

    expect(await holds(bill.account)).toEqual([0, 0]);
    expect((await one("SELECT status FROM supplier_invoice WHERE supplier_invoice_id = $1", [bill.id])).status).toBe("PAID");
  }));

  test("paid when the dollar has fallen, the difference is a gain", () => isolated(async () => {
    const bill = await billed({ currency: "USD", amount: 1000, on: FEB });
    const out = await pay(await requestFor("SUPPLIER_INVOICE", bill.id), { from: francs, on: MAR });
    expect(await legs(out.entry_id)).toEqual([[bill.account, 1000, "USD", 620000], [francs.coa_code, -610000, "XAF", -610000], ["776", -10000, "XAF", -10000]]);
    expect(await holds(bill.account)).toEqual([0, 0]);
  }));

  test("the tax withheld is kept at the bill's rate, and what is left to pay closes the supplier", () => isolated(async () => {
    const bill = await billed({ currency: "EUR", amount: 1000, on: JAN, withheld: 150 });
    const booked = await legs(bill.entryId);
    expect(booked.map((l) => l.slice(0, 3))).toEqual(expect.arrayContaining([["6221", 1000, "EUR"], [bill.account, -850, "EUR"], ["4474", -150, "EUR"]]));
    expect(booked.reduce((sum, l) => sum + l[3], 0)).toBe(0);
    await pay(await requestFor("SUPPLIER_INVOICE", bill.id), { from: euros, on: FEB });
    expect(await holds(bill.account)).toEqual([0, 0]);
  }));

  test("a loan in dollars is owed at its day's rate, comes into the books once, and is paid back at those francs", () => isolated(async () => {
    const { debt_engagement_id: id, drawdown_entry_id: drawn, coa_code: lender } = await bankLoan(c, { entityId: ENTITY, principal: 10000, currency: "USD", interest_rate: 12, into: francs, on: JAN });
    // The bank has an account of its own under 162.
    expect(lender).toMatch(/^162\d+$/);
    expect(await legs(drawn)).toEqual([[francs.coa_code, 6000000, "XAF", 6000000], [lender, -10000, "USD", -6000000]]);
    await refused(() => svc.loans.receive(c, { id, actor: checker, data: { received_on: FEB, treasury_account_id: francs.treasury_account_id } }), { code: "BAD_STATE", message: "This loan is already running." });

    expect(await holds(lender)).toEqual([-10000, -6000000]);
    const day = jest.spyOn(require("../../src/services/documents/numbering.service"), "companyToday").mockResolvedValue(FEB);
    const out = await pay(await requestFor("LOAN_REPAYMENT", id, { principalPart: 10000, interestPart: 100 }), { from: francs, on: FEB }).finally(() => day.mockRestore());
    // The month's interest is a cost at 620, owed to the bank like the capital, which came in at 600.
    const { charges: [month] } = await svc.loans.get(c, id);
    expect(await legs(month.entry_id)).toEqual([["671", 100, "USD", 62000], [lender, -100, "USD", -62000]]);
    const paid = await legs(out.entry_id);
    expect(paid.filter(([code]) => code === lender).reduce((a, l) => [a[0] + l[1], a[1] + l[3]], [0, 0])).toEqual([10100, 6062000]);
    expect(paid.slice(-2)).toEqual([[francs.coa_code, -6262000, "XAF", -6262000], ["676", 200000, "XAF", 200000]]);
    expect(await holds(lender)).toEqual([0, 0]);
  }));

  /* ── cash in somebody's hands ─────────────────────────────────────────── */

  test("cash advanced in dollars and brought back in francs closes at zero, with the gain of the rate", () => isolated(async () => {
    const start = await holds("5811");
    const id = await approve(await asked({ amount: 1000, currency: "USD", cashAdvance: true }));
    const out = await pay(id, { from: dollars, on: JAN });
    expect(await legs(out.entry_id)).toEqual([["5811", 1000, "USD", 600000], [dollars.coa_code, -1000, "USD", -600000]]);

    const back = await svc.regie.returnCash(c, { advanceId: out.regie_advance_id, amount: 1000, treasuryAccountId: box.treasury_account_id, entryDate: FEB, actor });
    expect(await legs(back.entry.entry_id)).toEqual([[box.coa_code, 620000, "XAF", 620000], ["5811", -1000, "USD", -600000], ["776", -20000, "XAF", -20000]]);
    expect(await holds("5811")).toEqual(start);
    expect(back.advance.state).toBe("JUSTIFIED");
  }));

  test("an advance paid in two is justified over both, each at its own rate", () => isolated(async () => {
    const start = await holds("5811");
    const id = await approve(await asked({ amount: 1000, currency: "USD", cashAdvance: true }));
    await pay(id, { from: francs, on: JAN, amount: 400 });
    await pay(id, { from: francs, on: FEB });
    const [line] = (await svc.requests.get(c, id)).lines;
    const receipt = (await one("INSERT INTO document_vault (storage_path) VALUES ('test/receipt.pdf') RETURNING doc_id")).doc_id;
    const done = await svc.requests.justify(c, { id, entityId: ENTITY, entryDate: MAR, actor, lines: [{ cash_request_line_id: line.cash_request_line_id, spent_amount: 1000, proof_vault_id: receipt }] });
    expect(done.status).toBe("JUSTIFIED");
    // 400 at 600 and 600 at 620: the rent cost 612,000 francs, not 1,000.
    expect(await holds("6221")).toEqual([1000, 612000]);
    expect(await holds("5811")).toEqual(start);
  }));

  /* ── money coming in ──────────────────────────────────────────────────── */

  /** An invoice of the client's in the books, owing these francs. */
  async function owes(file, amount, on = JAN) {
    const account = await require("../../src/modules/master/party-accounting.service").ownAccount(c, { kind: "client", partyId: file.clientId });
    const { entry } = await svc.journal.buildAndInsert(c, {
      journalCode: "VT", entityId: ENTITY, entryDate: on, description: "Invoice", sourceDocRef: `test:${tag}`, source: "SYSTEM_RULE", validate: true, actor,
      lines: [{ account_code: account, debit: amount, credit: 0 }, { account_code: "758", debit: 0, credit: amount }],
    });
    const { invoice_id: id } = await one(
      `INSERT INTO invoice (type, entity_id, client_id, dossier_id, status, entry_id, issued_on, total_ttc, service_ht, doc_number)
       VALUES ('FINAL', $1, $2, $3, 'POSTED_LOCKED', $4, $5, $6, $6, $7) RETURNING invoice_id`,
      [ENTITY, file.clientId, file.dossierId, entry.entry_id, on, amount, `T-${tag}-${Math.floor(Math.random() * 1e6)}`],
    );
    return { id, account };
  }
  async function received(file, { into, on = FEB, ...amounts }) {
    const draft = await svc.receipts.createDraft(c, { clientId: file.clientId, method: "BANK", treasuryAccountId: into.treasury_account_id, receivedOn: on, ...amounts, actor });
    return svc.receipts.post(c, { receiptId: draft.receipt_id, actor });
  }

  test("1,000 dollars received pay an invoice of 600,000 francs, and the rest stays the client's", () => isolated(async () => {
    const file = await newFile();
    const { id, account } = await owes(file, 600000);
    const { entry, receipt, allocation } = await received(file, { into: dollars, accountAmount: 1000 });
    expect(receipt).toMatchObject({ amount: "620000.00", account_amount: "1000.00" });
    expect(await legs(entry.entry_id)).toEqual([[dollars.coa_code, 1000, "USD", 620000], [account, -620000, "XAF", -620000]]);
    expect(allocation).toMatchObject({ allocations: [{ invoice_id: id, amount: 600000 }], unapplied: 20000 });
    expect(await holds(account)).toEqual([-20000, -20000]);
  }));

  test("1,000 dollars accepted for the 600,000 francs owed close the client's account, at a gain", () => isolated(async () => {
    const file = await newFile();
    const { account } = await owes(file, 600000);
    const { entry } = await received(file, { into: dollars, amount: 600000, accountAmount: 1000 });
    expect(await legs(entry.entry_id)).toEqual([[dollars.coa_code, 1000, "USD", 620000], [account, -600000, "XAF", -600000], ["776", -20000, "XAF", -20000]]);
    expect(await holds(account)).toEqual([0, 0]);
  }));

  test("an advance of 2,000 euros on a file is 1,311,914 francs to deduct from its invoice", () => isolated(async () => {
    const file = await newFile();
    const { entry, advance } = await svc.advances.recordPayment(c, {
      entityId: ENTITY, ...file, accountAmount: 2000, treasuryCoa: euros.coa_code, entryDate: FEB, sourceDocRef: `test:${tag}`, actor,
    });
    const { code } = await one("SELECT coa_advance_account AS code FROM client_master WHERE client_id = $1", [file.clientId]);
    expect(await legs(entry.entry_id)).toEqual([[euros.coa_code, 2000, "EUR", 1311914], [code, -1311914, "XAF", -1311914]]);
    expect(advance).toMatchObject({ amount: "1311914.00", account_amount: "2000.00" });
    const [listed] = await svc.advances.list(c, { client_id: file.clientId });
    expect(listed).toMatchObject({ amount: "1311914.00", account_amount: "2000.00", account_currency: "EUR" });
  }));

  test("money on a statement that nobody has explained is proposed at its day's rate, as a draft", () => isolated(async () => {
    const { statement_id: statementId } = await one(
      "INSERT INTO bank_statement (entity_id, treasury_account_id, file_hash, source_kind) VALUES ($1,$2,$3,'CSV') RETURNING statement_id", [ENTITY, dollars.treasury_account_id, `fx-${tag}`],
    );
    const { statement_line_id: statementLineId } = await one(
      `INSERT INTO bank_statement_line (statement_id, treasury_account_id, row_index, booking_date, amount, description, row_hash)
       VALUES ($1,$2,1,$3,50,'Credit interest',$4) RETURNING statement_line_id`, [statementId, dollars.treasury_account_id, FEB, `h-${tag}`],
    );
    await svc.reconciliation.proposeEntryForLine(c, { statementLineId, actor });
    const { entry_id: entryId, status, entry_date: day } = await one(
      "SELECT je.entry_id, je.status, je.entry_date FROM bank_statement_line l JOIN journal_entry je ON je.entry_id = l.proposed_entry_id WHERE l.statement_line_id = $1", [statementLineId],
    );
    expect([status, day]).toEqual(["draft", FEB]);
    expect(await legs(entryId)).toEqual([[dollars.coa_code, 50, "USD", 31000], ["758", -50, "USD", -31000]]);
  }));

  /* ── no rate, no entry ────────────────────────────────────────────────── */

  test("a currency nobody gave a rate can be drafted, and neither sent, posted nor received", () => isolated(async () => {
    const none = { code: "FX_RATE_MISSING", status: 422 };
    const draft = await svc.requests.createDraft(c, {
      category: "OVH", costCenter: "Head office", overheadJustification: "Integration test", disbursementMethod: "CASH", currency: "NGN",
      lines: [{ label: "Office rent", budget_amount: 1000, settle_account: "6221" }], actor,
    });
    await refused(() => svc.requests.transition(c, { id: draft.cash_request_id, to: "SUBMITTED", entityId: ENTITY, actor }), none);

    await refused(() => billed({ currency: "NGN", amount: 1000, on: JAN }), {
      ...none, message: "There is no NGN rate for 10/01/2043. Add it in Master Data › Currencies first.", details: { currency: "NGN", date: JAN },
    });

    await refused(() => bankLoan(c, { entityId: ENTITY, principal: 1000, currency: "NGN", into: francs, on: JAN }), none);

    const { treasury_category_id: categoryId } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    const naira = await svc.treasury.create(c, { entityId: ENTITY, categoryId, actor, label: `Bank in naira ${tag}`, currency: "NGN", opening_balance: 0, opening_date: "2043-01-01" });
    const file = await newFile();
    await refused(() => received(file, { into: naira, accountAmount: 1000 }), none);
    await refused(() => svc.advances.recordPayment(c, { entityId: ENTITY, ...file, accountAmount: 1000, treasuryCoa: naira.coa_code, entryDate: FEB, sourceDocRef: `test:${tag}`, actor }), none);
  }));

  /* ── an account keeps one currency ────────────────────────────────────── */

  test("francs written by hand on the account in euros are refused; an entry that undoes another is not", () => isolated(async () => {
    const lines = (currency) => [{ account_code: euros.coa_code, debit: 1000, credit: 0, currency }, { account_code: "758", debit: 0, credit: 1000, currency }];
    const entry = (currency, more = {}) => svc.journal.buildAndInsert(c, {
      journalCode: "OD", entityId: ENTITY, entryDate: FEB, description: "By hand", sourceDocRef: `test:${tag}`, source: "HUMAN_MANUAL", validate: true, actor, lines: lines(currency), ...more,
    });
    await refused(() => entry("XAF"), {
      code: "ACCOUNT_CURRENCY", status: 422,
      message: `Account ${euros.coa_code} is kept in EUR, so its line must be in EUR too. Record this money as a receipt, a payment or a transfer: they work the rate out.`,
    });

    // In euros it is the rate of its day, given by nobody.
    const { entry: good } = await entry("EUR");
    expect(await legs(good.entry_id)).toEqual([[euros.coa_code, 1000, "EUR", 655957], ["758", -1000, "EUR", -655957]]);

    // One written before, in francs, can still be undone.
    await c.query("UPDATE treasury_account SET currency = 'XAF' WHERE treasury_account_id = $1", [euros.treasury_account_id]);
    const { entry: old } = await entry("XAF");
    await c.query("UPDATE treasury_account SET currency = 'EUR' WHERE treasury_account_id = $1", [euros.treasury_account_id]);
    const undone = await svc.journal.reverseWithin(c, { entryId: old.entry_id, reason: "Wrong currency", entryDate: FEB, actor });
    expect(await legs(undone.entry.entry_id)).toEqual([[euros.coa_code, -1000, "XAF", -1000], ["758", 1000, "XAF", 1000]]);
  }));

  test("an account changes currency until money moves on it", () => isolated(async () => {
    const to = (account, currency) => svc.treasury.writeUpdate(c, { id: account.treasury_account_id, before: account, patch: { currency }, actor });
    await expect(to(dollars, "EUR")).resolves.toMatchObject({ currency: "EUR" });
    await to(dollars, "USD");
    await pay(await approve(await asked({ amount: 10, currency: "USD" })), { from: dollars });
    await refused(() => to(dollars, "EUR"), {
      code: "ACCOUNT_CURRENCY_LOCKED", message: "Money has already moved on this account in USD, so its currency can no longer change. Open another account in EUR.",
    });
  }));

  /* ── what screens and reports read ────────────────────────────────────── */

  test("a window is told both amounts before anything is recorded, from whichever is typed", () => isolated(async () => {
    const on = { date: FEB };
    expect(await svc.treasury.exchange(c, { id: dollars.treasury_account_id, currency: "EUR", amount: 1000, ...on }))
      .toEqual({ on: FEB, amount: 1000, currency: "EUR", rate: 655.957, account_amount: 1058, account_currency: "USD", account_rate: 620, worth: 655957 });
    expect(await svc.treasury.exchange(c, { id: dollars.treasury_account_id, accountAmount: 1000, ...on }))
      .toEqual({ on: FEB, amount: 620000, currency: "XAF", rate: 1, account_amount: 1000, account_currency: "USD", account_rate: 620, worth: 620000 });
  }));

  test("the account reads in its own currency, and every report adds francs", () => isolated(async () => {
    const positionOf = async (account) => (await svc.treasury360.positions(c)).accounts.find((a) => a.treasury_account_id === account.treasury_account_id).balance;
    const bill = await billed({ currency: "USD", amount: 1000, on: JAN });
    const supplierOwed = async () => Number((await one("SELECT cached_payables AS owed FROM supplier_master WHERE supplier_id = $1", [bill.supplierId])).owed);
    expect(await supplierOwed()).toBe(600000);

    await pay(await requestFor("SUPPLIER_INVOICE", bill.id), { from: dollars, on: FEB });
    await pay(await approve(await asked({ amount: 1000 })), { from: euros, on: FEB });
    expect(await supplierOwed()).toBe(0);
    expect([await positionOf(dollars), await positionOf(euros)]).toEqual([99000, 99000]);

    const month = { from: "2043-02-01", to: "2043-02-28" };
    const { accounts } = await svc.reports.cashPosition(c, {});
    const inFrancs = (code) => accounts.find((a) => a.account_code.trim() === code).balance;
    expect([inFrancs(dollars.coa_code), inFrancs(euros.coa_code)]).toEqual([-620000, -655957]);
    const spent = await svc.outflows.summary(c, { entity_id: ENTITY, ...month });
    expect(spent.total).toBe(620000 + 655957);
  }));

  test("a file's purchase orders add up in francs, each at the rate of its day", () => isolated(async () => {
    const { dossier_id: file } = await one("INSERT INTO dossier (ref, entity_id, status) VALUES ($1, $2, 'OPEN') RETURNING dossier_id", [`FX-${tag}`, ENTITY]);
    for (const [currency, total, day] of [["XAF", 100000, FEB], ["USD", 1000, JAN], ["USD", 10, MAR], ["NGN", 5000, MAR]]) {
      await c.query("INSERT INTO purchase_order (dossier_id, currency, total_ttc, created_at) VALUES ($1, $2, $3, $4::date)", [file, currency, total, day]);
    }
    const { procurement } = await require("../../src/modules/operations/operations_file/operations_file.repo").overview(c, file);
    expect(procurement).toEqual({ count: 4, total: 100000 + 600000 + 6100, unconverted: { count: 1, currencies: ["NGN"] } });
  }));

  test("the lists say each order's and each bill's worth in francs, so a total never adds euros to them", () => isolated(async () => {
    const { supplier_id: supplier } = await one("INSERT INTO supplier_master (name) VALUES ($1) RETURNING supplier_id", [`Fx lists ${tag}`]);
    for (const [currency, total, day] of [["XAF", 100000, FEB], ["USD", 10, MAR], ["NGN", 5000, MAR]]) {
      await c.query("INSERT INTO purchase_order (supplier_id, currency, total_ttc, created_at) VALUES ($1, $2, $3, $4::date)", [supplier, currency, total, day]);
    }
    const orders = await svc.orders.list(c, { supplier_id: supplier });
    expect(Object.fromEntries(orders.map((o) => [o.currency, o.total_ttc_xaf]))).toEqual({ XAF: 100000, USD: 6100, NGN: null });
    expect(orders[0]).not.toHaveProperty("day");
    await c.query(
      `INSERT INTO supplier_invoice (entity_id, supplier_id, currency, fx_rate, amount_ht, vat_total, wht_total, amount_ttc, amount_paid, status)
       VALUES ($1, $2, 'EUR', 655.957, 100, 0, 0, 100, 25.5, 'POSTED_LOCKED'), ($1, $2, 'XAF', 1, 400, 0, 0, 400, 0, 'POSTED_LOCKED')`,
      [ENTITY, supplier],
    );
    const bills = await svc.bills.list(c, { supplier_id: supplier });
    expect(Object.fromEntries(bills.map((b) => [b.currency, [Number(b.owed), Number(b.owed_xaf)]]))).toEqual({ EUR: [74.5, 48869], XAF: [400, 400] });
  }));

  test("a month without another currency reads as it always did in the general ledger", () => isolated(async () => {
    await pay(await approve(await asked({ amount: 1000 })), { from: euros, on: FEB });
    await pay(await approve(await asked({ amount: 500, currency: "XAF" })), { from: francs, on: FEB });
    const ledger = (code) => svc.statements.accountMovements(c, { accountCode: code, entityId: ENTITY, from: "2043-02-01", to: "2043-02-28" });
    expect(await ledger(euros.coa_code)).toEqual([expect.objectContaining({ debit: 0, credit: 655957, in_currency: "-1,000.00\u00a0EUR" })]);
    expect((await ledger(francs.coa_code))[0]).not.toHaveProperty("in_currency");
  }));
});
