"use strict";

/**
 * A payment request is the only exit for money (15530, BUILD_CONVENTIONS §1.1),
 * against a REAL ledger.
 *
 * One test per row of the posting table in TRANSACT_RESTRUCTURE_ENGINEERING_GUIDE
 * §2.2, each going through the service a person's click goes through, and
 * reading back the journal lines the ledger actually holds. Then the ledger's
 * own guard: trg_entry_one_exit refuses a class-5 credit that no approved
 * payment request authorised, whatever code wrote it.
 *
 * ── HOW THE TRANSACTIONS NEST ──────────────────────────────────────────────
 *
 * Every service here opens its own BEGIN/COMMIT. The suite runs inside ONE
 * transaction that is rolled back at the end, so the client handed to the
 * services turns their BEGIN/COMMIT/ROLLBACK into savepoints. The ledger's
 * checks are DEFERRED to commit; `checkLedger()` fires them on demand with
 * SET CONSTRAINTS ... IMMEDIATE, exactly as journal_entry.postWithin does.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema) and
 * TEST_ENTITY_ID (an entity with BQ and OD journals and an OPEN period
 * covering today); self-skips otherwise, like every suite in this directory.
 */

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

d("one exit for money (real Postgres)", () => {
  let pool;
  let raw;
  let client;
  let svc;
  let regie;
  let journal;
  let treasury;
  let transfers;
  let treasury360;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const actor = { user_id: null };
  const box = {};
  const bank = {};

  /** Fire the ledger's deferred checks now, as a commit would. */
  async function checkLedger() {
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("SET CONSTRAINTS ALL DEFERRED");
  }

  /** The lines of one entry, as [account, debit, credit], debits first. */
  async function legs(entryId) {
    const { rows } = await client.query(
      "SELECT account_code, debit::numeric AS debit, credit::numeric AS credit FROM journal_line WHERE entry_id = $1 ORDER BY credit, account_code",
      [entryId],
    );
    return rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)]);
  }

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** Approve a submitted request the way the two decisions would. */
  async function approve(id) {
    await svc.transition(client, { id, to: "VALIDATED", actor });
    return svc.transition(client, { id, to: "APPROVED", actor });
  }

  /** A typed request (MANUAL_ADMIN), submitted and approved. */
  async function manual({ lines, isCashAdvance }) {
    const cr = await svc.createDraft(client, {
      category: "OVH", costCenter: "Head office", overheadJustification: "Integration test",
      beneficiary: "A. Holder", disbursementMethod: "CASH", isCashAdvance, lines, actor,
    });
    await svc.transition(client, { id: cr.cash_request_id, to: "SUBMITTED", entityId, actor });
    await approve(cr.cash_request_id);
    return cr.cash_request_id;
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
    transfers = require("../../src/modules/treasury/treasury_transfer/treasury_transfer.service");
    treasury360 = require("../../src/modules/master/treasury-360.service");

    // Approving is signing (28 Sep 2026); that check is pinned by its own
    // suite. This one is about what approval and payment POST.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    // The approval chains are pinned by the workflow suites; here the decisions
    // are taken directly, so the chains are off inside this transaction only.
    await raw.query(
      `UPDATE workflow w SET is_active = false FROM event_type et
        WHERE et.event_type_id = w.event_type_id AND et.key LIKE 'disbursal.%'`,
    );

    const category = async (code) => (await raw.query("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).rows[0].treasury_category_id;
    // A cash box answers to a custodian. Made here, inside the transaction
    // that is rolled back.
    const custodian = (await raw.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Cash box custodian', 'x') RETURNING user_id",
      [`one-exit-${Date.now()}@example.test`],
    )).rows[0];
    const make = async (code, label, opening) => treasury.create(client, {
      entityId, categoryId: await category(code), actor, label, currency: "XAF",
      opening_balance: opening, opening_date: today,
      ...(code === "BANK" ? {} : { float_limit: 200000, custodian_user_id: custodian && custodian.user_id }),
    });
    Object.assign(bank, await make("BANK", "One exit test bank", 10000000));
    Object.assign(box, await make("PETTY_CASH", "One exit test cash box", 1000000));
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  /* ── §2.2, row by row ─────────────────────────────────────────────────── */

  test("supplier invoice paid: Dr 4011 / Cr the bank's own account, and the invoice is PAID", () => isolated(async () => {
    const supplier = (await client.query("INSERT INTO supplier_master (name, entity_id) VALUES ('One Exit Supplies', $1) RETURNING supplier_id", [entityId])).rows[0].supplier_id;
    const si = (await client.query(
      "INSERT INTO supplier_invoice (entity_id, supplier_id, supplier_ref, amount_ht, vat_total, amount_ttc, status) VALUES ($1,$2,'F-1',100000,19250,119250,'POSTED_LOCKED') RETURNING supplier_invoice_id",
      [entityId, supplier],
    )).rows[0].supplier_invoice_id;

    const cr = await svc.requestPayment(client, { sourceKind: "SUPPLIER_INVOICE", sourceId: si, actor });
    expect(cr).toMatchObject({ status: "SUBMITTED", source_kind: "SUPPLIER_INVOICE", is_cash_advance: false });
    expect(Number(cr.amount)).toBe(119250);
    // Asking twice for the same money is refused.
    await expect(svc.requestPayment(client, { sourceKind: "SUPPLIER_INVOICE", sourceId: si, actor })).rejects.toMatchObject({ code: "NOTHING_LEFT_TO_REQUEST" });

    await approve(cr.cash_request_id);
    const out = await svc.disburse(client, { id: cr.cash_request_id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
    expect(await legs(out.entry_id)).toEqual([["4011", 119250, 0], [bank.coa_code, 0, 119250]]);
    const after = (await client.query("SELECT status, amount_paid FROM supplier_invoice WHERE supplier_invoice_id = $1", [si])).rows[0];
    expect(after.status).toBe("PAID");
    expect(Number(after.amount_paid)).toBe(119250);
  }));

  test("salaries paid: Dr 422 / Cr 52x", () => isolated(async () => {
    const id = await manual({ isCashAdvance: false, lines: [{ label: "Net pay", budget_amount: 850000, settle_account: "422" }] });
    const out = await svc.disburse(client, { id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
    expect(await legs(out.entry_id)).toEqual([["422", 850000, 0], [bank.coa_code, 0, 850000]]);
    expect(out.regie_advance_id).toBeNull();
  }));

  test("loan instalment: Dr 162 + Dr 671 / Cr 52x, and the repayment is recorded", () => isolated(async () => {
    const loan = (await client.query(
      "INSERT INTO debt_engagement (entity_id, lender_kind, lender_name, principal, coa_code) VALUES ($1,'BANK','Test Bank',1000000,'162') RETURNING debt_engagement_id",
      [entityId],
    )).rows[0].debt_engagement_id;
    const cr = await svc.requestPayment(client, { sourceKind: "LOAN_REPAYMENT", sourceId: loan, principalPart: 200000, interestPart: 15000, actor });
    await approve(cr.cash_request_id);
    const out = await svc.disburse(client, { id: cr.cash_request_id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
    expect(await legs(out.entry_id)).toEqual([["162", 200000, 0], ["671", 15000, 0], [bank.coa_code, 0, 215000]]);
    const rep = (await client.query("SELECT principal_part, interest_part, entry_id FROM debt_repayment WHERE debt_engagement_id = $1", [loan])).rows;
    expect(rep).toHaveLength(1);
    expect(Number(rep[0].principal_part)).toBe(200000);
    expect(rep[0].entry_id).toBe(out.entry_id);
  }));

  test("tax paid: Dr 44x / Cr 52x, and the declaration is PAID", () => isolated(async () => {
    const decl = (await client.query(
      "INSERT INTO tax_declaration (entity_id, kind, period_code, amount_due, status) VALUES ($1,'TVA','2026-11',380000,'FILED') RETURNING tax_declaration_id",
      [entityId],
    )).rows[0].tax_declaration_id;
    const cr = await svc.requestPayment(client, { sourceKind: "TAX", sourceId: decl, actor });
    await approve(cr.cash_request_id);
    const out = await svc.disburse(client, { id: cr.cash_request_id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    await checkLedger();
    expect(await legs(out.entry_id)).toEqual([["4441", 380000, 0], [bank.coa_code, 0, 380000]]);
    const after = (await client.query("SELECT status, paid_on FROM tax_declaration WHERE tax_declaration_id = $1", [decl])).rows[0];
    expect(after.status).toBe("PAID");
    expect(after.paid_on).not.toBeNull();
  }));

  test("advance paid to staff: Dr 5811 / Cr the CASH BOX's own account, not the bank (TRX-01)", () => isolated(async () => {
    const id = await manual({ isCashAdvance: true, lines: [{ label: "Office supplies", budget_amount: 50000, settle_account: "6051" }] });
    const out = await svc.disburse(client, { id, entryDate: today, treasuryAccountId: box.treasury_account_id, actor });
    await checkLedger();
    expect(await legs(out.entry_id)).toEqual([["5811", 50000, 0], [box.coa_code, 0, 50000]]);
    expect(out.regie_advance_id).toBeTruthy();
  }));

  /** An advance of 100 000 paid out of the cash box, for the retirement rows. */
  async function advance() {
    const id = await manual({ isCashAdvance: true, lines: [{ label: "Office rent top-up", budget_amount: 100000, settle_account: "6221" }] });
    const out = await svc.disburse(client, { id, entryDate: today, treasuryAccountId: box.treasury_account_id, actor });
    return { id, advanceId: out.regie_advance_id };
  }

  test("advance justified: Dr the line's expense / Cr 5811", () => isolated(async () => {
    const { id } = await advance();
    // The tenant's rule (require_proof_for_receipt, on by default): a receipt
    // carries its document.
    const receipt = (await client.query("INSERT INTO document_vault (storage_path) VALUES ('test/receipt.pdf') RETURNING doc_id")).rows[0].doc_id;
    const done = await svc.justify(client, { id, lines: [{ spent_amount: 100000, proof_vault_id: receipt }], entityId, entryDate: today, actor });
    await checkLedger();
    expect(await legs(done.regie_retirement.entry_id)).toEqual([["6221", 100000, 0], ["5811", 0, 100000]]);
    expect(done.status).toBe("JUSTIFIED");
  }));

  test("unspent cash returned: Dr the cash box's own account / Cr 5811", () => isolated(async () => {
    const { advanceId } = await advance();
    const r = await regie.returnCash(client, { advanceId, amount: 30000, treasuryAccountId: box.treasury_account_id, entryDate: today, actor });
    await checkLedger();
    expect(await legs(r.entry.entry_id)).toEqual([[box.coa_code, 30000, 0], ["5811", 0, 30000]]);
    expect(r.retirement.treasury_account_id).toBe(box.treasury_account_id);
  }));

  test("advance written off: Dr 658 / Cr 5811", () => isolated(async () => {
    const { advanceId } = await advance();
    await regie.query(client, { advanceId, reason: "Holder left", actor });
    const r = await regie.writeOff(client, { advanceId, entryDate: today, actor });
    await checkLedger();
    expect(r.posted).toBe(true);
    expect(await legs(r.entry.entry_id)).toEqual([["658", 100000, 0], ["5811", 0, 100000]]);
  }));

  test("advance aged past its window: Dr 4211 / Cr 5811, under the advance's own name", () => isolated(async () => {
    const { advanceId } = await advance();
    const adv = (await client.query("SELECT * FROM regie_advance WHERE regie_advance_id = $1", [advanceId])).rows[0];
    const aged = await regie.ageOne(client, adv, { entryDate: today, actor });
    await checkLedger();
    const entry = (await client.query("SELECT source_doc_ref FROM journal_entry WHERE entry_id = $1", [aged.aged_entry_id])).rows[0];
    expect(entry.source_doc_ref).toBe("regie_advance:" + advanceId);
    expect(await legs(aged.aged_entry_id)).toEqual([["4211", 100000, 0], ["5811", 0, 100000]]);
  }));

  test("bank charge found at reconciliation: Dr 631 / Cr 52x, through an after-the-fact request (TRX-35)", () => isolated(async () => {
    const stmt = (await client.query(
      "INSERT INTO bank_statement (entity_id, treasury_account_id, file_hash, source_kind) VALUES ($1,$2,$3,'CSV') RETURNING statement_id",
      [entityId, bank.treasury_account_id, "one-exit-" + Date.now()],
    )).rows[0].statement_id;
    const line = (await client.query(
      "INSERT INTO bank_statement_line (statement_id, treasury_account_id, row_index, booking_date, amount, description, row_hash) VALUES ($1,$2,1,$3,-2500,'Frais de tenue de compte',$4) RETURNING statement_line_id",
      [stmt, bank.treasury_account_id, today, "h-" + Date.now()],
    )).rows[0].statement_line_id;

    const cr = await svc.recordAfterTheFact(client, { statementLineId: line, actor });
    expect(cr).toMatchObject({ status: "SUBMITTED", source_kind: "BANK_CHARGE", paid_after_the_fact: true });
    // Nothing posts until it is approved.
    expect(cr.payments).toHaveLength(0);
    await approve(cr.cash_request_id);
    await checkLedger();
    const paid = await svc.get(client, cr.cash_request_id);
    expect(paid.status).toBe("DISBURSED");
    expect(await legs(paid.payments[0].entry_id)).toEqual([["631", 2500, 0], [bank.coa_code, 0, 2500]]);
  }));

  test("transfer between accounts: Dr 585 / Cr source, then Dr target / Cr 585 (Treasury transfers, 15550)", () => isolated(async () => {
    const t = await transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: box.treasury_account_id, amount: 200000, purpose: "Top up the cash box" }, actor });
    await transfers.submit(client, { id: t.treasury_transfer_id, actor });
    await transfers.approve(client, { id: t.treasury_transfer_id, actor });
    const sent = await transfers.send(client, { id: t.treasury_transfer_id, sentOn: today, actor });
    await checkLedger();
    expect(sent.status).toBe("IN_TRANSIT");
    expect(await legs(sent.send_entry_id)).toEqual([["585", 200000, 0], [bank.coa_code, 0, 200000]]);
    // A cash box receipt is confirmed with a count (§7.2).
    const got = await transfers.receive(client, { id: t.treasury_transfer_id, receivedOn: today, countedAmount: 200000, actor });
    await checkLedger();
    expect(got.status).toBe("RECEIVED");
    expect(await legs(got.receive_entry_id)).toEqual([[box.coa_code, 200000, 0], ["585", 0, 200000]]);
    expect(got.shortfall_request_id).toBeNull();
  }));

  test("cash box counted short: a payment request after the fact, Dr 658 / Cr the box once approved (15550)", () => isolated(async () => {
    const recon = require("../../src/modules/master/reconciliation/reconciliation.service");
    const held = (await treasury360.positions(client)).accounts.find((a) => a.treasury_account_id === box.treasury_account_id).balance;
    const count = await recon.recordCashCount(client, { treasuryAccountId: box.treasury_account_id, countedOn: today, countedTotal: held - 7500, actor });
    expect(Number(count.ledger_balance)).toBe(held);
    await recon.attestCashCount(client, { cashCountId: count.cash_count_id, varianceReason: "Missing after the weekend", actor });
    const approved = await recon.approveCashCount(client, { cashCountId: count.cash_count_id, actor });
    expect(approved.shortfall_request_id).toBeTruthy();
    expect(approved.adjustment_entry_id).toBeNull();
    const cr = await svc.get(client, approved.shortfall_request_id);
    expect(cr).toMatchObject({ status: "SUBMITTED", source_kind: "CASH_COUNT", source_id: count.cash_count_id, paid_after_the_fact: true });
    expect(cr.payments).toHaveLength(0);
    await approve(cr.cash_request_id);
    await checkLedger();
    const paid = await svc.get(client, cr.cash_request_id);
    expect(paid.status).toBe("DISBURSED");
    expect(await legs(paid.payments[0].entry_id)).toEqual([["658", 7500, 0], [box.coa_code, 0, 7500]]);
  }));

  /* ── the paying account (TRX-32) ──────────────────────────────────────── */

  test("disbursing needs a paying account, and refuses more than it holds", () => isolated(async () => {
    const id = await manual({ isCashAdvance: true, lines: [{ label: "Fuel", budget_amount: 5000000 }] });
    await expect(svc.disburse(client, { id, entryDate: today, actor })).rejects.toMatchObject({ code: "PAYING_ACCOUNT_REQUIRED" });
    await expect(svc.disburse(client, { id, entryDate: today, treasuryAccountId: box.treasury_account_id, actor })).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
  }));

  /* ── the ledger's own guard (§2.1, layer 1) ───────────────────────────── */

  async function post(lines, sourceDocRef) {
    await journal.buildAndInsert(client, {
      journalCode: "OD", entityId, entryDate: today, description: "one exit probe",
      sourceDocRef, source: "HUMAN_MANUAL", lines, validate: true, actor,
    });
    await checkLedger();
  }

  test("the trigger refuses a direct class-5 credit with no payment request", () => isolated(async () => {
    await expect(post([
      { account_code: "631", debit: 1000, credit: 0 },
      { account_code: bank.coa_code, debit: 0, credit: 1000 },
    ], "manual:direct-bank-fee")).rejects.toThrow(/ONE_EXIT/);
  }));

  test("the trigger refuses a credit under a request that is not approved", () => isolated(async () => {
    const cr = await svc.createDraft(client, {
      category: "OVH", costCenter: "Head office", overheadJustification: "probe",
      disbursementMethod: "CASH", lines: [{ label: "x", budget_amount: 1000, settle_account: "631" }], actor,
    });
    await expect(post([
      { account_code: "631", debit: 1000, credit: 0 },
      { account_code: bank.coa_code, debit: 0, credit: 1000 },
    ], "cash_request:" + cr.cash_request_id)).rejects.toThrow(/ONE_EXIT/);
  }));

  test("money coming in is not an exit: Dr 52x / Cr 4191 passes", () => isolated(async () => {
    await expect(post([
      { account_code: bank.coa_code, debit: 1000, credit: 0 },
      { account_code: "4191", debit: 0, credit: 1000 },
    ], "receipt:probe")).resolves.toBeUndefined();
  }));
});
