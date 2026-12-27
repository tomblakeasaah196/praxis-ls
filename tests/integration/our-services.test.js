"use strict";

/**
 * Customs clearance, inland freight and cargo pick-up are our own services,
 * against a real Postgres (COST-1, COST-2, COST-3, COST-8).
 *
 *   1. A COMPANY AT WORK, its lines still as seeded, gets our service and our
 *      own cost beside the line paid on behalf, once.
 *      Found by its names, whatever number the company's own list gave it.
 *   2. A LINE A COMPANY CHANGED is not touched.
 *   3. THE MONEY: our service is invoiced to 706 with VAT, the line at cost to
 *      4731 without; a subcontractor's bill on the service has an account.
 *   4. THE FAMILIES: Origin Charges first, Terminal Handling with the carrier.
 *
 * Everything happens in a transaction that is rolled back. Runs only with
 * DATABASE_URL and TEST_ENTITY_ID, as CI's `migrations` job sets them.
 */

const hasDb = !!process.env.DATABASE_URL && !!process.env.TEST_ENTITY_ID;
const d = hasDb ? describe : describe.skip;

/** The three charges by the number this company's own list gave them, found by their names in beforeAll. */
const CHARGES = {};
const NAMED = [
  { en: "Customs Clearance", sale: "7061", cost: "6271", costVat: null },
  { en: "Cargo Pick-Up", sale: "7063", cost: "6131", costVat: "TVA_INPUT_TRANSPORT" },
  { en: "Inland Freight", sale: "7061", cost: "6131", costVat: "TVA_INPUT_TRANSPORT" },
];

