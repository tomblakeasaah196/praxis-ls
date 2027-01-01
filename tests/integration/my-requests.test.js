"use strict";

/**
 * My Workspace › My Requests (Transact restructure §8, TRX-70 to TRX-73),
 * against a REAL tenant database.
 *
 * The unit suites pin the rules with mocks; this one runs the SQL they cannot
 * see: which files a person "works on", that a person's own payment request is
 * raised, listed and submitted in their name while another person's is not
 * found, that what a holder declares (returned cash, a justification) posts
 * only once someone else in Finance confirms it and the ledger then agrees
 * (15570), and that a purchase request raised from the tab is theirs.
 *
 * Same harness as one-exit-for-money.test.js: one transaction for the suite,
 * the services' BEGIN/COMMIT as savepoints, everything rolled back at the end.
 * Runs only with DATABASE_URL and TEST_ENTITY_ID; self-skips otherwise.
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

d("My Requests (real Postgres)", () => {
  let pool;
  let raw;
  let client;
  let mine;
  let cr;
  let regie;
  let pr;
  const entityId = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const me = {};
  const other = {};
  const finance = { user_id: null };
  // 15570: a real person in Finance, neither requester nor holder, to confirm.
  const checker = {};
  const box = {};
  const files = {};

  async function isolated(fn) {
    await raw.query("SAVEPOINT my_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT my_case");
    }
  }

  async function user(name) {
    const { rows } = await raw.query(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id",
      [`my-requests-${name}-${Date.now()}@example.test`, name],
    );
    return { user_id: rows[0].user_id };
  }

  async function dossier(ref, { status = "OPEN", ops = null } = {}) {
    const { rows } = await raw.query(
      "INSERT INTO dossier (ref, entity_id, status, owner_ops_id) VALUES ($1, $2, $3, $4) RETURNING dossier_id",
      [`${ref}-${Date.now()}`, entityId, status, ops],
    );
    return rows[0].dossier_id;
  }

  async function task(dossierId, assignee, status) {
    await raw.query(
      "INSERT INTO task (title, dossier_id, assigned_to, created_by, status) VALUES ('Clear the container', $1, $2, $2, $3)",
      [dossierId, assignee, status],
    );
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    client = nested(raw);
    mine = require("../../src/modules/costing/my_payment_request/my_payment_request.service");
    cr = require("../../src/modules/costing/cash_request/cash_request.service");
    regie = require("../../src/modules/costing/regie/regie.service");
    pr = require("../../src/modules/procurement/purchase_request/purchase_request.service");
    const treasury = require("../../src/modules/master/treasury_account/treasury_account.service");

    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query(
      `UPDATE workflow w SET is_active = false FROM event_type et
        WHERE et.event_type_id = w.event_type_id AND (et.key LIKE 'disbursal.%' OR et.key = 'pr.submitted')`,
    );

    Object.assign(me, await user("Requester"));
    Object.assign(other, await user("Someone else"));
    Object.assign(checker, await user("Finance checker"));

    files.owned = await dossier("MYREQ-OWNED", { ops: me.user_id });
    files.tasked = await dossier("MYREQ-TASKED");
    await task(files.tasked, me.user_id, "IN_PROGRESS");
    files.doneTask = await dossier("MYREQ-DONE-TASK");
    await task(files.doneTask, me.user_id, "DONE");
    files.closed = await dossier("MYREQ-CLOSED", { status: "COMPLETED", ops: me.user_id });
    files.notMine = await dossier("MYREQ-NOT-MINE", { ops: other.user_id });

    const category = (await raw.query("SELECT treasury_category_id FROM treasury_category WHERE code = 'PETTY_CASH'")).rows[0].treasury_category_id;
    Object.assign(box, await treasury.create(client, {
      entityId, categoryId: category, actor: finance, label: "My Requests test cash box", currency: "XAF",
      opening_balance: 1000000, opening_date: today, float_limit: 2000000, custodian_user_id: other.user_id,
    }));
  });

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("a file I work on: I own it, or an open task on it is mine; never a finished file or someone else's", async () => {
    const ids = (await mine.files(client, me.user_id)).map((f) => f.dossier_id);
    expect(ids).toEqual(expect.arrayContaining([files.owned, files.tasked]));
    expect(ids).not.toContain(files.doneTask);
    expect(ids).not.toContain(files.closed);
    expect(ids).not.toContain(files.notMine);
  });

  test("my files are searched by reference, client, B/L and goods, page by page, and one is named by its id (CST-20)", () => isolated(async () => {
    const { rows: [client1] } = await raw.query("INSERT INTO client_master (name) VALUES ('Example Breweries') RETURNING client_id");
    await raw.query(
      "UPDATE dossier SET client_id = $2, title = 'Export of drinks', bl_mawb = 'DEMO778899', commodity_desc = 'Bottled water' WHERE dossier_id = $1",
      [files.tasked, client1.client_id],
    );
    await raw.query("UPDATE dossier SET bl_mawb = 'DEMO778899' WHERE dossier_id = $1", [files.notMine]);
    const found = async (q) => (await mine.files(client, me.user_id, q)).map((f) => f.dossier_id);
    for (const q of ["breweries", "778899", "bottled", "drinks", "MYREQ-TASKED"]) expect(await found({ q })).toEqual([files.tasked]);
    expect(await found({ q: "nothing like this" })).toEqual([]);

    const both = await found({});
    expect(both).toHaveLength(2);
    expect([...(await found({ limit: 1 })), ...(await found({ limit: 1, offset: 1 }))]).toEqual(both);

    const [named] = await mine.files(client, me.user_id, { ids: files.tasked });
    expect(named).toMatchObject({ dossier_id: files.tasked, client_name: "Example Breweries", bl_mawb: "DEMO778899", commodity_desc: "Bottled water", title: "Export of drinks" });
    // An id is no way round whose file it is, and one that is no id names nothing.
    expect(await found({ ids: files.notMine })).toEqual([]);
    expect(await found({ ids: "not-an-id" })).toEqual([]);
  }));

  test("an operations request on someone else's file is refused", () => isolated(async () => {
    await expect(mine.create(client, me, { category: "OPS", dossier_id: files.notMine }))
      .rejects.toMatchObject({ code: "NOT_YOUR_FILE" });
  }));

  test("an operations request on my file is mine, MANUAL_OPS, on that file", () => isolated(async () => {
    const row = await mine.create(client, me, { category: "OPS", dossier_id: files.tasked, disbursement_method: "CASH" });
    expect(row).toMatchObject({ requested_by: me.user_id, source_kind: "MANUAL_OPS", dossier_id: files.tasked, status: "DRAFT" });
  }));

  test("my overhead request is raised, listed and submitted as mine; someone else cannot see it", () => isolated(async () => {
    const row = await mine.create(client, me, {
      category: "OVH", cost_center: "Head office", overhead_justification: "Printer toner",
      beneficiary: "Requester", disbursement_method: "CASH",
      lines: [{ label: "Toner", qty: 2, unit_cost: 25000 }],
    });
    expect(row).toMatchObject({ requested_by: me.user_id, source_kind: "MANUAL_ADMIN", is_cash_advance: true, status: "DRAFT" });
    expect(Number(row.amount)).toBe(50000);
    const id = row.cash_request_id;

    expect((await mine.list(client, me.user_id, {})).map((r) => r.cash_request_id)).toContain(id);
    expect((await mine.list(client, other.user_id, {})).map((r) => r.cash_request_id)).not.toContain(id);
    await expect(mine.get(client, other.user_id, id)).rejects.toMatchObject({ status: 404 });
    await expect(mine.transition(client, other, id, { to: "SUBMITTED" })).rejects.toMatchObject({ status: 404 });

    const sent = await mine.transition(client, me, id, { to: "SUBMITTED", entity_id: entityId });
    expect(sent.status).toBe("SUBMITTED");
    // Its number comes with its final approval.
    expect(sent.doc_number).toBeNull();
    const k = await mine.kpis(client, me.user_id);
    expect(k.to_validate).toBeGreaterThanOrEqual(1);
  }));

  /** An overhead request of mine, approved and paid out as a cash advance. */
  async function paidAdvance(amount = 80000) {
    const row = await mine.create(client, me, {
      category: "OVH", cost_center: "Head office", overhead_justification: "Courier",
      disbursement_method: "CASH", lines: [{ label: "Courier", budget_amount: amount, settle_account: "6221" }],
    });
    const id = row.cash_request_id;
    await mine.transition(client, me, id, { to: "SUBMITTED", entity_id: entityId });
    await cr.transition(client, { id, to: "VALIDATED", actor: finance });
    await cr.transition(client, { id, to: "APPROVED", actor: finance });
    const out = await cr.disburse(client, { id, entryDate: today, treasuryAccountId: box.treasury_account_id, actor: finance });
    expect(out.regie_advance_id).toBeTruthy();
    return { id, advanceId: out.regie_advance_id };
  }

  async function linesOf(entryId) {
    await client.query("SET CONSTRAINTS ALL IMMEDIATE");
    await client.query("SET CONSTRAINTS ALL DEFERRED");
    const { rows } = await client.query(
      "SELECT account_code, debit::numeric AS debit, credit::numeric AS credit FROM journal_line WHERE entry_id = $1 ORDER BY credit, account_code",
      [entryId],
    );
    return rows.map((x) => [x.account_code, Number(x.debit), Number(x.credit)]);
  }

  test("I declare the cash I returned; it posts only when someone else in Finance confirms it (15570)", () => isolated(async () => {
    const { advanceId } = await paidAdvance();

    const mineList = await regie.mine(client, me.user_id);
    expect(mineList.map((a) => a.regie_advance_id)).toContain(advanceId);
    await expect(regie.mineGet(client, other.user_id, advanceId)).rejects.toMatchObject({ status: 404 });
    await expect(regie.mineClaim(client, other.user_id, {
      advanceId, kind: "CASH_RETURN", amount: 1000, treasuryAccountId: box.treasury_account_id, actor: other,
    })).rejects.toMatchObject({ status: 404 });

    const boxes = await regie.cashBoxes(client);
    expect(boxes.map((b) => b.treasury_account_id)).toContain(box.treasury_account_id);

    // Declaring posts nothing: the advance is still fully open.
    const declared = await regie.mineClaim(client, me.user_id, {
      advanceId, kind: "CASH_RETURN", amount: 30000, treasuryAccountId: box.treasury_account_id, actor: me,
    });
    expect(Number(declared.open_balance)).toBe(80000);
    expect(declared.retirements).toHaveLength(0);
    const claim = declared.claims[0];
    expect(claim).toMatchObject({ kind: "CASH_RETURN", status: "PENDING", submitted_by: me.user_id });

    // What is left to declare counts what is already declared.
    await expect(regie.mineClaim(client, me.user_id, {
      advanceId, kind: "CASH_RETURN", amount: 60000, treasuryAccountId: box.treasury_account_id, actor: me,
    })).rejects.toMatchObject({ code: "OVER_CLAIMED" });

    // The holder cannot confirm their own; someone else in Finance can.
    await expect(regie.confirmClaim(client, { claimId: claim.regie_claim_id, actor: me }))
      .rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_CONFIRM" });
    const after = await regie.confirmClaim(client, { claimId: claim.regie_claim_id, entryDate: today, actor: checker });
    expect(Number(after.open_balance)).toBe(50000);
    expect(after.claims[0]).toMatchObject({ status: "CONFIRMED", decided_by: checker.user_id });
    const ret = after.retirements.find((r) => r.kind === "CASH_RETURN");
    expect(await linesOf(ret.entry_id)).toEqual([[box.coa_code, 30000, 0], ["5811", 0, 30000]]);
  }));

  test("my overhead justification waits for Finance: a receipt per line, sent back or confirmed by someone else (15570)", () => isolated(async () => {
    const { id, advanceId } = await paidAdvance();
    const lineId = (await cr.get(client, id)).lines[0].cash_request_line_id;
    const vaultRow = async (entityRef) => (await raw.query(
      "INSERT INTO document_vault (doc_type, storage_path, entity_ref, original_name) VALUES ('COST_PROOF', $1, $2, 'courier.pdf') RETURNING doc_id",
      [`test/my-requests-${Date.now()}-${Math.random()}.pdf`, entityRef],
    )).rows[0].doc_id;

    await expect(mine.justify(client, me, id, { lines: [{ cash_request_line_id: lineId, spent_amount: 80000 }] }))
      .rejects.toMatchObject({ code: "RECEIPT_REQUIRED" });
    const stray = await vaultRow("cash_request:00000000-0000-0000-0000-000000000000");
    await expect(mine.justify(client, me, id, { lines: [{ cash_request_line_id: lineId, spent_amount: 80000, proof_vault_id: stray }] }))
      .rejects.toMatchObject({ code: "RECEIPT_NOT_THIS_REQUEST" });

    const receipt = await vaultRow(`cash_request:${id}`);
    const sent = await mine.justify(client, me, id, { lines: [{ cash_request_line_id: lineId, spent_amount: 80000, proof_vault_id: receipt }] });
    expect(sent.status).toBe("DISBURSED");
    expect(sent.justification_submitted_at).toBeTruthy();
    expect(Number((await regie.get(client, advanceId)).open_balance)).toBe(80000);
    expect((await cr.list(client, { stage: "to-check" })).map((r) => r.cash_request_id)).toContain(id);

    // Sent back: the stamp clears and the reason stays for me; I submit again.
    await expect(cr.returnJustification(client, { id, reason: "x", actor: me })).rejects.toMatchObject({ status: 403 });
    const back = await cr.returnJustification(client, { id, reason: "The amount is not on the receipt", actor: checker });
    expect(back).toMatchObject({ justification_submitted_at: null, justification_return_reason: "The amount is not on the receipt" });
    await mine.justify(client, me, id, { lines: [{ cash_request_line_id: lineId, spent_amount: 80000, proof_vault_id: receipt }] });

    await expect(cr.confirmJustification(client, { id, actor: me })).rejects.toMatchObject({ status: 403, code: "NOT_YOURS_TO_CONFIRM" });
    const done = await cr.confirmJustification(client, { id, entryDate: today, actor: checker });
    expect(done.status).toBe("JUSTIFIED");
    const adv = await regie.get(client, advanceId);
    expect(Number(adv.open_balance)).toBe(0);
    const receiptRow = adv.retirements.find((r) => r.kind === "RECEIPT");
    expect(receiptRow.proof_vault_id).toBe(receipt);
    expect(await linesOf(receiptRow.entry_id)).toEqual([["6221", 80000, 0], ["5811", 0, 80000]]);
  }));

  test("a purchase request raised from the tab is mine, listed for me only, and I can submit it", () => isolated(async () => {
    const row = await pr.createMine(client, { justification: "Desk chair", actor: me });
    expect(row.requested_by).toBe(me.user_id);
    expect((await pr.listMine(client, me.user_id)).map((x) => x.pr_id)).toContain(row.pr_id);
    expect((await pr.listMine(client, other.user_id)).map((x) => x.pr_id)).not.toContain(row.pr_id);
    await expect(pr.getMine(client, other.user_id, row.pr_id)).rejects.toMatchObject({ status: 404 });
    const sent = await pr.submitMine(client, { id: row.pr_id, entityId, actor: me });
    expect(sent.status).toBe("SUBMITTED");
  }));
});
