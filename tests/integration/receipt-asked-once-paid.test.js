"use strict";

/**
 * "Justification required" keeps what was chosen, and a receipt is asked for
 * only once the money is paid (owner, 31/12/2026), on a real database.
 *
 *   1. THE TICK. The dictionary fills it in where nobody has said anything (an
 *      import). Taken off, it stays off: on the next save, on the approved
 *      request, and on the file's reconciliation.
 *   2. THE REMINDER. A draft, a request sent and one approved ask for nothing:
 *      there is no receipt before there is a payment. It is raised when the
 *      money leaves, for the lines that are ticked, whoever ticked them.
 *   3. THE MORNING CHECK says the same, part-paid requests included.
 *
 * Everything happens in one transaction, rolled back.
 */

const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120000);

d("a receipt is asked for once its money is paid (real Postgres)", () => {
  const t = loanCase();
  const { isolated, one, tag } = t;
  const DAY = "2026-02-15";
  const RULE = "dictionary.proof_missing.cash_request";
  let sheet;
  let flags;
  beforeAll(async () => {
    await t.setUp();
    sheet = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.service");
    flags = require("../../src/modules/vault/compliance_flag/compliance_flag.repo");
  });
  afterAll(() => t.tearDown());

  /** A charge of the dictionary; `receipt` is what it says about its receipt. */
  async function charge(name, receipt) {
    const { id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency, receipt_requirement)
       VALUES ($1, $2, $2, 'DISBURSEMENT', 'service', 'DOCUMENTATION', 'UNIT', true, true, true, 'XAF', $3) RETURNING dictionary_item_id AS id`,
      [`#R${name.slice(0, 3).toUpperCase()}${tag}`, `${name} ${tag}`, receipt],
    );
    // No charge of the dictionary goes without the accounts it is posted to.
    await t.c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, is_disbursement) VALUES ($1, 'sale', '4111', '4731', true)", [id]);
    return id;
  }

  /** A file with an approved budget: port dues (always a receipt) and handling (never one). */
  async function budgeted() {
    const port = await charge("Port dues", "ALWAYS_REQUIRED");
    const handling = await charge("Handling", "NOT_REQUIRED");
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ('Example Trading') RETURNING client_id");
    const { dossier_id: file } = await one("INSERT INTO dossier (ref, client_id, entity_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`RCPT-${tag}`, client, t.ENTITY]);
    const { costing_id: costing } = await one("INSERT INTO costing (dossier_id, currency, exchange_rate_to_xaf, status, doc_number) VALUES ($1, 'XAF', 1, 'DRAFT', $2) RETURNING costing_id", [file, `RCPT-C-${tag}`]);
    for (const [n, item, label] of [[1, port, "Port dues"], [2, handling, "Handling"]]) {
      await t.c.query("INSERT INTO costing_line (costing_id, line_no, dictionary_item_id, label, qty, unit_cost, is_disbursement) VALUES ($1, $2, $3, $4, 1, 100000, true)", [costing, n, item, label]);
    }
    await t.c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing]);
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      dossierId: file, costingId: costing, category: "OPS", beneficiary: "Port", disbursementMethod: "CASH", actor: t.clerk,
    });
    await t.requests.importCostingLines(t.c, { id, actor: t.clerk });
    return { file, id };
  }
  const linesOf = async (id) => (await t.requests.get(t.c, id)).lines;
  const ticks = async (id) => Object.fromEntries((await linesOf(id)).map((l) => [l.label, l.justification_required]));
  /** The lines as the page sends them back, with these ticks. */
  async function save(id, tick) {
    const lines = (await linesOf(id)).map((l) => ({
      cash_request_line_id: l.cash_request_line_id, costing_line_id: l.costing_line_id, dictionary_item_id: l.dictionary_item_id,
      label: l.label, qty: Number(l.qty), unit_cost: Number(l.unit_cost), vat_percent: null, is_disbursement: true,
      ...(tick ? { justification_required: tick[l.label] } : {}),
    }));
    await t.requests.updateDraft(t.c, { id, lines, actor: t.clerk });
  }
  const send = (id) => t.requests.transition(t.c, { id, to: "SUBMITTED", entityId: t.ENTITY, actor: t.clerk });
  const pay = (id, amount) => t.requests.disburse(t.c, { id, amount, entryDate: DAY, treasuryAccountId: t.bank.treasury_account_id, actor: t.payer });
  /** The open reminders of a request, by the label of their line. */
  const reminders = async (id) => (await t.c.query(
    `SELECT l.label, f.message, f.subject_user_id FROM compliance_flag f JOIN cash_request_line l ON f.entity_ref = 'cash_request_line:' || l.cash_request_line_id
      WHERE l.cash_request_id = $1 AND f.rule_key = $2 AND f.resolved_at IS NULL ORDER BY l.line_no`, [id, RULE])).rows;
  /** What the morning check would raise on it. */
  async function morning(id) {
    const refs = new Map((await linesOf(id)).map((l) => ["cash_request_line:" + l.cash_request_line_id, l.label]));
    return (await flags.scan(t.c, RULE)).filter((f) => refs.has(f.entity_ref)).map((f) => refs.get(f.entity_ref));
  }

  test("the dictionary fills the tick in, and one taken off stays off", isolated(async () => {
    const { file, id } = await budgeted();
    expect(await ticks(id)).toEqual({ "Port dues": true, Handling: false });

    await save(id, { "Port dues": false, Handling: true });
    expect(await ticks(id)).toEqual({ "Port dues": false, Handling: true });
    // A save that says nothing of the tick, a new import, another currency: none of them answers for the person who did.
    await save(id);
    expect(await ticks(id)).toEqual({ "Port dues": false, Handling: true });
    await t.requests.importCostingLines(t.c, { id, actor: t.clerk });
    expect(await ticks(id)).toEqual({ "Port dues": false, Handling: true });

    await send(id);
    await t.approveRequest(id);
    await pay(id, null);
    expect(await ticks(id)).toEqual({ "Port dues": false, Handling: true });
    const onSheet = async () => Object.fromEntries((await sheet.sheetFor(t.c, { dossierId: file, actor: t.boss })).lines.map((l) => [l.label, l.justification_required]));
    expect(await onSheet()).toEqual({ "Port dues": false, Handling: true });

    // More cash asked for the same line, not paid yet: nothing is owed for it.
    await t.c.query("UPDATE costing_line SET unit_cost = 150000 WHERE label = 'Port dues' AND costing_id = (SELECT costing_id FROM cash_request WHERE cash_request_id = $1)", [id]);
    const { costing_id: costing } = await one("SELECT costing_id FROM cash_request WHERE cash_request_id = $1", [id]);
    const { cash_request_id: more } = await t.requests.createDraft(t.c, { dossierId: file, costingId: costing, category: "OPS", beneficiary: "Port", disbursementMethod: "CASH", actor: t.clerk });
    await t.requests.importCostingLines(t.c, { id: more, actor: t.clerk });
    expect(await ticks(more)).toEqual({ "Port dues": true });
    expect(await onSheet()).toEqual({ "Port dues": false, Handling: true });
  }));

  test("nothing asks for a receipt before the money is paid", isolated(async () => {
    const { id } = await budgeted();
    const quiet = async () => expect([await reminders(id), await morning(id)]).toEqual([[], []]);
    await quiet();
    await save(id, { "Port dues": true, Handling: false });
    await quiet();
    await send(id);
    await quiet();
    await t.approveRequest(id);
    await quiet();

    // Part of it is paid: the receipt is asked for, once, of the person who asked for the money.
    await pay(id, 50000);
    const asked = [{ label: "Port dues", message: `Port dues ${tag} (100,000\u00a0XAF) always requires a receipt, and none is attached yet.`, subject_user_id: t.clerk.user_id }];
    expect([await reminders(id), await morning(id)]).toEqual([asked, ["Port dues"]]);
    await pay(id, null);
    expect([await reminders(id), await morning(id)]).toEqual([asked, ["Port dues"]]);
  }));

  test("the tick decides, not the dictionary: a line somebody ticked is asked for, one they did not is left alone", isolated(async () => {
    const { id } = await budgeted();
    await save(id, { "Port dues": false, Handling: true });
    await send(id);
    await t.approveRequest(id);
    await pay(id, null);
    expect((await reminders(id)).map((r) => [r.label, r.message])).toEqual([["Handling", `Handling ${tag} (100,000\u00a0XAF) needs a receipt, and none is attached yet.`]]);
    expect(await morning(id)).toEqual(["Handling"]);
  }));

  test("a line of an office request, on no charge of the dictionary, is asked for by its own name", isolated(async () => {
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      category: "OVH", costCenter: "OFFICE", overheadJustification: "Paper for the month", beneficiary: "Stationery shop", disbursementMethod: "CASH",
      lines: [{ label: "Printer paper", budget_amount: 20000, settle_account: "6051", justification_required: true }], actor: t.clerk,
    });
    await send(id);
    await t.approveRequest(id);
    expect(await reminders(id)).toEqual([]);
    await pay(id, null);
    expect((await reminders(id)).map((r) => r.message)).toEqual(["Printer paper (20,000\u00a0XAF) needs a receipt, and none is attached yet."]);
    expect(await morning(id)).toEqual(["Printer paper"]);

    // The holder accounts for it with the receipt: nothing is asked for any more.
    const { doc_id: receipt } = await one("INSERT INTO document_vault (storage_path, doc_type, status, entity_ref) VALUES ('test://receipt', 'COST_PROOF', 'VERIFIED', $1) RETURNING doc_id", [`cash_request:${id}`]);
    const [line] = await linesOf(id);
    await t.requests.submitJustification(t.c, { id, lines: [{ cash_request_line_id: line.cash_request_line_id, spent_amount: 20000, proof_vault_id: receipt }], actor: t.clerk });
    expect([await reminders(id), await morning(id)]).toEqual([[], []]);
  }));
});
