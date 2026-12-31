"use strict";

/**
 * The price typed for a family, from the worksheet to the ledger, against a
 * real Postgres (launch review, QUO-07).
 *
 *   1. TO THE FRANC: the family bills the price typed, on the quotation, its
 *      list, its Margin tab, the paper, the invoice, the ledger and the credit
 *      note, whatever the quantity of its lines.
 *   2. KEPT ON THE FAMILY: a line added, a new version, a change of currency and
 *      a save from a tab that never heard of it keep the price typed.
 *   3. REFUSED, WITH THE FAMILY'S NAME, when its services have two rates of VAT,
 *      or when it does not cover what we pay for the client. Nothing is saved.
 *   4. HOW MANY OF THE FAMILY, and the price for one typed with it, read alike on
 *      the quotation, its next version, the pro forma and the invoice made from it.
 *   5. A charge the company has retired goes on no new line (QUO-03).
 *
 * Everything happens inside one transaction that is rolled back. Runs only with
 * DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID (an entity
 * with its journals and an OPEN period covering today), as CI's `migrations`
 * job sets them; skipped otherwise, like every suite in this directory.
 */

const { nested } = require("./helpers/nested-transaction");
const { settled, explained } = require("./helpers/settled-file");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

d("the price typed for a family (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const today = new Date().toISOString().slice(0, 10);
  const tag = `${Date.now()}`.slice(-7);
  const actor = { user_id: null };
  const { quotation: shared } = require("@praxis/shared");
  const at = (p) => require(`../../src/modules/${p}`);
  const quotations = at("commercial/quotation/quotation.service");
  const sending = at("commercial/quotation/quotation.send");
  const invoices = at("finance/final_invoice/final_invoice.service");
  const credits = at("finance/credit_note/credit_note.service");
  const template = at("documents/template/template.service");

  // Made up on the document, so no dictionary has it.
  const FAMILY = `Family ${tag}`;
  const KEY = `custom:family ${tag}`;
  const PRICED = { family_billing: { [KEY]: "PRICE" } };
  /** 200,000 paid for the client; what is left of the price is shared over the services. */
  const PRICE = 1000001;

  let pool;
  let raw;
  let c;
  let sold; // our own service, taxed
  let port; // paid for the client
  let freight; // retired, paid for the client
  let freightNow; // the service that took its place
  let vat;
  let zero;

  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];

  async function isolated(fn) {
    await raw.query("SAVEPOINT one_case");
    try {
      await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_case");
    }
  }

  /** A write taken back afterwards, as a request that fails is: these services join the suite's own transaction. */
  async function undone(fn) {
    await raw.query("SAVEPOINT one_write");
    try {
      return await fn();
    } finally {
      await raw.query("ROLLBACK TO SAVEPOINT one_write");
    }
  }

  async function charge(code, name, direction, { rule = null, group = null, active = true } = {}) {
    const passedOn = direction === "DISBURSEMENT";
    const { dictionary_item_id: id } = await one(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency, sibling_group)
       VALUES ($1, $2, $2, $3, 'service', 'DOCUMENTATION', 'UNIT', $4, true, $5, 'XAF', $6) RETURNING dictionary_item_id`,
      [`#${code}${tag}`, `${name} ${tag}`, direction, passedOn, active, group],
    );
    if (rule) {
      await c.query(
        "INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement) VALUES ($1, 'sale', '4111', $2, $3, $4)",
        [id, rule.credit, rule.tax || null, passedOn],
      );
    }
    return id;
  }

  const service = (over = {}) => ({ dictionary_item_id: sold, label: "Agency", qty: 1, unit_price: 0, is_disbursement: false, tax_code_id: vat, client_heading: FAMILY, ...over });
  const dues = () => ({ dictionary_item_id: port, label: "Port dues", qty: 1, unit_cost: 200000, unit_price: 200000, is_disbursement: true, client_heading: FAMILY });
  /** One charge with a cost, one nobody costed, one sold by the kilo, and one paid for the client. */
  const LINES = () => [service({ label: "File", unit_cost: 60000 }), service({ label: "Storage" }), service({ label: "Per kilo", qty: 12500, unit_cost: 4.8 }), dues()];

  async function draft(over = {}) {
    const n = `${tag}${Math.floor(Math.random() * 1e6)}`;
    const { client_id: clientId } = await one(
      "INSERT INTO client_master (name, legal_name, name_norm, ref, registration_status, payment_terms_days) VALUES ($1,$1,lower($1),$2,'DRAFT',30) RETURNING client_id",
      [`Example Imports ${n}`, `C-${n}`],
    );
    const { dossier_id: dossierId } = await one("INSERT INTO dossier (ref, entity_id, client_id, status) VALUES ($1,$2,$3,'OPEN') RETURNING dossier_id", [`F-${n}`, ENTITY, clientId]);
    await settled(c, dossierId);
    return quotations.createDraft(c, {
      data: { entity_id: ENTITY, client_id: clientId, dossier_id: dossierId, currency: "XAF", lines: LINES(), ...PRICED, family_prices: { [KEY]: PRICE }, ...over }, actor,
    });
  }
  const amounts = (q) => q.lines.map((l) => Number(l.line_ht));
  const sum = (list) => list.reduce((a, x) => a + x, 0);
  const save = (id, patch, lines = null) => quotations.updateDraft(c, { id, patch, lines, actor });
  /** The lines as the worksheet sends them back. */
  const sent = (q) => q.lines.map((l) => ({
    dictionary_item_id: l.dictionary_item_id, label: l.label, qty: Number(l.qty), unit_price: Number(l.unit_price), unit_cost: l.unit_cost === null ? null : Number(l.unit_cost),
    supplier_vat_amount: null, is_disbursement: l.is_disbursement, tax_code_id: l.tax_code_id, client_heading: l.client_heading,
  }));

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    raw = await pool.connect();
    await raw.query("BEGIN");
    c = nested(raw);
    // Who approves what is the workflow suites' subject; this one is about the figures.
    jest.spyOn(at("vault/document_signature/signing-proof.service"), "settle")
      .mockResolvedValue({ assurance: "AES_PASSKEY", otpChallengeId: null, passkeyCredentialId: "integration-test" });
    await raw.query("UPDATE workflow SET is_active = false");
    // Our signature on it has its own suite (quotation-to-signed.test.js).
    await raw.query("UPDATE feature_state SET state = 'off' WHERE feature_key = 'signatures'");
    const code = async (name) => (await one(
      "SELECT tc.tax_code_id FROM tax_code tc JOIN tax_jurisdiction j USING (jurisdiction_id) WHERE j.country_code = 'CM' AND tc.code = $1 AND tc.effective_to IS NULL", [name],
    )).tax_code_id;
    vat = await code("TVA_STD");
    zero = (await one("SELECT tax_code_id FROM tax_code WHERE kind = 'VAT' AND rate_percent = 0 AND effective_to IS NULL LIMIT 1")).tax_code_id;
    sold = await charge("AG", "Agency", "REVENUE", { rule: { credit: "7061", tax: vat } });
    port = await charge("PD", "Port dues", "DISBURSEMENT", { rule: { credit: "4731" } });
    const { g } = await one("SELECT gen_random_uuid() AS g");
    freight = await charge("FO", "Air freight", "DISBURSEMENT", { group: g, active: false, rule: { credit: "4731" } });
    freightNow = await charge("FN", "Air freight", "REVENUE", { group: g, rule: { credit: "7061", tax: zero } });
  }, 60000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (raw) {
      await raw.query("ROLLBACK");
      raw.release();
    }
    if (pool) await pool.end();
  });

  test("the quotation, its margin, the paper, the invoice, the ledger and the credit note hold the price typed, to the franc", () => isolated(async () => {
    const q = await draft();
    // 800,001 for three services at an average cost of 60,000: a third each.
    expect(amounts(q)).toEqual([266667, 266667, 266667, 200000]);
    expect(Number(q.total_ht)).toBe(PRICE);
    expect(q.family_prices).toEqual({ [KEY]: PRICE });
    // The price for one kilo has two decimals; 12,500 of them are not the share.
    const kilo = q.lines[2];
    expect(Number(kilo.qty) * Number(kilo.unit_price)).not.toBe(Number(kilo.line_ht));

    // The Margin tab's rule and the list say the same.
    const figures = shared.figuresOf(q.lines, { decimals: 0 });
    expect(figures).toMatchObject({ price: PRICE, cost: 320000, margin: PRICE - 320000 });
    const page = await quotations.listPage(c, { client_id: q.client_id, figures: "1" }, { canSeeFinancials: true, canSeeMargins: true });
    expect(page.rows[0].figures).toMatchObject({ price: figures.price, cost: figures.cost, margin: figures.margin, percent: figures.percent });

    const id = q.quotation_id;
    await quotations.submitForApproval(c, { id, actor });
    await quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [id]), entityId: ENTITY, actor });
    await quotations.accept(c, { id, actor });
    const total = Number((await quotations.get(c, id)).total_ttc);
    const { invoice_id: invoiceId } = await quotations.convert(c, { id, actor });
    const invoice = await invoices.get(c, invoiceId);
    expect(amounts(invoice)).toEqual(amounts(q));

    // Saved again from the invoice's own screen, a line nobody changed keeps its amount.
    const asSent = invoice.lines.map((l) => ({ dictionary_item_id: l.dictionary_item_id, label: l.label, qty: Number(l.qty), unit_price: Number(l.unit_price), is_disbursement: l.is_disbursement, tax_code_id: l.tax_code_id, client_heading: l.client_heading }));
    expect(amounts(await invoices.updateDraft(c, { invoiceId, lines: asSent, actor }))).toEqual(amounts(q));
    // One whose quantity changed is worked out like any other.
    const fewer = asSent.map((l, i) => (i === 2 ? { ...l, qty: 100 } : l));
    const changed = await undone(() => invoices.updateDraft(c, { invoiceId, lines: fewer, actor }));
    expect(amounts(changed)[2]).toBe(Math.round(100 * Number(kilo.unit_price)));

    const { posted } = await invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
    await c.query("SET CONSTRAINTS ALL IMMEDIATE");
    await c.query("SET CONSTRAINTS ALL DEFERRED");
    expect(Number(posted.invoice.total_ttc)).toBe(total);
    const { rows: legs } = await c.query("SELECT account_code, SUM(credit)::numeric AS credit FROM journal_line WHERE entry_id = $1 AND credit > 0 GROUP BY 1 ORDER BY 1", [posted.invoice.entry_id]);
    const by = Object.fromEntries(legs.map((l) => [l.account_code, Number(l.credit)]));
    expect([by["7061"], by["4731"], sum(Object.values(by))]).toEqual([800001, 200000, total]);

    for (const [kind, recordId] of [["QUOTATION", id], ["FINAL_INVOICE", invoiceId]]) {
      const { data } = await template.loadRecord(c, kind, recordId);
      expect([kind, sum(data.lines.map((l) => Number(l.amount))), Number(data.totals.total_ttc)]).toEqual([kind, PRICE, total]);
    }
    const note = await credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: invoiceId, lines: [{ dictionary_item_id: sold, label: "Per kilo", amount: 266667 }], actor });
    expect(Number((await credits.post(c, { creditNoteId: note.invoice_id, entryDate: today, actor })).totals.subtotal_ht)).toBe(266667);
  }));

  test("a line added, a new version and another currency keep the price typed", () => isolated(async () => {
    const q = await draft();
    const more = await save(q.quotation_id, { family_prices: { [KEY]: PRICE } }, [...sent(q), service({ label: "Late charge", unit_cost: 60000 })]);
    expect(Number(more.total_ht)).toBe(PRICE);
    // 800,001 for four services at the same cost, and the port dues as they were.
    expect(amounts(more)).toEqual([200000, 200001, 200000, 200000, 200000]);

    await c.query("UPDATE quotation SET status = 'SENT' WHERE quotation_id = $1", [q.quotation_id]);
    const next = await sending.revise(c, { id: q.quotation_id, actor });
    expect(next.family_prices).toEqual({ [KEY]: PRICE });
    expect(amounts(next)).toEqual(amounts(more));

    // The figures stay as typed: nothing is converted.
    const euros = await save(next.quotation_id, { currency: "EUR" });
    expect([euros.family_prices[KEY], Number(euros.total_ht)]).toEqual([PRICE, PRICE]);
  }));

  test("how many of the family and the price for one are on the quotation, its next version, the pro forma and the invoice, and not on a credit note", () => isolated(async () => {
    const { priceRows } = require("../helpers/printed-paper");
    const row = async (docType, recordId) => {
      const { html } = await template.documentSheet(c, { docType, recordId, language: "en" });
      const { label, qty, unit, amount } = priceRows(html).find((r) => r.label === FAMILY);
      return { label, qty, unit, amount };
    };
    // Four containers at 300,000 of cost, sold at 400,000 each with a fee inside.
    const lines = [service({ label: "Transport", qty: 4, unit_cost: 300000 }), service({ label: "Fee", unit_cost: 20000 })];
    const units = { [KEY]: { qty: 4, unit_price: 400000 } };
    const q = await draft({ lines, family_prices: { [KEY]: 1600000 }, family_units: units });
    const id = q.quotation_id;
    const as = { label: FAMILY, qty: 4, unit: 400000, amount: 1600000 };
    expect(q.family_units).toEqual(units);
    expect(await row("QUOTATION", id)).toEqual(as);
    // Untyped, its lines count different things: one, at the total.
    await undone(async () => {
      await save(id, { family_units: {} });
      expect(await row("QUOTATION", id)).toEqual({ ...as, qty: 1, unit: 1600000 });
    });
    // A save that does not name them leaves them.
    expect((await save(id, { notes: "Thank you" })).family_units).toEqual(units);
    await undone(async () => {
      await c.query("UPDATE quotation SET status = 'SENT' WHERE quotation_id = $1", [id]);
      expect((await sending.revise(c, { id, actor })).family_units).toEqual(units);
    });

    await quotations.submitForApproval(c, { id, actor });
    await quotations.issue(c, { before: await one("SELECT * FROM quotation WHERE quotation_id = $1", [id]), entityId: ENTITY, actor });
    await quotations.accept(c, { id, actor });
    expect(await row("PRO_FORMA", id)).toEqual(as);
    const { invoice_id: invoiceId } = await quotations.convert(c, { id, actor });
    expect((await one("SELECT family_units FROM invoice WHERE invoice_id = $1", [invoiceId])).family_units).toEqual(units);
    expect(await row("FINAL_INVOICE", invoiceId)).toEqual(as);

    await invoices.submit(c, { invoiceId: await explained(c, invoiceId), entryDate: today, actor });
    const note = await credits.createDraft(c, { entityId: ENTITY, reversesInvoiceId: invoiceId, lines: [{ dictionary_item_id: sold, label: "Fee", amount: 100000 }], actor });
    expect(await row("CREDIT_NOTE", note.invoice_id)).toEqual({ label: FAMILY, qty: 1, unit: 100000, amount: 100000 });
  }));

  test("a tab that never heard of family prices leaves them, or says what the family is sold at now", () => isolated(async () => {
    const q = await draft();
    const untouched = await save(q.quotation_id, { ...PRICED }, sent(q));
    expect(untouched.family_prices).toEqual({ [KEY]: PRICE });
    expect(Number(untouched.total_ht)).toBe(PRICE);
    const priced = sent(q).map((l, i) => (l.is_disbursement ? l : { ...l, qty: 1, unit_price: [300000, 100000, 50000][i] }));
    const typed = await save(q.quotation_id, { ...PRICED }, priced);
    expect(typed.family_prices).toEqual({ [KEY]: 650000 });
    expect(Number(typed.total_ht)).toBe(650000);
    // A text saved on its own (the assistant's way) changes no figure.
    expect((await save(q.quotation_id, { notes: "Thank you" })).family_prices).toEqual({ [KEY]: 650000 });
  }));

  test("shown line by line again, the lines keep the prices they were given and the family has none", () => isolated(async () => {
    const q = await draft({ lines: [service({ unit_cost: 60000 }), service({ label: "Storage", unit_cost: 20000 }), dues()] });
    const open = await save(q.quotation_id, { family_billing: { [KEY]: "LINES" } }, sent(q));
    expect(open.family_prices).toEqual({});
    expect(open.lines.map((l) => Number(l.unit_price))).toEqual([600001, 200000, 200000]);
    expect(Number(open.total_ht)).toBe(PRICE);
    // Another price, sent on its own, is shared at once.
    const back = await save(q.quotation_id, { ...PRICED, family_prices: { [KEY]: 280000 } });
    expect(amounts(back)).toEqual([60000, 20000, 200000]);
  }));

  test("two rates of VAT, or a price below what we pay for the client, are refused by the family's name, and nothing is saved", () => isolated(async () => {
    const q = await draft();
    const mixed = [...sent(q), service({ label: "Export", unit_cost: 60000, tax_code_id: zero })];
    await expect(undone(() => save(q.quotation_id, { family_prices: { [KEY]: PRICE } }, mixed))).rejects.toMatchObject({
      code: "FAMILY_PRICE_REFUSED", status: 422, message: `Check the price of ${FAMILY}. These services have different VAT. Type a price on each.`, details: { family: KEY, reason: "DIFFERENT_VAT" },
    });
    await expect(undone(() => save(q.quotation_id, { family_prices: { [KEY]: 199999 } }))).rejects.toMatchObject({ code: "FAMILY_PRICE_REFUSED", details: { reason: "BELOW_PASSED_ON" } });
    const kept = await quotations.get(c, q.quotation_id);
    expect([kept.lines.length, Number(kept.total_ht), kept.family_prices]).toEqual([4, PRICE, { [KEY]: PRICE }]);
  }));

  test("a retired charge stays on the draft that names it, and goes on no new line", () => isolated(async () => {
    const q = await draft({ lines: [service({ unit_cost: 60000 })], family_billing: {}, family_prices: {} });
    const old = { dictionary_item_id: freight, label: `Air freight ${tag}`, qty: 1, unit_cost: 500000, unit_price: 500000, is_disbursement: true };
    await expect(save(q.quotation_id, {}, [...sent(q), old])).rejects.toMatchObject({ code: "CHARGE_RETIRED", status: 422 });
    await c.query("INSERT INTO quotation_line (quotation_id, dictionary_item_id, label, qty, unit_cost, unit_price, is_disbursement, line_no) VALUES ($1, $2, $3, 1, 500000, 500000, true, 2)", [q.quotation_id, freight, old.label]);
    expect((await save(q.quotation_id, {}, [...sent(q), old])).lines).toHaveLength(2);
  }));

  test("a costing that still names the retired freight is quoted as our own service, at its VAT", () => isolated(async () => {
    const q = await draft({ lines: [], family_billing: {}, family_prices: {} });
    const { costing_id: costingId } = await one(
      "INSERT INTO costing (dossier_id, currency, status) VALUES ($1, 'XAF', 'APPROVED_LOCKED') RETURNING costing_id", [q.dossier_id],
    );
    await c.query("INSERT INTO costing_line (costing_id, dictionary_item_id, label, qty, unit_cost, is_disbursement, line_no) VALUES ($1, $2, $3, 2, 500000, true, 1)", [costingId, freight, `Air freight ${tag}`]);
    const made = await quotations.createFromCosting(c, { costingId, actor });
    expect(made.lines).toHaveLength(1);
    expect(made.lines[0]).toMatchObject({ dictionary_item_id: freightNow, label: `Air freight ${tag}`, is_disbursement: false, tax_code_id: zero, cost_from_costing: true });
    expect([Number(made.lines[0].unit_cost), Number(made.lines[0].unit_price)]).toEqual([500000, 500000]);
    // A cost typed over the costing's is no longer the costing's.
    const typed = await save(made.quotation_id, {}, [{ ...sent(made)[0], unit_cost: 450000 }]);
    expect(typed.lines[0].cost_from_costing).toBe(false);
  }));
});
