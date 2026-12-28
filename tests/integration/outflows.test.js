"use strict";

/**
 * Payments › Outflows (MOD-77, Transact restructure §6, TRX-50 to TRX-56)
 * against a REAL ledger.
 *
 * Each case goes through the service a person's click goes through (a payment
 * request raised, approved and disbursed; an advance justified, written off,
 * aged, returned), and then reads the Outflows report and the cash-flow
 * statement. The pin §6.1 asks for: what Outflows adds to each family is what
 * the statement adds to that family's outflow line, and the only explained
 * difference is an advance aged into a staff receivable, which is not an
 * outflow (§10 default 7) but leaves treasury on the statement.
 *
 * Measured as a DIFFERENCE before and after, so whatever else the tenant's
 * ledger holds for today cannot make it pass or fail.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema) and
 * TEST_ENTITY_ID (an entity with BQ and OD journals and an OPEN period
 * covering today); self-skips otherwise, like every suite in this directory.
 */

const fs = require("fs");
const path = require("path");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

/** The services' BEGIN/COMMIT/ROLLBACK, as savepoints of the suite's transaction. */
function nested(c) {
  let depth = 0;
  const query = (sql, params) => {
    const s = typeof sql === "string" ? sql.trim().toUpperCase() : "";
    if (s === "BEGIN") { depth += 1; return c.query(`SAVEPOINT nest_${depth}`); }
    if (s === "COMMIT") { const n = depth; depth -= 1; return c.query(`RELEASE SAVEPOINT nest_${n}`); }
    if (s === "ROLLBACK") { const n = depth; depth -= 1; return c.query(`ROLLBACK TO SAVEPOINT nest_${n}`); }
    return c.query(sql, params);
  };
  return new Proxy(c, {
    get(target, key) {
      if (key === "query") return query;
      const v = target[key];
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

const round2 = (n) => Math.round(Number(n || 0) * 100) / 100;

d("Outflows (real Postgres)", () => {
  let pool;
  let raw;
  let client;
  let svc;
  let regie;
  let journal;
  let treasury;
  let outflows;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const actor = { user_id: null };
  const bank = {};
  const box = {};
  const q = { from: today, to: today, entity_id: entityId };

  async function checkLedger() {
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("SET CONSTRAINTS ALL DEFERRED");
  }

  async function isolated(fn) {
    await raw.query("SAVEPOINT outflow_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT outflow_case");
    }
  }

  async function approve(id) {
    await svc.transition(client, { id, to: "VALIDATED", actor });
    return svc.transition(client, { id, to: "APPROVED", actor });
  }

  async function manual({ lines, isCashAdvance, beneficiary = "A. Holder" }) {
    const cr = await svc.createDraft(client, {
      category: "OVH", costCenter: "Head office", overheadJustification: "Outflows test",
      beneficiary, disbursementMethod: "CASH", isCashAdvance, lines, actor,
    });
    await svc.transition(client, { id: cr.cash_request_id, to: "SUBMITTED", entityId, actor });
    await approve(cr.cash_request_id);
    return cr.cash_request_id;
  }

  const pay = (id, from = bank) => svc.disburse(client, { id, entryDate: today, treasuryAccountId: from.treasury_account_id, actor });

  /** An advance of `amount` paid out of the cash box. */
  async function advance(amount, label = "Office rent top-up", account = "6221") {
    const id = await manual({ isCashAdvance: true, lines: [{ label, budget_amount: amount, settle_account: account }] });
    const out = await pay(id, box);
    return { id, advanceId: out.regie_advance_id };
  }

  /** Per section: what Outflows reports, what the statement reports, and each explanation. */
  async function snapshot() {
    const rec = await outflows.reconciliation(client, q);
    return Object.fromEntries(rec.sections.map((s) => [s.section, {
      outflows: s.outflows,
      statement: s.statement,
      aged: round2(s.explained.filter((e) => e.reason === "AGED_ADVANCE").reduce((a, e) => a + e.amount, 0)),
      outside: round2(s.explained.filter((e) => e.reason === "OUTSIDE_REQUESTS").reduce((a, e) => a + e.amount, 0)),
    }]));
  }

  const delta = (a, b) => Object.fromEntries(Object.keys(b).map((s) => [s, {
    outflows: round2(b[s].outflows - a[s].outflows),
    statement: round2(b[s].statement - a[s].statement),
    aged: round2(b[s].aged - a[s].aged),
    outside: round2(b[s].outside - a[s].outside),
  }]));

  /** Today's rows of one request. */
  async function rowsOf(requestId) {
    const { rows } = await outflows.list(client, { ...q, limit: 500 });
    return rows.filter((r) => r.cash_request_id === requestId);
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    svc = require("../../src/modules/costing/cash_request/cash_request.service");
    regie = require("../../src/modules/costing/regie/regie.service");
    journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
    treasury = require("../../src/modules/master/treasury_account/treasury_account.service");
    outflows = require("../../src/modules/finance/outflow/outflow.service");

    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query(
      `UPDATE workflow w SET is_active = false FROM event_type et
        WHERE et.event_type_id = w.event_type_id AND (et.key LIKE 'disbursal.%' OR et.key LIKE 'regie.%')`,
    );

    const category = async (code) => (await raw.query("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).rows[0].treasury_category_id;
    const custodian = (await raw.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Cash box custodian', 'x') RETURNING user_id",
      [`outflows-${Date.now()}@example.test`],
    )).rows[0];
    const make = async (code, label, opening) => treasury.create(client, {
      entityId, categoryId: await category(code), actor, label, currency: "XAF",
      opening_balance: opening, opening_date: today,
      ...(code === "BANK" ? {} : { float_limit: 5000000, custodian_user_id: custodian.user_id }),
    });
    Object.assign(bank, await make("BANK", "Outflows test bank", 50000000));
    Object.assign(box, await make("PETTY_CASH", "Outflows test cash box", 5000000));
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  /* ── what is an outflow, row by row (§2.2) ────────────────────────────── */

  test("salaries paid directly: one Administrative › Salaries row, on the payment date", () => isolated(async () => {
    const id = await manual({ isCashAdvance: false, beneficiary: "Staff", lines: [{ label: "Net pay", budget_amount: 850000, settle_account: "422" }] });
    await pay(id);
    await checkLedger();
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "PAYMENT", amount: 850000, family: "ADMINISTRATIVE", sub_family: "SALARIES", payee: "Staff" });
    expect(String(rows[0].date).slice(0, 10)).toBe(today);
  }));

  test("a loan instalment: principal and interest, both Financing", () => isolated(async () => {
    const loan = (await client.query(
      "INSERT INTO debt_engagement (entity_id, lender_kind, lender_name, principal, coa_code) VALUES ($1,'BANK','Test Bank',1000000,'162') RETURNING debt_engagement_id",
      [entityId],
    )).rows[0].debt_engagement_id;
    const cr = await svc.requestPayment(client, { sourceKind: "LOAN_REPAYMENT", sourceId: loan, principalPart: 200000, interestPart: 15000, actor });
    await approve(cr.cash_request_id);
    await pay(cr.cash_request_id);
    await checkLedger();
    const rows = await rowsOf(cr.cash_request_id);
    expect(rows.map((r) => [r.sub_family, r.amount]).sort()).toEqual([["INTEREST", 15000], ["PRINCIPAL", 200000]]);
    expect(rows.every((r) => r.family === "FINANCING")).toBe(true);
  }));

  test("a director's loan repaid: its interest is told apart, and the statement, which places it elsewhere, is explained", () => isolated(async () => {
    const loan = (await client.query(
      "INSERT INTO debt_engagement (entity_id, lender_kind, lender_name, principal, coa_code) VALUES ($1,'BANK','A director',1000000,'4621') RETURNING debt_engagement_id",
      [entityId],
    )).rows[0].debt_engagement_id;
    const cr = await svc.requestPayment(client, { sourceKind: "LOAN_REPAYMENT", sourceId: loan, principalPart: 200000, interestPart: 15000, actor });
    await approve(cr.cash_request_id);
    const before = await outflows.reconciliation(client, q);
    await pay(cr.cash_request_id);
    const after = await outflows.reconciliation(client, q);
    const moved = (key) => after.sections.map((s, i) => round2(s[key] - before.sections[i][key]));
    expect(moved("outflows")).toEqual([0, 0, 215000]);
    expect(moved("statement")).toEqual([215000, 0, 0]);
    expect(moved("unexplained")).toEqual([0, 0, 0]);
  }));

  test("a cash advance paid out is not an outflow; its receipt is, on the receipt date", () => isolated(async () => {
    const { id } = await advance(100000);
    expect(await rowsOf(id)).toHaveLength(0);

    const receipt = (await client.query("INSERT INTO document_vault (storage_path) VALUES ('test/receipt.pdf') RETURNING doc_id")).rows[0].doc_id;
    await svc.justify(client, { id, lines: [{ spent_amount: 100000, proof_vault_id: receipt }], entityId, entryDate: today, actor });
    await checkLedger();
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "RECEIPT", amount: 100000, family: "ADMINISTRATIVE", sub_family: "RENT_UTILITIES" });
  }));

  test("unspent cash returned is not an outflow; a write-off is (Administrative › Written off)", () => isolated(async () => {
    const { id, advanceId } = await advance(100000);
    await regie.returnCash(client, { advanceId, amount: 30000, treasuryAccountId: box.treasury_account_id, entryDate: today, actor });
    await checkLedger();
    expect(await rowsOf(id)).toHaveLength(0);
    await regie.query(client, { advanceId, reason: "Holder left", actor });
    await regie.writeOff(client, { advanceId, entryDate: today, actor });
    await checkLedger();
    const rows = await rowsOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "WRITE_OFF", amount: 70000, family: "ADMINISTRATIVE", sub_family: "WRITTEN_OFF" });
  }));

  test("an asset paid directly is Investing", () => isolated(async () => {
    const id = await manual({ isCashAdvance: false, beneficiary: "Car dealer", lines: [{ label: "Delivery van", budget_amount: 6000000, settle_account: "2451" }] });
    await pay(id);
    await checkLedger();
    const [row] = await rowsOf(id);
    expect(row).toMatchObject({ family: "INVESTING", sub_family: "VEHICLES", amount: 6000000 });
  }));

  /* ── §6.1: the figures reconcile to the statement ─────────────────────── */

  test("each family adds to Outflows exactly what it adds to the statement's outflow line", () => isolated(async () => {
    const before = await snapshot();

    // Operating, Administrative: salaries, a tax, a bank charge after the
    // fact, a justified advance, a written-off advance.
    await pay(await manual({ isCashAdvance: false, lines: [{ label: "Net pay", budget_amount: 400000, settle_account: "422" }] }));
    const decl = (await client.query(
      "INSERT INTO tax_declaration (entity_id, kind, period_code, amount_due, status) VALUES ($1,'TVA','2026-11',380000,'FILED') RETURNING tax_declaration_id",
      [entityId],
    )).rows[0].tax_declaration_id;
    const tax = await svc.requestPayment(client, { sourceKind: "TAX", sourceId: decl, actor });
    await approve(tax.cash_request_id);
    await pay(tax.cash_request_id);
    const justified = await advance(60000, "Stationery", "6051");
    const receipt = (await client.query("INSERT INTO document_vault (storage_path) VALUES ('test/r2.pdf') RETURNING doc_id")).rows[0].doc_id;
    await svc.justify(client, { id: justified.id, lines: [{ spent_amount: 60000, proof_vault_id: receipt }], entityId, entryDate: today, actor });
    const lost = await advance(25000);
    await regie.query(client, { advanceId: lost.advanceId, reason: "Lost", actor });
    await regie.writeOff(client, { advanceId: lost.advanceId, entryDate: today, actor });
    // Investing.
    await pay(await manual({ isCashAdvance: false, lines: [{ label: "Van", budget_amount: 3000000, settle_account: "2451" }] }));
    // Financing.
    const loan = (await client.query(
      "INSERT INTO debt_engagement (entity_id, lender_kind, lender_name, principal, coa_code) VALUES ($1,'BANK','Test Bank',1000000,'162') RETURNING debt_engagement_id",
      [entityId],
    )).rows[0].debt_engagement_id;
    const inst = await svc.requestPayment(client, { sourceKind: "LOAN_REPAYMENT", sourceId: loan, principalPart: 100000, interestPart: 8000, actor });
    await approve(inst.cash_request_id);
    await pay(inst.cash_request_id);
    // Not outflows, though cash moves: an advance paid out and partly returned.
    const held = await advance(40000);
    await regie.returnCash(client, { advanceId: held.advanceId, amount: 10000, treasuryAccountId: box.treasury_account_id, entryDate: today, actor });
    // Not an outflow, but it leaves treasury on the statement: an advance aged
    // into a staff receivable.
    const aged = await advance(15000);
    const row = (await client.query("SELECT * FROM regie_advance WHERE regie_advance_id = $1", [aged.advanceId])).rows[0];
    await regie.ageOne(client, row, { entryDate: today, actor });
    await checkLedger();

    const moved = delta(before, await snapshot());
    expect(moved.operating).toEqual({ outflows: 400000 + 380000 + 60000 + 25000, statement: 400000 + 380000 + 60000 + 25000 + 15000, aged: 15000, outside: 0 });
    expect(moved.investing).toEqual({ outflows: 3000000, statement: 3000000, aged: 0, outside: 0 });
    expect(moved.financing).toEqual({ outflows: 108000, statement: 108000, aged: 0, outside: 0 });

    // The statement's own figures, through its own service.
    const statements = require("../../src/modules/finance/financial_statement/financial_statement.service");
    const cf = await statements.cashFlow(client, { entityId, from: today, to: today });
    const rec = await outflows.reconciliation(client, q);
    for (const s of rec.sections) {
      expect(s.statement).toBe(round2(cf.outflow_lines[s.section]));
      expect(s.unexplained).toBe(0);
    }
  }));

  /* ── Finance's override (§6.2) ────────────────────────────────────────── */

  test("Finance moves a line with a reason: the label changes, the ledger and the reconciliation do not", () => isolated(async () => {
    const id = await manual({ isCashAdvance: false, lines: [{ label: "Stationery for a client file", budget_amount: 12000, settle_account: "6051" }] });
    const out = await pay(id);
    await checkLedger();
    const [row] = await rowsOf(id);
    expect([row.family, row.sub_family]).toEqual(["ADMINISTRATIVE", "OTHER"]);
    const before = await snapshot();
    const ledgerBefore = (await client.query("SELECT account_code, debit, credit FROM journal_line WHERE entry_id = $1 ORDER BY account_code", [out.entry_id])).rows;

    await expect(outflows.reclassify(client, { lineKey: row.line_key, family: "OPERATING", subFamily: "SALARIES", reason: "x", actor }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await expect(outflows.reclassify(client, { lineKey: row.line_key, family: "OPERATING", subFamily: "OWN_COST", reason: "  ", actor }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    await outflows.reclassify(client, { lineKey: row.line_key, family: "OPERATING", subFamily: "OWN_COST", reason: "Bought for a client file", actor });

    const [moved] = await rowsOf(id);
    expect([moved.family, moved.sub_family, moved.derived_family]).toEqual(["OPERATING", "OWN_COST", "ADMINISTRATIVE"]);
    expect(moved.override.reason).toBe("Bought for a client file");
    expect(delta(before, await snapshot())).toEqual({
      operating: { outflows: 0, statement: 0, aged: 0, outside: 0 },
      investing: { outflows: 0, statement: 0, aged: 0, outside: 0 },
      financing: { outflows: 0, statement: 0, aged: 0, outside: 0 },
    });
    expect((await client.query("SELECT account_code, debit, credit FROM journal_line WHERE entry_id = $1 ORDER BY account_code", [out.entry_id])).rows).toEqual(ledgerBefore);

    const logged = (await client.query("SELECT action, after_json FROM immutable_ledger WHERE entity_ref = $1", ["outflow:" + row.line_key])).rows;
    expect(logged).toHaveLength(1);
    expect(logged[0].action).toBe("outflow.reclassified");
    expect(JSON.stringify(logged[0].after_json)).toContain("Bought for a client file");

    // Back to where its source puts it.
    await outflows.reclassify(client, { lineKey: row.line_key, family: null, reason: "Mistaken, it was the office's", actor });
    const [back] = await rowsOf(id);
    expect([back.family, back.override]).toEqual(["ADMINISTRATIVE", null]);
  }));

  /* ── §6.3: office expenses carried over with no new posting ───────────── */

  test("a posted office expense becomes a justified request on its own entry; a draft becomes a draft", () => isolated(async () => {
    // An office expense posted before the one exit existed: its entry credits
    // the bank with no payment request, which the trigger now refuses, so it
    // is written with the trigger off, as the ledger holds such rows today.
    await client.query("ALTER TABLE journal_entry DISABLE TRIGGER trg_entry_one_exit");
    await client.query("ALTER TABLE journal_entry DISABLE TRIGGER trg_entry_one_exit_on_validate");
    const { entry } = await journal.buildAndInsert(client, {
      journalCode: "BQ", entityId, entryDate: today, description: "Office rent", sourceDocRef: "office_expense:legacy",
      source: "SYSTEM_RULE", validate: true, actor,
      lines: [{ account_code: "6221", debit: 300000, credit: 0 }, { account_code: bank.coa_code, debit: 0, credit: 300000 }],
    });
    await checkLedger();
    await client.query("ALTER TABLE journal_entry ENABLE TRIGGER trg_entry_one_exit");
    await client.query("ALTER TABLE journal_entry ENABLE TRIGGER trg_entry_one_exit_on_validate");
    const posted = (await client.query(
      "INSERT INTO office_expense (entity_id, category, label, expense_date, amount, expense_coa, status, entry_id) VALUES ($1,'RENT','Office rent, December',$2,300000,'6221','POSTED',$3) RETURNING office_expense_id",
      [entityId, today, entry.entry_id],
    )).rows[0].office_expense_id;
    const draft = (await client.query(
      "INSERT INTO office_expense (entity_id, category, label, amount, expense_coa, status) VALUES ($1,'UTILITIES','Water bill',42000,'6282','DRAFT') RETURNING office_expense_id",
      [entityId],
    )).rows[0].office_expense_id;
    const before = await snapshot();
    const entries = Number((await client.query("SELECT count(*) FROM journal_entry")).rows[0].count);

    const sql = fs.readFileSync(path.join(__dirname, "../../migrations/tenant/15540_outflows.sql"), "utf8");
    await client.query(sql);
    await client.query(sql); // rerunnable: nothing carried twice

    expect(Number((await client.query("SELECT count(*) FROM journal_entry")).rows[0].count)).toBe(entries);
    const carried = (await client.query(
      `SELECT o.office_expense_id, c.status, c.origin, c.source_kind, c.is_cash_advance, p.entry_id, p.treasury_account_id
         FROM office_expense o JOIN cash_request c ON c.cash_request_id = o.cash_request_id
         LEFT JOIN cash_request_payment p ON p.cash_request_id = c.cash_request_id
        WHERE o.office_expense_id = ANY($1::uuid[])`, [[posted, draft]],
    )).rows;
    expect(carried).toHaveLength(2);
    const p = carried.find((r) => r.office_expense_id === posted);
    expect(p).toMatchObject({ status: "JUSTIFIED", origin: "LEGACY_OFFICE_EXPENSE", source_kind: "MANUAL_ADMIN", is_cash_advance: false, entry_id: entry.entry_id, treasury_account_id: bank.treasury_account_id });
    expect(carried.find((r) => r.office_expense_id === draft)).toMatchObject({ status: "DRAFT", entry_id: null });

    // The carried-over rent is now an Outflows row, and moves the reconciliation
    // from "paid outside requests" to Outflows.
    const moved = delta(before, await snapshot());
    expect(moved.operating).toEqual({ outflows: 300000, statement: 0, aged: 0, outside: -300000 });
    const rows = (await outflows.list(client, { ...q, limit: 500 })).rows.filter((r) => r.entry_id === entry.entry_id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ family: "ADMINISTRATIVE", sub_family: "RENT_UTILITIES", amount: 300000, origin: "LEGACY_OFFICE_EXPENSE" });
  }));

  test("the KPIs: approved and waiting, held in advances", () => isolated(async () => {
    const before = (await outflows.summary(client, q)).kpis;
    await manual({ isCashAdvance: false, lines: [{ label: "Rent", budget_amount: 90000, settle_account: "6221" }] });
    await advance(20000);
    const after = (await outflows.summary(client, q)).kpis;
    expect(round2(after.waiting_to_be_paid - before.waiting_to_be_paid)).toBe(90000);
    expect(round2(after.held_in_advances - before.held_in_advances)).toBe(20000);
    // Paying an advance out is not money out.
    expect(after.out_this_month).toBe(before.out_this_month);
  }));
});
