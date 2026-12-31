"use strict";

/**
 * What a costing says we pay reaches the quotation, the invoice and the ledger
 * in full, against a real Postgres (QUO-04, QUO-05; retest E2E-43, E2E-75).
 *
 * On 22/12/2026 a costing of 8,341,537.50, of which 1,336,912.50 was the VAT
 * suppliers charge us on what we pay for the client, became a quotation of
 * 7,243,125: the client was asked for less than the work costs, and the Margin
 * tab said all was well. The figures below are that costing's. A charge paid
 * for the client is billed at what it cost us, supplier VAT included, with no
 * margin and no VAT of ours on top (owner, 22/12/2026). In whole francs since
 * 24/12/2026 (E2E-83): the VAT on Port Charges is 855,663, not 855,662.50.
 *
 *   1. AT ZERO MARGIN a quotation is its costing's total before our VAT, to the franc, and
 *      priced, it is above its cost by the margin on our own service alone.
 *   2. LOCKED AT COST: any other price is refused by the server, not hidden by
 *      a screen.
 *   3. NEVER BILLED: an own cost, and a charge whose Billable is off, are left
 *      out and named, still count as our cost, and cannot be put back by hand.
 *   4. ACCEPTED, the invoice bills the same figures and posts them: our service
 *      to revenue, what we paid for the client to its own account.
 *   5. The rule and its two SQL twins agree, on every charge in the catalogue.
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const fs = require("fs");
const path = require("path");
const { nested } = require("./helpers/nested-transaction");
const { settled, explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const MIGRATION = path.resolve(__dirname, "..", "..", "migrations", "tenant", "15775_supplier_vat_on_a_quoted_line.sql");
const STARTS_BILLED = path.resolve(__dirname, "..", "..", "migrations", "seeds", "90999995_dictionary_passed_on_charges_billed.sql");

d("supplier VAT from the costing to the ledger (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const { lineMoney, quotation: shared } = require("@praxis/shared");
  const costings = require("../../src/modules/costing/costing/costing.service");
  const quotations = require("../../src/modules/commercial/quotation/quotation.service");
  const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
  const creditNotes = require("../../src/modules/finance/credit_note/credit_note.service");
  const { lineAmountSql, lineCostSql, billedSql } = require("../../src/shared/finance/line-money.sql");

  let pool;
  let raw;
  let c;
  let vat; // the standard sales rate, 19.25 %
  let agency; // our own service
  let port; // paid for the client
  let handling; // paid for the client
  let truck; // our own cost: what we pay to deliver a service
  let stamp; // paid for the client, and never billed: Billable is off

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  /** Each test leaves nothing behind for the next. */
  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A catalogue charge, with the rule its sale posts under when a client is billed for it. */
  async function charge(name, direction, { billable = true, credit = null, taxCodeId = null } = {}) {
    const passedOn = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, $5, true, 'XAF') RETURNING dictionary_item_id`,
      [`#S${name.slice(0, 2).toUpperCase()}${tag}`, name, direction, passedOn, billable],
    );
    await c.query(
      "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, $2, $3, $4, $5, $6)",
      direction === "EXPENSE" ? [id, "purchase", "6222", "4011", null, false] : [id, "sale", "4111", credit, taxCodeId, passedOn],
    );
    return id;
  }

  async function newFile() {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one(
      "INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id",
      [`F-${n}`, ENTITY, clientId],
    );
    await settled(c, dossierId);
    return { clientId, dossierId };
  }

  /** The costing of 22/12/2026: 50,000 of our own, 6,945,000 paid for the client and the VAT on it. */
  const COSTED = () => [
    { dictionary_item_id: agency, label: "Agency Fees", qty: 1, unit_cost: 50000, is_disbursement: false, tax_code_id: vat },
    { dictionary_item_id: port, label: "Port Charges", qty: 1, unit_cost: 4445000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
    { dictionary_item_id: handling, label: "Handling", qty: 2, unit_cost: 1250000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
  ];

  /** An approved costing on its own file. Who approves it is the chain's own suite. */
  async function costed(extra = []) {
    const file = await newFile();
    const costing = await costings.createDraft(c, { data: { dossier_id: file.dossierId, lines: [...COSTED(), ...extra] }, actor });
    await c.query("UPDATE costing SET status = 'APPROVED_LOCKED' WHERE costing_id = $1", [costing.costing_id]);
    return { ...file, costing: await costings.get(c, costing.costing_id) };
  }

  /** A quotation's lines as the worksheet sends them back, `change` applied to each. */
  const asSent = (q, change = () => ({})) =>
    q.lines.map((l) => {
      const line = {
        dictionary_item_id: l.dictionary_item_id, label: l.label, qty: Number(l.qty), unit_cost: Number(l.unit_cost), unit_price: Number(l.unit_price),
        supplier_vat_amount: l.supplier_vat_amount === null ? null : Number(l.supplier_vat_amount), is_disbursement: l.is_disbursement, tax_code_id: l.tax_code_id,
      };
      return { ...line, ...change(line) };
    });
  const priced = (price) => (l) => (l.dictionary_item_id === agency ? { unit_price: price } : {});

  /** What the list, the Margin tab and the approver read. */
  const figures = async (id) => {
    const { rows } = await quotations.listPage(c, { figures: "1", limit: "200" }, { canSeeFinancials: true, canSeeMargins: true });
    const { price, cost, margin } = rows.find((r) => r.quotation_id === id).figures;
    return { price, cost, margin };
  };
  const money = (q) => ({ ht: Number(q.total_ht), ttc: Number(q.total_ttc) });
  const refusal = async (promise) => {
    try {
      await promise;
    } catch (e) {
      return { code: e.code, status: e.status, message: e.message, lines: e.details && e.details.lines };
    }
    throw new Error("expected a refusal");
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    // Who approves what is the workflow suites' subject; this one is about the figures.
    jest.spyOn(require("../../src/modules/vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    ({ tax_code_id: vat } = await one(
      `SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.code = 'TVA_STD' AND tc.effective_to IS NULL`,
    ));
    agency = await charge("Agency Fees", "REVENUE", { credit: "7061", taxCodeId: vat });
    port = await charge("Port Charges", "DISBURSEMENT", { credit: "4731" });
    handling = await charge("Handling", "DISBURSEMENT", { credit: "4731" });
    truck = await charge("Truck Hire", "EXPENSE");
    stamp = await charge("Stamp Duty", "DISBURSEMENT", { credit: "4731", billable: false });
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("15775 runs again without changing anything", () => isolated(async () => {
    const sql = fs.readFileSync(MIGRATION, "utf8");
    await raw.query(sql);
    await raw.query(sql);
    const { rows } = await c.query(
      `SELECT table_name, column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND (column_name = 'supplier_vat_amount' OR (table_name = 'quotation' AND column_name = 'own_costs')) ORDER BY 1, 2`,
    );
    expect(rows.map((r) => `${r.table_name}.${r.column_name}`)).toEqual(["invoice_line.supplier_vat_amount", "quotation.own_costs", "quotation_line.supplier_vat_amount"]);
  }));

  test("a new company bills every cost it passes on, but the facility payment", () => isolated(async () => {
    const never = async () => (await one(
      `SELECT array_agg(code::text ORDER BY code) AS codes FROM dictionary_item
        WHERE direction = 'DISBURSEMENT' AND NOT is_billable AND code::text ~ '^#D[0-9]{3}$'`,
    )).codes;
    expect(await never()).toEqual(["#D151"]);
    // A charge the company renamed is its own: the starting data leaves its flag alone.
    await c.query("UPDATE dictionary_item SET is_billable = false WHERE code::text IN ('#D106', '#D084')");
    await c.query("UPDATE dictionary_item SET label_en = 'Stamps we pay ourselves' WHERE code::text = '#D106'");
    await c.query(fs.readFileSync(STARTS_BILLED, "utf8"));
    expect(await never()).toEqual(["#D106", "#D151"]);
  }));

  test("at zero margin a quotation is its costing's total and our VAT, and priced, it is above it by our own margin", () => isolated(async () => {
    const { costing } = await costed();
    expect(Number(costing.total_ttc)).toBe(8331913); // our 9,625 of VAT is the quotation's to add (16640)

    const before = await quotations.fromCostingPreview(c, { costingId: costing.costing_id });
    expect(before.totals).toEqual({ total_ht: 8331913, vat_total: 9625, total_ttc: 8341538 });

    const q = await quotations.createFromCosting(c, { costingId: costing.costing_id, actor });
    expect(money(q)).toEqual({ ht: Number(costing.total_ttc), ttc: 8341538 });
    expect(q.lines.map((l) => [l.label, Number(l.unit_price), Number(l.unit_cost), l.supplier_vat_amount === null ? null : Number(l.supplier_vat_amount), l.tax_code_id])).toEqual([
      ["Agency Fees", 50000, 50000, null, vat],
      ["Port Charges", 4445000, 4445000, 855663, null],
      ["Handling", 1250000, 1250000, 481250, null],
    ]);
    // The supplier's VAT is on both sides: it makes no profit and hides no loss.
    expect(await figures(q.quotation_id)).toEqual({ price: 8331913, cost: 8331913, margin: 0 });

    const sold = await quotations.updateDraft(c, { id: q.quotation_id, lines: asSent(q, priced(250000)), actor });
    // 7,243,125 on 22/12/2026, below the 8,341,538 it costs.
    expect(money(sold)).toEqual({ ht: 8531913, ttc: 8580038 });
    expect(await figures(q.quotation_id)).toEqual({ price: 8531913, cost: 8331913, margin: 200000 });
    // One VAT line of ours, and the total adds up to the lines.
    expect(money(sold).ttc - money(sold).ht).toBe(250000 * 0.1925);
    expect(shared.figuresOf(sold.lines, { ownCost: sold.own_cost_total, decimals: 0 })).toMatchObject(await figures(q.quotation_id));
  }));

  test("what we pay for the client is priced at its cost, and the server refuses anything else", () => isolated(async () => {
    const { costing } = await costed();
    const q = await quotations.createFromCosting(c, { costingId: costing.costing_id, actor });
    const dearer = asSent(q, (l) => (l.dictionary_item_id === port ? { unit_price: 5000000 } : {}));

    const no = await refusal(quotations.updateDraft(c, { id: q.quotation_id, lines: dearer, actor }));
    expect(no).toMatchObject({ code: "PRICE_NOT_AT_COST", status: 422, lines: [{ line_no: 2, label: "Port Charges", cost: 4445000, price: 5000000 }] });
    expect(no.message).toMatch(/Port Charges costs 4,445,000\sXAF and is priced at 5,000,000\sXAF/);
    // Nothing was saved: the draft still says what it said.
    expect(money(await quotations.get(c, q.quotation_id))).toEqual({ ht: 8331913, ttc: 8341538 });
    // A box ticked by hand does not open the door: the charge says what it is.
    expect((await refusal(quotations.updateDraft(c, { id: q.quotation_id, lines: dearer.map((l) => ({ ...l, is_disbursement: false })), actor }))).code).toBe("PRICE_NOT_AT_COST");
    // Below its cost is refused like above it.
    const cheaper = asSent(q, (l) => (l.dictionary_item_id === handling ? { unit_price: 1 } : {}));
    expect((await refusal(quotations.updateDraft(c, { id: q.quotation_id, lines: cheaper, actor }))).lines).toEqual([{ line_no: 3, label: "Handling", cost: 1250000, price: 1 }]);

    // Typed by hand with one figure, that figure is its cost.
    const typed = await quotations.updateDraft(c, { id: q.quotation_id, lines: [{ dictionary_item_id: port, label: "Port Charges", qty: 3, unit_price: 1000, supplier_vat_amount: 577.5 }], actor });
    expect(typed.lines.map((l) => [Number(l.unit_price), Number(l.unit_cost), l.is_disbursement])).toEqual([[1000, 1000, true]]);
    expect(money(typed)).toEqual({ ht: 3578, ttc: 3578 });
  }));

  test("an own cost and a charge never billed are left out, named, and still our cost", () => isolated(async () => {
    const { costing } = await costed([
      { dictionary_item_id: truck, label: "Truck Hire", qty: 1, unit_cost: 80000, is_disbursement: false, tax_code_id: null },
      { dictionary_item_id: stamp, label: "Stamp Duty", qty: 1, unit_cost: 10000, is_disbursement: true, upstream_vat_rate_percent: 19.25 },
    ]);
    const q = await quotations.createFromCosting(c, { costingId: costing.costing_id, actor });
    expect(q.lines.map((l) => l.label)).toEqual(["Agency Fees", "Port Charges", "Handling"]);
    // Stamp duty counts with the VAT its supplier charged: nobody gives it back to us.
    expect(q.own_costs.map((o) => [o.label, Number(o.amount)])).toEqual([["Truck Hire", 80000], ["Stamp Duty", 11925]]);
    expect(Number(q.own_cost_total)).toBe(91925);
    expect(await figures(q.quotation_id)).toEqual({ price: 8331913, cost: 8423838, margin: -91925 });

    // Below its cost: a written reason first, and it covers what nobody is billed.
    expect(await refusal(quotations.submitForApproval(c, { id: q.quotation_id, actor }))).toMatchObject({ status: 422 });

    for (const [id, label] of [[truck, "Truck Hire"], [stamp, "Stamp Duty"]]) {
      const added = [...asSent(q), { dictionary_item_id: id, label, qty: 1, unit_price: 10000, unit_cost: 10000 }];
      const no = await refusal(quotations.updateDraft(c, { id: q.quotation_id, lines: added, actor }));
      expect(no).toMatchObject({ code: "CHARGE_NEVER_BILLED", status: 422, lines: [{ line_no: 4, label }] });
      expect(no.message).toBe(`${label} is not billed to clients. Remove it from this quotation. The costing still counts it as our cost.`);
    }

    // Billable switched off while the draft waited: it neither goes for approval nor out.
    await c.query("UPDATE dictionary_item SET is_billable = false WHERE dictionary_item_id = $1", [handling]);
    expect((await refusal(quotations.submitForApproval(c, { id: q.quotation_id, lossReason: "Priced thin on purpose", actor }))).code).toBe("CHARGE_NEVER_BILLED");
    expect((await refusal(quotations.issue(c, { before: await quotations.get(c, q.quotation_id), actor }))).code).toBe("CHARGE_NEVER_BILLED");
  }));

  test("accepted, the invoice bills the same figures and the ledger holds them", () => isolated(async () => {
    const { clientId, dossierId, costing } = await costed();
    const q = await quotations.createFromCosting(c, { costingId: costing.costing_id, actor });
    await quotations.updateDraft(c, { id: q.quotation_id, lines: asSent(q, priced(250000)), actor });
    await quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [q.quotation_id]), entityId: ENTITY, actor });
    await quotations.accept(c, { id: q.quotation_id, actor });
    // What was agreed is billed as agreed, whatever the catalogue says next.
    await c.query("UPDATE dictionary_item SET is_billable = false WHERE dictionary_item_id = $1", [handling]);

    // By hand, off the accepted quotation: the VAT forgotten, the invoice is not the one agreed.
    const lines = (await quotations.get(c, q.quotation_id)).lines.map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: Number(l.qty), unit_price: Number(l.unit_price), tax_code_id: l.tax_code_id }));
    expect((await refusal(invoices.createDraft(c, { entityId: ENTITY, clientId, dossierId, lines, actor }))).code).toBe("NOT_PRICED_BY_QUOTATION");

    const { invoice_id: invoiceId } = await quotations.convert(c, { id: q.quotation_id, actor });
    const draft = await invoices.get(c, invoiceId);
    expect(draft.lines.map((l) => [l.label, Number(l.line_ht), l.is_disbursement])).toEqual([["Agency Fees", 250000, false], ["Port Charges", 5300663, true], ["Handling", 2981250, true]]);

    const { posted } = await invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
    expect(Number(posted.invoice.total_ttc)).toBe(8580038);
    const own = (await one("SELECT coa_aux_account AS code FROM client_master WHERE client_id = $1", [clientId])).code;
    const { rows } = await c.query("SELECT account_code, SUM(debit)::numeric AS debit, SUM(credit)::numeric AS credit FROM journal_line WHERE entry_id = $1 GROUP BY 1 ORDER BY 1", [posted.invoice.entry_id]);
    expect(rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)])).toEqual([
      [own, 8580038, 0], ["4432", 0, 48125], ["4731", 0, 8281913], ["7061", 0, 250000],
    ]);
  }));

  test("on an invoice the charge says what it is, and nothing never billed goes on it", () => isolated(async () => {
    const { clientId, dossierId } = await newFile();
    const draft = (lines) => invoices.createDraft(c, { entityId: ENTITY, clientId, dossierId, lines, actor });
    // A service ticked as a disbursement would have carried no VAT, silently.
    const inv = await draft([
      { dictionary_item_id: agency, label: "Agency Fees", qty: 1, unit_price: 100000, is_disbursement: true },
      { dictionary_item_id: port, label: "Port Charges", qty: 2, unit_price: 20000, supplier_vat_amount: 7700 },
    ]);
    expect(inv.lines.map((l) => [l.is_disbursement, Number(l.line_ht), l.supplier_vat_amount === null ? null : Number(l.supplier_vat_amount)])).toEqual([[false, 100000, null], [true, 47700, 7700]]);
    for (const id of [truck, stamp]) {
      const no = await refusal(draft([{ dictionary_item_id: id, qty: 1, unit_price: 5000 }]));
      expect(no).toMatchObject({ code: "CHARGE_NEVER_BILLED", status: 422 });
      expect(no.message).toMatch(/Remove it from this invoice\./);
    }
    // What we pay ourselves often has a twin the client is billed: the refusal names it, never one that is not billed either.
    const { group } = await one("SELECT gen_random_uuid() AS group", []);
    await c.query("UPDATE dictionary_item SET sibling_group = $1 WHERE dictionary_item_id = ANY($2::uuid[])", [group, [truck, stamp, port]]);
    const named = await refusal(draft([{ dictionary_item_id: truck, qty: 1, unit_price: 5000 }]));
    expect(named.lines[0].billed_as).toEqual([{ label_en: "Port Charges", label_fr: "Port Charges" }]);
    // Finance corrects a figure on the draft: the line's nature stays the charge's.
    const edited = await invoices.updateDraft(c, { invoiceId: inv.invoice_id, lines: [{ dictionary_item_id: port, qty: 1, unit_price: 20000, supplier_vat_amount: 3850, is_disbursement: false }], actor });
    expect(edited.lines.map((l) => [l.is_disbursement, Number(l.line_ht)])).toEqual([[true, 23850]]);
  }));

  test("a credit note takes each charge back as it was billed", () => isolated(async () => {
    const { clientId, dossierId } = await newFile();
    const inv = await invoices.createDraft(c, { entityId: ENTITY, clientId, dossierId, lines: [{ dictionary_item_id: port, label: "Port Charges", qty: 2, unit_price: 20000, supplier_vat_amount: 7700 }], actor });
    await invoices.submit(c, { invoiceId: await explained(c, inv.invoice_id), entryDate: today, actor });
    const line = { dictionary_item_id: port, label: "Port Charges", amount: 47700, is_disbursement: false };
    // Called a service, it would have taken back a VAT the client was never charged.
    const note = await creditNotes.createDraft(c, { entityId: ENTITY, reversesInvoiceId: inv.invoice_id, lines: [line], actor });
    expect(note.lines.map((l) => [l.is_disbursement, Number(l.line_ht)])).toEqual([[true, 47700]]);
    const { entry, totals } = await creditNotes.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor });
    expect(Number(totals.total)).toBe(47700);
    const own = (await one("SELECT coa_aux_account AS code FROM client_master WHERE client_id = $1", [clientId])).code;
    const { rows } = await c.query("SELECT account_code, debit::numeric, credit::numeric FROM journal_line WHERE entry_id = $1 ORDER BY 1", [entry.entry_id]);
    expect(rows.map((r) => [r.account_code, Number(r.debit), Number(r.credit)])).toEqual([[own, 0, 47700], ["4731", 47700, 0]]);

    // Against no invoice, the catalogue says what the charge is.
    const alone = await creditNotes.createDraft(c, { entityId: ENTITY, clientId, dossierId, lines: [line, { ...line, dictionary_item_id: agency, is_disbursement: true }], actor });
    expect(alone.lines.map((l) => l.is_disbursement)).toEqual([true, false]);
  }));

  test("a line saved before the VAT was carried is worth what it was", () => isolated(async () => {
    const { clientId, dossierId } = await newFile();
    const q = await quotations.createDraft(c, {
      data: { entity_id: ENTITY, client_id: clientId, dossier_id: dossierId, valid_until: later, lines: [{ dictionary_item_id: port, label: "Port Charges", qty: 1, unit_price: 4445000, unit_cost: 4445000 }] },
      actor,
    });
    expect(q.lines[0].supplier_vat_amount).toBeNull();
    expect(money(q)).toEqual({ ht: 4445000, ttc: 4445000 });
    expect(await figures(q.quotation_id)).toEqual({ price: 4445000, cost: 4445000, margin: 0 });
  }));

  test("the rule and its SQL twins agree", async () => {
    // [currency, decimals, qty, price, cost, supplier's VAT, the amount it was saved with]
    const figuresIn = [
      ["XAF", 0, "1", "1000", "1000", "193", "1193"], ["XAF", 0, "3", "333.33", "333.33", null, "1000"], ["XAF", 0, "2.5", "17.77", "9.99", "1", "45"],
      ["XAF", 0, "0.333", "100000", null, "19250", "52550"], ["XAF", 0, "1", "0", "0", "0", "0"],
      ["EUR", 2, "3", "333.33", "333.33", "192.5", "1192.49"], ["EUR", 2, "2.5", "17.77", "9.99", "0.01", "44.44"],
      // Saved before a line kept its amount (15810): worked out as it was then, to the cent.
      ["EUR", 2, "3", "333.33", "333.33", "192.5", null], ["EUR", 2, "2.5", "17.77", "9.99", null, null],
    ];
    for (const [currency, decimals, qty, price, cost, supplierVat, amount] of figuresIn) {
      for (const passedOn of [true, false]) {
        const line = { is_disbursement: passedOn, qty, unit_price: price, unit_cost: cost, supplier_vat_amount: supplierVat, line_ht: amount };
        const row = await one(
          `SELECT ${lineAmountSql("t")} AS amount, ${lineCostSql("t", "t.currency")} AS cost
             FROM (SELECT $1::boolean AS is_disbursement, $2::numeric(18,4) AS qty, $3::numeric(18,2) AS unit_price, $4::numeric(18,2) AS unit_cost, $5::numeric(18,2) AS supplier_vat_amount, $6::numeric(18,2) AS line_ht, $7::text AS currency) t`,
          [passedOn, qty, price, cost, supplierVat, amount, currency],
        );
        expect([line, Number(row.amount), Number(row.cost)]).toEqual([line, lineMoney.lineAmount(line, decimals), lineMoney.lineCost(line, decimals)]);
      }
    }

    const { rows } = await c.query(`SELECT code, direction, is_disbursement, is_billable, ${billedSql("di")} AS billed FROM dictionary_item di`);
    expect(rows.length).toBeGreaterThan(100);
    expect(rows.filter((r) => r.billed === lineMoney.neverBilled(r)).map((r) => r.code)).toEqual([]);
    expect(new Set(rows.map((r) => r.billed)).size).toBe(2);
  });
});
