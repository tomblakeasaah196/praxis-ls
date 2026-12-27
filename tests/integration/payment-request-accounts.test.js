"use strict";

/**
 * The account a payment request names is checked when it is saved (E2E-120),
 * against the real chart and the real ledger.
 *
 * A request could be saved, approved and signed on an account that is not in
 * the chart. The ledger refused it on the day it was paid, on a request nobody
 * could change any more, and all it said was "blocked by a business rule".
 *
 * One transaction, rolled back at the end; a savepoint per test. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, like every suite in this directory.
 */

const { nested } = require("./helpers/nested-transaction");
const { explain } = require("../../src/shared/errors/ledger-messages");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the account a payment request names (real Postgres)", () => {
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const actor = { user_id: null };
  let pool;
  let raw;
  let client;
  let svc;
  let bank;
  let file;

  const one = async (sql, params) => (await client.query(sql, params)).rows[0];
  const isolated = async (fn) => {
    await raw.query("SAVEPOINT one_case");
    try { await fn(); } finally { await raw.query("ROLLBACK TO SAVEPOINT one_case"); }
  };
  const overhead = (lines, more = {}) => svc.createDraft(client, {
    category: "OVH", costCenter: "Head office", overheadJustification: "Integration test",
    beneficiary: "A. Holder", disbursementMethod: "CASH", isCashAdvance: false, lines, actor, ...more,
  });
  const line = (settleAccount, more = {}) => ({ label: "Office rent", budget_amount: 90000, settle_account: settleAccount, ...more });
  const accounts = async (id) => (await client.query("SELECT settle_account FROM cash_request_line WHERE cash_request_id = $1 ORDER BY line_no", [id])).rows.map((r) => r.settle_account);
  const step = (id, to, more = {}) => svc.transition(client, { id, to, entityId, actor, ...more });

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    svc = require("../../src/modules/costing/cash_request/cash_request.service");
    // Approving is signing; that check has its own suite.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow w SET is_active = false FROM event_type et WHERE et.event_type_id = w.event_type_id AND et.key LIKE 'disbursal.%'");
    const { treasury_category_id: category } = await one("SELECT treasury_category_id FROM treasury_category WHERE code = 'BANK'");
    bank = await require("../../src/modules/master/treasury_account/treasury_account.service").create(client, {
      entityId, categoryId: category, actor, label: "Account check bank", currency: "XAF", opening_balance: 10000000, opening_date: today,
    });
    const { client_id: clientId } = await one("INSERT INTO client_master (name, entity_id) VALUES ('Account Check Trading', $1) RETURNING client_id", [entityId]);
    ({ dossier_id: file } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`AC-${Date.now()}`, entityId, clientId]));
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("an account that is not in the chart is refused at save, by line, and nothing is kept", () => isolated(async () => {
    const before = (await one("SELECT count(*)::int AS n FROM cash_request")).n;
    await expect(overhead([line("6221"), line("6055", { label: "Cleaning" })])).rejects.toMatchObject({
      code: "ACCOUNT_NOT_POSTABLE", status: 422,
      message: "Line \"Cleaning\": account 6055 is not in your chart of accounts. Choose another account.",
      details: { line_no: 2 },
    });
    expect((await one("SELECT count(*)::int AS n FROM cash_request")).n).toBe(before);
  }));

  test("neither is a heading, nor an account no longer in use", () => isolated(async () => {
    await expect(overhead([line("605")])).rejects.toThrow("Line \"Office rent\": account 605 is a heading, so nothing can be recorded on it. Choose an account under it.");
    await client.query("UPDATE chart_of_accounts SET is_active = false WHERE code = '6221'");
    await expect(overhead([line("6221")])).rejects.toThrow("Line \"Office rent\": account 6221 is no longer in use. Choose another account.");
  }));

  test("a disbursement is not one of our own costs", () => isolated(async () => {
    await expect(overhead([line("6051", { is_disbursement: true })])).rejects.toThrow(
      "Line \"Office rent\" is a disbursement. It cannot be recorded on account 6051, which holds our own costs and income.",
    );
  }));

  test("an account followed file by file wants its file, and keeps it", () => isolated(async () => {
    await expect(overhead([line("6111")])).rejects.toThrow(/account 6111 is followed file by file, and this request names no operations file/);
    const cr = await svc.createDraft(client, { category: "OPS", dossierId: file, lines: [line("6111")], actor });
    expect(await accounts(cr.cash_request_id)).toEqual(["6111"]);
    // The request leaves its file, and its line stays: the ledger would refuse it on the day it is paid.
    await expect(svc.updateDraft(client, {
      id: cr.cash_request_id, actor, patch: { category: "OVH", cost_center: "Head office", overhead_justification: "Not for a client" },
    })).rejects.toThrow(/account 6111 is followed file by file/);
    expect((await one("SELECT dossier_id FROM cash_request WHERE cash_request_id = $1", [cr.cash_request_id])).dossier_id).toBe(file);
  }));

  test("editing a draft is checked like making one", () => isolated(async () => {
    const cr = await overhead([line("6221")]);
    await expect(svc.updateDraft(client, { id: cr.cash_request_id, lines: [line("6055")], actor })).rejects.toMatchObject({ code: "ACCOUNT_NOT_POSTABLE" });
    expect(await accounts(cr.cash_request_id)).toEqual(["6221"]);
    await svc.updateDraft(client, { id: cr.cash_request_id, lines: [line("6051")], actor });
    expect(await accounts(cr.cash_request_id)).toEqual(["6051"]);
  }));

  test("a draft saved before the check is stopped when it is submitted", () => isolated(async () => {
    const cr = await overhead([line("6221")]);
    await client.query("UPDATE cash_request_line SET settle_account = '6055' WHERE cash_request_id = $1", [cr.cash_request_id]);
    await expect(step(cr.cash_request_id, "SUBMITTED")).rejects.toMatchObject({ code: "ACCOUNT_NOT_POSTABLE" });
  }));

  test("one approved before the check says why it cannot be paid", () => isolated(async () => {
    const cr = await overhead([line("6221")]);
    await step(cr.cash_request_id, "SUBMITTED");
    await step(cr.cash_request_id, "VALIDATED");
    await step(cr.cash_request_id, "APPROVED");
    await client.query("UPDATE cash_request_line SET settle_account = '6055' WHERE cash_request_id = $1", [cr.cash_request_id]);
    const refusal = await svc.disburse(client, { id: cr.cash_request_id, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor }).catch((e) => e);
    expect(refusal).toMatchObject({ code: "P0001" });
    expect(explain(refusal)).toEqual({ message: "Account 6055 is not in your chart of accounts, so nothing can be recorded on it." });
  }));

  test("a source's request, sent back and corrected on the screen, keeps the account it came with", () => isolated(async () => {
    const { tax_declaration_id: decl } = await one(
      "INSERT INTO tax_declaration (entity_id, kind, period_code, amount_due, status) VALUES ($1,'TVA','2026-10',380000,'FILED') RETURNING tax_declaration_id",
      [entityId],
    );
    const cr = await svc.requestPayment(client, { sourceKind: "TAX", sourceId: decl, actor });
    await step(cr.cash_request_id, "REJECTED", { reason: "Say which month it is for" });
    await step(cr.cash_request_id, "DRAFT");
    const [saved] = (await svc.get(client, cr.cash_request_id)).lines;
    // The screen sends the line back without the account: it shows none (cash-request-model.toPayload).
    const sent = { cash_request_line_id: saved.cash_request_line_id, costing_line_id: null, dictionary_item_id: null, label: "VAT, October 2026", qty: 1, unit_cost: 380000, vat_percent: null, is_disbursement: false, justification_required: false };
    await svc.updateDraft(client, { id: cr.cash_request_id, lines: [sent], actor });
    expect(await accounts(cr.cash_request_id)).toEqual(["4441"]);
    // Taken away on purpose, or for a charge that brings its own: it goes.
    await svc.updateDraft(client, { id: cr.cash_request_id, lines: [{ ...sent, settle_account: null }], actor });
    expect(await accounts(cr.cash_request_id)).toEqual([null]);
  }));

  test("another charge on the line brings its own account", () => isolated(async () => {
    const cr = await overhead([line("6221")]);
    const [saved] = (await svc.get(client, cr.cash_request_id)).lines;
    const { dictionary_item_id: charge } = await one("SELECT dictionary_item_id FROM dictionary_item WHERE code = '#E047'");
    await svc.updateDraft(client, { id: cr.cash_request_id, lines: [{ cash_request_line_id: saved.cash_request_line_id, dictionary_item_id: charge, label: "Another charge", qty: 1, unit_cost: 90000 }], actor });
    expect(await accounts(cr.cash_request_id)).toEqual([null]);
  }));

  test("a bank charge recorded from the statement is checked too", () => isolated(async () => {
    const { statement_id: statement } = await one(
      "INSERT INTO bank_statement (entity_id, treasury_account_id, file_hash, source_kind) VALUES ($1,$2,$3,'CSV') RETURNING statement_id",
      [entityId, bank.treasury_account_id, `ac-${Date.now()}`],
    );
    const { statement_line_id: statementLineId } = await one(
      "INSERT INTO bank_statement_line (statement_id, treasury_account_id, row_index, booking_date, amount, description, row_hash) VALUES ($1,$2,1,$3,-2500,'Account fee',$4) RETURNING statement_line_id",
      [statement, bank.treasury_account_id, today, `ac-${Date.now()}`],
    );
    await expect(svc.recordAfterTheFact(client, { statementLineId, settleAccount: "6055", actor })).rejects.toThrow("Line \"Account fee\": account 6055 is not in your chart of accounts. Choose another account.");
    const cr = await svc.recordAfterTheFact(client, { statementLineId, settleAccount: "631", actor });
    expect(await accounts(cr.cash_request_id)).toEqual(["631"]);
  }));
});
