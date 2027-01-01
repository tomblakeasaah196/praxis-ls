"use strict";

/**
 * A payment request gets its number at its final approval (owner, 31/12/2026,
 * decision D1), on a real database.
 *
 *   1. WHEN. Sent, checked, refused and sent again, it has none. Approved, it
 *      has one, and keeps it for life.
 *   2. FROM WHOM. No screen says which company the request is for, and one was
 *      approved with no number because of it. The server finds it: the file's,
 *      the bill's or the paying account's, the requester's, the main one. With
 *      none of them it says so, and nothing is approved.
 *   3. THE ONES APPROVED BEFORE get theirs at their next move.
 *   4. THE SIGNATURE its requester gave before the number still stands.
 *   5. UNTIL THEN it is named in words, never by a piece of its id.
 *
 * Everything happens in one transaction, rolled back.
 */

process.env.SIGNATURE_TOKEN_PEPPER = process.env.SIGNATURE_TOKEN_PEPPER || "test-pepper-".repeat(4);

const loanCase = require("./helpers/loan-case");

const d = process.env.DATABASE_URL ? describe : describe.skip;
jest.setTimeout(120000);

d("the number of a payment request (real Postgres)", () => {
  const t = loanCase();
  const { isolated, one, tag } = t;
  const DAY = "2026-02-15";
  beforeAll(() => t.setUp());
  afterAll(() => t.tearDown());

  const company = async (code, parent = null) => (await one(
    "INSERT INTO corporate_entity (code, doc_prefix, legal_name, country_code, parent_entity_id) VALUES ($1, $4, $2, 'CM', $3) RETURNING entity_id", [`${code}${tag}`, `${code} ${tag}`, parent, code])).entity_id;
  /** What this company's requests have been given so far. */
  const given = async (entity) => Number((await one("SELECT COALESCE(SUM(seq), 0) AS n FROM doc_sequence WHERE module_key = 'MOD-49' AND entity_id = $1", [entity])).n);
  const number = async (id) => (await one("SELECT doc_number FROM cash_request WHERE cash_request_id = $1", [id])).doc_number;
  const move = (id, to, more = {}) => t.requests.transition(t.c, { id, to, actor: to === "SUBMITTED" || to === "DRAFT" ? t.clerk : t.boss, ...more });
  // Nobody pays what they approved (D4).
  const pay = (id, amount = null) => t.requests.disburse(t.c, { id, amount, entryDate: DAY, treasuryAccountId: t.bank.treasury_account_id, actor: t.payer });

  /** An office request, sent as the screens send it: with no company. */
  async function office(over = {}) {
    const { cash_request_id: id } = await t.requests.createDraft(t.c, {
      category: "OVH", costCenter: "OFFICE", overheadJustification: "Paper for the month", beneficiary: "Stationery shop", disbursementMethod: "CASH",
      lines: [{ label: "Printer paper", budget_amount: 20000, settle_account: "6051" }], actor: t.clerk, ...over,
    });
    await move(id, "SUBMITTED");
    return id;
  }
  /** One for a file of `entity`, on its approved budget. */
  async function onFile(entity) {
    const { client_id: client } = await one("INSERT INTO client_master (name) VALUES ('Example Trading') RETURNING client_id");
    const { dossier_id: file } = await one("INSERT INTO dossier (ref, client_id, entity_id, status) VALUES ($1, $2, $3, 'OPEN') RETURNING dossier_id", [`NUM-${tag}`, client, entity]);
    const { costing_id: costing } = await one("INSERT INTO costing (dossier_id, currency, exchange_rate_to_xaf, status, doc_number) VALUES ($1, 'XAF', 1, 'DRAFT', $2) RETURNING costing_id", [file, `NUM-C-${tag}`]);
    await t.c.query("INSERT INTO costing_line (costing_id, line_no, label, qty, unit_cost, is_disbursement) VALUES ($1, 1, 'Port dues', 1, 100000, true)", [costing]);
    await t.c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing]);
    const { cash_request_id: id } = await t.requests.createDraft(t.c, { dossierId: file, costingId: costing, category: "OPS", beneficiary: "Port office", disbursementMethod: "CASH", actor: t.clerk });
    await t.requests.importCostingLines(t.c, { id, actor: t.clerk });
    await move(id, "SUBMITTED");
    return id;
  }
  /** Only this company is in use, so it is the main one. */
  const alone = (entity) => t.c.query("UPDATE corporate_entity SET is_active = (entity_id = $1)", [entity]);

  test("it comes with the final approval, not before, and stays", isolated(async () => {
    await alone(t.ENTITY);
    const id = await office();
    expect(await number(id)).toBeNull();
    await move(id, "VALIDATED");
    expect(await number(id)).toBeNull();

    // Refused and sent again: still without one, and none was used up.
    await move(id, "REJECTED", { reason: "Which shop?" });
    await move(id, "DRAFT");
    await move(id, "SUBMITTED");
    await move(id, "VALIDATED");
    expect([await number(id), await given(t.ENTITY)]).toEqual([null, 0]);

    await move(id, "APPROVED");
    const first = await number(id);
    expect(first).toMatch(/0*1$/);
    // Refused after its approval, corrected and approved again: the same number.
    await move(id, "REJECTED", { reason: "Wrong amount" });
    await move(id, "DRAFT");
    await move(id, "SUBMITTED");
    await move(id, "VALIDATED");
    await move(id, "APPROVED");
    expect([await number(id), await given(t.ENTITY)]).toEqual([first, 1]);

    const next = await office();
    await t.approveRequest(next);
    expect(await number(next)).toMatch(/0*2$/);
    // Paid, it keeps it: the cash handed out has a number of its own.
    await pay(id);
    expect(await number(id)).toBe(first);
  }));

  test("it counts in the company the money is for", isolated(async () => {
    const branch = await company("BR", t.ENTITY);
    await alone(t.ENTITY);
    await t.c.query("UPDATE corporate_entity SET is_active = true WHERE entity_id = $1", [branch]);

    // A file of the branch: the branch's, though the group's head is the main company.
    const file = await onFile(branch);
    await t.approveRequest(file);
    expect([await given(branch), await given(t.ENTITY)]).toEqual([1, 0]);
    // The office's own: the main company's.
    await t.approveRequest(await office());
    expect([await given(branch), await given(t.ENTITY)]).toEqual([1, 1]);

    // What another record asked for: that record's company.
    const { asset_id: asset } = await one("INSERT INTO asset (label, entity_id, acquisition_cost, coa_asset_code, useful_life_months, acquired_on) VALUES ($1, $2, 500000, '2451', 60, '2026-02-01') RETURNING asset_id", [`Van ${tag}`, branch]);
    const asked = await t.requests.requestPayment(t.c, { sourceKind: "ASSET_PURCHASE", sourceId: asset, actor: t.clerk });
    expect(asked).toMatchObject({ status: "SUBMITTED", doc_number: null });
    await t.approveRequest(asked.cash_request_id);
    expect([await given(branch), await given(t.ENTITY)]).toEqual([2, 1]);

    // Every kind that asks from its own screen says its company, in a statement that runs.
    const { SOURCES } = require("../../src/modules/costing/cash_request/cash_request.sources");
    const { SOURCE_COMPANY } = require("../../src/modules/costing/cash_request/cash_request.repo");
    expect(Object.keys(SOURCE_COMPANY).sort()).toEqual(Object.keys(SOURCES).filter((k) => SOURCES[k].describe).sort());
    for (const sql of new Set(Object.values(SOURCE_COMPANY))) await one(sql, [asset]);
  }));

  test("an office request takes the number of its requester's company, never of the main one", isolated(async () => {
    const second = await company("SC", t.ENTITY);
    await alone(t.ENTITY);
    await t.c.query("UPDATE corporate_entity SET is_active = true WHERE entity_id = $1", [second]);
    const { employee_id: person } = await one("INSERT INTO employee (full_name, entity_id) VALUES ('Clerk Example', $1) RETURNING employee_id", [second]);
    await t.c.query("UPDATE app_user SET employee_id = $2 WHERE user_id = $1", [t.clerk.user_id, person]);
    await t.approveRequest(await office());
    expect([await given(second), await given(t.ENTITY)]).toEqual([1, 0]);
    // Somebody with no employee record: the main company's.
    await t.c.query("UPDATE app_user SET employee_id = NULL WHERE user_id = $1", [t.clerk.user_id]);
    await t.approveRequest(await office());
    expect([await given(second), await given(t.ENTITY)]).toEqual([1, 1]);
  }));

  test("with no main company it is the requester's, and with neither the approval says so", isolated(async () => {
    // Two companies side by side: neither is the main one.
    const other = await company("OT");
    await alone(t.ENTITY);
    await t.c.query("UPDATE corporate_entity SET is_active = true WHERE entity_id = $1", [other]);
    await t.c.query("UPDATE app_user SET employee_id = NULL WHERE user_id = $1", [t.clerk.user_id]);
    const id = await office();
    await move(id, "VALIDATED");
    await expect(move(id, "APPROVED")).rejects.toMatchObject({ code: "COMPANY_REQUIRED", status: 422 });
    expect(await one("SELECT status, doc_number FROM cash_request WHERE cash_request_id = $1", [id])).toEqual({ status: "VALIDATED", doc_number: null });

    const { employee_id: person } = await one("INSERT INTO employee (full_name, entity_id) VALUES ('Clerk Example', $1) RETURNING employee_id", [other]);
    await t.c.query("UPDATE app_user SET employee_id = $2 WHERE user_id = $1", [t.clerk.user_id, person]);
    await move(id, "APPROVED");
    expect([await given(other), await given(t.ENTITY)]).toEqual([1, 0]);
  }));

  test("one approved before without a number gets it when it is paid", isolated(async () => {
    await alone(t.ENTITY);
    const id = await office();
    await t.approveRequest(id);
    await t.c.query("UPDATE cash_request SET doc_number = NULL WHERE cash_request_id = $1", [id]);
    await pay(id, 5000);
    const got = await number(id);
    expect(got).toBeTruthy();
    // The receipt of that payment is made with it.
    const { cash_request_payment_id: paid } = await one("SELECT cash_request_payment_id FROM cash_request_payment WHERE cash_request_id = $1", [id]);
    expect((await require("../../src/modules/documents/template/template.service").loadRecord(t.c, "CASH_PAYMENT_RECEIPT", paid)).data.number).toBe(`${got} / R1`);
    await pay(id);
    expect(await number(id)).toBe(got);

    const short = await office();
    await t.approveRequest(short);
    await pay(short, 5000);
    await t.c.query("UPDATE cash_request SET doc_number = NULL WHERE cash_request_id = $1", [short]);
    await t.requests.closeBalance(t.c, { id: short, reason: "The rest is not needed", actor: t.boss });
    expect(await number(short)).toBeTruthy();
  }));

  test("the requester's signature, given before the number, still stands", isolated(async () => {
    await alone(t.ENTITY);
    const signatures = require("../../src/modules/vault/document_signature/document_signature.service");
    const id = await office();
    const entityRef = `cash_request:${id}`;
    const states = async () => {
      const doc = await signatures.loadDoc(t.c, { docType: "CASH_REQUEST", entityRef });
      const { rows } = await t.c.query("SELECT * FROM document_signature WHERE entity_ref = $1 ORDER BY signed_at, signature_id", [entityRef]);
      return rows.map((s) => signatures.statusOf(s, doc));
    };
    expect(await states()).toEqual(["VALID"]);
    await t.approveRequest(id);
    expect(await number(id)).toBeTruthy();
    expect(await states()).toEqual(["VALID", "VALID"]);
    // What it says of the money is still guarded.
    await t.c.query("UPDATE cash_request SET beneficiary = 'Somebody else' WHERE cash_request_id = $1", [id]);
    expect(await states()).toEqual(["AMENDED", "AMENDED"]);
  }));

  test("until then it is named by its file and its amount, never by a piece of its id", isolated(async () => {
    const labels = require("../../src/shared/notifications/record-label");
    const { refNumbers } = require("../../src/modules/dashboard/workspace/workspace.repo");
    const templates = require("../../src/modules/documents/template/template.service");
    const id = await onFile(t.ENTITY);
    const entityRef = `cash_request:${id}`;
    const bell = async () => { const r = await labels.resolve(t.c, entityRef); return `${r.noun} ${labels.describe(r)}`; };
    expect(await bell()).toBe(`Payment request for NUM-${tag}, 100,000\u00a0XAF`);
    expect((await refNumbers(t.c, [entityRef]))[entityRef]).toBe(`Payment request for NUM-${tag}, Port office`);
    const { data } = await templates.loadRecord(t.c, "CASH_REQUEST", id);
    expect(data.draft).toBe(true);
    expect(require("../../src/services/documents/templates/document-facts").docNumber(data)).toBeNull();

    await t.approveRequest(id);
    expect(await bell()).toBe(`Payment request ${await number(id)}, Port office`);
    expect((await refNumbers(t.c, [entityRef]))[entityRef]).toBe(await number(id));
  }));
});