d("our own services (real Postgres)", () => {
  const determination = require("../../src/services/accounting/determination");
  const { purchaseRuleAccount } = require("../../src/modules/costing/cost_tracking/cost_tracking.repo");
  const today = new Date().toISOString().slice(0, 10);
  let pool;
  let c;

  const many = async (sql, params = []) => (await c.query(sql, params)).rows;
  const one = async (sql, params = []) => (await many(sql, params))[0];
  const run = () => many("SELECT * FROM dictionary_our_services()");
  const line = (name, direction) =>
    one("SELECT * FROM dictionary_item WHERE label_en = $1 AND direction = $2 AND is_active", [name, direction]);
  const rule = (id, context) =>
    one(
      `SELECT pr.debit_account, pr.credit_account, tc.code::text AS vat
         FROM posting_rule pr LEFT JOIN tax_code tc USING (tax_code_id)
        WHERE pr.dictionary_item_id = $1 AND pr.applies_context = $2`,
      [id, context],
    );
  const numberOf = (name) => Object.keys(CHARGES).find((code) => CHARGES[code].en === name);
  const linksOf = (id) => many("SELECT service_type_id, tier, sort_order FROM service_type_dictionary_item WHERE dictionary_item_id = $1 ORDER BY 1", [id]);

  const familyOf = async (name) =>
    (await one("SELECT r.code::text AS family FROM dictionary_item di JOIN dictionary_ref r ON r.ref_id = di.client_heading_ref_id WHERE di.label_en = $1 AND di.is_active", [name])).family;
  const fileUnder = (name, family) =>
    c.query("UPDATE dictionary_item SET client_heading_ref_id = (SELECT ref_id FROM dictionary_ref WHERE kind = 'CLIENT_HEADING' AND code = $2) WHERE label_en = $1", [name, family]);

  /** The three charges as they stood before: paid on behalf only, under the plain name. */
  async function asSeeded() {
    for (const [code, x] of Object.entries(CHARGES)) {
      const gone = "SELECT dictionary_item_id FROM dictionary_item WHERE direction IN ('REVENUE', 'EXPENSE') AND label_en IN ($1::text, $1::text || ' (Own Cost)')";
      for (const t of ["service_type_dictionary_item", "expense_rate"]) await c.query(`DELETE FROM ${t} WHERE dictionary_item_id IN (${gone})`, [x.en]);
      await c.query("UPDATE dictionary_item SET label_en = 'Set aside ' || code, label_fr = 'Set aside ' || code, is_active = false, sibling_group = NULL WHERE direction IN ('REVENUE', 'EXPENSE') AND label_en IN ($1::text, $1::text || ' (Own Cost)')", [x.en]);
      await c.query("UPDATE dictionary_item SET label_en = $2, label_fr = regexp_replace(label_fr, ' \\(pour compte client\\)$', '', 'i'), is_active = true, sibling_group = NULL WHERE code = $1", [code, x.en]);
    }
  }

  beforeAll(async () => {
    const { Pool } = require("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    c = await pool.connect();
    await c.query("SET search_path = live, public");
    for (const x of NAMED) {
      const { code } = await one("SELECT code::text AS code FROM dictionary_item WHERE direction = 'DISBURSEMENT' AND label_en IN ($1::text, $1::text || ' (Client Account)')", [x.en]);
      CHARGES[code] = x;
    }
  });
  afterAll(async () => {
    if (c) c.release();
    if (pool) await pool.end();
  });
  beforeEach(() => c.query("BEGIN"));
  afterEach(() => c.query("ROLLBACK"));

  test("the seeds left our service and our cost for each charge", async () => {
    for (const x of Object.values(CHARGES)) {
      const [sale, own] = [await line(x.en, "REVENUE"), await line(`${x.en} (Own Cost)`, "EXPENSE")];
      expect([sale, own].map((r) => r && [r.is_billable, r.is_disbursement])).toEqual([[true, false], [false, false]]);
      expect(sale.sibling_group).toBe(own.sibling_group);
    }
  });

  test("a line still as seeded gets its two versions, once, and keeps its own rules", async () => {
    await asSeeded();
    const old = await line("Customs Clearance", "DISBURSEMENT");
    await c.query("INSERT INTO expense_rate (dictionary_item_id, rate, currency, effective_from) VALUES ($1, 150000, 'XAF', '2026-01-01')", [old.dictionary_item_id]);
    const did = await run();
    expect(did.filter((r) => r.did === "LINE_ADDED")).toHaveLength(6);
    for (const [code, x] of Object.entries(CHARGES)) {
      const atCost = await one("SELECT * FROM dictionary_item WHERE code = $1", [code]);
      expect(atCost).toMatchObject({ label_en: `${x.en} (Client Account)`, direction: "DISBURSEMENT", is_active: true });
      expect(await rule(atCost.dictionary_item_id, "sale")).toEqual({ debit_account: "4111", credit_account: "4731", vat: null });
      const [sale, own] = [await line(x.en, "REVENUE"), await line(`${x.en} (Own Cost)`, "EXPENSE")];
      expect(await rule(sale.dictionary_item_id, "sale")).toEqual({ debit_account: "4111", credit_account: x.sale, vat: "TVA_STD" });
      expect(await rule(own.dictionary_item_id, "purchase")).toEqual({ debit_account: x.cost, credit_account: "4011", vat: x.costVat });
      expect(new Set([atCost, sale, own].map((r) => r.sibling_group)).size).toBe(1);
      expect(await linksOf(sale.dictionary_item_id)).toEqual(await linksOf(atCost.dictionary_item_id));
      // A subcontractor's bill recorded on the service finds the cost account.
      expect(await purchaseRuleAccount(c, sale.dictionary_item_id)).toBe(x.cost);
    }
    const clearance = await line("Customs Clearance", "REVENUE");
    const { code: family } = await one("SELECT code::text AS code FROM dictionary_ref WHERE ref_id = $1", [clearance.client_heading_ref_id]);
    expect(family).toBe("AGENCY_FEES");
    expect(await one("SELECT rate::float AS rate FROM expense_rate WHERE dictionary_item_id = $1", [clearance.dictionary_item_id])).toEqual({ rate: 150000 });

    expect((await run()).filter((r) => r.did !== "FAMILY_SET")).toEqual([]);
  });

  test("a company whose list gave the charges other numbers gets the same", async () => {
    await asSeeded();
    let n = 900;
    for (const code of Object.keys(CHARGES)) await c.query("UPDATE dictionary_item SET code = $2 WHERE code = $1", [code, `#D${++n}`]);
    // Capitals are not another name either.
    await c.query("UPDATE dictionary_item SET label_fr = 'Frais d''Enlèvement' WHERE label_en = 'Cargo Pick-Up' AND direction = 'DISBURSEMENT'");
    const did = await run();
    expect(did.filter((r) => r.did === "LINE_ADDED")).toHaveLength(6);
    expect(did.filter((r) => r.did === "KEPT_AT_COST").map((r) => r.item_code).sort()).toEqual(["#D901", "#D902", "#D903"]);
  });

  test("a line the company renamed, retired or gave another account is left alone", async () => {
    await asSeeded();
    await c.query("UPDATE dictionary_item SET label_en = 'Customs Broker' WHERE code = $1", [numberOf("Customs Clearance")]);
    await c.query("UPDATE dictionary_item SET is_active = false WHERE code = $1", [numberOf("Cargo Pick-Up")]);
    await c.query("UPDATE posting_rule SET credit_account = '7071' WHERE applies_context = 'sale' AND dictionary_item_id = (SELECT dictionary_item_id FROM dictionary_item WHERE code = $1)", [numberOf("Inland Freight")]);
    expect((await run()).filter((r) => ["customs", "pickup", "inland"].includes(r.charge))).toEqual([]);
    expect(await one("SELECT label_en FROM dictionary_item WHERE code = $1", [numberOf("Customs Clearance")])).toEqual({ label_en: "Customs Broker" });
  });

  test("our service is invoiced as revenue with VAT, the line at cost as before", async () => {
    await asSeeded();
    await run();
    const client = await one("INSERT INTO client_master (name) VALUES ('Our Services Test Co') RETURNING client_id");
    const file = await one("INSERT INTO dossier (ref, client_id) VALUES ($1, $2) RETURNING dossier_id", [`OST-${Date.now()}`, client.client_id]);
    const post = (item, isDisbursement) =>
      determination.resolve(c, { context: "sale", counterpartAccount: "4111", entryDate: today, lines: [{ dictionary_item_id: item.dictionary_item_id, amount: 200000, is_disbursement: isDisbursement, dossier_id: file.dossier_id }] });
    const sold = await post(await line("Customs Clearance", "REVENUE"), false);
    expect(sold.totals).toMatchObject({ subtotal_ht: 200000, disbursement_total: 0, tax_total: 38500, total: 238500 });
    expect(sold.lines.map((l) => l.account_code)).toContain("7061");
    const atCost = await post(await line("Customs Clearance (Client Account)", "DISBURSEMENT"), true);
    expect(atCost.totals).toMatchObject({ disbursement_total: 200000, tax_total: 0, total: 200000 });
    expect(atCost.lines.map((l) => l.account_code)).toEqual(["4111", "4731"]);
  });

  test("Origin Charges is the first family, and terminal handling goes with the carrier", async () => {
    const families = await many("SELECT code::text AS code FROM dictionary_ref WHERE kind = 'CLIENT_HEADING' ORDER BY sort_order, code LIMIT 1");
    expect(families).toEqual([{ code: "ORIGIN_CHARGES" }]);
    expect(await familyOf("Origin Charges")).toBe("ORIGIN_CHARGES");
    expect(await familyOf("Terminal Handling Charges (THC)")).toBe("FREIGHT_CARRIER");
    // Filed under Freight & Carrier by an older set-up, it moves all the same; under a family the company chose, it stays.
    await fileUnder("Origin Charges", "FREIGHT_CARRIER");
    await run();
    expect(await familyOf("Origin Charges")).toBe("ORIGIN_CHARGES");
    await fileUnder("Origin Charges", "AGENCY_FEES");
    await run();
    expect(await familyOf("Origin Charges")).toBe("AGENCY_FEES");
  });
});
