"use strict";

/**
 * The cash a person took for an operations file, settled against a REAL ledger.
 *
 * A file is paid for in three ways: cash handed to a person, a transfer from an
 * account, and a supplier's bill. Only the first is theirs to account for. The
 * settlement used to set the advances against the whole cost of the file, so as
 * soon as it had a bill or a transfer the advance looked spent to the last franc
 * and the cash handed back never reached the till (25/12/2026).
 *
 *   1. THE CASH IS TOLD APART from what a bill recorded and an account paid.
 *   2. EVERY INSTALMENT of the advance is accounted for, not the first alone.
 *   3. EACH HOLDER answers for the lines their own cash paid for.
 *   4. WHAT IS HANDED BACK is on the till's own account, the day it comes back,
 *      once: cash a holder already brought back is not counted a second time.
 *   5. A COST PUT ON A LINE somebody had filled in is added to it when what they
 *      typed cannot hold it, and left alone when it can.
 *   6. WHAT IS MISSING (a receipt, a day) is asked for before the sheet leaves
 *      Operations, never by a refusal when Finance settles it.
 *   7. A RECEIPT ON THE SHEET answers the reminder the payment request raised and
 *      stays on the cost it proves. Neither the settlement nor the morning check
 *      asks for it again.
 *   8. A FILE BUDGETED IN EUROS is settled in euros; its costs, the books and the
 *      till are in francs (E2E-95).
 *   9. CASH STILL MISSING does not stop Finance, who is told before settling who
 *      holds how much of it, and what nobody answers for.
 *  10. BEFORE ANY MONEY MOVED there is nothing to reconcile, and nothing is written.
 *  11. A SUPPLIER'S INVOICE is for a budget line (INV-61). On one a payment request
 *      covers it is the proof of what was paid, and its VAT is deducted at the
 *      settlement; Payables refuses it. Never both. The other way round, a line
 *      already invoiced there is not asked for in cash.
 *  12. THE LISTS are searched by what a row shows, and each total opens its rows.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const { nested } = require("./helpers/nested-transaction");
const { noBrowser } = require("./helpers/no-browser");
const companyDay = require("./helpers/company-day");
const rules = require("../../src/modules/costing/dossier_reconciliation/dossier_reconciliation.rules");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("settling the cash of an operations file (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const till = {};
  const bank = {};

  let pool;
  let raw;
  let c;
  let svc;
  let today; // where the company works
  let pass; // our own cost, paid in cash
  let port; // paid for the client, on a supplier's bill
  let truck; // paid for the client, by transfer

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  async function charge(name, direction, [debit, vat]) {
    const disbursement = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, $4, true, 'XAF') RETURNING dictionary_item_id`,
      [`#C${name.slice(0, 2).toUpperCase()}${tag}`, `${name} ${tag}`, direction, disbursement],
    );
    await c.query(
      `INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
       SELECT $1, 'purchase', $2, '4011', (SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
         WHERE j.country_code = 'CM' AND tc.code = $3 AND tc.effective_to IS NULL), $4`,
      [id, debit, vat, disbursement],
    );
    return id;
  }

  /** A file whose approved costing holds the three charges, at these prices. */
  async function newFile({ currency = "XAF", prices = [30000, 50000, 40000] } = {}) {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `K-${n}`],
    );
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`K-${n}`, ENTITY, clientId]);
    const costing = await svc.costings.createDraft(c, {
      data: { dossier_id: dossierId, currency, lines: [
        { dictionary_item_id: pass, label: "Gate pass", qty: 1, unit_cost: prices[0], is_disbursement: false },
        { dictionary_item_id: port, label: "Port", qty: 1, unit_cost: prices[1], is_disbursement: true, upstream_vat_rate_percent: 19.25 },
        { dictionary_item_id: truck, label: "Truck", qty: 1, unit_cost: prices[2], is_disbursement: true },
      ] }, actor,
    });
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing.costing_id]);
    const step = { dossierId, actor };
    const lines = (await svc.sheet.sheetFor(c, step)).lines;
    const lineOf = (item) => lines.find((l) => l.dictionary_item_id === item);
    return { dossierId, costingId: costing.costing_id, step, lineOf };
  }

  /** Money asked for on a budget line, approved, and paid out in the parts given. */
  async function paid(file, item, parts, { isCashAdvance, from }) {
    const line = file.lineOf(item);
    const total = parts.reduce((s, n) => s + n, 0);
    const request = await svc.requests.createDraft(c, {
      dossierId: file.dossierId, costingId: file.costingId, category: "OPS", beneficiary: "A. Holder",
      disbursementMethod: "CASH", isCashAdvance, actor,
      lines: [{ costing_line_id: line.costing_line_id, dictionary_item_id: item, label: line.label, qty: 1, unit_cost: total, is_disbursement: line.is_disbursement }],
    });
    const id = request.cash_request_id;
    for (const to of ["SUBMITTED", "VALIDATED", "APPROVED"]) await svc.requests.transition(c, { id, to, entityId: ENTITY, actor });
    for (const amount of parts) await svc.requests.disburse(c, { id, amount, entryDate: today, treasuryAccountId: from.treasury_account_id, actor });
    return id;
  }

  const newSupplier = async () => (await one(
    `INSERT INTO supplier_master (name, legal_name, entity_id, registration_status, verification_status, avl_status)
     VALUES ($1, $1, $2, 'ACTIVE', 'VERIFIED', 'APPROVED') RETURNING supplier_id`,
    [`Example Supplies ${tag}${Math.random()}`, ENTITY],
  )).supplier_id;
  /** A supplier's invoice typed in Payables for one charge of the file. */
  const entered = async (file, item, price, { vat = 0, supplierRef = null, supplierId = null, currency = "XAF", ...line } = {}) => svc.bills.createDraft(c, {
    currency,
    entityId: ENTITY, supplierId: supplierId || (await newSupplier()), dossierId: file.dossierId, noPoReason: "CARRIER_CREDIT", dueOn: today, invoiceDate: today, supplierRef, actor,
    lines: [{ dictionary_item_id: item, label: "Billed", qty: 1, unit_price: price, vat_amount: vat, ...line }],
  });
  /** Posted, with the cost it puts on the file. */
  async function posted({ supplier_invoice_id: id }) {
    await svc.bills.post(c, { supplierInvoiceId: id, entryDate: today, actor });
    await svc.costsIn.run(c, { entity_ref: `supplier_invoice:${id}` });
  }

  /** The supplier's bill for the port, posted for no budget line, and the cost it leaves for a person to place. */
  async function portBill(file) {
    await posted(await entered(file, port, 50000, { vat: 9625, not_budgeted: true }));
    const { unaccounted } = await svc.sheet.sheetFor(c, file.step);
    return unaccounted[0].cost_entry_id;
  }

  async function receiptOn(file, item) {
    const { doc_id: docId } = await one(
      "INSERT INTO document_vault (storage_path, doc_type, status, dossier_id) VALUES ('test://receipt', 'RECEIPT', 'VERIFIED', $1) RETURNING doc_id", [file.dossierId]);
    return svc.sheet.attachDocument(c, { ...file.step, costingLineId: file.lineOf(item).costing_line_id, docId });
  }
  const settle = async (file, returned = {}) => {
    await svc.sheet.submit(c, file.step);
    return svc.sheet.settle(c, { ...file.step, returned: Object.fromEntries(Object.entries(returned).map(([item, n]) => [file.lineOf(item).costing_line_id, n])) });
  };
  /** What went out on a request, was spent and came back, its instalments together. */
  const figures = async (id) => {
    const r = await one(
      `SELECT SUM(ra.amount) AS paid, SUM(ra.justified_amount) AS spent, SUM(ra.returned_amount) AS back
         FROM cash_request_payment p JOIN regie_advance ra USING (regie_advance_id) WHERE p.cash_request_id = $1`, [id]);
    return [r.paid, r.spent, r.back].map(Number);
  };

  const [REQUEST, COST] = ["dictionary.proof_missing.cash_request", "dictionary.proof_missing.cost_entry"];
  const needsReceipt = (item) => c.query("UPDATE dictionary_item SET receipt_requirement = 'ALWAYS_REQUIRED' WHERE dictionary_item_id = $1", [item]);
  /** The open reminders about a charge. */
  const flagsOn = async (item) => (await c.query(
    "SELECT rule_key, message, subject_user_id FROM compliance_flag WHERE dictionary_item_id = $1 AND resolved_at IS NULL ORDER BY rule_key", [item])).rows;
  /** What the morning check would raise about it. */
  const missingOn = async (item, rule) =>
    (await require("../../src/modules/vault/compliance_flag/compliance_flag.repo").scan(c, rule)).filter((f) => f.dictionary_item_id === item).map((f) => f.message);

  const type = (file, item, actual_ttc) =>
    svc.sheet.patchLine(c, { ...file.step, costingLineId: file.lineOf(item).costing_line_id, fields: { actual_ttc } });
  const putOn = (file, item, costEntryId) =>
    svc.sheet.mapUnaccounted(c, { ...file.step, costEntryId, costingLineId: file.lineOf(item).costing_line_id });
  const balance = async (code) =>
    Number((await one("SELECT COALESCE(SUM(debit - credit), 0) AS n FROM journal_line WHERE account_code = $1", [code])).n);
  /** The same in francs, for an account that also holds amounts of another currency. */
  const inFrancs = async (code) =>
    Number((await one("SELECT COALESCE(SUM(debit_base - credit_base), 0) AS n FROM journal_line WHERE account_code = $1", [code])).n);
  const statusOf = async (id) => (await one("SELECT status FROM cash_request WHERE cash_request_id = $1", [id])).status;

  beforeAll(async () => {
    const { Pool } = require("pg");
    require("../../src/shared/db/pg-date-types").applyDateTypeParsers();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    await companyDay.read(c);
    today = companyDay.day(0);
    const at = (p) => require(`../../src/modules/${p}`);
    svc = {
      requests: at("costing/cash_request/cash_request.service"), costings: at("costing/costing/costing.service"),
      sheet: at("costing/dossier_reconciliation/dossier_reconciliation.service"), bills: at("procurement/supplier_invoice/supplier_invoice.service"),
      costs: at("costing/cost_tracking/cost_tracking.service"), treasury: at("master/treasury_account/treasury_account.service"),
      advances: at("costing/regie/regie.service"),
      costsIn: require("../../src/orchestration/handlers/supplier-invoice-posted-cost-entry"),
    };
    // Approving is signing (28 Sep 2026): pinned by its own suite, as the chains are by theirs.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    noBrowser();
    await raw.query("UPDATE workflow SET is_active = false");

    const { user_id: custodian } = await one(
      "INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Till custodian', 'x') RETURNING user_id", [`recon-cash-${Date.now()}@example.test`],
    );
    const account = async (code, label, extra = {}) => svc.treasury.create(c, {
      entityId: ENTITY, categoryId: (await one("SELECT treasury_category_id FROM treasury_category WHERE code = $1", [code])).treasury_category_id,
      actor, label: `${label} ${tag}`, currency: "XAF", opening_balance: 5000000, opening_date: today, ...extra,
    });
    Object.assign(bank, await account("BANK", "Reconciliation bank"));
    Object.assign(till, await account("PETTY_CASH", "Reconciliation till", { opening_balance: 500000, float_limit: 200000, custodian_user_id: custodian }));

    pass = await charge("Pass", "EXPENSE", ["6051", null]);
    port = await charge("Port", "DISBURSEMENT", ["4731", null]);
    truck = await charge("Truck", "DISBURSEMENT", ["4731", null]);
  }, 60000);

  afterAll(async () => {
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("nothing is written before money moves; then one day goes on every line that cost something", () => isolated(async () => {
    const file = await newFile();
    const { costing_line_id: passLine } = file.lineOf(pass);
    const write = () => svc.sheet.patchLine(c, { ...file.step, costingLineId: passLine, fields: { actual_ttc: 25000 } });
    expect((await svc.sheet.sheetFor(c, file.step)).nothing_paid).toBe(true);
    await expect(write()).rejects.toMatchObject({ code: "NOTHING_PAID_YET" });
    expect((await svc.sheet.sheetFor(c, file.step)).reconciliation_id).toBeNull();

    // A supplier's bill alone is something to reconcile.
    const billed = await newFile();
    await portBill(billed);
    expect((await svc.sheet.sheetFor(c, billed.step)).nothing_paid).toBe(false);

    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    await write();
    const sheet = await svc.sheet.sameDay(c, { ...file.step, spentOn: "2026-12-30" });
    const day = (item) => sheet.lines.find((l) => l.dictionary_item_id === item).spent_on;
    expect(String(day(pass))).toContain("2026-12-30");
    expect(day(truck)).toBeNull();
  }));

  test("the holder answers for the cash alone, and what comes back is in the till", () => isolated(async () => {
    const file = await newFile();
    const advance = await paid(file, pass, [20000, 10000], { isCashAdvance: true, from: till });
    const transfer = await paid(file, truck, [40000], { isCashAdvance: false, from: bank });
    await putOn(file, port, await portBill(file));

    // Nobody has typed anything: what is known, and the cash offered as spent.
    const offered = await svc.sheet.sheetFor(c, file.step);
    expect(offered.lines.map((l) => [l.label, l.actual_ttc, l.advanced, l.recorded_ttc, l.outstanding, l.spent_on])).toEqual([
      ["Gate pass", 30000, 30000, 0, 0, today],
      ["Port", 59625, 0, 59625, 0, null],
      ["Truck", 40000, 0, 0, 0, today],
    ]);

    // 8,000 of the cash was not spent. A bill of 59,625 does not hide it.
    const typed = await type(file, pass, 22000);
    expect(typed.totals.outstanding).toBe(8000);
    expect(typed.grades.accountability).toMatchObject({ key: "OUTSTANDING", amount: 8000 });

    const [tillBefore, heldBefore, passedOnBefore, expenseBefore] = [await balance(till.coa_code), await balance("5811"), await balance("4731"), await balance("6051")];
    expect(typed.receipt_missing).toBe(true);
    await expect(svc.sheet.submit(c, file.step)).rejects.toMatchObject({ code: "SUBMISSION_BLOCKED", message: "Attach at least one receipt for the cash that was spent." });
    expect((await receiptOn(file, pass)).receipt_missing).toBe(false);
    const settled = await settle(file, { [pass]: 8000 });
    expect(settled.status).toBe("SETTLED");
    expect(settled.totals.outstanding).toBe(0);
    // Its statement is printed, filed and kept with this settlement.
    expect(settled.settlements[0].statement_doc_id).toEqual(expect.any(String));

    expect((await balance(till.coa_code)) - tillBefore).toBe(8000);
    expect((await balance("6051")) - expenseBefore).toBe(22000);
    // The advance paid for the gate pass: nothing of it is a disbursement.
    expect((await balance("4731")) - passedOnBefore).toBe(0);
    // Both instalments are closed: 30,000 went out, 22,000 spent and 8,000 back.
    expect((await balance("5811")) - heldBefore).toBe(-30000);
    expect(await figures(advance)).toEqual([30000, 22000, 8000]);
    expect([await statusOf(advance), await statusOf(transfer)]).toEqual(["JUSTIFIED", "JUSTIFIED"]);

    // The file carries each cost once.
    const costs = await svc.costs.listByDossier(c, file.dossierId, {});
    expect(costs.map((r) => Number(r.amount)).sort((a, b) => b - a)).toEqual([59625, 40000, 22000]);
  }));

  test("what the holder spent above their cash is said on the sheet, and the books hold the cash alone", () => isolated(async () => {
    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    const typed = await svc.sheet.patchLine(c, { ...file.step, costingLineId: file.lineOf(pass).costing_line_id, fields: { actual_ttc: 31500, variance_reason: "One more day at the gate" } });
    expect(typed.grades.accountability.key).toBe("ACCOUNTED");
    expect(typed.totals.spent_above_cash).toBe(1500);
    await receiptOn(file, pass);
    const before = await balance("5811");
    const settled = await settle(file);
    expect(settled.totals.spent_above_cash).toBe(1500);
    expect((await balance("5811")) - before).toBe(-30000);
  }));

  test("what no payment request covers is said on the sheet and before settling, and is what the books do not hold", () => isolated(async () => {
    const file = await newFile();
    // What left the till and the bank, and nobody answers for any more.
    const gone = async () => -(await balance(till.coa_code)) - (await balance(bank.coa_code)) - (await balance("5811"));
    const before = await gone();
    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    await paid(file, port, [20000], { isCashAdvance: false, from: bank });
    const spent = { [pass]: 31500, [port]: 20700, [truck]: 41000 };
    for (const [item, amount] of Object.entries(spent)) {
      await svc.sheet.patchLine(c, { ...file.step, costingLineId: file.lineOf(item).costing_line_id, fields: { actual_ttc: amount, variance_reason: "More than planned", spent_on: today } });
      await receiptOn(file, item);
    }
    // 700 over the transfer, and the whole truck, which nobody asked to be paid.
    const said = { spent_above_cash: 1500, spent_unpaid: 41700 };
    expect((await svc.sheet.sheetFor(c, file.step)).totals).toMatchObject(said);
    expect(await svc.sheet.settlePreview(c, { ...file.step, returned: {} })).toMatchObject(said);
    const settled = await settle(file);
    expect(settled.totals).toMatchObject(said);
    expect(settled.totals.actual_ttc - ((await gone()) - before)).toBe(said.spent_above_cash + said.spent_unpaid);
  }));

  test("a file budgeted in euros is settled in euros, and its costs, the books and the till are in francs", () => isolated(async () => {
    const file = await newFile({ currency: "EUR", prices: [300, 500, 400] });
    const advance = await paid(file, pass, [300], { isCashAdvance: true, from: till }); // 196,787 francs left the till
    await putOn(file, port, await portBill(file)); // a bill of 59,625 francs
    const sheet = await type(file, pass, 200);
    expect(sheet.currency).toBe("EUR");
    expect(sheet.lines.map((l) => [l.label, l.actual_ttc, l.advanced, l.outstanding])).toEqual([
      ["Gate pass", 200, 300, 100], ["Port", 90.9, 0, 0], ["Truck", 0, 0, 0],
    ]);
    await receiptOn(file, pass);

    const [tillBefore, expenseBefore] = [await balance(till.coa_code), await inFrancs("6051")];
    const heldBefore = await inFrancs("5811");
    await settle(file, { [pass]: 100 });
    expect((await balance(till.coa_code)) - tillBefore).toBe(65596);
    expect((await inFrancs("6051")) - expenseBefore).toBe(131191);
    expect((await inFrancs("5811")) - heldBefore).toBe(-196787);
    expect(await figures(advance)).toEqual([300, 200, 100]);
    const costs = await svc.costs.listByDossier(c, file.dossierId, {});
    expect(costs.map((r) => Number(r.amount)).sort((a, b) => b - a)).toEqual([131191, 59625]);
  }));

  test("a request paid in two parts waits while one of them is not accounted for", () => isolated(async () => {
    const file = await newFile();
    const advance = await paid(file, pass, [20000, 10000], { isCashAdvance: true, from: till });
    await type(file, pass, 22000);
    await receiptOn(file, pass);
    // Finance settles without the 8,000 back: the holder still owes it.
    await settle(file);
    expect(await statusOf(advance)).toBe("DISBURSED");
    expect(await figures(advance)).toEqual([30000, 22000, 0]);
  }));

  test("who still has cash to account for is said before settling, and is what the settlement leaves open", () => isolated(async () => {
    const file = await newFile();
    const holder = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Ama Example', 'x') RETURNING user_id", [`holder-${tag}@example.test`]);
    const advance = await paid(file, pass, [20000, 10000], { isCashAdvance: true, from: till });
    await c.query("UPDATE regie_advance SET holder_user_id = $2 WHERE regie_advance_id IN (SELECT regie_advance_id FROM cash_request_payment WHERE cash_request_id = $1)", [advance, holder.user_id]);
    await paid(file, truck, [40000], { isCashAdvance: false, from: bank });
    await type(file, pass, 12000);
    await type(file, truck, 35000);
    await receiptOn(file, pass);

    const { doc_number: number } = await one("SELECT doc_number FROM cash_request WHERE cash_request_id = $1", [advance]);
    const left = async (back) => {
      const { held, unheld, currency } = await svc.sheet.settlePreview(c, { ...file.step, returned: { [file.lineOf(pass).costing_line_id]: back } });
      return [currency, held.map((h) => [h.holder_name, h.cash_request_ref, h.amount]), unheld];
    };
    // 18,000 of the cash and 5,000 of the transfer are not explained.
    expect(await left(0)).toEqual(["XAF", [["Ama Example", number, 18000]], 5000]);
    expect(await left(18000)).toEqual(["XAF", [], 5000]);
    const before = await balance(till.coa_code);
    expect(await left(11000)).toEqual(["XAF", [["Ama Example", number, 7000]], 5000]);
    expect(await balance(till.coa_code)).toBe(before);

    await settle(file, { [pass]: 11000 });
    expect(await figures(advance)).toEqual([30000, 12000, 11000]);
    expect(await statusOf(advance)).toBe("DISBURSED");
    const news = await one("SELECT payload FROM event_log WHERE event_type_key = 'reconciliation.settled' ORDER BY created_at DESC LIMIT 1");
    expect(news.payload).toMatchObject({ outstanding_ttc: 12000, currency: "XAF" });
  }));

  test("two people held cash: the one who spent theirs is not asked for the other's", () => isolated(async () => {
    const file = await newFile();
    const early = await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    const late = await paid(file, truck, [40000], { isCashAdvance: true, from: till });
    await type(file, pass, 24000); // 6,000 not brought back
    await receiptOn(file, pass);
    const before = await balance("4731");
    await settle(file);
    expect([await figures(early), await figures(late)]).toEqual([[30000, 24000, 0], [40000, 40000, 0]]);
    expect([await statusOf(early), await statusOf(late)]).toEqual(["DISBURSED", "JUSTIFIED"]);
    expect((await balance("4731")) - before).toBe(40000);
  }));

  test("cash a holder already brought back is not taken in twice, and settling again adds only what is new", () => isolated(async () => {
    const file = await newFile();
    const id = await paid(file, pass, [20000], { isCashAdvance: true, from: till });
    const { regie_advance_id: advanceId } = await one("SELECT regie_advance_id FROM cash_request_payment WHERE cash_request_id = $1", [id]);
    await svc.advances.returnCash(c, { advanceId, amount: 5000, treasuryAccountId: till.treasury_account_id, entryDate: today, actor });
    await type(file, pass, 12000);
    await receiptOn(file, pass);
    const before = await balance(till.coa_code);
    // Less than what is already in the till: said, and nothing is written.
    await svc.sheet.submit(c, file.step);
    const refused = await svc.sheet.settle(c, { ...file.step, returned: { [file.lineOf(pass).costing_line_id]: 3000 } }).catch((e) => e);
    expect(refused).toMatchObject({ code: "REGIE_OVER_RETIRED", details: { returned_amount: 5000, return_target: 3000 } });
    expect(refused.message.replace(/\s/g, " ")).toMatch(/^5,000 XAF of payment request \S+ was already handed back, and this sheet now says 3,000 XAF\. Type at least what was already handed back\.$/);
    await svc.sheet.settle(c, { ...file.step, returned: { [file.lineOf(pass).costing_line_id]: 8000 } });
    expect((await balance(till.coa_code)) - before).toBe(3000);
    expect(await figures(id)).toEqual([20000, 12000, 8000]);

    // A second person takes cash for the same line, after the file is opened again.
    await svc.sheet.reopen(c, { ...file.step, reason: "One more pass" });
    const second = await paid(file, pass, [10000], { isCashAdvance: true, from: till });
    await type(file, pass, 18000);
    await settle(file, { [pass]: 12000 });
    expect([await figures(id), await figures(second)]).toEqual([[20000, 12000, 8000], [10000, 6000, 4000]]);
  }));

  test("a line corrected under what was already settled says so at once, and before the sheet leaves Operations", () => isolated(async () => {
    const file = await newFile();
    const id = await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    const other = await paid(file, truck, [40000], { isCashAdvance: true, from: till });
    await receiptOn(file, pass);
    expect((await settle(file)).under_books).toEqual([]);
    await svc.sheet.reopen(c, { ...file.step, reason: "A figure was wrong" });

    const { cash_request_ref: ref, ...said } = (await type(file, pass, 22000)).under_books[0];
    expect(said).toEqual({
      cash_request_id: id, justified: 30000, accounted: 22000, missing: 8000, costing_line_ids: [file.lineOf(pass).costing_line_id],
    });
    const refused = await svc.sheet.submit(c, file.step).catch((e) => e);
    expect(refused).toMatchObject({ code: "SUBMISSION_BLOCKED", details: { blockers: [{ kind: "BOOKS", costing_line_id: file.lineOf(pass).costing_line_id }] } });
    expect(refused.message.replace(/\s/g, " ")).toBe(
      `30,000 XAF of payment request ${ref} is already justified in the books, and this sheet now accounts for 22,000 XAF of it. What is in the books cannot be taken back here. `
        + "If the 8,000 XAF missing was spent on another line, add it there. If it came back in cash, put the amount back on its line and hand the cash to Finance: it goes into the books with the next cash count of the till.",
    );

    // Either way out is a real one: on the line it was spent on, or back where it was.
    const moved = await type(file, truck, 48000);
    expect([moved.under_books, moved.blockers.filter((b) => b.kind === "BOOKS")]).toEqual([[], []]);
    await type(file, truck, 40000);
    expect((await type(file, pass, 30000)).under_books).toEqual([]);
    await settle(file);
    expect([await figures(id), await figures(other)]).toEqual([[30000, 30000, 0], [40000, 40000, 0]]);
    // As the line promises: 8,000 put back in the till and counted there is in the books.
    const counts = require("../../src/modules/master/reconciliation/reconciliation.service");
    const before = await balance(till.coa_code);
    const { cash_count_id: cashCountId } = await counts.recordCashCount(c, {
      treasuryAccountId: till.treasury_account_id, countedOn: today, countedTotal: 500000 + before + 8000, varianceReason: "Cash brought back after the settlement", actor,
    });
    await counts.attestCashCount(c, { cashCountId, actor });
    await counts.approveCashCount(c, { cashCountId, actor });
    expect((await balance(till.coa_code)) - before).toBe(8000);
  }));

  test("more cash handed back than there was is said, not dropped", () => isolated(async () => {
    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    await receiptOn(file, pass);
    await svc.sheet.submit(c, file.step);
    await expect(svc.sheet.settle(c, { ...file.step, returned: { [file.lineOf(pass).costing_line_id]: 31000 } }))
      .rejects.toMatchObject({ code: "RETURN_TOO_HIGH", details: { too_much: 1000 } });
  }));

  test("a receipt on the sheet closes the payment request's reminder, and nothing asks for it again", () => isolated(async () => {
    await needsReceipt(pass);
    const reminders = async () => (await flagsOn(pass)).map(({ rule_key, message }) => ({ rule_key, message }));
    const missing = (rule) => missingOn(pass, rule);
    const asked = `Pass ${tag} (30,000\u00a0XAF) always requires a receipt, and none is attached yet.`;

    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    expect(await reminders()).toEqual([{ rule_key: REQUEST, message: asked }]);
    expect(await missing(REQUEST)).toEqual([asked]);

    const attached = await receiptOn(file, pass);
    expect([await reminders(), await missing(REQUEST)]).toEqual([[], []]);
    await settle(file);
    expect([await reminders(), await missing(REQUEST), await missing(COST)]).toEqual([[], [], []]);
    const cost = await one("SELECT proof_vault_id FROM cost_entry WHERE dossier_id = $1 AND dictionary_item_id = $2", [file.dossierId, pass]);
    expect(cost.proof_vault_id).toBe(attached.documents[0].doc_id);
  }));

  test("a cost nobody asked money for, settled without its paper, is on the compliance list, and Finance is not asked for it", () => isolated(async () => {
    await needsReceipt(truck);
    const finance = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, 'Finance', 'x') RETURNING user_id", [`recon-finance-${Date.now()}@example.test`]);
    const file = await newFile();
    // Money left for another line: nobody asked for this one's.
    await paid(file, pass, [30000], { isCashAdvance: false, from: bank });
    const settleAt = async (amount) => {
      await svc.sheet.patchLine(c, { ...file.step, costingLineId: file.lineOf(truck).costing_line_id, fields: { actual_ttc: amount, spent_on: today } });
      await svc.sheet.submit(c, file.step);
      await svc.sheet.settle(c, { ...file.step, actor: finance });
    };
    await settleAt(40000);
    expect((await flagsOn(truck)).map((f) => [f.rule_key, f.subject_user_id])).toEqual([[COST, null]]);

    // Settled lower afterwards: what is taken back is not a second cost to prove.
    await svc.sheet.reopen(c, { ...file.step, reason: "Typed too high" });
    await settleAt(35000);
    expect(await missingOn(truck, COST)).toHaveLength(1);
  }));

  test("a receipt attached first does not empty the line", () => isolated(async () => {
    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    const sheet = await receiptOn(file, pass);
    const line = sheet.lines.find((l) => l.dictionary_item_id === pass);
    expect([line.actual_ttc, line.actual_source, line.document_count]).toEqual([30000, "DERIVED", 1]);
  }));

  test("a bill put on a line somebody filled in: added when it was not counted, left when it can be", () => isolated(async () => {
    const actualOf = (sheet) => sheet.lines.find((l) => l.dictionary_item_id === port).actual_ttc;
    const counted = await newFile();
    const known = await portBill(counted);
    await type(counted, port, 59625);
    expect(actualOf(await putOn(counted, port, known))).toBe(59625);

    const cashOnly = await newFile();
    const late = await portBill(cashOnly);
    await type(cashOnly, port, 5000);
    expect(actualOf(await putOn(cashOnly, port, late))).toBe(64625);
  }));

  test("a supplier's invoice is for a budget line, and Payables refuses one a payment request covers", () => isolated(async () => {
    const file = await newFile();
    await posted(await entered(file, port, 50000, { vat: 9625 }));
    const sheet = await svc.sheet.sheetFor(c, file.step);
    expect([sheet.unaccounted, sheet.lines.find((l) => l.dictionary_item_id === port).recorded_ttc]).toEqual([[], 59625]);

    // 20,000 of the 30,000 budgeted went out in cash: 10,000 is left for an invoice.
    const request = await paid(file, pass, [20000], { isCashAdvance: true, from: till });
    const { doc_number: number } = await one("SELECT doc_number FROM cash_request WHERE cash_request_id = $1", [request]);
    const refused = await entered(file, pass, 15000).catch((e) => e);
    expect(refused).toMatchObject({ code: "BILL_LINE_COVERED", status: 409, details: { cash_request_id: request, cash_given: true, left: 10000, costing_line_id: file.lineOf(pass).costing_line_id } });
    expect(refused.message.replace(/\s/g, " ")).toContain(`is already covered by payment request ${number}, and only 10,000 XAF of its budget is left to invoice here`);
    const rest = await entered(file, pass, 10000);
    await expect(entered(file, pass, 500)).rejects.toMatchObject({ code: "BILL_LINE_COVERED" });
    await expect(svc.bills.updateDraft(c, { supplierInvoiceId: rest.supplier_invoice_id, lines: [{ dictionary_item_id: pass, label: "Billed", qty: 1, unit_price: 12000 }], actor })).rejects.toMatchObject({ code: "BILL_LINE_COVERED" });

    // Asked for in cash after the invoice was typed: it is refused when it is posted.
    const late = await entered(file, truck, 40000);
    await paid(file, truck, [40000], { isCashAdvance: false, from: bank });
    await expect(svc.bills.post(c, { supplierInvoiceId: late.supplier_invoice_id, entryDate: today, actor })).rejects.toMatchObject({ code: "BILL_LINE_COVERED" });
  }));

  test("a line its supplier already invoiced in Payables is not asked for in cash", () => isolated(async () => {
    const file = await newFile();
    const bill = await entered(file, truck, 25000);
    const ask = async (amount) => {
      const line = file.lineOf(truck);
      const { cash_request_id: id } = await svc.requests.createDraft(c, {
        dossierId: file.dossierId, costingId: file.costingId, category: "OPS", beneficiary: "A. Holder", disbursementMethod: "CASH", isCashAdvance: true, actor,
        lines: [{ costing_line_id: line.costing_line_id, dictionary_item_id: truck, label: line.label, qty: 1, unit_cost: amount, is_disbursement: true }],
      });
      return { id, send: (more = {}) => svc.requests.transition(c, { id, to: "SUBMITTED", entityId: ENTITY, actor, ...more }) };
    };

    // A draft owes nothing: the cash may still be asked first.
    await c.query("SAVEPOINT draft");
    await (await ask(40000)).send();
    await c.query("ROLLBACK TO SAVEPOINT draft");

    // 40 000 in the budget and 25 000 invoiced: 15 000 is left to ask for. No reason opens the rest.
    await posted(bill);
    const tooMuch = await ask(20000);
    await expect(tooMuch.send()).rejects.toMatchObject({ code: "LINE_ALREADY_BILLED", status: 409, details: { left: 15000, supplier_invoice_id: bill.supplier_invoice_id } });
    await expect(tooMuch.send({ overBudgetReason: "The truck waits" })).rejects.toMatchObject({ code: "LINE_ALREADY_BILLED", message: expect.stringContaining("only") });
    await (await ask(15000)).send();
    // The page says so before anybody is refused.
    const { doc_number: number } = await one("SELECT doc_number FROM supplier_invoice WHERE supplier_invoice_id = $1", [bill.supplier_invoice_id]);
    const { budget_control: said } = await svc.requests.get(c, tooMuch.id);
    expect(said.invoiced).toEqual([{ costing_line_id: file.lineOf(truck).costing_line_id, label: file.lineOf(truck).label, bill: number, supplier_invoice_id: bill.supplier_invoice_id, amount: 25000 }]);
    expect(said.remaining_before).toBe(said.budget_total - said.committed_elsewhere - 25000);

    // Loaded from the budget, the line comes with what the invoice leaves of it.
    const loaded = await newFile();
    await posted(await entered(loaded, truck, 40000));
    await posted(await entered(loaded, port, 10000));
    const { cash_request_id: id } = await svc.requests.createDraft(c, { dossierId: loaded.dossierId, costingId: loaded.costingId, category: "OPS", beneficiary: "A. Holder", disbursementMethod: "CASH", lines: [], actor });
    const { lines } = await svc.requests.importCostingLines(c, { id, actor });
    expect(lines.map((l) => [l.label, Number(l.budget_amount)])).toEqual([["Gate pass", 30000], ["Port", 49625]]);

    // A reversed invoice takes nothing.
    await c.query("UPDATE supplier_invoice SET status = 'REVERSED' WHERE supplier_invoice_id = $1", [bill.supplier_invoice_id]);
    await (await ask(25000)).send();
  }));

  test("the two lists are searched by what a row shows, and each total opens its own rows", () => isolated(async () => {
    const file = await newFile();
    const { user_id: holder } = await one("INSERT INTO app_user (email, full_name, password_hash) VALUES ($1, $2, 'x') RETURNING user_id", [`holder-${Date.now()}@example.test`, `Holder Example ${tag}`]);
    const id = await paid(file, pass, [10000, 20000], { isCashAdvance: true, from: till });
    await c.query("UPDATE regie_advance SET holder_user_id = $2 WHERE regie_advance_id IN (SELECT regie_advance_id FROM cash_request_payment WHERE cash_request_id = $1)", [id, holder]);
    const { ref: fileRef } = await one("SELECT ref FROM dossier WHERE dossier_id = $1", [file.dossierId]);
    const { doc_number: number } = await svc.requests.get(c, id);

    const found = async (q) => (await svc.requests.list(c, { q })).map((r) => r.cash_request_id);
    for (const q of [fileRef, number, number.toLowerCase()]) expect(await found(q)).toEqual([id]);
    expect(await found("100%")).toEqual([]);
    const counted = await svc.requests.kpis(c, { q: fileRef });
    expect([counted.total, counted.advances, counted.to_approve]).toEqual([1, 1, 0]);

    const advances = async (ask) => (await svc.advances.list(c, { today, ...ask })).map((r) => r.regie_advance_id);
    const both = await advances({ q: fileRef });
    expect(both).toHaveLength(2);
    for (const q of [`holder example ${tag}`, number]) expect((await advances({ q })).sort()).toEqual([...both].sort());
    const [first] = await svc.advances.list(c, { q: fileRef });
    expect(first).toMatchObject({ holder_name: `Holder Example ${tag}`, request_number: number, cash_request_id: id, dossier_ref: fileRef });
    expect(await svc.advances.get(c, first.regie_advance_id)).toMatchObject({ holder_name: `Holder Example ${tag}`, request_number: number, dossier_ref: fileRef, open_balance: first.open_balance });

    // One is past its days, the other has a week: each total counts the rows it opens.
    await c.query("UPDATE regie_advance SET issued_on = $2::date - 40, policy_window_days = 30 WHERE regie_advance_id = $1", [both[0], today]);
    await c.query("UPDATE regie_advance SET issued_on = $2::date, policy_window_days = 5 WHERE regie_advance_id = $1", [both[1], today]);
    const totals = await svc.advances.kpis(c, { today });
    for (const [stage, count] of [["open", totals.held_count], ["overdue", totals.overdue_count], ["due-week", totals.due_this_week_count], ["to-check", totals.to_check_count]])
      expect([stage, (await advances({ stage, limit: 200 })).length]).toEqual([stage, count]);
    expect(await advances({ stage: "overdue", q: fileRef })).toEqual([both[0]]);
    expect(await advances({ stage: "due-week", q: fileRef })).toEqual([both[1]]);
  }));

  test("Cost Tracking says what was paid out before anything is settled, and agrees with the file's page", () => isolated(async () => {
    const tracking = require("../../src/modules/costing/cost_tracking/cost_tracking.service");
    const file = await newFile();
    const read = async () => {
      const money = await tracking.fileMoney(c, { dossierId: file.dossierId });
      const [row] = await tracking.portfolio(c, { dossier_id: file.dossierId });
      expect(row.money).toEqual(money.totals);
      const line = (item) => { const l = money.lines.find((x) => x.costing_line_id === file.lineOf(item).costing_line_id); return [l.paid_out, l.spent, rules.round2(l.budget - l.left)]; };
      return { money, line, totals: [money.totals.paid_out, money.totals.spent, rules.round2(money.totals.budget - money.totals.left)], outside: money.outside };
    };
    const nowhere = { paid_out: 0, spent: 0 };
    expect((await read()).totals).toEqual([0, 0, 0]);

    await paid(file, pass, [20000, 5000], { isCashAdvance: true, from: till });
    let now = await read();
    expect([now.totals, now.line(pass), now.outside]).toEqual([[25000, 0, 25000], [25000, 0, 25000], nowhere]);

    // A receipt says what was spent, and a person's own figure goes over it.
    const { doc_id: docId } = await one("INSERT INTO document_vault (storage_path, doc_type, status, dossier_id) VALUES ('test://receipt', 'RECEIPT', 'VERIFIED', $1) RETURNING doc_id", [file.dossierId]);
    await svc.sheet.attachDocument(c, { ...file.step, costingLineId: file.lineOf(pass).costing_line_id, docId, amount: 18000 });
    expect((await read()).line(pass)).toEqual([25000, 18000, 25000]);
    await svc.sheet.patchLine(c, { ...file.step, costingLineId: file.lineOf(pass).costing_line_id, fields: { actual_ttc: 24000, spent_on: today } });
    expect((await read()).line(pass)).toEqual([25000, 24000, 25000]);

    // A supplier's invoice is spent when it is posted, and paid out when it is paid: once.
    const bill = await entered(file, port, 50000, { vat: 9625 });
    await posted(bill);
    // Our copy of it, filed under the record when it is posted, is called by its number and its supplier.
    const kept = await one("SELECT doc_id, storage_path FROM document_vault WHERE entity_ref = $1", [`supplier_invoice:${bill.supplier_invoice_id}`]);
    expect(kept.storage_path).toContain(bill.supplier_invoice_id);
    await svc.sheet.attachDocument(c, { ...file.step, costingLineId: file.lineOf(port).costing_line_id, docId: kept.doc_id });
    const { supplier_ref: number, supplier: whose } = await one("SELECT COALESCE(si.supplier_ref, si.doc_number) AS supplier_ref, s.name AS supplier FROM supplier_invoice si JOIN supplier_master s USING (supplier_id) WHERE si.supplier_invoice_id = $1", [bill.supplier_invoice_id]);
    const proofs = (await svc.sheet.sheetFor(c, file.step)).lines.flatMap((l) => l.documents.map((proof) => proof.name.en));
    expect(proofs.sort()).toEqual([`Supplier invoice ${number}, ${whose}`, "Supporting document"]);
    await svc.sheet.detachDocument(c, { ...file.step, costingLineId: file.lineOf(port).costing_line_id, docId: kept.doc_id });
    expect((await read()).line(port)).toEqual([0, 59625, 0]);
    const { prepareRequest } = require("../../src/modules/costing/cash_request/cash_request.prepare");
    const { cash_request_id: id } = await prepareRequest(c, { sourceKind: "SUPPLIER_INVOICE", sourceId: bill.supplier_invoice_id, entityRef: `supplier_invoice:${bill.supplier_invoice_id}`, enteredAs: "supplier_invoice.created", actor, inTransaction: true });
    for (const to of ["VALIDATED", "APPROVED"]) await svc.requests.transition(c, { id, to, entityId: ENTITY, actor });
    await svc.requests.disburse(c, { id, amount: 59625, entryDate: today, treasuryAccountId: bank.treasury_account_id, actor });
    now = await read();
    expect([now.line(port), now.totals, now.outside]).toEqual([[59625, 59625, 59625], [84625, 83625, 84625], nowhere]);

    // A cost on no budget line is spent on the file, and said apart.
    await posted(await entered(file, truck, 700, { not_budgeted: true }));
    now = await read();
    expect([now.totals, now.outside]).toEqual([[84625, 84325, 84625], { paid_out: 0, spent: 700 }]);
  }));

  test("a charge the costing does not hold is said to be in no budget, and waits for a person", () => isolated(async () => {
    const file = await newFile();
    const other = await charge("Extra", "EXPENSE", ["6051", null]);
    await expect(entered(file, other, 7000)).rejects.toMatchObject({ code: "COSTING_LINE_REQUIRED" });
    await posted(await entered(file, other, 7000, { not_budgeted: true }));
    expect((await svc.sheet.sheetFor(c, file.step)).unaccounted).toEqual([expect.objectContaining({ dictionary_item_id: other, amount: 7000 })]);
  }));

  test("a budget line its costing has since dropped reads as none on the invoice", () => isolated(async () => {
    const file = await newFile();
    const { supplier_invoice_id: id } = await entered(file, truck, 1000);
    const { listLines } = require("../../src/modules/procurement/supplier_invoice/supplier_invoice.repo");
    expect((await listLines(c, id)).map((l) => l.costing_line_id)).toEqual([file.lineOf(truck).costing_line_id]);
    await c.query("UPDATE supplier_invoice_line SET costing_line_id = gen_random_uuid() WHERE supplier_invoice_id = $1", [id]);
    expect((await listLines(c, id)).map((l) => l.costing_line_id)).toEqual([null]);
  }));

  /* 30,000 paid, and the supplier's invoice shows 4,843 of VAT in it. */
  test.each([["straight from an account", false], ["by a cash advance", true]])("the VAT of a supplier's invoice attached to what was paid %s is deducted once, and given back when it is taken off", (_how, isCashAdvance) => isolated(async () => {
    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance, from: isCashAdvance ? till : bank });
    const costingLineId = file.lineOf(pass).costing_line_id;
    const supplierId = await newSupplier();
    const { doc_id: docId } = await one(
      "INSERT INTO document_vault (storage_path, doc_type, status, dossier_id) VALUES ('test://invoice', 'COST_PROOF', 'VERIFIED', $1) RETURNING doc_id", [file.dossierId]);
    const start = [await balance("6051"), await balance("4452")];
    const moved = async () => [rules.round2((await balance("6051")) - start[0]), rules.round2((await balance("4452")) - start[1])];
    const carried = async () => Number((await one("SELECT SUM(CASE WHEN category = 'reconciliation_reversal' THEN -amount ELSE amount END) AS n FROM cost_entry WHERE dossier_id = $1", [file.dossierId])).n);
    const settleIt = async () => { await svc.sheet.submit(c, file.step); await svc.sheet.settle(c, file.step); };
    const again = async () => { await svc.sheet.reopen(c, { ...file.step, reason: "Opened again" }); };

    await svc.sheet.attachDocument(c, { ...file.step, costingLineId, docId, amount: 30000, invoice: { supplier_id: supplierId, supplier_ref: `F-${tag}`, invoice_date: today, vat_amount: 4843 } });
    await settleIt();
    // A direct payment had put the 30,000 on the cost: its VAT leaves it.
    expect(await moved()).toEqual(isCashAdvance ? [25157, 4843] : [-4843, 4843]);
    expect(await carried()).toBe(25157);

    await again();
    const line = (await svc.sheet.sheetFor(c, file.step)).lines.find((l) => l.costing_line_id === costingLineId);
    expect([line.actual_ttc, line.posted_ttc]).toEqual([30000, 30000]);
    await settleIt();
    expect([await moved(), await carried()]).toEqual([isCashAdvance ? [25157, 4843] : [-4843, 4843], 25157]);

    // Not their invoice after all: the VAT was never ours to deduct.
    await again();
    await svc.sheet.detachDocument(c, { ...file.step, costingLineId, docId });
    await receiptOn(file, pass);
    await settleIt();
    expect([await moved(), await carried()]).toEqual([isCashAdvance ? [30000, 0] : [0, 0], 30000]);
  }));

  test("settled just after midnight, the cash comes back on the company's day, not on the day before", () => isolated(async () => {
    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance: true, from: till });
    await svc.sheet.patchLine(c, { ...file.step, costingLineId: file.lineOf(pass).costing_line_id, fields: { actual_ttc: 25000 } });
    await receiptOn(file, pass);
    companyDay.justAfterMidnight();
    try {
      await settle(file, { [pass]: 5000 });
    } finally {
      jest.useRealTimers();
    }
    const { rows } = await c.query(
      `SELECT je.entry_date::text AS day, jl.debit::float8 AS back FROM journal_line jl JOIN journal_entry je USING (entry_id)
        WHERE jl.account_code = $1 AND jl.debit = 5000 AND je.created_at = now()`, [till.coa_code]);
    expect(rows).toEqual([{ day: today, back: 5000 }]);
  }));

  test("an invoice in dollars that waits for its approval takes its budget line at the rate of its day", () => isolated(async () => {
    await c.query("INSERT INTO fx_rate_daily (base_code, quote_code, rate, as_of_date, source) VALUES ('USD','XAF',600,$1,'manual') ON CONFLICT (base_code, quote_code, as_of_date, source) DO UPDATE SET rate = 600", [today]);
    const file = await newFile();
    await entered(file, port, 50, { currency: "USD" });
    const line = (await svc.bills.budgetLines(c, { dossierId: file.dossierId })).find((l) => l.dictionary_item_id === port);
    expect([line.billed, line.left]).toEqual([30000, line.budget_ttc - 30000]);
  }));

  test("one supplier's invoice is the proof of a payment, or owed in Payables, never both", () => isolated(async () => {
    const file = await newFile();
    await paid(file, pass, [30000], { isCashAdvance: false, from: bank });
    const supplierId = await newSupplier();
    const attach = async (supplierRef, more = {}) => {
      const { doc_id: docId } = await one("INSERT INTO document_vault (storage_path, doc_type, status, dossier_id) VALUES ('test://invoice', 'COST_PROOF', 'VERIFIED', $1) RETURNING doc_id", [file.dossierId]);
      return svc.sheet.attachDocument(c, { ...file.step, costingLineId: file.lineOf(pass).costing_line_id, docId, invoice: { supplier_id: supplierId, supplier_ref: supplierRef, invoice_date: today, ...more } });
    };
    await entered(file, port, 50000, { supplierId, supplierRef: "INV 77" });
    await expect(attach("inv77")).rejects.toMatchObject({ code: "INVOICE_IN_PAYABLES" });
    const { documents } = await attach("INV 78", { vat_amount: 0 });
    expect(documents).toEqual([expect.objectContaining({ supplier_id: supplierId, supplier_ref: "INV 78", invoice_date: today })]);
    await expect(entered(file, truck, 100, { supplierId, supplierRef: "INV-78".replace("-", " ") })).rejects.toMatchObject({ code: "BILL_ALREADY_A_PROOF" });

    // The supplier was there twice, and the two are made one: the proof goes along.
    const kept = await newSupplier();
    await require("../../src/modules/master/party_merge/party_merge.service").executeMerge(c, { kind: "supplier", survivorId: kept, loserId: supplierId, actor });
    expect((await svc.sheet.sheetFor(c, file.step)).documents).toEqual([expect.objectContaining({ supplier_id: kept, supplier_ref: "INV 78" })]);
    await expect(entered(file, truck, 100, { supplierId: kept, supplierRef: "INV 78" })).rejects.toMatchObject({ code: "BILL_ALREADY_A_PROOF" });
  }));

  test("a day nobody knows is asked for before the sheet leaves Operations", () => isolated(async () => {
    const file = await newFile();
    await paid(file, truck, [40000], { isCashAdvance: false, from: bank }); // its day is known
    await type(file, pass, 5000);
    const refused = await svc.sheet.submit(c, file.step).catch((e) => e);
    expect(refused).toMatchObject({ code: "SUBMISSION_BLOCKED", message: "1 line needs the day its money left." });
  }));
});
