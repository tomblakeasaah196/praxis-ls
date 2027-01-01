"use strict";

/**
 * Treasury › Transfers (15550, Transact restructure §7.2) against a REAL
 * ledger: every state, every posting, and the ledger's own guard.
 *
 *   sent      Dr 585 / Cr source                  (inside class 5)
 *   received  Dr target / Cr 585, ± 676 / 776     (inside class 5, and the FX)
 *   the fee   a payment request after the fact, Dr 631 / Cr source once approved
 *   short     a payment request after the fact, Dr 658 / Cr the box once approved
 *
 * Same harness as one-exit-for-money.test.js: one transaction rolled back at
 * the end, the services' BEGIN/COMMIT turned into savepoints, the deferred
 * ledger checks fired on demand.
 *
 * Runs only with DATABASE_URL (search_path = the tenant schema) and
 * TEST_ENTITY_ID (an entity with BQ and OD journals and an OPEN period
 * covering today); self-skips otherwise, like every suite in this directory.
 */

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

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

d("treasury transfers (real Postgres)", () => {
  let pool;
  let raw;
  let client;
  let transfers;
  let requests;
  let journal;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const nobody = { user_id: null };
  const maker = {};
  const checker = {};
  const custodian = {};
  const bank = {};
  const bank2 = {};
  const box = {};
  const euro = {};

  async function checkLedger() {
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("SET CONSTRAINTS ALL DEFERRED");
  }

  async function legs(entryId) {
    const { rows } = await client.query(
      "SELECT account_code, debit::numeric AS debit, credit::numeric AS credit FROM journal_line WHERE entry_id = $1 ORDER BY credit, account_code",
      [entryId],
    );
    return rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)]);
  }

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A transfer raised by `maker`, submitted, and approved by `checker`. */
  async function approved(data) {
    const t = await transfers.create(client, { data, actor: maker });
    await transfers.submit(client, { id: t.treasury_transfer_id, actor: maker });
    return transfers.approve(client, { id: t.treasury_transfer_id, actor: checker });
  }

  /** Approve a payment request the way its two decisions would. */
  async function approveRequest(id) {
    await requests.transition(client, { id, to: "VALIDATED", actor: maker });
    return requests.transition(client, { id, to: "APPROVED", actor: maker });
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    transfers = require("../../src/modules/treasury/treasury_transfer/treasury_transfer.service");
    requests = require("../../src/modules/costing/cash_request/cash_request.service");
    journal = require("../../src/modules/finance/journal_entry/journal_entry.service");
    const treasury = require("../../src/modules/master/treasury_account/treasury_account.service");

    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    // The chains are pinned by the workflow suites; here the decisions are
    // taken directly, inside this transaction only.
    await raw.query(
      `UPDATE workflow w SET is_active = false FROM event_type et
        WHERE et.event_type_id = w.event_type_id AND (et.key LIKE 'disbursal.%' OR et.key LIKE 'treasury_transfer.%')`,
    );

    const person = async (label) => (await raw.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id",
      [`transfer-${label}-${Date.now()}@example.test`, `Transfer ${label}`],
    )).rows[0].user_id;
    maker.user_id = await person("maker");
    checker.user_id = await person("checker");
    custodian.user_id = await person("custodian");

    const category = async (code) => (await raw.query("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).rows[0].treasury_category_id;
    const make = async (code, label, opening, currency = "XAF") => treasury.create(client, {
      entityId, categoryId: await category(code), actor: nobody, label, currency,
      opening_balance: opening, opening_date: today,
      ...(code === "BANK" ? {} : { float_limit: 600000, custodian_user_id: custodian.user_id }),
    });
    Object.assign(bank, await make("BANK", "Transfer test bank", 10000000));
    Object.assign(bank2, await make("BANK", "Transfer test second bank", 0));
    Object.assign(box, await make("PETTY_CASH", "Transfer test cash box", 100000));
    Object.assign(euro, await make("BANK", "Transfer test euro account", 0, "EUR"));
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  /* ── the states and who may move them ─────────────────────────────────── */

  test("a draft sent for approval waits on the Approvals list, and has no number yet", () => isolated(async () => {
    const t = await transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 }, actor: maker });
    expect(t).toMatchObject({ status: "DRAFT", doc_number: null, currency: "XAF", target_currency: "XAF" });
    expect(Number(t.target_amount)).toBe(50000);
    const s = await transfers.submit(client, { id: t.treasury_transfer_id, actor: maker });
    expect(s.status).toBe("SUBMITTED");
    expect(s.doc_number).toBeNull();
    const task = (await client.query("SELECT module_key, decide_action, status FROM approval_task WHERE entity_ref = $1", ["treasury_transfer:" + t.treasury_transfer_id])).rows;
    expect(task).toEqual([{ module_key: "MOD-82", decide_action: null, status: "PENDING" }]);
  }));

  test("it is numbered TRF when it is approved, and keeps that number for life", () => isolated(async () => {
    const between = { source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 };
    const number = async (id) => (await transfers.get(client, id)).doc_number;
    const { treasury_transfer_id: id } = await transfers.create(client, { data: between, actor: maker });
    // Refused and sent again, it is still without one (D1).
    await transfers.submit(client, { id, actor: maker });
    await transfers.reject(client, { id, reason: "Wrong account", actor: checker });
    await transfers.reopen(client, { id, actor: maker });
    await transfers.submit(client, { id, actor: maker });
    expect(await number(id)).toBeNull();
    const given = (await transfers.approve(client, { id, actor: checker })).doc_number;
    expect(given).toMatch(/TRF/);
    await transfers.send(client, { id, actor: checker });
    expect(await number(id)).toBe(given);

    // One that could not be approved takes none: the next one has the number after it.
    const { treasury_transfer_id: poor } = await transfers.create(client, { data: { ...between, source_account_id: box.treasury_account_id, amount: 9000000 }, actor: maker });
    await transfers.submit(client, { id: poor, actor: maker });
    await expect(transfers.approve(client, { id: poor, actor: checker })).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
    expect(await number(poor)).toBeNull();
    const last = (n) => Number(/(\d+)$/.exec(n)[1]);
    expect(last((await approved(between)).doc_number)).toBe(last(given) + 1);

    // One that was numbered when it was sent, before this rule, keeps it.
    const { treasury_transfer_id: old } = await transfers.create(client, { data: between, actor: maker });
    await transfers.submit(client, { id: old, actor: maker });
    await client.query("UPDATE treasury_transfer SET doc_number = 'TRF-OLD-1' WHERE treasury_transfer_id = $1", [old]);
    expect((await transfers.approve(client, { id: old, actor: checker })).doc_number).toBe("TRF-OLD-1");
  }));

  test("whoever raised it never approves it, the CEO included", () => isolated(async () => {
    const t = await transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 }, actor: maker });
    await transfers.submit(client, { id: t.treasury_transfer_id, actor: maker });
    await expect(transfers.approve(client, { id: t.treasury_transfer_id, actor: maker })).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(transfers.approve(client, { id: t.treasury_transfer_id, actor: { ...maker, is_ceo: true } })).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    const ok = await transfers.approve(client, { id: t.treasury_transfer_id, actor: checker });
    expect(ok.status).toBe("APPROVED");
    const task = (await client.query("SELECT status FROM approval_task WHERE entity_ref = $1", ["treasury_transfer:" + t.treasury_transfer_id])).rows[0];
    expect(task.status).toBe("APPROVED");
  }));

  test("rejected needs a reason, and reopens to a draft", () => isolated(async () => {
    const t = await transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 }, actor: maker });
    await transfers.submit(client, { id: t.treasury_transfer_id, actor: maker });
    await expect(transfers.reject(client, { id: t.treasury_transfer_id, reason: " ", actor: checker })).rejects.toMatchObject({ code: "REJECTION_REASON_REQUIRED" });
    const r = await transfers.reject(client, { id: t.treasury_transfer_id, reason: "Wrong account", actor: checker });
    expect(r).toMatchObject({ status: "REJECTED", rejection_reason: "Wrong account" });
    const back = await transfers.reopen(client, { id: t.treasury_transfer_id, actor: maker });
    expect(back.status).toBe("DRAFT");
    const edited = await transfers.update(client, { id: t.treasury_transfer_id, data: { amount: 40000 }, actor: maker });
    expect(Number(edited.target_amount)).toBe(40000);
  }));

  test("cancelled from draft, submitted or approved, never once the money has moved", () => isolated(async () => {
    const a = await approved({ source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 });
    const c = await transfers.cancel(client, { id: a.treasury_transfer_id, reason: "Not needed", actor: maker });
    expect(c.status).toBe("CANCELLED");
    const b = await approved({ source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 });
    await transfers.send(client, { id: b.treasury_transfer_id, actor: checker });
    await expect(transfers.cancel(client, { id: b.treasury_transfer_id, actor: maker })).rejects.toMatchObject({ code: "INVALID_TRANSITION" });
  }));

  test("a draft between two accounts of one currency carries one amount", () => isolated(async () => {
    await expect(transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: bank.treasury_account_id, amount: 1 }, actor: maker })).rejects.toMatchObject({ code: "SAME_ACCOUNT" });
    await expect(transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 100, target_amount: 90 }, actor: maker })).rejects.toMatchObject({ code: "SAME_CURRENCY" });
    await expect(transfers.create(client, { data: { source_account_id: bank.treasury_account_id, target_account_id: euro.treasury_account_id, amount: 100 }, actor: maker })).rejects.toMatchObject({ code: "RATE_REQUIRED" });
  }));

  /* ── the balance and the float (§7.2 Checks) ──────────────────────────── */

  test("the source's balance is checked at approval and again at send, fee included", () => isolated(async () => {
    const t = await transfers.create(client, { data: { source_account_id: box.treasury_account_id, target_account_id: bank.treasury_account_id, amount: 95000, fee_amount: 6000 }, actor: maker });
    await transfers.submit(client, { id: t.treasury_transfer_id, actor: maker });
    await expect(transfers.approve(client, { id: t.treasury_transfer_id, actor: checker })).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
    const ok = await approved({ source_account_id: box.treasury_account_id, target_account_id: bank.treasury_account_id, amount: 90000 });
    // Money left the box between approval and send.
    const drain = await approved({ source_account_id: box.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 50000 });
    await transfers.send(client, { id: drain.treasury_transfer_id, actor: checker });
    await expect(transfers.send(client, { id: ok.treasury_transfer_id, actor: checker })).rejects.toMatchObject({ code: "INSUFFICIENT_FUNDS" });
  }));

  test("a cash box that would go over its float warns, and is never refused for it", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: box.treasury_account_id, amount: 700000 });
    expect(t.warnings).toEqual([expect.objectContaining({ code: "ABOVE_FLOAT", float_limit: 600000, balance_after: 800000 })]);
  }));

  /* ── the postings ─────────────────────────────────────────────────────── */

  test("send then receive between two banks: Dr 585 / Cr source, Dr target / Cr 585, and 585 is clear", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 1250000 });
    const sent = await transfers.send(client, { id: t.treasury_transfer_id, sentOn: today, actor: checker });
    await checkLedger();
    expect(await legs(sent.send_entry_id)).toEqual([["585", 1250000, 0], [bank.coa_code, 0, 1250000]]);
    const got = await transfers.receive(client, { id: t.treasury_transfer_id, receivedOn: today, actor: checker });
    await checkLedger();
    expect(await legs(got.receive_entry_id)).toEqual([[bank2.coa_code, 1250000, 0], ["585", 0, 1250000]]);
    const transit = (await client.query(
      "SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::numeric AS v FROM journal_line jl JOIN journal_entry je ON je.entry_id = jl.entry_id WHERE je.source_doc_ref = $1 AND jl.account_code = '585'",
      ["treasury_transfer:" + t.treasury_transfer_id],
    )).rows[0].v;
    expect(Number(transit)).toBe(0);
  }));

  test("send and receive in one step is for two banks, and still goes through 585", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 300000 });
    const done = await transfers.sendAndReceive(client, { id: t.treasury_transfer_id, actor: checker });
    await checkLedger();
    expect(done.status).toBe("RECEIVED");
    expect(await legs(done.send_entry_id)).toEqual([["585", 300000, 0], [bank.coa_code, 0, 300000]]);
    expect(await legs(done.receive_entry_id)).toEqual([[bank2.coa_code, 300000, 0], ["585", 0, 300000]]);
    const cash = await approved({ source_account_id: bank.treasury_account_id, target_account_id: box.treasury_account_id, amount: 1000 });
    await expect(transfers.sendAndReceive(client, { id: cash.treasury_transfer_id, actor: checker })).rejects.toMatchObject({ code: "NOT_TWO_BANKS" });
  }));

  test("the bank's fee leaves through a payment request after the fact: Dr 631 / Cr source once approved", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 400000, fee_amount: 2500 });
    const sent = await transfers.send(client, { id: t.treasury_transfer_id, sentOn: today, actor: checker });
    await checkLedger();
    // The send entry itself moves only the transfer, never the fee.
    expect(await legs(sent.send_entry_id)).toEqual([["585", 400000, 0], [bank.coa_code, 0, 400000]]);
    const fee = await requests.get(client, sent.fee_request_id);
    expect(fee).toMatchObject({ status: "SUBMITTED", source_kind: "TREASURY_TRANSFER", source_id: t.treasury_transfer_id, paid_after_the_fact: true, treasury_account_id: bank.treasury_account_id });
    expect(fee.payments).toHaveLength(0);
    await approveRequest(fee.cash_request_id);
    await checkLedger();
    const paid = await requests.get(client, fee.cash_request_id);
    expect(paid.status).toBe("DISBURSED");
    expect(await legs(paid.payments[0].entry_id)).toEqual([["631", 2500, 0], [bank.coa_code, 0, 2500]]);
  }));

  test("into a euro account at a loss on the rate: Dr target + Dr 676 / Cr 585", () => isolated(async () => {
    // 655 957 XAF is 1 000 EUR at the parity; the bank delivers 990.
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: euro.treasury_account_id, amount: 655957, target_amount: 990 });
    expect(Number(t.exchange_rate)).toBeCloseTo(990 / 655957, 8);
    const sent = await transfers.send(client, { id: t.treasury_transfer_id, sentOn: today, actor: checker });
    const got = await transfers.receive(client, { id: t.treasury_transfer_id, receivedOn: today, actor: checker });
    await checkLedger();
    expect(await legs(sent.send_entry_id)).toEqual([["585", 655957, 0], [bank.coa_code, 0, 655957]]);
    expect(await legs(got.receive_entry_id)).toEqual([[euro.coa_code, 990, 0], ["676", 6560, 0], ["585", 0, 655957]]);
    // Balanced in the base currency, in whole francs (E2E-83): 990 EUR at 655.957 is 649,397.43.
    const base = (await client.query("SELECT SUM(debit_base) AS d, SUM(credit_base) AS c FROM journal_line WHERE entry_id = $1", [got.receive_entry_id])).rows[0];
    expect([Number(base.d), Number(base.c)]).toEqual([655957, 655957]);
  }));

  test("into a euro account at a gain on the rate: Dr target / Cr 585 + Cr 776", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: euro.treasury_account_id, amount: 655957, target_amount: 1010 });
    await transfers.send(client, { id: t.treasury_transfer_id, sentOn: today, actor: checker });
    const got = await transfers.receive(client, { id: t.treasury_transfer_id, receivedOn: today, actor: checker });
    await checkLedger();
    expect(await legs(got.receive_entry_id)).toEqual([[euro.coa_code, 1010, 0], ["776", 0, 6560], ["585", 0, 655957]]);
  }));

  /* ── the custodian's count (§7.2) ─────────────────────────────────────── */

  test("a cash box receipt is confirmed by its custodian, with a count", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: box.treasury_account_id, amount: 200000 });
    await transfers.send(client, { id: t.treasury_transfer_id, actor: checker });
    await expect(transfers.receive(client, { id: t.treasury_transfer_id, countedAmount: 200000, actor: checker })).rejects.toMatchObject({ code: "CUSTODIAN_REQUIRED" });
    await expect(transfers.receive(client, { id: t.treasury_transfer_id, actor: custodian })).rejects.toMatchObject({ code: "COUNT_REQUIRED" });
    await expect(transfers.receive(client, { id: t.treasury_transfer_id, countedAmount: 210000, actor: custodian })).rejects.toMatchObject({ code: "COUNT_OVER" });
    await expect(transfers.receive(client, { id: t.treasury_transfer_id, countedAmount: 195000, actor: custodian })).rejects.toMatchObject({ code: "SHORTFALL_UNEXPLAINED" });
  }));

  test("a shortfall counted on receipt is part of the count: the full amount arrives, the short cash leaves through a request", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: box.treasury_account_id, amount: 200000 });
    await transfers.send(client, { id: t.treasury_transfer_id, actor: checker });
    const got = await transfers.receive(client, { id: t.treasury_transfer_id, receivedOn: today, countedAmount: 195000, countNote: "One envelope short", actor: custodian });
    await checkLedger();
    expect(got).toMatchObject({ status: "RECEIVED", count_note: "One envelope short" });
    expect(Number(got.counted_amount)).toBe(195000);
    expect(await legs(got.receive_entry_id)).toEqual([[box.coa_code, 200000, 0], ["585", 0, 200000]]);
    const short = await requests.get(client, got.shortfall_request_id);
    expect(short).toMatchObject({ status: "SUBMITTED", source_kind: "TREASURY_TRANSFER", paid_after_the_fact: true, treasury_account_id: box.treasury_account_id });
    await approveRequest(short.cash_request_id);
    await checkLedger();
    const paid = await requests.get(client, short.cash_request_id);
    expect(await legs(paid.payments[0].entry_id)).toEqual([["658", 5000, 0], [box.coa_code, 0, 5000]]);
  }));

  /* ── the ledger's guard (15550) ───────────────────────────────────────── */

  test("the trigger still refuses a transfer entry that spends: Dr 631 / Cr bank under treasury_transfer:", () => isolated(async () => {
    await journal.buildAndInsert(client, {
      journalCode: "OD", entityId, entryDate: today, description: "probe",
      sourceDocRef: "treasury_transfer:00000000-0000-4000-8000-000000000000", source: "HUMAN_MANUAL",
      lines: [{ account_code: "631", debit: 1000, credit: 0 }, { account_code: bank.coa_code, debit: 0, credit: 1000 }],
      validate: true, actor: nobody,
    });
    await expect(checkLedger()).rejects.toThrow(/ONE_EXIT/);
  }));

  test("…and an exchange loss off any account but 585", () => isolated(async () => {
    await journal.buildAndInsert(client, {
      journalCode: "OD", entityId, entryDate: today, description: "probe",
      sourceDocRef: "treasury_transfer:00000000-0000-4000-8000-000000000000", source: "HUMAN_MANUAL",
      lines: [{ account_code: "676", debit: 1000, credit: 0 }, { account_code: bank.coa_code, debit: 0, credit: 1000 }],
      validate: true, actor: nobody,
    });
    await expect(checkLedger()).rejects.toThrow(/ONE_EXIT/);
  }));

  /* ── the board (§7.1) ─────────────────────────────────────────────────── */

  test("the reconciliation workspace lists every account with what it waits on (§7.3)", async () => {
    const recon = require("../../src/modules/master/reconciliation/reconciliation.service");
    const w = await recon.workspace(client, {});
    const row = w.accounts.find((a) => a.treasury_account_id === box.treasury_account_id);
    expect(row).toMatchObject({ label: "Transfer test cash box", counts_to_attest: 0, counts_to_approve: 0, lines_to_match: 0 });
    expect(Object.keys(w.totals).sort()).toEqual(["counts_to_approve", "counts_to_attest", "lines_to_match", "reconciliations_open"]);
    expect(w.count_account_id).toBeNull();
  });

  test("the Accounts board shows what is in transit, out of one account and into the other", () => isolated(async () => {
    const t = await approved({ source_account_id: bank.treasury_account_id, target_account_id: bank2.treasury_account_id, amount: 75000 });
    await transfers.send(client, { id: t.treasury_transfer_id, actor: checker });
    const board = await require("../../src/modules/master/treasury-360.service").positions(client);
    const out = board.accounts.find((a) => a.treasury_account_id === bank.treasury_account_id);
    const into = board.accounts.find((a) => a.treasury_account_id === bank2.treasury_account_id);
    expect(out.in_transit_out).toBe(75000);
    expect(into.in_transit_in).toBe(75000);
    expect(board.in_transit).toBeGreaterThanOrEqual(75000);
  }));
});
