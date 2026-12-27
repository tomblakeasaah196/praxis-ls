"use strict";
/**
 * The VAT a charge starts with, against a real Postgres (row E2E-10, retest of
 * 22/12/2026: File Opening started at the 0% export rate on one environment and
 * at 19.25% on the other, whichever code the database returned first).
 *
 * Three sales codes are in force, as the seeds leave them: the standard rate
 * for services, the standard rate for goods, and the export rate.
 *
 * Everything is written inside a transaction that is rolled back.
 * Needs DATABASE_URL (search_path = the tenant schema) and TEST_ENTITY_ID, as
 * CI's `migrations` job sets them; skipped otherwise, per this directory.
 */
const crypto = require("crypto");

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;
const DAY = "2026-12-22";

d("the VAT a charge starts with (real Postgres)", () => {
  const ENTITY = process.env.TEST_ENTITY_ID;
  const salesVat = require("../../src/shared/finance/sales-vat");
  const costingRepo = require("../../src/modules/costing/costing/costing.repo");
  const dictionary = require("../../src/modules/master/financial_dictionary/financial_dictionary.repo");
  let pool;
  let c;
  let jurisdiction;
  let codes;

  /** One of our services, sold under `taxCodeId`'s rule (null: a rule that names none). */
  async function charge(label, taxCodeId, { serviceTypeId = null } = {}) {
    const { rows } = await c.query(
      `INSERT INTO dictionary_item (code, label_en, label_fr, direction, category, subcategory, unit_of_measure, is_disbursement, is_billable, is_active, currency)
       VALUES ($1, $2, $2, 'REVENUE', 'service', 'DOCUMENTATION', 'UNIT', false, true, true, 'XAF') RETURNING dictionary_item_id`,
      [`#V${crypto.randomBytes(2).toString("hex")}`, label],
    );
    const id = rows[0].dictionary_item_id;
    await c.query("INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id) VALUES ($1, 'sale', '4111', '7061', $2)", [id, taxCodeId]);
    if (serviceTypeId) await c.query("INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order) VALUES ($1, $2, 'BASIC', 1)", [serviceTypeId, id]);
    return id;
  }
  const register = (over = {}) => {
    const r = { regime: "REEL", registered_on: "2020-01-01", deregistered_on: null, is_active: true, ...over };
    return c.query(
      `INSERT INTO entity_tax_registration (entity_id, jurisdiction_id, country_code, tax_kind, regime, registered_on, deregistered_on, is_primary, is_active)
       VALUES ($1, $2, 'CM', 'VAT', $3, $4, $5, true, $6)`,
      [ENTITY, jurisdiction, r.regime, r.registered_on, r.deregistered_on, r.is_active],
    );
  };

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(async () => {
    await c.query("BEGIN");
    const { rows } = await c.query(
      `SELECT tc.tax_code_id, tc.code::text AS code, tc.jurisdiction_id
         FROM tax_code tc JOIN tax_jurisdiction j ON j.jurisdiction_id = tc.jurisdiction_id
        WHERE j.country_code = 'CM' AND tc.kind = 'VAT' AND tc.effective_to IS NULL`,
    );
    codes = Object.fromEntries(rows.map((r) => [r.code, r.tax_code_id]));
    jurisdiction = rows[0].jurisdiction_id;
    await c.query("DELETE FROM entity_tax_registration WHERE entity_id = $1", [ENTITY]);
  });
  afterEach(async () => {
    await c.query("ROLLBACK");
  });

  test("the company's rate is the standard one for services, whatever else is in force", async () => {
    await register();
    expect(await salesVat.companySalesVat(c, { entityId: ENTITY, onDate: DAY })).toEqual({
      charged: true, regime: "REEL", tax_code_id: codes.TVA_STD, code: "TVA_STD", rate_percent: 19.25,
    });
  });

  test("a registration nobody has entered yet does not turn VAT off; the franchise regime and an ended one do", async () => {
    expect(await salesVat.companySalesVat(c, { entityId: ENTITY, onDate: DAY })).toMatchObject({ charged: true, code: "TVA_STD" });
    await register({ regime: "FRANCHISE" });
    expect(await salesVat.companySalesVat(c, { entityId: ENTITY, onDate: DAY })).toMatchObject({ charged: false, tax_code_id: null });
    await c.query("DELETE FROM entity_tax_registration WHERE entity_id = $1", [ENTITY]);
    await register({ deregistered_on: "2026-06-30" });
    expect(await salesVat.companySalesVat(c, { entityId: ENTITY, onDate: DAY })).toMatchObject({ charged: false, tax_code_id: null });
    // Priced for a day when it was still registered, it charged VAT.
    expect(await salesVat.companySalesVat(c, { entityId: ENTITY, onDate: "2026-03-01" })).toMatchObject({ charged: true, code: "TVA_STD" });
  });

  test("a deal with no company named yet is priced for the main one", async () => {
    const main = await require("../../src/modules/master/corporate_entity/corporate_entity.repo").mainEntityId(c);
    expect(await salesVat.companySalesVat(c, { onDate: DAY })).toEqual(await salesVat.companySalesVat(c, { entityId: main, onDate: DAY }));
  });

  test("Suggest Charges reads each charge's own rule, in the version in force on the day", async () => {
    const service = (await c.query("SELECT service_type_id FROM service_type LIMIT 1")).rows[0].service_type_id;
    const standard = await charge("Own standard rate", codes.TVA_STD, { serviceTypeId: service });
    const exported = await charge("Own export rate", codes.TVA_EXPORT, { serviceTypeId: service });
    const silent = await charge("No rate of its own", null, { serviceTypeId: service });
    const read = async (onDate) =>
      Object.fromEntries((await costingRepo.tieredItems(c, { serviceTypeId: service, tier: "FULL", onDate })).map((r) => [r.dictionary_item_id, r]));

    const now = await read(DAY);
    expect(now[standard]).toMatchObject({ sale_tax_code_id: codes.TVA_STD, sale_tax_code: "TVA_STD" });
    expect(now[exported]).toMatchObject({ sale_tax_code_id: codes.TVA_EXPORT, sale_tax_code: "TVA_EXPORT" });
    expect(now[silent].sale_tax_code_id).toBeNull();
    const company = await salesVat.companySalesVat(c, { entityId: ENTITY, onDate: DAY });
    expect(salesVat.vatOf(now[silent], company).tax_code_id).toBe(codes.TVA_STD);

    // A Finance Law changes the rate: a new row of the same code. The rule still
    // names the old one, and the charge follows the new rate from that day.
    await c.query("UPDATE tax_code SET effective_to = '2026-12-31' WHERE tax_code_id = $1", [codes.TVA_STD]);
    const { rows } = await c.query(
      `INSERT INTO tax_code (jurisdiction_id, code, kind, rate_percent, base_rule, applies_to, effective_from)
       SELECT jurisdiction_id, code, kind, 17.5, base_rule, applies_to, '2027-01-01' FROM tax_code WHERE tax_code_id = $1 RETURNING tax_code_id`,
      [codes.TVA_STD],
    );
    expect(Number((await read(DAY))[standard].sale_tax_rate_percent)).toBe(19.25);
    expect((await read("2027-01-15"))[standard]).toMatchObject({ sale_tax_code_id: rows[0].tax_code_id, sale_tax_code: "TVA_STD" });
  });

  test("the charge search offers the same VAT, so a line picked by hand starts right too", async () => {
    const name = `Export papers ${crypto.randomBytes(3).toString("hex")}`;
    const id = await charge(name, codes.TVA_EXPORT);
    const hit = (await dictionary.searchItems(c, { q: name, limit: 5 })).find((r) => r.dictionary_item_id === id);
    expect(hit).toMatchObject({ sale_tax_code_id: codes.TVA_EXPORT, sale_tax_code: "TVA_EXPORT" });
  });

  /*
   * The VAT column of a document is an amount on every line, and it adds up to
   * the VAT under it (owner, 23/12/2026). Both are worked out from each line's
   * own rate: one company rate over every coded line charged an export at 19.25%.
   */
  const printedVat = (rec) => {
    const { withVat } = require("../../src/services/documents/templates/vat-amounts");
    return withVat(rec.data.lines, { total: rec.data.totals.vat_total, decimals: 0 }).map((l) => l.vat);
  };

  test("a quotation charges each line its own rate, and prints what it charges", async () => {
    const quotations = require("../../src/modules/commercial/quotation/quotation.service");
    const template = require("../../src/modules/documents/template/template.service");
    const q = await quotations.createDraft(c, {
      data: {
        entity_id: ENTITY,
        lines: [
          { label: "Handling", qty: 2, unit_price: 100000, tax_code_id: codes.TVA_STD },
          { label: "Export papers", qty: 1, unit_price: 500000, tax_code_id: codes.TVA_EXPORT },
          { label: "Not taxed", qty: 1, unit_price: 40000, tax_code_id: null },
          { label: "Duties", qty: 1, unit_price: 300000, is_disbursement: true },
          // No word about its VAT: it starts at the standard rate, never silently without (15855).
          { label: "Storage", qty: 1, unit_price: 200000 },
        ],
      },
      actor: {},
    });
    expect([Number(q.total_ht), Number(q.total_ttc)]).toEqual([1240000, 1317000]);
    const rec = await template.loadRecord(c, "QUOTATION", q.quotation_id);
    expect(rec.data.totals.vat_total).toBe(77000);
    expect(printedVat(rec)).toEqual([38500, 0, 0, 0, 38500]);
  });

  test("an invoice draft prints the totals and the VAT it will be posted with", async () => {
    const invoices = require("../../src/modules/finance/final_invoice/final_invoice.service");
    const template = require("../../src/modules/documents/template/template.service");
    const standard = await charge("Invoiced at the standard rate", codes.TVA_STD);
    const exported = await charge("Invoiced for export", codes.TVA_EXPORT);
    const draft = await invoices.createDraftCore(c, {
      entityId: ENTITY,
      // No tax code on either line: each starts at its charge's own.
      lines: [
        { dictionary_item_id: standard, label: "Handling", qty: 2, unit_price: 100000 },
        { dictionary_item_id: exported, label: "Export papers", qty: 1, unit_price: 500000 },
      ],
      actor: {},
    });
    const rec = await template.loadRecord(c, "FINAL_INVOICE", draft.invoice_id);
    const posted = (await invoices.previewTotals(c, { invoiceId: draft.invoice_id })).totals;
    expect(rec.data.totals).toEqual({ service_ht: 700000, disbursement_total: 0, vat_total: 38500, total_ttc: 738500 });
    expect([posted.tax_total, posted.total]).toEqual([38500, 738500]);
    expect(printedVat(rec)).toEqual([38500, 0]);
  });
});
